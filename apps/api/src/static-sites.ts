// Production hosting (Railway): the API also serves the two built web apps from the same address,
// so both sign-in cookies stay same-origin with the /v1 routes (no CORS, no third-party cookies).
//   /shop/...   the customer app (apps/shop/dist, built with base "/shop/")
//   /admin/...  the platform admin app (apps/admin/dist, built with base "/admin/")
//   /...        the website and staff dashboard (apps/web/dist; pages get index.html with their own
//               head tags from site-seo.ts, unknown paths the same page with a 404 status)
// /v1, /webhooks and /health are never answered with a page: unknown API paths stay JSON 404s.
// Off in development (Vite serves the apps); turned on with SERVE_STATIC=true.
import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { headFor, pageKind, robotsTxt, sitemapXml } from "./site-seo";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".mp4": "video/mp4",
  ".xml": "application/xml; charset=utf-8",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};
const API_PREFIXES = ["/v1/", "/v1", "/webhooks", "/health"];

async function fileIn(root: string, rel: string): Promise<string | null> {
  const full = path.resolve(root, "." + path.posix.normalize("/" + rel));
  if (full !== root && !full.startsWith(root + path.sep)) return null; // no escaping the folder
  try {
    return (await stat(full)).isFile() ? full : null;
  } catch {
    return null;
  }
}

/** One "bytes=a-b" range of a file of this size, or "bad" when it cannot be served; null when absent or multi-part. */
export function parseRange(header: string | undefined, size: number): { start: number; end: number } | "bad" | null {
  const m = header ? /^bytes=(\d*)-(\d*)$/.exec(header.trim()) : null;
  if (!m || (m[1] === "" && m[2] === "")) return null;
  let start: number, end: number;
  if (m[1] === "") {
    // "bytes=-N": the last N bytes
    start = Math.max(0, size - Number(m[2]));
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  return start > end || start >= size ? "bad" : { start, end };
}

async function send(reply: FastifyReply, file: string) {
  const ext = path.extname(file).toLowerCase();
  // Vite puts a content hash in every asset name: those can be cached for good. index.html never.
  const hashed = file.includes(`${path.sep}assets${path.sep}`);
  reply
    .header("content-type", TYPES[ext] ?? "application/octet-stream")
    .header("cache-control", hashed ? "public, max-age=31536000, immutable" : "no-cache")
    .header("x-content-type-options", "nosniff")
    .header("x-frame-options", "DENY")
    .header("accept-ranges", "bytes");
  // Safari (every iPhone) only plays a video when it can fetch it in parts (HTTP range requests).
  const { size } = await stat(file);
  const range = parseRange(reply.request.headers.range, size);
  if (range === "bad") return reply.status(416).header("content-range", `bytes */${size}`).send();
  if (range) {
    return reply
      .status(206)
      .header("content-range", `bytes ${range.start}-${range.end}/${size}`)
      .header("content-length", String(range.end - range.start + 1))
      .send(createReadStream(file, { start: range.start, end: range.end }));
  }
  if (size > 1_000_000) return reply.header("content-length", String(size)).send(createReadStream(file));
  return reply.send(await readFile(file));
}

export function registerStaticSites(app: FastifyInstance, dirs: { web: string; shop: string; admin: string }, publicUrl: string) {
  const web = path.resolve(dirs.web);
  const notFound = (req: FastifyRequest, reply: FastifyReply) =>
    reply.status(404).send({ error: { code: "NOT_FOUND", message: "Route not found.", details: {}, request_id: req.id } });

  // A single-page app under its own folder: a file if there is one, else its index.html.
  const subSite = (prefix: string, dir: string) => {
    const root = path.resolve(dir);
    app.get(prefix, (_req, reply) => reply.redirect(`${prefix}/`, 301));
    app.get(`${prefix}/*`, async (req, reply) => {
      const rel = (req.params as { "*": string })["*"];
      const file = (rel && (await fileIn(root, rel))) || (await fileIn(root, "index.html"));
      return file ? send(reply, file) : notFound(req, reply);
    });
  };
  app.get("/robots.txt", (_req, reply) => reply.header("content-type", TYPES[".txt"]!).send(robotsTxt(publicUrl)));
  app.get("/sitemap.xml", (_req, reply) => reply.header("content-type", TYPES[".xml"]!).send(sitemapXml(publicUrl)));
  subSite("/shop", dirs.shop);
  subSite("/admin", dirs.admin);
  app.get("/*", async (req, reply) => {
    const url = req.url.split("?")[0]!;
    if (API_PREFIXES.some((p) => url === p || url.startsWith(p.endsWith("/") ? p : p + "/"))) return notFound(req, reply);
    const rel = (req.params as { "*": string })["*"];
    // A missing asset is a real 404 (not the page), so a stale cached page fails loudly.
    if (rel.startsWith("assets/")) {
      const f = await fileIn(web, rel);
      return f ? send(reply, f) : notFound(req, reply);
    }
    const file = rel ? await fileIn(web, rel) : null;
    if (file) return send(reply, file);
    // A page: index.html with this page's title, description and link-preview tags.
    // Paths that are neither a website page nor a dashboard page get a real 404 status.
    const index = await fileIn(web, "index.html");
    if (!index) return notFound(req, reply);
    const kind = pageKind(url);
    return reply
      .status(kind.kind === "missing" ? 404 : 200)
      .header("content-type", TYPES[".html"]!)
      .header("cache-control", "no-cache")
      .header("x-content-type-options", "nosniff")
      .header("x-frame-options", "DENY")
      .send(headFor(await readFile(index, "utf8"), kind, publicUrl));
  });
}
