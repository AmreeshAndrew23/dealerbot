// Live order desk: staff presence, activity feed, order numbers and the live stream.
// Tenants are isolated (gate 12): nobody sees another distributor's staff, events or orders.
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

describe.skipIf(!enabled)("Live desk (integration)", () => {
  let app: FastifyInstance;
  let db: typeof import("@fmcg/db");
  let orders: typeof import("@fmcg/orders");
  let boss: import("@fmcg/channel").Boss;
  const c: Record<string, string> = {};
  const q = async (sql: string, p: unknown[] = []) => (await db.getPool().query(sql, p)).rows;
  const cookieOf = (res: LightMyRequestResponse) => {
    const k = res.cookies.find((x) => x.name === "fmcg_session");
    return k ? `fmcg_session=${k.value}` : "";
  };
  const get = (cookie: string | undefined, url: string) => app.inject({ method: "GET", url, headers: { cookie: cookie ?? "" } });
  const post = (cookie: string | undefined, url: string, payload: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method: "POST", url, headers: { cookie: cookie ?? "", ...headers }, payload: payload as object });

  async function login(email: string, name: string, tenant: string, role: string) {
    const { hashPassword } = await import("../src/auth/password");
    const u = (await q(`INSERT INTO users (auth_subject, email, display_name, password_hash) VALUES ($1,$2,$3,$4) RETURNING id`, [`local:${email}`, email, name, await hashPassword(PW)]))[0].id;
    await q(`INSERT INTO memberships (tenant_id, user_id, role) VALUES ($1,$2,$3)`, [tenant, u, role]);
    c[`id:${email}`] = u;
    return cookieOf(await app.inject({ method: "POST", url: "/v1/auth/login", payload: { email, password: PW } }));
  }

  beforeAll(async () => {
    db = await import("@fmcg/db");
    orders = await import("@fmcg/orders");
    const ch = await import("@fmcg/channel");
    const pool = db.getPool();
    await pool.query("DROP SCHEMA IF EXISTS public CASCADE; DROP SCHEMA IF EXISTS pgboss CASCADE; CREATE SCHEMA public;");
    await db.runMigrations(pool);
    boss = await ch.startBoss(TEST_DB, "api");
    const { getConfig } = await import("@fmcg/config");
    const { buildServer } = await import("../src/server");
    app = buildServer({ config: getConfig(), boss, storage: new ch.LocalStorage(process.cwd() + "/storage-test"), secureCookie: false }, { logger: false });
    await app.listen({ port: 0, host: "127.0.0.1" });
    const cat = await import("@fmcg/catalogue");
    for (const name of ["Alpha", "Beta"]) {
      const t = (await q(`INSERT INTO tenants (name) VALUES ($1) RETURNING id`, [name]))[0].id;
      c[name] = t;
      await db.withTx((tx) => cat.insertProduct(tx, t, cat.ProductInput.parse({ sku: "GD-10", name: "Good Day", pack_units: { BOX: 12 }, mrp: 10, dealer_price: "8.60" })));
    }
    c.ravi = await login("ravi@alpha.test", "Ravi", c.Alpha!, "OPERATOR");
    c.karthik = await login("karthik@alpha.test", "Karthik", c.Alpha!, "VIEWER");
    c.beta = await login("owner@beta.test", "Beta Owner", c.Beta!, "OWNER");
  });

  afterAll(async () => {
    await app?.close();
    await boss?.stop({ graceful: false, wait: true });
    await db?.closePool();
  });

  const confirm = (tenantId: string, shop: string) =>
    db.withTx((tx) =>
      orders.createConfirmedOrder(tx, {
        tenantId,
        retailerName: shop,
        channel: "terminal",
        summaryHash: "h-" + shop,
        total: "103.20",
        lines: [{ sku: "GD-10", name: "Good Day", unit: "BOX", qty: 1, base_unit: "PCS", base_qty: 12, rate: "8.60", amount: "103.20" }],
        evidence: "yes",
      }),
    );

  it("shows who is online and which order they have open, only within the distributor", async () => {
    const o = await confirm(c.Alpha!, "Murugan Stores");
    const r = await post(c.ravi, "/v1/presence", { page: "orders", order_id: o.id });
    expect(r.statusCode).toBe(200);
    const ravi = r.json().staff.find((x: { display_name: string }) => x.display_name === "Ravi");
    expect(ravi).toMatchObject({ state: "online", page: "orders", order_id: o.id });
    expect(ravi.order_number).toMatch(/\d/);
    const karthik = r.json().staff.find((x: { display_name: string }) => x.display_name === "Karthik");
    expect(karthik.state).toBe("offline");

    // Someone seen 5 minutes ago is away, and is no longer "on" an order.
    await q(`UPDATE staff_presence SET last_seen_at = now() - interval '5 minutes' WHERE user_id = $1`, [c["id:ravi@alpha.test"]]);
    const later = (await get(c.karthik, "/v1/presence")).json().staff.find((x: { display_name: string }) => x.display_name === "Ravi");
    expect(later).toMatchObject({ state: "away", order_id: null });

    // Another distributor sees only its own people, and can't point presence at Alpha's order.
    const b = await post(c.beta, "/v1/presence", { page: "orders", order_id: o.id });
    expect(b.json().staff.map((x: { display_name: string }) => x.display_name)).toEqual(["Beta Owner"]);
    expect(b.json().staff[0].order_id).toBeNull();
    expect((await post(c.ravi, "/v1/presence", { page: "nowhere" })).statusCode).toBe(400);
  });

  it("lists recent activity with names, newest first, without other distributors' events", async () => {
    const o = await confirm(c.Alpha!, "Lakshmi Kirana");
    await confirm(c.Beta!, "Beta Shop");
    const detail = (await get(c.ravi, `/v1/orders/${o.id}`)).json();
    const ok = await post(
      c.ravi,
      `/v1/orders/${o.id}/approve`,
      { version: detail.current_version, summary_hash: detail.summary_hash, acknowledged_warnings: ["RETAILER_NOT_VERIFIED"] },
      { "idempotency-key": "k-live-1", "if-match": String(detail.lock_version) },
    );
    expect(ok.statusCode, ok.body).toBe(202);
    const ev = (await get(c.karthik, "/v1/activity?limit=10")).json().events;
    expect(ev[0]).toMatchObject({ action: "order.approved", actor: { type: "staff", name: "Ravi" }, entity: { type: "order", shop: "Lakshmi Kirana" } });
    expect(ev.some((e: { entity: { shop: string } }) => e.entity.shop === "Beta Shop")).toBe(false);
    expect(ev.some((e: { action: string }) => e.action === "auth.login")).toBe(false);
  });

  it("gives the numbers for the Orders page", async () => {
    const s = (await get(c.ravi, "/v1/orders/stats")).json();
    expect(s.to_check).toBe(1);
    expect(s.accepted_today).toBe(1);
    expect(s.oldest_order.retailer_name).toBe("Murugan Stores");
    expect(typeof s.avg_accept_seconds_today).toBe("number");
    expect(Number(s.value_today)).toBeCloseTo(206.4);
    const b = (await get(c.beta, "/v1/orders/stats")).json();
    expect(b.to_check).toBe(1);
    expect(b.accepted_today).toBe(0);
    expect(b.oldest_order.retailer_name).toBe("Beta Shop");
  });

  it("finds orders by part of the shop name or by order number, within the distributor", async () => {
    const names = (r: { json: () => { orders: Array<{ retailer_name: string }> } }) => r.json().orders.map((o) => o.retailer_name);
    expect(names(await get(c.ravi, "/v1/orders?q=lakshmi"))).toEqual(["Lakshmi Kirana"]);
    expect(names(await get(c.ravi, "/v1/orders?q=" + encodeURIComponent("Kirana%")))).toEqual([]);
    const murugan = (await get(c.ravi, "/v1/orders?q=murugan")).json().orders[0];
    const n = String(Number(murugan.order_number.replace(/\D/g, "")));
    expect(names(await get(c.ravi, `/v1/orders?q=${n}`))).toEqual(["Murugan Stores"]);
    expect(names(await get(c.ravi, `/v1/orders?q=${murugan.order_number}`))).toEqual(["Murugan Stores"]);
    expect(names(await get(c.beta, "/v1/orders?q=murugan"))).toEqual([]);
  });

  it("streams a change event when something happens", async () => {
    expect((await get("", "/v1/live")).statusCode).toBe(401);
    const addr = app.server.address() as { port: number };
    const ctrl = new AbortController();
    const res = await fetch(`http://127.0.0.1:${addr.port}/v1/live`, { headers: { cookie: c.ravi! }, signal: ctrl.signal });
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    let text = "";
    const until = async (needle: string) => {
      const end = Date.now() + 8000;
      while (!text.includes(needle) && Date.now() < end) text += dec.decode((await reader.read()).value ?? new Uint8Array());
      return text.includes(needle);
    };
    expect(await until("event: hello")).toBe(true);
    await confirm(c.Alpha!, "Kumaran Stores");
    expect(await until("event: change")).toBe(true);
    expect(text).toMatch(/"what":\[[^\]]*"activity"/);
    ctrl.abort();
  });
});
