// Live order desk (1 Dec 2026): who on the staff is online, the activity feed, a live stream that
// tells the dashboard when something changed, and the numbers on top of the Orders page.
//
// The stream carries no data, only "activity / presence / chats changed"; the dashboard then
// refetches through the normal endpoints, so permissions and tenant isolation stay where they are.
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { withTenantTx } from "@fmcg/db";
import { formatOrderNumber } from "@fmcg/orders";
import { requireStaff } from "../auth/plugin";
import { can, type Permission } from "../auth/permissions";
import { parse } from "../lib/validate";

/** Seen within this many seconds: online. Within AWAY_MINUTES: away. Otherwise offline. */
export const ONLINE_SECONDS = 45;
export const AWAY_MINUTES = 15;
/** How often the stream checks for changes, and how long one stream lives before the browser reconnects. */
const TICK_MS = 2_000;
const STREAM_MAX_MS = 5 * 60_000;
const PING_MS = 20_000;

const PAGES = ["today", "orders", "chats", "catalogue", "shops", "staff", "other"] as const;

/** Which audit actions appear in the activity feed, and who may see them. */
const FEED: Array<{ prefix: string; perm: Permission }> = [
  { prefix: "order.", perm: "orders.view" },
  { prefix: "retailer.created", perm: "orders.view" },
  { prefix: "retailer.updated", perm: "orders.view" },
  { prefix: "retailer.app_code_created", perm: "orders.view" },
  { prefix: "retailers.imported", perm: "orders.view" },
  { prefix: "conversation.takeover", perm: "conversations.view" },
  { prefix: "conversation.resume", perm: "conversations.view" },
  { prefix: "catalogue.", perm: "catalogue.view" },
  { prefix: "product.", perm: "catalogue.view" },
  { prefix: "stock.changed", perm: "catalogue.view" },
  { prefix: "alias.approved", perm: "catalogue.view" },
  { prefix: "invitation.accepted", perm: "orders.view" },
];

export const liveRoutes: FastifyPluginAsync = async (app) => {
  // ---- presence -------------------------------------------------------------------------------
  app.post("/v1/presence", async (req) => {
    const s = requireStaff(req);
    const body = parse(z.object({ page: z.enum(PAGES).default("other"), order_id: z.string().uuid().nullish() }), req.body ?? {});
    return withTenantTx(s.tenantId, async (tx) => {
      // An order id that isn't this distributor's is ignored rather than failing the heartbeat.
      const orderId = body.order_id ? ((await tx.query(`SELECT id FROM orders WHERE id = $1`, [body.order_id])).rows[0]?.id ?? null) : null;
      await tx.query(
        `INSERT INTO staff_presence (tenant_id, user_id, last_seen_at, page, order_id) VALUES ($1, $2, now(), $3, $4)
         ON CONFLICT (tenant_id, user_id) DO UPDATE SET last_seen_at = now(), page = EXCLUDED.page, order_id = EXCLUDED.order_id`,
        [s.tenantId, s.userId, body.page, orderId],
      );
      return { staff: await presenceList(tx) };
    });
  });

  app.get("/v1/presence", async (req) => {
    const s = requireStaff(req);
    return withTenantTx(s.tenantId, async (tx) => ({ staff: await presenceList(tx) }));
  });

  // ---- activity feed --------------------------------------------------------------------------
  app.get("/v1/activity", async (req) => {
    const s = requireStaff(req);
    const q = parse(z.object({ limit: z.string().regex(/^\d+$/).optional() }), req.query);
    const limit = Math.min(Math.max(Number(q.limit ?? 30), 1), 100);
    const prefixes = FEED.filter((f) => can(s.role, f.perm)).map((f) => f.prefix + (f.prefix.endsWith(".") ? "%" : ""));
    if (prefixes.length === 0) return { events: [] };
    return withTenantTx(s.tenantId, async (tx) => {
      const r = await tx.query(
        `SELECT a.id, a.created_at AS at, a.action, a.actor_type, a.entity_type, a.entity_id, a.details_json AS details,
                u.display_name AS actor_name,
                o.order_number, o.retailer_name, v.total AS order_total,
                rt.shop_name, k.name AS product_name
           FROM audit_events a
           LEFT JOIN users u ON a.actor_type = 'user' AND u.id::text = a.actor_id
           LEFT JOIN orders o ON a.entity_type = 'order' AND o.id::text = a.entity_id
           LEFT JOIN order_versions v ON v.tenant_id = o.tenant_id AND v.order_id = o.id AND v.version = o.current_version
           LEFT JOIN retailers rt ON a.entity_type = 'retailer' AND rt.id::text = a.entity_id
           LEFT JOIN skus k ON a.entity_type = 'product' AND k.id::text = a.entity_id
          WHERE a.tenant_id IS NOT NULL AND a.action LIKE ANY ($1)
          ORDER BY a.created_at DESC LIMIT $2`,
        [prefixes, limit],
      );
      return {
        events: r.rows.map((e) => ({
          id: e.id,
          at: e.at,
          action: e.action,
          actor: e.actor_type === "user" ? { type: "staff", name: e.actor_name ?? "Staff" } : { type: e.entity_type === "order" ? "shop" : "system", name: null },
          entity: {
            type: e.entity_type,
            id: e.entity_id,
            label:
              e.entity_type === "order" && e.order_number != null
                ? `${formatOrderNumber(e.order_number)}`
                : (e.shop_name ?? e.product_name ?? null),
            shop: e.retailer_name ?? e.shop_name ?? null,
            total: e.order_total ?? null,
          },
          details: pickDetails(e.details),
        })),
      };
    });
  });

  // ---- numbers for the Orders page ------------------------------------------------------------
  app.get("/v1/orders/stats", async (req) => {
    const s = requireStaff(req, "orders.view");
    return withTenantTx(s.tenantId, async (tx) => {
      const r = await tx.query(
        `WITH day AS (SELECT date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata' AS start)
         SELECT
           count(*) FILTER (WHERE o.status = 'READY_FOR_REVIEW')::int AS to_check,
           count(*) FILTER (WHERE o.status = 'READY_FOR_REVIEW' AND coalesce(o.confirmed_at, o.created_at) > now() - interval '10 minutes')::int AS new_last_10_min,
           min(coalesce(o.confirmed_at, o.created_at)) FILTER (WHERE o.status = 'READY_FOR_REVIEW') AS oldest_waiting_since,
           count(*) FILTER (WHERE o.reviewed_at >= day.start AND o.status IN ('APPROVED','EXPORTING','EXPORTED','EXPORT_UNCERTAIN','EXPORT_FAILED'))::int AS accepted_today,
           round(extract(epoch FROM avg(o.reviewed_at - o.confirmed_at) FILTER (
             WHERE o.reviewed_at >= day.start AND o.confirmed_at IS NOT NULL AND o.status IN ('APPROVED','EXPORTING','EXPORTED','EXPORT_UNCERTAIN','EXPORT_FAILED'))))::int AS avg_accept_seconds_today,
           round(extract(epoch FROM avg(o.reviewed_at - o.confirmed_at) FILTER (
             WHERE o.reviewed_at >= day.start - interval '7 days' AND o.reviewed_at < day.start AND o.confirmed_at IS NOT NULL
               AND o.status IN ('APPROVED','EXPORTING','EXPORTED','EXPORT_UNCERTAIN','EXPORT_FAILED'))))::int AS avg_accept_seconds_last_7_days,
           coalesce(sum(v.total) FILTER (WHERE o.confirmed_at >= day.start AND o.status NOT IN ('REJECTED','CANCELLED','EXPIRED')), 0)::text AS value_today,
           count(DISTINCT o.retailer_id) FILTER (WHERE o.confirmed_at >= day.start)::int AS shops_ordered_today,
           (SELECT count(*)::int FROM retailers WHERE active) AS shops_active
         FROM day
         LEFT JOIN orders o ON true
         LEFT JOIN order_versions v ON v.tenant_id = o.tenant_id AND v.order_id = o.id AND v.version = o.current_version
         GROUP BY day.start`,
      );
      const oldest = r.rows[0].oldest_waiting_since
        ? (
            await tx.query(
              `SELECT o.id, o.order_number, o.retailer_name FROM orders o WHERE o.status = 'READY_FOR_REVIEW'
                ORDER BY coalesce(o.confirmed_at, o.created_at), o.id LIMIT 1`,
            )
          ).rows.map((o) => ({ ...o, order_number: formatOrderNumber(o.order_number) }))[0]
        : null;
      return { ...r.rows[0], oldest_order: oldest ?? null, server_time: new Date().toISOString() };
    });
  });

  // ---- live stream (Server-Sent Events) -------------------------------------------------------
  app.get("/v1/live", async (req, reply) => {
    const s = requireStaff(req);
    const showChats = can(s.role, "conversations.view");
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    });
    res.write(`retry: 3000\n\n`);
    const send = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

    let last: Record<string, string | null> | null = null;
    let closed = false;
    let busy = false;
    const tick = async () => {
      if (closed || busy) return;
      busy = true;
      try {
        const now = await withTenantTx(s.tenantId, async (tx) => {
          const r = await tx.query(
            `SELECT (SELECT max(created_at) FROM audit_events WHERE tenant_id IS NOT NULL)::text AS activity,
                    (SELECT max(last_seen_at) FROM staff_presence)::text AS presence,
                    (SELECT max(updated_at) FROM orders)::text AS orders,
                    CASE WHEN $1::boolean THEN (SELECT max(received_at) FROM messages)::text END AS chats`,
            [showChats],
          );
          return r.rows[0] as Record<string, string | null>;
        });
        if (!last) send("hello", { at: new Date().toISOString() });
        else {
          const changed = Object.keys(now).filter((k) => now[k] !== last![k]);
          if (changed.length) send("change", { what: changed });
        }
        last = now;
      } catch (e) {
        req.log.warn({ err: e }, "live stream check failed");
      } finally {
        busy = false;
      }
    };
    void tick();
    const timer = setInterval(() => void tick(), TICK_MS);
    const ping = setInterval(() => !closed && res.write(`: ping\n\n`), PING_MS);
    // Streams end after a while so a signed-out or removed user doesn't keep one open; the browser reconnects.
    const stop = setTimeout(() => finish(), STREAM_MAX_MS);
    const finish = () => {
      if (closed) return;
      closed = true;
      clearInterval(timer);
      clearInterval(ping);
      clearTimeout(stop);
      res.end();
    };
    req.raw.on("close", finish);
  });
};

async function presenceList(tx: { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> }) {
  const r = await tx.query(
    `SELECT u.id, u.display_name, m.role, p.last_seen_at, p.page, p.order_id, o.order_number,
            CASE WHEN p.last_seen_at > now() - make_interval(secs => $1) THEN 'online'
                 WHEN p.last_seen_at > now() - make_interval(mins => $2) THEN 'away'
                 ELSE 'offline' END AS state
       FROM memberships m
       JOIN users u ON u.id = m.user_id
       LEFT JOIN staff_presence p ON p.tenant_id = m.tenant_id AND p.user_id = m.user_id
       LEFT JOIN orders o ON o.tenant_id = p.tenant_id AND o.id = p.order_id
      WHERE m.active
      ORDER BY (p.last_seen_at IS NULL), p.last_seen_at DESC, u.display_name`,
    [ONLINE_SECONDS, AWAY_MINUTES],
  );
  return r.rows.map((x) => ({
    ...x,
    order_number: x.order_number != null ? formatOrderNumber(x.order_number) : null,
    // Only "online" people are on an order right now.
    order_id: x.state === "online" ? x.order_id : null,
  }));
}

/** Only the few detail fields the feed shows; never whole payloads. */
function pickDetails(d: Record<string, unknown> | null): Record<string, unknown> {
  if (!d) return {};
  const out: Record<string, unknown> = {};
  for (const k of ["reason", "export_reference", "count", "created", "updated", "from_version", "to_version", "version", "alias", "fields"]) if (k in d) out[k] = d[k];
  return out;
}
