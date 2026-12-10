import { describe, expect, it } from "vitest";
import { headFor, pageKind, robotsTxt, sitemapXml, SITE_PAGES } from "../src/site-seo";
import { parseRange } from "../src/static-sites";

const HTML = `<html><head>\n    <title>OrderHippo</title>\n  </head><body></body></html>`;
const BASE = "https://example.test/";

describe("website head tags", () => {
  it("gives each website page its own title, description, canonical and preview image", () => {
    for (const page of SITE_PAGES) {
      const html = headFor(HTML, pageKind(page.path), BASE);
      expect(html).toContain(`<link rel="canonical" href="https://example.test${page.path}" />`);
      expect(html).toContain(`<meta property="og:image" content="https://example.test/og.jpg" />`);
      expect(html).toContain(`<meta name="description"`);
      expect(html).not.toContain("noindex");
      expect(html.match(/<title>/g)).toHaveLength(1);
    }
  });

  it("puts structured data only on the home page", () => {
    expect(headFor(HTML, pageKind("/"), BASE)).toContain("application/ld+json");
    expect(headFor(HTML, pageKind("/about"), BASE)).not.toContain("application/ld+json");
  });

  it("treats a trailing slash as the same page", () => {
    expect(pageKind("/about/")).toEqual(pageKind("/about"));
  });

  it("keeps dashboard and sign-in pages out of search, and marks unknown paths missing", () => {
    expect(pageKind("/orders/123").kind).toBe("app");
    expect(pageKind("/login").kind).toBe("app");
    expect(headFor(HTML, pageKind("/login"), BASE)).toContain(`content="noindex"`);
    expect(pageKind("/nope").kind).toBe("missing");
    expect(headFor(HTML, pageKind("/nope"), BASE)).toContain("Page not found");
  });

  it("lists every website page in the sitemap and points robots.txt at it", () => {
    const xml = sitemapXml(BASE);
    for (const page of SITE_PAGES) expect(xml).toContain(`<loc>https://example.test${page.path}</loc>`);
    expect(robotsTxt(BASE)).toContain("Sitemap: https://example.test/sitemap.xml");
  });
});

describe("video range requests (iPhone Safari)", () => {
  it("serves a byte range, the last N bytes, or refuses one past the end", () => {
    expect(parseRange("bytes=0-1", 1000)).toEqual({ start: 0, end: 1 });
    expect(parseRange("bytes=500-", 1000)).toEqual({ start: 500, end: 999 });
    expect(parseRange("bytes=-100", 1000)).toEqual({ start: 900, end: 999 });
    expect(parseRange("bytes=900-5000", 1000)).toEqual({ start: 900, end: 999 });
    expect(parseRange("bytes=1000-", 1000)).toBe("bad");
    expect(parseRange(undefined, 1000)).toBeNull();
    expect(parseRange("bytes=0-1,5-9", 1000)).toBeNull();
  });
});
