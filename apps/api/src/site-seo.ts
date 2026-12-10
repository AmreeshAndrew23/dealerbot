// What search engines and link previews (WhatsApp, Facebook, LinkedIn, X) see for each page of the
// public website. Those readers do not run JavaScript, so the tags go into the HTML the server sends.
// Wording describes only what the product really does today (see apps/web/src/site/Site.tsx).
// Dashboard and sign-in pages are marked noindex; any other path is a real 404.

export interface SitePage {
  path: string;
  title: string;
  description: string;
}

export const SITE_PAGES: SitePage[] = [
  {
    path: "/",
    title: "OrderHippo: order taking for FMCG distributors and kirana shops",
    description:
      "Shops tap, speak or type their orders in English, Tamil, Telugu, Hindi or Malayalam. OrderHippo matches every line to the dealer's own price list, and the dealer's desk accepts it in one click.",
  },
  {
    path: "/about",
    title: "About OrderHippo",
    description:
      "We build ordering software for the distributors who keep India's kirana shops stocked, and for the shops themselves. OrderHippo never guesses: when it is unsure, it asks.",
  },
  {
    path: "/contact",
    title: "Contact OrderHippo",
    description: "Questions, a demo, or pricing for your business: send us your details and we will call or WhatsApp you back.",
  },
  {
    path: "/join",
    title: "Book a demo of OrderHippo",
    description:
      "Send us your price list and we set up a demo desk with your products, so your team can try OrderHippo on real orders before you decide.",
  },
  { path: "/privacy", title: "Privacy notice · OrderHippo", description: "How OrderHippo collects, uses and protects the data of dealers, their staff and their shops." },
  { path: "/terms", title: "Terms of use · OrderHippo", description: "The terms for using the OrderHippo website, dealer dashboard and shop app." },
];

/** First path segments that belong to the signed-in dashboard or sign-in pages (keep in step with apps/web/src/App.tsx). */
export const APP_SEGMENTS = [
  "today",
  "conversations",
  "staff",
  "more",
  "orders",
  "catalogue",
  "retailers",
  "integration",
  "login",
  "accept-invite",
  "forgot-password",
  "reset-password",
];

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export type PageKind = { kind: "site"; page: SitePage } | { kind: "app" } | { kind: "missing" };

export function pageKind(urlPath: string): PageKind {
  const p = urlPath.length > 1 ? urlPath.replace(/\/+$/, "") : urlPath;
  const page = SITE_PAGES.find((s) => s.path === p);
  if (page) return { kind: "site", page };
  const first = p.split("/")[1] ?? "";
  return APP_SEGMENTS.includes(first) ? { kind: "app" } : { kind: "missing" };
}

/** index.html with the head tags for this page put in place of its bare <title>. */
export function headFor(html: string, kind: PageKind, baseUrl: string): string {
  const base = baseUrl.replace(/\/$/, "");
  let tags: string;
  if (kind.kind === "site") {
    const { page } = kind;
    const url = base + page.path;
    const image = `${base}/og.jpg`;
    tags = [
      `<title>${esc(page.title)}</title>`,
      `<meta name="description" content="${esc(page.description)}" />`,
      `<link rel="canonical" href="${esc(url)}" />`,
      `<meta property="og:type" content="website" />`,
      `<meta property="og:site_name" content="OrderHippo" />`,
      `<meta property="og:locale" content="en_IN" />`,
      `<meta property="og:title" content="${esc(page.title)}" />`,
      `<meta property="og:description" content="${esc(page.description)}" />`,
      `<meta property="og:url" content="${esc(url)}" />`,
      `<meta property="og:image" content="${esc(image)}" />`,
      `<meta property="og:image:width" content="1200" />`,
      `<meta property="og:image:height" content="630" />`,
      `<meta property="og:image:type" content="image/jpeg" />`,
      `<meta property="og:image:alt" content="OrderHippo: an order checked on the shop's phone and accepted on the dealer's desk" />`,
      `<meta name="twitter:card" content="summary_large_image" />`,
    ].join("\n    ");
    if (page.path === "/") {
      const ld = {
        "@context": "https://schema.org",
        "@graph": [
          { "@type": "Organization", name: "OrderHippo", url: base + "/", logo: `${base}/icon-512.png` },
          {
            "@type": "SoftwareApplication",
            name: "OrderHippo",
            url: base + "/",
            applicationCategory: "BusinessApplication",
            operatingSystem: "Web",
            description: page.description,
            inLanguage: ["en", "ta", "te", "hi", "ml"],
          },
        ],
      };
      tags += `\n    <script type="application/ld+json">${JSON.stringify(ld).replace(/</g, "\\u003c")}</script>`;
    }
  } else if (kind.kind === "app") {
    tags = `<title>OrderHippo</title>\n    <meta name="robots" content="noindex" />`;
  } else {
    tags = `<title>Page not found · OrderHippo</title>\n    <meta name="robots" content="noindex" />`;
  }
  return html.replace(/<title>[^<]*<\/title>/, tags);
}

export function robotsTxt(baseUrl: string): string {
  const base = baseUrl.replace(/\/$/, "");
  return ["User-agent: *", "Disallow: /v1/", "Disallow: /admin/", "Disallow: /shop/", "", `Sitemap: ${base}/sitemap.xml`, ""].join("\n");
}

export function sitemapXml(baseUrl: string): string {
  const base = baseUrl.replace(/\/$/, "");
  const urls = SITE_PAGES.map((p) => `  <url><loc>${esc(base + p.path)}</loc></url>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}
