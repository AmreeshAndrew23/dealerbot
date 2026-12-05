// App admin → AI use (guardrails, 5 Dec 2026): today's assistant use against the daily limits, the
// busiest dealers, shops whose chat is paused for misuse, and warnings (a limit nearly or fully
// used, OpenAI out of credit). Limits are set with AI_* settings on the server.
import type { ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { dateFmt, t, tk } from "@fmcg/i18n";
import { api } from "./api";

interface Limits {
  shop: number;
  dealer: number;
  all: number;
}
interface AiAlert {
  id: string;
  day: string;
  kind: "near_limit" | "limit_reached" | "credit_out";
  scope: string;
  usage_kind: "chat" | "voice" | null;
  detail: string | null;
  created_at: string;
  seen_at: string | null;
  dealer_name: string | null;
}
interface AiUsage {
  limits: Record<"chat" | "voice", Limits> | null;
  today: Record<"chat" | "voice", { calls: number; refused: number }>;
  dealers: Array<{ id: string; name: string; chat: number; voice: number; refused: number }>;
  alerts: AiAlert[];
  paused_shops: number;
}

const KIND: Record<AiAlert["kind"], string> = {
  near_limit: tk("Limit nearly used"),
  limit_reached: tk("Limit reached"),
  credit_out: tk("OpenAI out of credit"),
};

export function useAiUsage() {
  return useQuery({ queryKey: ["ai-usage"], queryFn: () => api<AiUsage>("/ai-usage"), refetchInterval: 60_000 });
}

function Meter({ label, used, max, refused }: { label: string; used: number; max: number | undefined; refused: number }) {
  const pct = max ? Math.min(100, Math.round((used * 100) / max)) : 0;
  return (
    <div className={`ai-meter${pct >= 80 ? " warn" : ""}${pct >= 100 ? " full" : ""}`}>
      <div className="ai-meter-top">
        <strong>{label}</strong>
        <span>
          {used.toLocaleString("en-IN")}
          {max ? ` / ${max.toLocaleString("en-IN")}` : ""}
        </span>
      </div>
      <div className="ai-bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
        <span style={{ width: `${pct}%` }} />
      </div>
      {refused > 0 && <small>{t("{n} refused over the limit; those chats went to staff", { n: refused })}</small>}
    </div>
  );
}

export function AiUse({ title }: { title: ReactNode }) {
  const qc = useQueryClient();
  const q = useAiUsage();
  const seen = useMutation({
    mutationFn: (id: string) => api(`/ai-alerts/${id}/seen`, { method: "POST", body: {} }),
    onSettled: () => qc.invalidateQueries({ queryKey: ["ai-usage"] }),
  });
  const d = q.data;
  const when = dateFmt({ day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
  return (
    <div className="panel-body">
      {title}
      <p className="muted">{t("How much the assistant was used today (India time), against the daily limits. Over a limit, chats go to the dealer's staff instead of the assistant.")}</p>
      {q.isPending && <p className="note">{t("Loading…")}</p>}
      {d && (
        <>
          <div className="ai-meters">
            <Meter label={t("Chat messages read")} used={d.today.chat.calls} max={d.limits?.chat.all} refused={d.today.chat.refused} />
            <Meter label={t("Voice orders")} used={d.today.voice.calls} max={d.limits?.voice.all} refused={d.today.voice.refused} />
          </div>
          {d.limits && (
            <p className="muted small">
              {t("Limits a day: each shop {cs} chats and {vs} voice orders; each dealer {cd} chats and {vd} voice orders.", {
                cs: d.limits.chat.shop,
                vs: d.limits.voice.shop,
                cd: d.limits.chat.dealer,
                vd: d.limits.voice.dealer,
              })}
            </p>
          )}
          {d.paused_shops > 0 && <p className="note">{t("{n} shop(s) have their chat paused for abusive or trick messages. Their dealer can turn it back on.", { n: d.paused_shops })}</p>}

          <h3 className="ai-h">{t("Warnings")}</h3>
          {d.alerts.length === 0 && <p className="note">{t("No warnings in the last 30 days.")}</p>}
          <ul className="lead-list">
            {d.alerts.map((a) => (
              <li key={a.id} className={`lead ${a.seen_at ? "closed" : "new"}`}>
                <div className="lead-top">
                  <span className={`kind ${a.kind === "near_limit" ? "shop" : "dealer"}`}>{t(KIND[a.kind])}</span>
                  <strong>{a.scope === "all" ? t("Whole service") : (a.dealer_name ?? a.scope)}</strong>
                  <span className="muted small">{when.format(new Date(a.created_at))}</span>
                </div>
                {a.detail && <p className="lead-msg">{a.detail}</p>}
                {!a.seen_at && (
                  <div className="actions">
                    <button className="btn small" onClick={() => seen.mutate(a.id)} disabled={seen.isPending}>
                      {t("Mark seen")}</button>
                  </div>
                )}
              </li>
            ))}
          </ul>

          <h3 className="ai-h">{t("Busiest dealers today")}</h3>
          {d.dealers.length === 0 ? (
            <p className="note">{t("No assistant use yet today.")}</p>
          ) : (
            <table className="ai-table">
              <thead>
                <tr>
                  <th>{t("Dealer")}</th>
                  <th>{t("Chats")}</th>
                  <th>{t("Voice")}</th>
                  <th>{t("Refused")}</th>
                </tr>
              </thead>
              <tbody>
                {d.dealers.map((x) => (
                  <tr key={x.id}>
                    <td>{x.name}</td>
                    <td>{x.chat}</td>
                    <td>{x.voice}</td>
                    <td>{x.refused}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </div>
  );
}
