// AI cost caps (guardrails, 5 Dec 2026). Every model call (a chat message read by the extractor, a
// voice recording turned into text) is counted per day for the shop, its dealer and the whole
// service. Over any limit the call is refused and the caller hands the chat to the dealer's staff.
// App admin gets a warning when a limit is nearly used, when one is reached, and when the OpenAI
// account reports it is out of credit.
import { withTx } from "@fmcg/db";
import type { AppConfig } from "@fmcg/config";

export type AiKind = "chat" | "voice";
export type AiScope = "all" | `t:${string}` | `r:${string}`;

export interface AiLimits {
  shop: number;
  dealer: number;
  all: number;
}
export const limitsFor = (c: AppConfig, kind: AiKind): AiLimits =>
  kind === "chat"
    ? { shop: c.AI_CHAT_PER_SHOP_DAY, dealer: c.AI_CHAT_PER_DEALER_DAY, all: c.AI_CHAT_ALL_DAY }
    : { shop: c.AI_VOICE_PER_SHOP_DAY, dealer: c.AI_VOICE_PER_DEALER_DAY, all: c.AI_VOICE_ALL_DAY };

/** Called when a warning is first raised for the day (App admin email). Never inside a transaction. */
export type AlertHook = (a: { kind: AlertKind; scope: string; usage_kind: AiKind | null; detail: string }) => Promise<void>;
export type AlertKind = "near_limit" | "limit_reached" | "credit_out";

/** Day in India, so limits reset at midnight IST. */
const DAY = `(now() AT TIME ZONE 'Asia/Kolkata')::date`;

export class AiLimitError extends Error {
  constructor(readonly scope: "shop" | "dealer" | "all") {
    super(`AI daily limit reached (${scope})`);
  }
}

export function aiGuard(config: AppConfig, onAlert?: AlertHook) {
  const alert = async (kind: AlertKind, scope: string, usage_kind: AiKind | null, detail: string) => {
    const inserted = await withTx(async (tx) =>
      (
        await tx.query(
          `INSERT INTO ai_alerts (day, kind, scope, usage_kind, detail) VALUES (${DAY}, $1, $2, $3, $4)
           ON CONFLICT (day, kind, scope, usage_kind) DO NOTHING RETURNING id`,
          [kind, scope, usage_kind, detail.slice(0, 500)],
        )
      ).rowCount,
    );
    if (inserted && onAlert) await onAlert({ kind, scope, usage_kind, detail }).catch(() => undefined);
  };

  return {
    /**
     * Counts one call for the shop, its dealer and the service, or refuses it (AiLimitError) when
     * any of them is at its daily limit. A refused call is counted as refused, not as used.
     */
    async take(kind: AiKind, tenantId: string, retailerId: string): Promise<void> {
      const lim = limitsFor(config, kind);
      const scopes: Array<[AiScope, number, "shop" | "dealer" | "all"]> = [
        [`r:${retailerId}`, lim.shop, "shop"],
        [`t:${tenantId}`, lim.dealer, "dealer"],
        ["all", lim.all, "all"],
      ];
      const used = await withTx(async (tx) => {
        const r = await tx.query<{ scope: string; calls: number }>(
          `SELECT scope, calls FROM ai_usage WHERE day = ${DAY} AND kind = $1 AND scope = ANY($2)`,
          [kind, scopes.map((s) => s[0])],
        );
        const now = new Map(r.rows.map((x) => [x.scope, x.calls]));
        const over = scopes.find(([s, max]) => (now.get(s) ?? 0) >= max);
        const col = over ? "refused" : "calls";
        for (const [s] of scopes)
          await tx.query(
            `INSERT INTO ai_usage (day, scope, kind, ${col}) VALUES (${DAY}, $1, $2, 1)
             ON CONFLICT (day, scope, kind) DO UPDATE SET ${col} = ai_usage.${col} + 1, updated_at = now()`,
            [s, kind],
          );
        return { now, over };
      });
      if (used.over) {
        const [s, max, who] = used.over;
        // A single shop at its limit is normal protection; dealers and the service are worth a warning.
        if (who !== "shop") await alert("limit_reached", s, kind, `${kind} limit of ${max} a day reached`);
        throw new AiLimitError(who);
      }
      for (const [s, max, who] of scopes) {
        if (who === "shop") continue;
        const after = (used.now.get(s) ?? 0) + 1;
        if (after * 100 >= max * config.AI_WARN_PERCENT && (after - 1) * 100 < max * config.AI_WARN_PERCENT)
          await alert("near_limit", s, kind, `${after} of ${max} ${kind} calls used today`);
      }
    },

    /** The provider refused for lack of credit or quota: warn App admin (once a day). */
    async providerFailed(err: unknown): Promise<boolean> {
      const m = err instanceof Error ? err.message : String(err);
      if (!/insufficient_quota|no credits|exceeded your current quota|billing/i.test(m)) return false;
      await alert("credit_out", "all", null, "OpenAI says the account has no credit left. Chats are going to staff until it is topped up.").catch(() => undefined);
      return true;
    },
  };
}
export type AiGuard = ReturnType<typeof aiGuard>;
