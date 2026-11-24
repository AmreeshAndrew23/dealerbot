// Forgot password: the answer never reveals whether an email has an account; the emailed link
// works once, for 30 minutes; using it changes the password and signs the person out everywhere.
// Runs only when TEST_DATABASE_URL points at a database whose name ends in "_test" (it is wiped).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";

const TEST_DB = process.env.TEST_DATABASE_URL ?? "";
const enabled = /_test(\?.*)?$/.test(TEST_DB);
process.env.DATABASE_URL = TEST_DB || "postgres://unused@localhost/unused";
process.env.WHATSAPP_APP_SECRET = "s";
process.env.WHATSAPP_VERIFY_TOKEN = "v";
process.env.WHATSAPP_ACCESS_TOKEN = "t";

const PW = "correct-horse-battery";
const NEW_PW = "a-brand-new-password";

describe.skipIf(!enabled)("Forgot password (integration)", () => {
  let app: FastifyInstance;
  let db: typeof import("@fmcg/db");
  let boss: import("@fmcg/channel").Boss;
  const sent: Array<{ to: string; subject: string; text: string; html: string }> = [];
  const q = async (sql: string, p: unknown[] = []) => (await db.getPool().query(sql, p)).rows;
  const login = (password: string) => app.inject({ method: "POST", url: "/v1/auth/login", payload: { email: "owner@alpha.test", password } });
  const sessionOf = (res: LightMyRequestResponse) => `fmcg_session=${res.cookies.find((c) => c.name === "fmcg_session")?.value}`;
  const tokenFrom = (text: string) => /reset-password\?token=([\w-]+)/.exec(text)![1]!;
  const ask = (email: string, ip = "10.0.0.1") => app.inject({ method: "POST", url: "/v1/auth/forgot-password", payload: { email }, remoteAddress: ip });
  const flush = () => new Promise((r) => setTimeout(r, 50)); // the email goes out after the answer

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
        config: { ...getConfig(), PUBLIC_URL: "https://orders.example.test/" },
        boss,
        storage: new ch.LocalStorage(process.cwd() + "/storage-test"),
        secureCookie: false,
        sendMail: async (m) => void sent.push(m),
      },
      { logger: false },
    );
    await app.ready();
    const { hashPassword } = await import("../src/auth/password");
    const t = (await q(`INSERT INTO tenants (name) VALUES ('Alpha') RETURNING id`))[0].id;
    const u = (
      await q(`INSERT INTO users (auth_subject, email, display_name, password_hash) VALUES ('local:owner@alpha.test','owner@alpha.test','Asha <b>',$1) RETURNING id`, [
        await hashPassword(PW),
      ])
    )[0].id;
    await q(`INSERT INTO memberships (tenant_id, user_id, role) VALUES ($1,$2,'OWNER')`, [t, u]);
  });

  afterAll(async () => {
    await app?.close();
    await boss?.stop({ graceful: false, wait: true });
    await db?.closePool();
  });

  it("answers the same for unknown emails and sends nothing", async () => {
    const res = await ask("nobody@alpha.test");
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
    await flush();
    expect(sent).toHaveLength(0);
  });

  it("emails a one-time link; it changes the password and signs out every device", async () => {
    const before = await login(PW);
    const oldSession = sessionOf(before);
    expect((await app.inject({ url: "/v1/auth/me", headers: { cookie: oldSession } })).statusCode).toBe(200);

    expect((await ask("OWNER@alpha.test")).json()).toEqual({ ok: true });
    await flush();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe("owner@alpha.test");
    expect(sent[0]!.text).toContain("https://orders.example.test/reset-password?token=");
    expect(sent[0]!.html).toContain("Asha &lt;b&gt;"); // names are escaped in the HTML email
    const token = tokenFrom(sent[0]!.text);
    expect((await q(`SELECT count(*)::int AS n FROM password_resets WHERE token_hash = $1`, [token]))[0].n).toBe(0); // only the hash is stored

    expect((await app.inject({ url: `/v1/auth/reset-password/${token}` })).json()).toEqual({ email: "owner@alpha.test" });
    expect((await app.inject({ method: "POST", url: "/v1/auth/reset-password", payload: { token, password: "short" } })).statusCode).toBe(400);
    const done = await app.inject({ method: "POST", url: "/v1/auth/reset-password", payload: { token, password: NEW_PW } });
    expect(done.statusCode).toBe(200);

    expect((await app.inject({ url: "/v1/auth/me", headers: { cookie: oldSession } })).statusCode).toBe(401);
    expect((await login(PW)).statusCode).toBe(401);
    expect((await login(NEW_PW)).statusCode).toBe(200);
    // The link works once.
    const again = await app.inject({ method: "POST", url: "/v1/auth/reset-password", payload: { token, password: "yet-another-password" } });
    expect(again.json().error.code).toBe("RESET_LINK_INVALID");
  });

  it("a newer link cancels the older one; expired links fail", async () => {
    sent.length = 0;
    await ask("owner@alpha.test", "10.0.0.2");
    await flush();
    await ask("owner@alpha.test", "10.0.0.2");
    await flush();
    const [first, second] = sent.map((m) => tokenFrom(m.text));
    expect((await app.inject({ url: `/v1/auth/reset-password/${first}` })).statusCode).toBe(404);
    expect((await app.inject({ url: `/v1/auth/reset-password/${second}` })).statusCode).toBe(200);
    await q(`UPDATE password_resets SET expires_at = now() - interval '1 minute' WHERE used_at IS NULL`);
    expect((await app.inject({ url: `/v1/auth/reset-password/${second}` })).statusCode).toBe(404);
  });

  it("limits requests per email and address", async () => {
    const codes: number[] = [];
    for (let i = 0; i < 4; i++) codes.push((await ask("owner@alpha.test", "10.0.0.3")).statusCode);
    expect(codes).toEqual([200, 200, 200, 429]);
  });
});
