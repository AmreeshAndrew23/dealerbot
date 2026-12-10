import Fastify, { type FastifyError, type FastifyInstance } from "fastify";
import cookie from "@fastify/cookie";
import { randomUUID } from "node:crypto";
import type { AppConfig } from "@fmcg/config";
import type { Boss, ObjectStorage } from "@fmcg/channel";
import { getPool } from "@fmcg/db";
import { whatsappWebhookRoutes } from "./routes/whatsapp-webhook";
import { authPlugin } from "./auth/plugin";
import { authRoutes } from "./routes/auth";
import { userRoutes } from "./routes/users";
import { conversationRoutes } from "./routes/conversations";
import { catalogueRoutes } from "./routes/catalogue";
import { orderRoutes } from "./routes/orders";
import { liveRoutes } from "./routes/live";
import { todayRoutes } from "./routes/today";
import { retailerRoutes } from "./routes/retailers";
import { retailerAppRoutes } from "./routes/retailer-app";
import { adminRoutes } from "./routes/admin";
import { publicRoutes } from "./routes/public";
import type { Extractor } from "@fmcg/orders";
import { ApiError } from "./lib/errors";
import { registerStaticSites } from "./static-sites";
import { brevoMailer, type SendMail } from "./lib/mail";
import { aiGuard, limitsFor } from "./lib/ai-guard";
import type { Transcriber } from "./lib/transcribe";
import { repoRoot } from "@fmcg/config";
import path from "node:path";

declare module "fastify" {
  interface FastifyRequest {
    rawBody?: Buffer;
  }
}

export interface ServerDeps {
  config: AppConfig;
  boss: Boss;
  storage: ObjectStorage;
  /** Secure cookies require HTTPS; false only for local development over http. */
  secureCookie?: boolean;
  /** Order extraction for the customer app chat; tests pass a fake so nothing calls the network. */
  extract?: Extractor;
  /** Outgoing email (password reset); tests pass a fake. Default: Brevo, or the log without a key. */
  sendMail?: SendMail;
  /** Speech to text for voice orders; tests pass a fake so nothing calls the network. */
  transcribe?: Transcriber;
}

export function buildServer(deps: ServerDeps, opts: { logger?: boolean } = {}): FastifyInstance {
  const app = Fastify({
    logger:
      opts.logger === false
        ? false
        : {
            level: deps.config.LOG_LEVEL,
            redact: ["req.headers.authorization", "req.headers.cookie", 'req.headers["x-hub-signature-256"]'],
          },
    genReqId: () => `req_${randomUUID()}`,
    trustProxy: deps.config.TRUST_PROXY,
    bodyLimit: 1024 * 1024,
  });

  // Keep the exact bytes: webhook signatures are computed over the raw body.
  app.addContentTypeParser("application/json", { parseAs: "buffer" }, (req, body, done) => {
    const buf = body as Buffer;
    req.rawBody = buf;
    if (buf.length === 0) return done(null, {});
    try {
      done(null, JSON.parse(buf.toString("utf8")));
    } catch {
      const err = new Error("Malformed JSON") as Error & { statusCode: number };
      err.statusCode = 400;
      done(err, undefined);
    }
  });

  // PRD error envelope for anything that escapes a route.
  app.setErrorHandler((caught, req, reply) => {
    const err = caught as Partial<FastifyError> & Error;
    if (err instanceof ApiError) {
      return reply.status(err.statusCode).send({ error: { code: err.code, message: err.message, details: err.details, request_id: req.id } });
    }
    const status = err.statusCode && err.statusCode >= 400 ? err.statusCode : 500;
    if (status >= 500) req.log.error({ err }, "request failed");
    const code =
      status === 400 ? "MALFORMED_REQUEST" : status === 415 ? "UNSUPPORTED_MEDIA_TYPE" : status === 503 ? "DEPENDENCY_UNAVAILABLE" : status === 404 ? "NOT_FOUND" : "INTERNAL_ERROR";
    reply.status(status).send({
      error: { code, message: status >= 500 ? "Something went wrong." : err.message, details: {}, request_id: req.id },
    });
  });
  app.setNotFoundHandler((req, reply) => {
    reply.status(404).send({ error: { code: "NOT_FOUND", message: "Route not found.", details: {}, request_id: req.id } });
  });

  // Security headers on every response (API and the three web apps).
  //  - CSP: only this site's own scripts; no plugins; no framing; forms and fetches stay on this site.
  //    Inline styles are allowed (React style attributes); inline scripts are not.
  //  - Permissions: only the microphone, and only for this site (voice orders in the shop app).
  //  - HSTS: browsers use HTTPS only, for a year (hosted only; local development is plain http).
  const hsts = deps.secureCookie ?? true;
  app.addHook("onSend", async (_req, reply) => {
    reply.header("x-content-type-options", "nosniff");
    reply.header("x-frame-options", "DENY");
    reply.header("referrer-policy", "strict-origin-when-cross-origin");
    reply.header("permissions-policy", "camera=(), microphone=(self), geolocation=(), payment=(), usb=()");
    reply.header("cross-origin-opener-policy", "same-origin");
    reply.header(
      "content-security-policy",
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; " +
        "connect-src 'self'; font-src 'self' data:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
    );
    if (hsts) reply.header("strict-transport-security", "max-age=31536000; includeSubDomains");
  });

  app.register(cookie);
  app.register(authPlugin);
  app.register(authRoutes, { secureCookie: deps.secureCookie ?? true, sendMail: deps.sendMail ?? brevoMailer(deps.config, app.log), publicUrl: deps.config.PUBLIC_URL });
  app.register(userRoutes);
  app.register(conversationRoutes, { boss: deps.boss, storage: deps.storage });
  app.register(catalogueRoutes);
  app.register(liveRoutes);
  app.register(orderRoutes);
  app.register(todayRoutes);
  app.register(retailerRoutes, { appUrl: deps.config.RETAILER_APP_URL });
  // Guardrails (5 Dec 2026): daily AI limits, with an email to every App admin when one is nearly
  // or fully used, or OpenAI runs out of credit; misuse pauses a shop's chat after repeated strikes.
  const mail = deps.sendMail ?? brevoMailer(deps.config, app.log);
  const guard = aiGuard(deps.config, async (a) => {
    const admins = (await getPool().query<{ email: string }>(`SELECT email FROM platform_admins WHERE active`)).rows;
    const what = a.kind === "credit_out" ? "OpenAI is out of credit" : a.kind === "limit_reached" ? "An AI daily limit was reached" : "An AI daily limit is nearly used";
    const text = `${what}: ${a.detail} (${a.scope === "all" ? "whole service" : "one dealer"}). See App admin → AI use. Chats over a limit go to the dealer's staff.`;
    for (const x of admins) await mail({ to: x.email, subject: `OrderHippo: ${what}`, text, html: `<p>${text}</p>` }).catch((err) => app.log.error({ err }, "AI alert email failed"));
  });
  app.register(retailerAppRoutes, {
    secureCookie: deps.secureCookie ?? true,
    extract: deps.extract,
    transcribe: deps.transcribe,
    guard,
    misuse: { strikes: deps.config.MISUSE_STRIKES, pauseMinutes: deps.config.MISUSE_PAUSE_MINUTES },
  });
  app.register(adminRoutes, { secureCookie: deps.secureCookie ?? true, aiLimits: { chat: limitsFor(deps.config, "chat"), voice: limitsFor(deps.config, "voice") } });
  app.register(publicRoutes, { contactEmail: deps.config.PUBLIC_CONTACT_EMAIL, contactPhone: deps.config.PUBLIC_CONTACT_PHONE });

  app.get("/health", async (_req, reply) => {
    try {
      await getPool().query("SELECT 1");
      return { status: "ok" };
    } catch {
      return reply.status(503).send({ status: "db_unavailable" });
    }
  });

  app.register(whatsappWebhookRoutes, deps);
  if (deps.config.SERVE_STATIC) {
    registerStaticSites(app, {
      web: path.join(repoRoot, "apps/web/dist"),
      shop: path.join(repoRoot, "apps/shop/dist"),
      admin: path.join(repoRoot, "apps/admin/dist"),
    }, deps.config.PUBLIC_URL);
  }
  return app;
}
