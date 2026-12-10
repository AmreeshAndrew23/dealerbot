// Platform admin: separate sign-in, add a dealer with an owner invite the owner accepts, rename,
// suspend (staff and shops lose access, nothing deleted) and reactivate.
// Runs only when TEST_DATABASE_URL points at a database whose name ends in "_test" (it is wiped).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { base32Decode, hotp, stepAt } from "../src/auth/totp";
import { SHOP_DETAILS } from "./shop-details";

const TEST_DB = process.env.TEST_DATABASE_URL ?? "";
const enabled = /_test(\?.*)?$/.test(TEST_DB);
process.env.DATABASE_URL = TEST_DB || "postgres://unused@localhost/unused";
process.env.WHATSAPP_APP_SECRET = "s";
process.env.WHATSAPP_VERIFY_TOKEN = "v";
process.env.WHATSAPP_ACCESS_TOKEN = "t";

const PW = "correct-horse-battery";

describe.skipIf(!enabled)("Platform admin API (integration)", () => {
  let app: FastifyInstance;
  let db: typeof import("@fmcg/db");
  let boss: import("@fmcg/channel").Boss;
  const q = async (sql: string, p: unknown[] = []) => (await db.getPool().query(sql, p)).rows;
  const cookie = (res: LightMyRequestResponse, name: string) => {
    const c = res.cookies.find((x) => x.name === name);
    return c ? `${name}=${c.value}` : "";
  };
  const req = (method: "GET" | "POST" | "PATCH" | "DELETE", url: string, c: string, payload?: unknown) =>
    app.inject({ method, url, headers: c ? { cookie: c } : {}, ...(payload !== undefined ? { payload: payload as object } : {}) });
  let admin = "";
  let staffOfOther = "";
  let secret = "";
  // Codes are worked out from the secret like an authenticator app does, from one fixed time step,
  // so a test never depends on a 30-second boundary passing (offset 1 = the next step's code).
  let base = 0;
  const codeFor = (offset: number) => {
    if (!base) base = stepAt(Date.now());
    return hotp(base32Decode(secret), base + offset);
  };

  beforeAll(async () => {
    db = await import("@fmcg/db");
    const ch = await import("@fmcg/channel");
    const pool = db.getPool();
    await pool.query("DROP SCHEMA IF EXISTS public CASCADE; DROP SCHEMA IF EXISTS pgboss CASCADE; CREATE SCHEMA public;");
    await db.runMigrations(pool);
    boss = await ch.startBoss(TEST_DB, "api");
    const { getConfig } = await import("@fmcg/config");
    const { buildServer } = await import("../src/server");
    app = buildServer({ config: getConfig(), boss, storage: new ch.LocalStorage(process.cwd() + "/storage-test"), secureCookie: false }, { logger: false });
    await app.ready();
    const { hashPassword } = await import("../src/auth/password");
    await q(`INSERT INTO platform_admins (email, display_name, password_hash) VALUES ('root@platform.test','Root',$1)`, [await hashPassword(PW)]);
    // An existing dealer with an owner, to prove staff cannot reach /v1/admin.
    const t = (await q(`INSERT INTO tenants (name) VALUES ('Other Dealer') RETURNING id`))[0].id;
    const u = (await q(`INSERT INTO users (auth_subject, email, display_name, password_hash) VALUES ('local:o@other.test','o@other.test','O',$1) RETURNING id`, [await hashPassword(PW)]))[0].id;
    await q(`INSERT INTO memberships (tenant_id, user_id, role) VALUES ($1,$2,'OWNER')`, [t, u]);
    staffOfOther = cookie(await app.inject({ method: "POST", url: "/v1/auth/login", payload: { email: "o@other.test", password: PW } }), "fmcg_session");
  });

  afterAll(async () => {
    await app?.close();
    await boss?.stop({ graceful: false, wait: true });
    await db?.closePool();
  });

  it("admin sign-in is separate from staff sign-in", async () => {
    expect((await req("GET", "/v1/admin/dealers", "")).statusCode).toBe(401);
    expect((await req("GET", "/v1/admin/dealers", staffOfOther)).statusCode).toBe(401);
    // An admin email/password does not open the staff dashboard, and vice versa.
    expect((await app.inject({ method: "POST", url: "/v1/auth/login", payload: { email: "root@platform.test", password: PW } })).statusCode).toBe(401);
    expect((await app.inject({ method: "POST", url: "/v1/admin/login", payload: { email: "o@other.test", password: PW } })).statusCode).toBe(401);
    const bad = await app.inject({ method: "POST", url: "/v1/admin/login", payload: { email: "root@platform.test", password: "wrong-password" } });
    expect(bad.statusCode).toBe(401);
    const res = await app.inject({ method: "POST", url: "/v1/admin/login", payload: { email: "ROOT@platform.test", password: PW } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ step: "enrol" });
    const partial = cookie(res, "fmcg_admin");
    // The password alone opens nothing: only the authenticator steps.
    expect((await req("GET", "/v1/admin/dealers", partial)).json().error.code).toBe("SECOND_STEP_REQUIRED");
    expect((await req("GET", "/v1/admin/me", partial)).json()).toMatchObject({ admin: { email: "root@platform.test" }, step: "enrol" });

    // First sign-in: set up the authenticator, then a correct code finishes sign-in with a NEW cookie.
    const setup = (await req("POST", "/v1/admin/2fa/setup", partial)).json();
    expect(setup.otpauth_uri).toContain(`secret=${setup.secret}`);
    secret = setup.secret;
    expect((await req("POST", "/v1/admin/2fa/verify", partial, { code: "000000" === codeFor(0) ? "111111" : "000000" })).json().error.code).toBe("WRONG_CODE");
    const ok = await req("POST", "/v1/admin/2fa/verify", partial, { code: codeFor(0) });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ step: "done" });
    admin = cookie(ok, "fmcg_admin");
    expect(admin).not.toBe(partial);
    expect((await req("GET", "/v1/admin/me", partial)).statusCode).toBe(401); // the password-stage cookie is gone
    expect((await req("GET", "/v1/admin/me", admin)).json()).toMatchObject({ step: "done" });
    expect((await req("GET", "/v1/admin/dealers", admin)).statusCode).toBe(200);
    // The admin cookie does not open staff routes.
    expect((await req("GET", "/v1/auth/me", admin)).statusCode).toBe(401);
  });

  it("later sign-ins ask for the code; a used code is refused; 5 wrong codes end the attempt", async () => {
    const login = async () => cookie(await app.inject({ method: "POST", url: "/v1/admin/login", payload: { email: "root@platform.test", password: PW } }), "fmcg_admin");
    let c = await login();
    expect((await req("GET", "/v1/admin/me", c)).json().step).toBe("code");
    expect((await req("POST", "/v1/admin/2fa/setup", c)).statusCode).toBe(409); // cannot replace a set-up authenticator
    // The code already used to enrol is not accepted again (replay).
    expect((await req("POST", "/v1/admin/2fa/verify", c, { code: codeFor(0) })).json().error.code).toBe("WRONG_CODE");
    for (let i = 0; i < 3; i++) await req("POST", "/v1/admin/2fa/verify", c, { code: "000000" === codeFor(1) ? "111111" : "000000" });
    const fifth = await req("POST", "/v1/admin/2fa/verify", c, { code: "000000" === codeFor(1) ? "111111" : "000000" });
    expect(fifth.json().error.code).toBe("TOO_MANY_CODES");
    expect((await req("POST", "/v1/admin/2fa/verify", c, { code: codeFor(1) })).statusCode).toBe(401);
    // Starting again with the password works, with the next code.
    c = await login();
    const ok = await req("POST", "/v1/admin/2fa/verify", c, { code: codeFor(1) });
    expect(ok.json().step).toBe("done");
    admin = cookie(ok, "fmcg_admin");
  });

  it("adds a dealer; the owner accepts the invite link and runs it; a staff user cannot see it", async () => {
    // Business details are needed now: just an email is refused.
    const bare = await req("POST", "/v1/admin/dealers", admin, { name: "Bare Dealer", owner_email: "b@b.test" });
    expect(bare.statusCode).toBe(400);
    const res = await req("POST", "/v1/admin/dealers", admin, {
      name: "  Sri Murugan Agencies ",
      owner_email: "owner@murugan.test",
      contact_name: "Murugan",
      contact_phone: "98765 43210",
      city: "Chennai",
      address_line: "12, Anna Salai",
      gstin: "33abcde1234f1z5",
      pincode: "600 040",
      brands: "Britannia, Parle",
      shop_count: 120,
    });
    expect(res.statusCode).toBe(201);
    const { dealer, invite } = res.json();
    expect(dealer.name).toBe("Sri Murugan Agencies");
    expect(invite).toMatchObject({ email: "owner@murugan.test", role: "OWNER" });
    expect((await req("POST", "/v1/admin/dealers", admin, { name: "sri murugan agencies", owner_email: "x@y.test", contact_name: "Xavier", contact_phone: "9000000001", city: "Salem", address_line: "1, Main Road", pincode: "636001", gstin: "33PQRST5678K1Z2" })).statusCode).toBe(409);
    // Saved, normalised: phone in +91 form, GSTIN upper case, PIN without spaces, contact email = owner email, state defaults to Tamil Nadu.
    expect((await req("GET", `/v1/admin/dealers/${dealer.id}`, admin)).json()).toMatchObject({
      contact_name: "Murugan",
      contact_phone: "+919876543210",
      contact_email: "owner@murugan.test",
      city: "Chennai",
      state: "Tamil Nadu",
      gstin: "33ABCDE1234F1Z5",
      pan: "ABCDE1234F", // taken from the GSTIN
      pincode: "600040",
      brands: "Britannia, Parle",
      shop_count: 120,
      district: null,
    });

    const list = (await req("GET", "/v1/admin/dealers", admin)).json().dealers;
    // A new dealer: no shops, no orders yet (the overview shows it as "Owner invited, not joined yet").
    expect(list.find((d: any) => d.id === dealer.id)).toMatchObject({ status: "active", owners: [], pending_owner: "owner@murugan.test", app_shops: 0, orders_week: 0, last_order_at: null });

    const token = new URLSearchParams(invite.accept_path.split("?")[1]).get("token");
    const acc = await app.inject({ method: "POST", url: "/v1/auth/accept-invite", payload: { token, password: PW, display_name: "Murugan" } });
    expect(acc.statusCode).toBe(200);
    expect(acc.json()).toMatchObject({ role: "OWNER", tenant: { id: dealer.id, name: "Sri Murugan Agencies" } });
    // The link works once.
    expect((await app.inject({ method: "POST", url: "/v1/auth/accept-invite", payload: { token, password: PW, display_name: "X" } })).statusCode).toBe(404);

    const detail = (await req("GET", `/v1/admin/dealers/${dealer.id}`, admin)).json();
    expect(detail.staff).toEqual([expect.objectContaining({ email: "owner@murugan.test", role: "OWNER", active: true })]);
    expect(detail.invitations).toEqual([]);
    // Orders per week for the dealer page's chart: always 8 weeks, oldest first, empty weeks as 0.
    expect(detail.weekly_orders).toHaveLength(8);
    expect(detail.weekly_orders.every((w: any) => w.orders === 0 && /^\d{4}-\d{2}-\d{2}$/.test(w.week))).toBe(true);
    expect(detail.weekly_orders[0].week < detail.weekly_orders[7].week).toBe(true);
    const audit = await q(`SELECT action, actor_type FROM audit_events WHERE tenant_id = $1 ORDER BY created_at`, [dealer.id]);
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(["tenant.created", "invitation.created", "invitation.accepted"]));
    expect(audit.find((a) => a.action === "tenant.created").actor_type).toBe("platform_admin");

    // The other dealer's staff still only see their own dealer.
    const me = (await req("GET", "/v1/auth/me", staffOfOther)).json();
    expect(me.tenants.map((t: any) => t.name)).toEqual(["Other Dealer"]);
  });

  it("renames, suspends (staff and shops locked out, nothing deleted) and reactivates", async () => {
    const d = (await req("GET", "/v1/admin/dealers", admin)).json().dealers.find((x: any) => x.name === "Sri Murugan Agencies");
    const ren = await req("PATCH", `/v1/admin/dealers/${d.id}`, admin, { name: "Murugan Agencies" });
    expect(ren.statusCode).toBe(200);
    expect(ren.json().name).toBe("Murugan Agencies");
    expect((await req("PATCH", `/v1/admin/dealers/${d.id}`, admin, { name: "other dealer" })).statusCode).toBe(409);

    // The owner is signed in, and a shop of this dealer is signed in to the customer app.
    const staff = cookie(await app.inject({ method: "POST", url: "/v1/auth/login", payload: { email: "owner@murugan.test", password: PW } }), "fmcg_session");
    expect((await req("GET", "/v1/auth/me", staff)).statusCode).toBe(200);
    const created = await req("POST", "/v1/retailers", staff, { ...SHOP_DETAILS, shop_name: "Kumar Stores", phone: "9876543210" });
    expect(created.statusCode).toBe(201);
    const code = (await req("POST", `/v1/retailers/${created.json().id}/app-code`, staff)).json().code as string;
    const shopLogin = await app.inject({ method: "POST", url: "/v1/app/login", payload: { phone: "9876543210", code } });
    expect(shopLogin.statusCode).toBe(200);
    const shop = cookie(shopLogin, "fmcg_retailer");

    const sus = await req("PATCH", `/v1/admin/dealers/${d.id}`, admin, { status: "suspended", reason: "payment overdue" });
    expect(sus.json()).toMatchObject({ status: "suspended", suspended_reason: "payment overdue" });
    expect((await req("GET", "/v1/auth/me", staff)).statusCode).toBe(401);
    const relogin = await app.inject({ method: "POST", url: "/v1/auth/login", payload: { email: "owner@murugan.test", password: PW } });
    expect(relogin.statusCode).toBe(403);
    expect(relogin.json().error.code).toBe("DEALER_SUSPENDED");
    expect((await req("GET", "/v1/app/me", shop)).statusCode).toBe(401);
    expect((await app.inject({ method: "POST", url: "/v1/app/login", payload: { phone: "9876543210", code } })).statusCode).toBe(401);
    // Other dealers are unaffected.
    expect((await req("GET", "/v1/auth/me", staffOfOther)).statusCode).toBe(200);

    const back = await req("PATCH", `/v1/admin/dealers/${d.id}`, admin, { status: "active" });
    expect(back.json()).toMatchObject({ status: "active", suspended_reason: null, retailers: 1 });
    expect((await req("GET", "/v1/auth/me", staff)).statusCode).toBe(200);
    expect((await req("GET", "/v1/app/me", shop)).statusCode).toBe(200);
    const actions = (await q(`SELECT action FROM audit_events WHERE tenant_id = $1`, [d.id])).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(["tenant.renamed", "tenant.suspended", "tenant.reactivated"]));
  });

  it("makes and cancels a new owner invite; an existing owner can't be invited again", async () => {
    const d = (await req("GET", "/v1/admin/dealers", admin)).json().dealers.find((x: any) => x.name === "Murugan Agencies");
    expect((await req("POST", `/v1/admin/dealers/${d.id}/invitations`, admin, { email: "owner@murugan.test" })).statusCode).toBe(409);
    const inv = await req("POST", `/v1/admin/dealers/${d.id}/invitations`, admin, { email: "partner@murugan.test" });
    expect(inv.statusCode).toBe(201);
    // A second link for the same email replaces the first.
    const inv2 = await req("POST", `/v1/admin/dealers/${d.id}/invitations`, admin, { email: "partner@murugan.test" });
    let detail = (await req("GET", `/v1/admin/dealers/${d.id}`, admin)).json();
    expect(detail.invitations.map((i: any) => i.id)).toEqual([inv2.json().id]);
    expect((await req("DELETE", `/v1/admin/dealers/${d.id}/invitations/${inv2.json().id}`, admin)).statusCode).toBe(200);
    detail = (await req("GET", `/v1/admin/dealers/${d.id}`, admin)).json();
    expect(detail.invitations).toEqual([]);
  });

  it("editing business details changes only the fields sent, and checks them", async () => {
    const d = (await req("GET", "/v1/admin/dealers", admin)).json().dealers.find((x: any) => x.contact_name === "Murugan");
    const bad = await req("PATCH", `/v1/admin/dealers/${d.id}`, admin, { gstin: "12345" });
    expect(bad.statusCode).toBe(400);
    const ok = await req("PATCH", `/v1/admin/dealers/${d.id}`, admin, { district: "Chennai", billing_software: "Tally", brands: "" });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ district: "Chennai", billing_software: "Tally", brands: null, city: "Chennai", gstin: "33ABCDE1234F1Z5", shop_count: 120 });
    const audit = await q(`SELECT details_json AS d FROM audit_events WHERE action = 'tenant.details_updated' AND tenant_id = $1`, [d.id]);
    expect(audit[0].d.fields.sort()).toEqual(["billing_software", "brands", "district"]);
  });

  it("website sign-ups: anyone can send one, only admins see them, and one becomes a dealer", async () => {
    const send = (payload: object) => app.inject({ method: "POST", url: "/v1/public/leads", payload });
    expect((await send({ kind: "dealer", name: "Kannan", phone: "abc" })).statusCode).toBe(400);
    // Business, address, city and PIN are needed, and a dealer's GSTIN; a PAN must match the GSTIN.
    expect((await send({ kind: "dealer", name: "Kannan", business: "Kannan Traders", phone: "90030 10007", city: "Salem" })).statusCode).toBe(400);
    const k = { kind: "dealer", name: "Kannan", business: "Kannan Traders", phone: "90030 10007", city: "Salem", address_line: "4, Market Road", pincode: "636 001" };
    expect((await send(k)).statusCode).toBe(400);
    expect((await send({ ...k, gstin: "33ABCDE1234F1Z5", pan: "ZZZZZ9999Z" })).json().error.details.fields[0].path).toBe("pan");
    expect((await send({ ...k, gstin: "33abcde1234f1z5", pan: "abcde1234f", message: "HUL, 80 shops" })).statusCode).toBe(201);
    expect((await send({ kind: "dealer", name: "K2", business: "K2", phone: "90030 10008", city: "Salem", address_line: "1, Main Road", pincode: "636001", gstin: "33ABCDE1234F1Z5", pan: "1234" })).statusCode).toBe(400);
    // A bot fills the hidden field: accepted, nothing stored.
    expect((await send({ kind: "shop", name: "Bot", phone: "9000000002", website: "http://spam" })).statusCode).toBe(201);
    expect((await app.inject({ method: "GET", url: "/v1/public/info" })).json()).toMatchObject({ name: "OrderHippo" });

    expect((await req("GET", "/v1/admin/leads", staffOfOther)).statusCode).toBe(401);
    const leads = (await req("GET", "/v1/admin/leads", admin)).json().leads;
    expect(leads).toHaveLength(1);
    expect(leads[0]).toMatchObject({ kind: "dealer", name: "Kannan", phone: "+919003010007", status: "new", address_line: "4, Market Road", pincode: "636001", gstin: "33ABCDE1234F1Z5", pan: "ABCDE1234F" });

    expect((await req("PATCH", `/v1/admin/leads/${leads[0].id}`, admin, { status: "contacted" })).json().status).toBe("contacted");
    const made = await req("POST", "/v1/admin/dealers", admin, {
      name: "Kannan Traders",
      owner_email: "kannan@traders.test",
      contact_name: "Kannan",
      contact_phone: "+919003010007",
      city: "Salem",
      address_line: "4, Market Road",
      pincode: "636001",
      gstin: "33ABCDE1234F1Z5",
      lead_id: leads[0].id,
    });
    expect(made.statusCode).toBe(201);
    const after = (await req("GET", "/v1/admin/leads", admin)).json().leads[0];
    expect(after).toMatchObject({ status: "added", tenant_id: made.json().dealer.id, dealer_name: "Kannan Traders" });
  });

  it("no hard deletes: the app's database role may not delete from any table", async () => {
    const rows = await q(`SELECT c.relname AS tablename FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND has_table_privilege('fmcg_app', c.oid, 'DELETE')`);
    expect(rows.map((r: any) => r.tablename)).toEqual([]);
  });

  it("sign out ends the admin session", async () => {
    await req("POST", "/v1/admin/logout", admin);
    expect((await req("GET", "/v1/admin/dealers", admin)).statusCode).toBe(401);
  });
});
