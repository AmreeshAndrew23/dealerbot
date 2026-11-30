// The dashboard's "Today" page: what needs staff first. Orders waiting for review (oldest first),
// approved orders waiting for Tally, chats flagged for a person, shops that have gone quiet, and
// words from chats waiting to be checked. Each part only for staff allowed to see it.
import type { FastifyPluginAsync } from "fastify";
import { withTenantTx } from "@fmcg/db";
import { formatOrderNumber } from "@fmcg/orders";
import { requireStaff } from "../auth/plugin";
import { can } from "../auth/permissions";

/** Shops with no order for this many days count as quiet. */
const QUIET_DAYS = 7;
const TALLY_WAIT = ["APPROVED", "EXPORTING", "EXPORT_UNCERTAIN", "EXPORT_FAILED"];

export const todayRoutes: FastifyPluginAsync = async (app) => {
  app.get("/v1/today", async (req) => {
    const s = requireStaff(req, "orders.view");
    return withTenantTx(s.tenantId, async (tx) => {
      const totals = (
        await tx.query<{ review_n: number; review_total: string; tally_n: number; today_n: number; today_total: string }>(
          `SELECT count(*) FILTER (WHERE o.status = 'READY_FOR_REVIEW')::int AS review_n,
                  coalesce(sum(v.total) FILTER (WHERE o.status = 'READY_FOR_REVIEW'), 0)::text AS review_total,
                  count(*) FILTER (WHERE o.status = ANY($1))::int AS tally_n,
                  count(*) FILTER (WHERE o.confirmed_at >= (date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata'))::int AS today_n,
                  coalesce(sum(v.total) FILTER (WHERE o.confirmed_at >= (date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata')
                                                  AND o.status NOT IN ('REJECTED','CANCELLED','EXPIRED')), 0)::text AS today_total
             FROM orders o
             JOIN order_versions v ON v.tenant_id = o.tenant_id AND v.order_id = o.id AND v.version = o.current_version`,
          [TALLY_WAIT],
        )
      ).rows[0]!;
      const oldest = (
        await tx.query(
          `SELECT o.id, o.order_number, o.retailer_name, o.created_at, v.total,
                  (SELECT count(*)::int FROM order_lines l WHERE l.order_version_id = v.id) AS line_count
             FROM orders o
             JOIN order_versions v ON v.tenant_id = o.tenant_id AND v.order_id = o.id AND v.version = o.current_version
            WHERE o.status = 'READY_FOR_REVIEW'
            ORDER BY o.created_at, o.id LIMIT 5`,
        )
      ).rows.map((o) => ({ ...o, order_number: formatOrderNumber(o.order_number) }));

      let chats: { count: number; items: Array<{ id: string; name: string; reason: string | null; at: string }> } | null = null;
      if (can(s.role, "conversations.view")) {
        const r = await tx.query(
          `SELECT c.id, COALESCE(rt.shop_name, ct.profile_name, ct.phone_e164) AS name, c.needs_attention AS reason, c.attention_at AS at,
                  count(*) OVER ()::int AS total
             FROM conversations c
             JOIN contacts ct ON ct.tenant_id = c.tenant_id AND ct.id = c.contact_id
             LEFT JOIN retailers rt ON rt.tenant_id = ct.tenant_id AND rt.phone_e164 = ct.phone_e164
            WHERE c.needs_attention IS NOT NULL
            ORDER BY c.attention_at NULLS LAST LIMIT 5`,
        );
        chats = { count: r.rows[0]?.total ?? 0, items: r.rows.map(({ total: _t, ...x }) => x) };
      }

      const quietRows = (
        await tx.query(
          `SELECT id, shop_name, last_order_at, count(*) OVER ()::int AS total FROM (
             SELECT r.id, r.shop_name,
                    (SELECT max(o.confirmed_at) FROM orders o WHERE o.tenant_id = r.tenant_id AND o.retailer_id = r.id) AS last_order_at
               FROM retailers r WHERE r.active) x
            WHERE last_order_at IS NOT NULL AND last_order_at < now() - make_interval(days => $1)
            ORDER BY last_order_at LIMIT 5`,
          [QUIET_DAYS],
        )
      ).rows;
      const never = (await tx.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM retailers r WHERE r.active AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.tenant_id = r.tenant_id AND o.retailer_id = r.id)`,
      )).rows[0]!.n;

      let words: number | null = null;
      if (can(s.role, "catalogue.view")) {
        words = (
          await tx.query<{ n: number }>(
            `SELECT (SELECT count(*) FROM sku_aliases a JOIN skus k ON k.tenant_id = a.tenant_id AND k.id = a.sku_id WHERE a.status = 'suggested' AND k.active)::int
                  + (SELECT count(*) FROM unmatched_phrases WHERE status = 'open')::int AS n`,
          )
        ).rows[0]!.n;
      }

      // Getting started: what a new dealer still has to set up, and shops whose details are incomplete.
      const setup = (
        await tx.query<{ products: number; shops: number; on_app: number; incomplete: number; orders: number; staff: number }>(
          `SELECT (SELECT count(*) FROM skus WHERE active)::int AS products,
                  (SELECT count(*) FROM retailers WHERE active)::int AS shops,
                  (SELECT count(*) FROM retailers WHERE active AND app_code_hash IS NOT NULL)::int AS on_app,
                  (SELECT count(*) FROM retailers WHERE active AND (contact_name IS NULL OR address_line IS NULL OR city IS NULL
                     OR pincode IS NULL OR gstin IS NULL OR pan IS NULL))::int AS incomplete,
                  (SELECT count(*) FROM orders)::int AS orders,
                  (SELECT count(*) FROM memberships WHERE active)::int AS staff`,
        )
      ).rows[0]!;

      return {
        setup,
        review: { count: totals.review_n, total: totals.review_total, oldest },
        waiting_for_tally: totals.tally_n,
        today: { count: totals.today_n, total: totals.today_total },
        chats,
        quiet: { days: QUIET_DAYS, count: quietRows[0]?.total ?? 0, never_ordered: never, items: quietRows.map(({ total: _t, ...x }) => x) },
        words_to_check: words,
      };
    });
  });
};
