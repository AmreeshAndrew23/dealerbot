// Voice orders in the customer app: a recording comes back as words for the shop to check; nothing
// is sent to the chat and no audio is kept. The speech-to-text call is faked (no network).
// Runs only when TEST_DATABASE_URL points at a database whose name ends in "_test" (it is wiped).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { SHOP_DETAILS } from "./shop-details";

const TEST_DB = process.env.TEST_DATABASE_URL ?? "";
const enabled = /_test(\?.*)?$/.test(TEST_DB);
process.env.DATABASE_URL = TEST_DB || "postgres://unused@localhost/unused";
process.env.WHATSAPP_APP_SECRET = "s";
process.env.WHATSAPP_VERIFY_TOKEN = "v";
process.env.WHATSAPP_ACCESS_TOKEN = "t";
const PW = "correct-horse-battery";

describe.skipIf(!enabled)("Voice orders (integration)", () => {
  let app: FastifyInstance;
  let db: typeof import("@fmcg/db");
  let boss: import("@fmcg/channel").Boss;
  const c: Record<string, string> = {};
  const calls: Array<{ bytes: number; mime: string; hint: string }> = [];
  let reply: string | Error = "rendu box Good Day, oru case Marie Gold";
  const q = async (sql: string, p: unknown[] = []) => (await db.getPool().query(sql, p)).rows;
  const cookieOf = (res: LightMyRequestResponse, name: string) => {
    const k = res.cookies.find((x) => x.name === name);
    return k ? `${name}=${k.value}` : "";
  };
  const audio = (n = 4000) => Buffer.alloc(n, 7);
  const voice = (cookie: string, body: Buffer, type = "audio/webm;codecs=opus", dealer = c.tenant) =>
    app.inject({ method: "POST", url: `/v1/app/dealers/${dealer}/voice`, headers: { cookie, "content-type": type }, payload: body });

  beforeAll(async () => {
    db = await import("@fmcg/db");
    const ch = await import("@fmcg/channel");
    const pool = db.getPool();
    await pool.query("DROP SCHEMA IF EXISTS public CASCADE; DROP SCHEMA IF EXISTS pgboss CASCADE; CREATE SCHEMA public;");
    await db.runMigrations(pool);
    boss = await ch.startBoss(TEST_DB, "api");
    const { getConfig } = await import("@fmcg/config");
    const { buildServer } = await import("../src/server");
    app = buildServer(
      {
        config: getConfig(),
        boss,
        storage: new ch.LocalStorage(process.cwd() + "/storage-test"),
        secureCookie: false,
        transcribe: async (a, mime, hint) => {
          calls.push({ bytes: a.length, mime, hint });
          if (reply instanceof Error) throw reply;
          return reply;
        },
      },
      { logger: false },
    );
    await app.ready();
    const cat = await import("@fmcg/catalogue");
    const { hashPassword } = await import("../src/auth/password");
    c.tenant = (await q(`INSERT INTO tenants (name) VALUES ('Alpha Distributor') RETURNING id`))[0].id;
    c.other = (await q(`INSERT INTO tenants (name) VALUES ('Beta Distributor') RETURNING id`))[0].id;
    await db.withTx((tx) => cat.insertProduct(tx, c.tenant!, cat.ProductInput.parse({ sku: "GD-10", name: "Good Day", pack_units: { BOX: 12, CASE: 144 }, mrp: 10, dealer_price: "8.60" })));
    await db.withTx((tx) => cat.insertProduct(tx, c.tenant!, cat.ProductInput.parse({ sku: "MG-10", name: "Marie Gold", pack_units: { BOX: 12, CASE: 144 }, mrp: 10, dealer_price: "8.20" })));
    const u = (await q(`INSERT INTO users (auth_subject, email, display_name, password_hash) VALUES ('local:o@alpha.test','o@alpha.test','O',$1) RETURNING id`, [await hashPassword(PW)]))[0].id;
    await q(`INSERT INTO memberships (tenant_id, user_id, role) VALUES ($1,$2,'OWNER')`, [c.tenant, u]);
    const owner = cookieOf(await app.inject({ method: "POST", url: "/v1/auth/login", payload: { email: "o@alpha.test", password: PW } }), "fmcg_session");
    const shop = (await app.inject({ method: "POST", url: "/v1/retailers", headers: { cookie: owner }, payload: { ...SHOP_DETAILS, shop_name: "Kumar Stores", phone: "9876543210" } })).json().id;
    const code = (await app.inject({ method: "POST", url: `/v1/retailers/${shop}/app-code`, headers: { cookie: owner } })).json().code;
    c.shop = cookieOf(await app.inject({ method: "POST", url: "/v1/app/login", payload: { phone: "9876543210", code } }), "fmcg_retailer");
  });

  afterAll(async () => {
    await app?.close();
    await boss?.stop({ graceful: false, wait: true });
    await db?.closePool();
  });

  it("turns a recording into words for the shop to check; nothing goes into the chat", async () => {
    const res = await voice(c.shop!, audio());
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ text: "rendu box Good Day, oru case Marie Gold" });
    expect(calls.at(-1)).toMatchObject({ bytes: 4000, mime: "audio/webm" });
    // No product names in the prompt: the model made them up from such a list on non-speech.
    expect(calls.at(-1)!.hint).not.toContain("Good Day");
    expect(await q(`SELECT 1 FROM messages`)).toHaveLength(0);
    expect(await q(`SELECT 1 FROM media_assets`)).toHaveLength(0); // the audio is not kept
    const audit = await q(`SELECT details_json FROM audit_events WHERE action = 'retailer.voice_transcribed'`);
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit[0].details_json)).not.toContain("Good Day"); // the words are not logged
  });

  it("Safari's mp4 recordings work too", async () => {
    expect((await voice(c.shop!, audio(), "audio/mp4")).statusCode).toBe(200);
    expect(calls.at(-1)!.mime).toBe("audio/mp4");
  });

  it("needs the shop's sign-in and one of its own dealers", async () => {
    expect((await voice("", audio())).statusCode).toBe(401);
    expect((await voice(c.shop!, audio(), "audio/webm", c.other)).statusCode).toBe(404);
  });

  it("refuses other formats, empty recordings and anything over 5 MB", async () => {
    const before = calls.length;
    expect((await voice(c.shop!, audio(), "video/webm")).statusCode).toBe(415);
    expect((await voice(c.shop!, audio(), "audio/flac")).statusCode).toBe(415);
    expect((await voice(c.shop!, audio(200))).json().error.code).toBe("VOICE_EMPTY");
    expect((await voice(c.shop!, audio(5 * 1024 * 1024 + 1))).statusCode).toBe(413);
    expect(calls.length).toBe(before); // none of these reached the speech-to-text service
  });

  it("says so when nothing was heard or the service fails", async () => {
    reply = "   ";
    expect((await voice(c.shop!, audio())).json().error.code).toBe("VOICE_EMPTY");
    reply = "### ♪";
    expect((await voice(c.shop!, audio())).json().error.code).toBe("VOICE_EMPTY");
    reply = new Error("upstream 500");
    const res = await voice(c.shop!, audio());
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe("VOICE_UNAVAILABLE");
    reply = "ok";
  });

  it("limits recordings to 20 per shop every 10 minutes", async () => {
    // 5 counted above (refused formats and sizes never reach the counter); 15 more fit, the next is refused.
    const codes: number[] = [];
    for (let i = 0; i < 16; i++) codes.push((await voice(c.shop!, audio())).statusCode);
    expect(codes.filter((x) => x === 200)).toHaveLength(15);
    expect(codes.at(-1)).toBe(429);
  });
});
