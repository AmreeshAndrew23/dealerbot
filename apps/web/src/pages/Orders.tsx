// The live order desk (1 Dec 2026, "Bill Book + Shelf"): shelf-tag numbers on top, then three
// columns — the queue of order slips with waiting timers, the open order as a ruled order sheet,
// and the live activity feed with who is online. Keys: A accept, R reject, J/K next/previous,
// P print, ? help. Decisions still go through approve / reject / cancel with If-Match and
// Idempotency-Key; order steps end at "Accepted" (nothing about dispatch or delivery).
import { useEffect, useMemo, useRef, useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, ApiError, type OrderDetail, type OrderStatus, type OrderSummary } from "../api";
import { useCan, useMe } from "../auth";
import { fmtFull, fmtPhone, fmtRelativeDay, fmtTime } from "../format";
import { Icon } from "../icons";
import { useWide } from "../hooks";
import { faceColour, firstInitial, fmtWait, useLive, useNow, usePresence, waitTone, type ActivityEvent, type OrderStats } from "../live";
import { t, tk, tn, locale } from "@fmcg/i18n";

const STATUS: Record<OrderStatus, { label: string; tone: string }> = {
  READY_FOR_REVIEW: { label: tk("To check"), tone: "human" },
  APPROVED: { label: tk("Accepted · waiting for Tally"), tone: "ok" },
  EXPORTING: { label: tk("Sending to Tally"), tone: "bot" },
  EXPORTED: { label: tk("In Tally"), tone: "ok" },
  EXPORT_UNCERTAIN: { label: tk("Checking Tally"), tone: "human" },
  EXPORT_FAILED: { label: tk("Tally rejected"), tone: "bad" },
  REJECTED: { label: tk("Rejected"), tone: "bad" },
  CANCELLED: { label: tk("Cancelled"), tone: "neutral" },
  EXPIRED: { label: tk("Expired"), tone: "neutral" },
};
const ACCEPTED: OrderStatus[] = ["APPROVED", "EXPORTING", "EXPORT_UNCERTAIN", "EXPORT_FAILED", "EXPORTED"];

const TABS = [
  { key: "review", label: tk("To check"), statuses: ["READY_FOR_REVIEW"] },
  { key: "approved", label: tk("Accepted"), statuses: ACCEPTED as string[] },
  { key: "closed", label: tk("Closed"), statuses: ["REJECTED", "CANCELLED", "EXPIRED"] },
  { key: "all", label: tk("All"), statuses: [] as string[] },
] as const;
type TabKey = (typeof TABS)[number]["key"];

const UNIT: Record<string, string> = { CASE: tk("case"), BOX: tk("box"), PCS: tk("pcs"), BUNDLE: tk("bundle"), DOZEN: tk("dozen") };
const unit = (u: string) => (UNIT[u] ? t(UNIT[u]) : u.toLowerCase());
const num = (s: string) => String(Number(s));
export const rupees = (v: string) => "₹" + Number(v).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const rupeesRound = (v: string) => "₹" + Math.round(Number(v)).toLocaleString("en-IN");
/** "ORD-001042" → "1042": the big number on a slip; the full number stays in small type. */
const shortNo = (n: string) => String(Number(n.replace(/\D/g, "")) || n);
const CHANNEL: Record<string, string> = { app: tk("app"), whatsapp: "WhatsApp", whatsapp_test: tk("WhatsApp test"), terminal: tk("test") };
const since = (o: { confirmed_at: string | null; created_at: string }) => Date.parse(o.confirmed_at ?? o.created_at);

const ACTION_TEXT: Record<string, string> = {
  "order.confirmed_by_retailer": tk("Shop sent the order"),
  "order.changed_by_retailer": tk("Shop changed the order (new version)"),
  "order.approved": tk("Accepted"),
  "order.rejected": tk("Rejected"),
  "order.cancelled": tk("Cancelled"),
};

export function StatusBadge({ s }: { s: OrderStatus }) {
  const st = STATUS[s] ?? { label: s, tone: "neutral" };
  return <span className={`badge ${st.tone}`}>{t(st.label)}</span>;
}

/** True while the person types in a field: keyboard shortcuts stay out of the way. */
const typing = (e: KeyboardEvent) => {
  const tv = e.target as HTMLElement | null;
  return !!tv && (tv.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(tv.tagName));
};

export function OrdersPage() {
  const { id } = useParams();
  const me = useMe();
  const nav = useNavigate();
  const wide = useWide();
  const now = useNow(1000);
  const [tab, setTab] = useState<TabKey>("review");
  const [help, setHelp] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  // Search: shop name or order number, sent to the server after a short pause in typing.
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  useEffect(() => {
    const tv = window.setTimeout(() => setQ(search.trim()), 250);
    return () => window.clearTimeout(tv);
  }, [search]);
  const searchBox = useRef<HTMLInputElement>(null);
  // Shop groups the person folded away (by shop key), outside "To check".
  const [folded, setFolded] = useState<Set<string>>(() => new Set());
  const statuses = TABS.find((tv) => tv.key === tab)!.statuses;
  const params = new URLSearchParams({ limit: "100" });
  if (statuses.length) params.set("status", statuses.join(","));
  if (q) params.set("q", q);
  const list = useQuery({
    queryKey: ["orders", tab, q],
    queryFn: () => api<{ orders: OrderSummary[]; counts: Record<string, number>; next_cursor: string | null }>(`/v1/orders?${params}`),
    refetchInterval: 30_000,
    placeholderData: keepPreviousData,
  });
  const stats = useQuery({ queryKey: ["orders-stats"], queryFn: () => api<OrderStats>("/v1/orders/stats"), refetchInterval: 60_000 });
  const presence = usePresence();
  const counts = list.data?.counts ?? {};
  const countOf = (tv: (typeof TABS)[number]) => (tv.statuses.length ? tv.statuses.reduce((n, s) => n + (counts[s] ?? 0), 0) : Object.values(counts).reduce((a, b) => a + b, 0));
  // To check: one queue, the order waiting longest first. Other lists: grouped by shop, the shop
  // with the newest order first, newest order first inside each shop.
  const grouped = tab !== "review";
  const groups = useMemo(() => {
    const rows = [...(list.data?.orders ?? [])];
    if (!grouped) return [{ key: "", name: "", area: null as string | null, orders: rows.sort((a, b) => since(a) - since(b)) }];
    const by = new Map<string, { key: string; name: string; area: string | null; orders: OrderSummary[] }>();
    for (const o of rows) {
      const key = o.retailer_name.trim().toLowerCase();
      const g = by.get(key) ?? { key, name: o.retailer_name, area: o.shop_area ?? o.shop_city, orders: [] };
      g.orders.push(o);
      by.set(key, g);
    }
    return [...by.values()];
  }, [list.data, grouped]);
  // The order J / K walk through: what is on screen, top to bottom (folded shops skipped).
  const orders = useMemo(() => groups.flatMap((g) => (grouped && folded.has(g.key) && !q ? [] : g.orders)), [groups, grouped, folded, q]);
  const toggle = (key: string) =>
    setFolded((f) => {
      const n = new Set(f);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      return n;
    });

  useEffect(() => {
    if (!toast) return;
    const tv = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(tv);
  }, [toast]);
  // On a computer the first order opens by itself.
  const first = orders[0]?.id;
  useEffect(() => {
    if (wide && !id && first) nav(`/orders/${first}`, { replace: true });
  }, [wide, id, first, nav]);
  const at = orders.findIndex((o) => o.id === id);
  const after = at >= 0 ? (orders[at + 1] ?? orders[at - 1])?.id : undefined;

  // J / K move through the queue, ? opens the key list, Esc closes it.
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || typing(e)) return;
      if (e.key === "?") {
        e.preventDefault();
        setHelp((h) => !h);
        return;
      }
      if (e.key === "Escape") return setHelp(false);
      if (e.key === "/") {
        e.preventDefault();
        searchBox.current?.focus();
        return;
      }
      if (!wide) return;
      const k = e.key.toLowerCase();
      if (k !== "j" && k !== "k") return;
      const to = orders[Math.max(0, Math.min(orders.length - 1, (at < 0 ? -1 : at) + (k === "j" ? 1 : -1)))];
      if (to) {
        e.preventDefault();
        nav(`/orders/${to.id}`, { replace: true });
      }
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [wide, orders, at, nav]);

  const viewers = (orderId: string) => (presence.data?.staff ?? []).filter((p) => p.state === "online" && p.order_id === orderId && p.id !== me.user.id);

  /** One order slip. Inside a shop group the shop name is in the group header, so the slip shows when and the status. */
  const renderSlip = (o: OrderSummary, inGroup: boolean) => {
    const waiting = o.status === "READY_FOR_REVIEW";
    const at = o.confirmed_at ?? o.created_at;
    const ms = now - since(o);
    const tone = waiting ? waitTone(ms) : "";
    const v = viewers(o.id);
    const status = waiting ? null : ACCEPTED.includes(o.status) ? <span className="mini-stamp">{t("Accepted")}</span> : <StatusBadge s={o.status} />;
    return (
      <Link key={o.id} to={`/orders/${o.id}`} className={`slip${inGroup ? " in-group" : ""}${o.id === id ? " active" : ""}${waiting ? "" : " done"}`}>
        <span className="slip-no">{shortNo(o.order_number)}</span>
        <span className="slip-shop" title={inGroup ? fmtFull(at) : undefined}>
          {inGroup ? `${fmtRelativeDay(at)}${fmtRelativeDay(at) === fmtTime(at) ? "" : `, ${fmtTime(at)}`}` : o.retailer_name}
        </span>
        {waiting ? (
          <span className={`slip-time ${tone}`} title={t("Waiting since {at}", { at: fmtFull(at) })}>
            {fmtWait(ms)}
          </span>
        ) : inGroup ? (
          <span className="slip-status">{status}</span>
        ) : (
          <span className="slip-time" title={fmtFull(at)}>
            {fmtRelativeDay(at)}
          </span>
        )}
        <span className="slip-meta">
          {[inGroup ? null : (o.shop_area ?? o.shop_city), CHANNEL[o.channel] ? t(CHANNEL[o.channel]!) : o.channel, o.line_count === 1 ? t("1 item") : t("{n} items", { n: o.line_count })].filter(Boolean).join(" · ")}
        </span>
        <span className="slip-total">{rupeesRound(o.total)}</span>
        {!waiting && !inGroup && <span className="slip-foot">{status}</span>}
        {waiting && (
          <span className={`slip-bar ${tone}`}>
            <i style={{ width: `${Math.min(100, (ms / (20 * 60_000)) * 100)}%` }} />
          </span>
        )}
        {v.length > 0 && (
          <span className="slip-who" title={t("{x} looking at this", { x: v.map((p) => p.display_name).join(", ") })}>
            {v.map((p) => (
              <span key={p.id} className="face sm" style={{ background: faceColour(p.id) }}>
                {firstInitial(p.display_name)}
              </span>
            ))}
          </span>
        )}
      </Link>
    );
  };
  const s = stats.data;
  const oldestMs = s?.oldest_waiting_since ? now - Date.parse(s.oldest_waiting_since) : 0;
  const avgMin = s?.avg_accept_seconds_today != null ? Math.max(1, Math.round(s.avg_accept_seconds_today / 60)) : null;
  const avgWeek = s?.avg_accept_seconds_last_7_days != null ? Math.max(1, Math.round(s.avg_accept_seconds_last_7_days / 60)) : null;

  return (
    <div className={`desk${id ? " has-selection" : ""}`}>
      <div className="desk-top">
        <div className="desk-head">
          <div>
            <h1 className="page-title">{t("Orders")}</h1>
            <p>
              {me.tenant?.name} · {new Date(now).toLocaleDateString(locale(), { weekday: "long", day: "numeric", month: "short", timeZone: "Asia/Kolkata" })}
            </p>
          </div>
          <span className="sp" />
          <button className="btn small" onClick={() => setHelp(true)} title={t("Keyboard shortcuts")}>
            <kbd>?</kbd> {" "}{t("Shortcuts")}</button>
        </div>
        <div className="talkers">
          <div className="talker hot">
            <span className="talker-l">{t("To check now")}</span>
            <span className="talker-n">{s?.to_check ?? "–"}</span>
            <span className="talker-s">{s ? (s.to_check === 0 ? t("All clear") : t("{new_last_10_min} new in the last 10 min", { new_last_10_min: s.new_last_10_min })) : " "}</span>
          </div>
          {s?.oldest_order ? (
            <Link to={`/orders/${s.oldest_order.id}`} className={`talker${waitTone(oldestMs) === "late" ? " late very" : waitTone(oldestMs) === "mid" ? " late" : ""}`}>
              <span className="talker-l">{t("Oldest waiting")}</span>
              <span className="talker-n mono">{fmtWait(oldestMs)}</span>
              <span className="talker-s">
                {shortNo(s.oldest_order.order_number)} · {s.oldest_order.retailer_name}
              </span>
            </Link>
          ) : (
            <div className="talker">
              <span className="talker-l">{t("Oldest waiting")}</span>
              <span className="talker-n">–</span>
              <span className="talker-s">{t("Nothing waiting")}</span>
            </div>
          )}
          <div className="talker minor">
            <span className="talker-l">{t("Avg time to accept")}</span>
            <span className="talker-n">{avgMin != null ? `${avgMin} min` : "–"}</span>
            <span className={`talker-s${avgMin != null && avgWeek != null && avgMin <= avgWeek ? " good" : ""}`}>
              {avgMin == null ? t("None accepted yet today") : avgWeek == null ? t("Today") : avgMin <= avgWeek ? t("Faster than last week ({avgWeek} min)", { avgWeek: avgWeek }) : t("Last week {avgWeek} min", { avgWeek: avgWeek })}
            </span>
          </div>
          <div className="talker">
            <span className="talker-l">{t("Accepted today")}</span>
            <span className="talker-n">{s?.accepted_today ?? "–"}</span>
            <span className="talker-s">{s ? t("{shops_ordered_today} of {shops_active} shops ordered", { shops_ordered_today: s.shops_ordered_today, shops_active: s.shops_active }) : " "}</span>
          </div>
          <div className="talker minor">
            <span className="talker-l">{t("Value today")}</span>
            <span className="talker-n">{s ? rupeesRound(s.value_today) : "–"}</span>
            <span className="talker-s">{t("Orders sent today")}</span>
          </div>
        </div>
      </div>

      <div className="desk-cols">
        {/* ---- queue ---- */}
        <div className="desk-col list">
          <div className="pane-h">
            <h2>{t("Queue")}</h2>
            <span className="sp" />
            <span className="hint">
              <kbd>J</kbd> <kbd>K</kbd> {" "}{t("move")}</span>
          </div>
          <label className="search queue-search">
            <Icon name="search" size={16} />
            <span className="sr-only">{t("Search orders")}</span>
            <input
              ref={searchBox}
              className="input"
              type="search"
              placeholder={t("Search shop or order no.   /")}
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                // Looking for a shop means every order of theirs, not only the ones waiting.
                if (e.target.value.trim() && tab === "review") setTab("all");
              }}
              onKeyDown={(e) => e.key === "Escape" && (setSearch(""), e.currentTarget.blur())}
            />
          </label>
          <div className="tabs" role="tablist" aria-label={t("Order queue")}>
            {TABS.map((tv) => (
              <button key={tv.key} role="tab" aria-selected={tab === tv.key} onClick={() => setTab(tv.key)} title={tv.key === "closed" ? t("Rejected, cancelled or expired") : undefined}>
                {t(tv.label)}
                {tv.key !== "all" && <span className="count">· {countOf(tv)}</span>}
              </button>
            ))}
          </div>
          <div className="queue">
            {list.isPending && <div className="empty">{t("Loading…")}</div>}
            {list.error && <div className="empty">{t("Could not load orders.")}</div>}
            {list.data && list.data.orders.length === 0 && (
              <div className="empty">
                {q ? t("No orders match “{q}”.", { q: q }) : tab === "review" ? t("Nothing to check. New orders appear here the moment a shop sends one.") : t("No orders here.")}
              </div>
            )}
            {grouped
              ? groups.map((g) => {
                  const open = !folded.has(g.key) || !!q;
                  const waitingN = g.orders.filter((o) => o.status === "READY_FOR_REVIEW").length;
                  const value = g.orders.reduce((n, o) => n + Number(o.total), 0);
                  return (
                    <section key={g.key} className={`shop-group${open ? " open" : ""}`}>
                      <button type="button" className="shop-group-head" aria-expanded={open} onClick={() => toggle(g.key)}>
                        <span className="shop-group-chev" aria-hidden="true">
                          <Icon name="chevron" size={14} />
                        </span>
                        <span className="shop-group-name">
                          {g.name}
                          {g.area && <small>{g.area}</small>}
                        </span>
                        {waitingN > 0 && <span className="badge human">{t("{waitingN} to check", { waitingN: waitingN })}</span>}
                        <span className="shop-group-sum">
                          {g.orders.length} {" "}{t("order")}{g.orders.length === 1 ? "" : "s"}
                          <b>{rupeesRound(String(value))}</b>
                        </span>
                      </button>
                      {open && <div className="shop-group-list">{g.orders.map((o) => renderSlip(o, true))}</div>}
                    </section>
                  );
                })
              : groups[0]!.orders.map((o) => renderSlip(o, false))}
          </div>
        </div>

        {/* ---- order sheet ---- */}
        <div className="desk-col sheet-col">
          <div className="pane-h">
            <h2>{t("Order sheet")}</h2>
            <span className="sp" />
            {at >= 0 && tab === "review" && (
              <span className="hint">
                {t("{x} of {length} to check", { x: at + 1, length: orders.length })}</span>
            )}
          </div>
          <div className="sheet-wrap" style={{ position: "relative" }}>
            {toast && (
              <div className="toast" role="status">
                {toast}
              </div>
            )}
            {id ? (
              <OrderSheet
                key={id}
                id={id}
                keys={wide && !help}
                now={now}
                viewers={viewers(id).map((p) => ({ id: p.id, name: p.display_name }))}
                onDecided={(msg) => {
                  setToast(msg);
                  void list.refetch();
                  nav(after ? `/orders/${after}` : "/orders", { replace: true });
                }}
              />
            ) : (
              <div className="detail-empty">
                <span className="detail-empty-icon" aria-hidden="true">
                  <Icon name="orders" size={26} />
                </span>
                {list.data && orders.length === 0 ? (
                  <>
                    <strong>{t("No orders in this list")}</strong>
                    <p>{t("Orders that shops send arrive under To check. You accept each one before it goes further.")}</p>
                  </>
                ) : (
                  <>
                    <strong>{t("Pick an order")}</strong>
                    <p>{t("Choose a slip on the left to see its lines, check the prices and accept it.")}</p>
                  </>
                )}
              </div>
            )}
          </div>
        </div>

        {/* ---- activity + staff online ---- */}
        <div className="desk-col side">
          <ActivityFeed />
        </div>
      </div>

      {help && <KeyHelp onClose={() => setHelp(false)} />}
    </div>
  );
}

// ---- one order as a ruled sheet -------------------------------------------------------------------

type Pending = { kind: "reject" | "cancel" } | null;

const REASONS = {
  reject: [tk("Out of stock"), tk("Not our area"), tk("Price has changed, please order again"), tk("Duplicate order")],
  cancel: [tk("Cancelled as you asked"), tk("Out of stock"), tk("Entered by mistake")],
};

function OrderSheet({ id, keys, now, viewers, onDecided }: { id: string; keys: boolean; now: number; viewers: Array<{ id: string; name: string }>; onDecided: (message: string) => void }) {
  const qc = useQueryClient();
  const nav = useNavigate();
  const canDecide = useCan("orders.approve");
  const q = useQuery({ queryKey: ["order", id], queryFn: () => api<OrderDetail>(`/v1/orders/${id}`), refetchInterval: 30_000 });
  const o = q.data;
  const [acked, setAcked] = useState<string[]>([]);
  const [pending, setPending] = useState<Pending>(null);
  const [reason, setReason] = useState("");
  const shortcuts = useRef<{ approve: (() => void) | null; reject: (() => void) | null } | null>(null);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || typing(e)) return;
      const k = e.key.toLowerCase();
      if (k === "p" && shortcuts.current) {
        e.preventDefault();
        window.print();
        return;
      }
      const run = !shortcuts.current ? null : k === "a" ? shortcuts.current.approve : k === "r" ? shortcuts.current.reject : null;
      if (run) {
        e.preventDefault();
        run();
      }
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);
  // One Idempotency-Key per decision attempt: a retry after a network error reuses it.
  const key = useRef<string | null>(null);
  const keyFor = () => (key.current ??= crypto.randomUUID());

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["order", id] });
    void qc.invalidateQueries({ queryKey: ["orders"] });
    void qc.invalidateQueries({ queryKey: ["orders-stats"] });
  };
  const onError = (e: Error) => {
    if (e instanceof ApiError && e.code === "ORDER_VERSION_CONFLICT") {
      key.current = null;
      refresh();
    }
  };
  const approve = useMutation({
    mutationFn: () =>
      api<{ export_reference: string }>(`/v1/orders/${id}/approve`, {
        method: "POST",
        headers: { "Idempotency-Key": keyFor(), "If-Match": String(o!.lock_version) },
        body: { version: o!.current_version, summary_hash: o!.summary_hash, acknowledged_warnings: acked },
      }),
    onSuccess: (r) => {
      key.current = null;
      refresh();
      onDecided(t("{order_number} accepted. Queued for Tally as {export_reference}.", { order_number: o!.order_number, export_reference: r.export_reference }));
    },
    onError,
  });
  const decide = useMutation({
    mutationFn: (kind: "reject" | "cancel") =>
      api(`/v1/orders/${id}/${kind}`, { method: "POST", headers: { "Idempotency-Key": keyFor(), "If-Match": String(o!.lock_version) }, body: { reason } }),
    onSuccess: (_r, kind) => {
      key.current = null;
      setPending(null);
      setReason("");
      refresh();
      onDecided(`${o!.order_number} ${kind === "reject" ? "rejected" : "cancelled"}.`);
    },
    onError,
  });

  if (q.isPending) return <div className="empty">{t("Loading…")}</div>;
  if (q.error || !o) return <div className="empty">{t("Could not load this order.")}</div>;

  const blockers = o.checks.filter((c) => c.severity === "blocker");
  const warnings = o.checks.filter((c) => c.severity === "warning");
  const infos = o.checks.filter((c) => c.severity === "info");
  const canApprove = canDecide && o.allowed.includes("approve");
  const ready = blockers.length === 0 && warnings.every((w) => acked.includes(w.code));
  const err = approve.error ?? decide.error;
  shortcuts.current = keys && !pending ? { approve: canApprove && ready && !approve.isPending ? () => approve.mutate() : null, reject: canDecide && o.allowed.includes("reject") ? () => setPending({ kind: "reject" }) : null } : null;
  const pieces = o.lines.reduce((n, l) => n + Number(l.base_quantity), 0);
  const waiting = o.status === "READY_FOR_REVIEW";
  const ms = now - since(o);
  const tone = waitTone(ms);
  const accepted = ACCEPTED.includes(o.status);
  const changed = o.history.filter((h) => h.action === "order.changed_by_retailer").pop();

  return (
    <article className="sheet" aria-label={`Order ${o.order_number}`}>
      {accepted && (
        <span className="sheet-stamp">
          {t("Accepted")}<small>
            {(o.review.reviewed_by_name ?? "staff").toUpperCase()}
            {o.review.reviewed_at ? ` · ${fmtTime(o.review.reviewed_at)}` : ""}
          </small>
        </span>
      )}
      {(o.status === "REJECTED" || o.status === "CANCELLED") && <span className="sheet-stamp bad">{o.status === "REJECTED" ? t("Rejected") : t("Cancelled")}</span>}

      <div className="sheet-top">
        <button className="btn small back" onClick={() => nav("/orders")} aria-label={t("Back to orders")}>
          <Icon name="back" size={18} />
        </button>
        <div className="sheet-no">
          <small>{o.order_number}</small>
          {shortNo(o.order_number)}
        </div>
        <div className="sheet-shop">
          <h3>{o.retailer_name}</h3>
          <p>
            {[o.shop_area, o.shop_city].filter(Boolean).join(", ")}
            {o.contact_phone ? `${o.shop_area || o.shop_city ? " · " : ""}${fmtPhone(o.contact_phone)}` : ""}
          </p>
          <p>
            {o.confirmed_at
              ? t("Sent from the {channel} at {time}, {day} · version {version}", {
                  channel: CHANNEL[o.channel] ? t(CHANNEL[o.channel]!) : o.channel,
                  time: fmtTime(o.confirmed_at),
                  day: fmtRelativeDay(o.confirmed_at) === fmtTime(o.confirmed_at) ? t("today") : fmtRelativeDay(o.confirmed_at),
                  version: o.current_version,
                })
              : t("Sent from the {channel} · version {version}", { channel: CHANNEL[o.channel] ? t(CHANNEL[o.channel]!) : o.channel, version: o.current_version })}
          </p>
        </div>
        {waiting && (
          <div className={`timer ${tone}`} title={t("Waiting since {x}", { x: fmtFull(o.confirmed_at ?? o.created_at) })}>
            <strong>{fmtWait(ms)}</strong>
            <small>{t("Waiting")}</small>
          </div>
        )}
        {!waiting && !accepted && o.status !== "REJECTED" && o.status !== "CANCELLED" && <StatusBadge s={o.status} />}
      </div>

      {viewers.length > 0 && (
        <div className="viewing">
          {viewers.map((v) => (
            <span key={v.id} className="face sm" style={{ background: faceColour(v.id) }}>
              {firstInitial(v.name)}
            </span>
          ))}
          {viewers.map((v) => v.name).join(" and ")} {viewers.length === 1 ? "is" : "are"} {" "}{t("also looking at this order")}</div>
      )}

      {o.status === "APPROVED" && o.export_job && (
        <div className="banner info" style={{ marginTop: 12 }}>
          <div>
            {t("Waiting for Tally as")}{" "}<code>{o.export_job.external_reference}</code>{t(". It is created in Tally once the connector is installed.")}</div>
        </div>
      )}
      {(o.status === "REJECTED" || o.status === "CANCELLED") && (
        <div className="banner bad" style={{ marginTop: 12 }}>
          <div>
            <strong>{o.status === "REJECTED" ? t("Rejected") : t("Cancelled")}</strong> {" "}{t("by")}{" "}{o.review.reviewed_by_name ?? "staff"}
            {o.review.reviewed_at ? ` on ${fmtFull(o.review.reviewed_at)}` : ""}{t(". Reason:")}{" "}{o.review.status_reason}
          </div>
        </div>
      )}

      {waiting && (blockers.length > 0 || warnings.length > 0 || infos.length > 0) && (
        <div className="checks">
          {blockers.map((c, i) => (
            <p key={`b${i}`} className="check bad">
              ✕ {c.line_no ? <strong>{t("Line {line_no}:", { line_no: c.line_no })}{" "}</strong> : null}
              {c.message}
            </p>
          ))}
          {warnings.map((c) => (
            <label key={c.code} className="check warn">
              <input type="checkbox" checked={acked.includes(c.code)} disabled={!canApprove} onChange={(e) => setAcked(e.target.checked ? [...acked, c.code] : acked.filter((x) => x !== c.code))} />
              <span>
                {c.message} <span className="cell-sub">{t("(tick to confirm you checked)")}</span>
              </span>
            </label>
          ))}
          {infos.map((c) => (
            <p key={c.code} className="check info">
              ℹ {c.message}
            </p>
          ))}
          {blockers.some((b) => b.code === "PRICE_CHANGED") && (
            <p className="hint">{t("A price changed after the shop sent the order, so they must agree to the new total. Reject with \"Price has changed\" and ask them to order again.")}</p>
          )}
        </div>
      )}

      <table className="lines">
        <colgroup>
          <col />
          <col style={{ width: "19%" }} />
          <col className="hide-phone" style={{ width: "17%" }} />
          <col style={{ width: "19%" }} />
        </colgroup>
        <thead>
          <tr>
            <th>{t("Item")}</th>
            <th className="r">{t("Qty")}</th>
            <th className="r hide-phone">{t("Rate")}</th>
            <th className="r">{t("Amount")}</th>
          </tr>
        </thead>
        <tbody>
          {o.lines.map((l) => (
            <tr key={l.line_no} className={blockers.some((b) => b.line_no === l.line_no) ? "flag" : undefined}>
              <td>
                <div className="name">{l.name}</div>
                <div className="sku">{l.sku_code}</div>
              </td>
              <td className="r">
                {num(l.quantity)} {unit(l.unit)}
                {l.unit !== l.base_unit && (
                  <div className="base">
                    {num(l.base_quantity)} {unit(l.base_unit)}
                  </div>
                )}
              </td>
              <td className="r hide-phone">
                {Number(l.unit_price).toFixed(2)}
                <div className="base">/{unit(l.base_unit)}</div>
              </td>
              <td className="r">{Number(l.amount).toLocaleString("en-IN", { minimumFractionDigits: 2 })}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="totals">
        <span>
          {o.lines.length} {" "}{t("item")}{o.lines.length === 1 ? "" : "s"} · {pieces} {" "}{t("pieces")}</span>
        <b>{rupees(o.total)}</b>
      </div>

      {changed && waiting && <p className="sheet-note">{t("✎ The shop changed this order at {at}; this is the new version.", { at: fmtTime(changed.at) })}</p>}
      {o.confirmation?.evidence && (
        <p className="sheet-note">
          {t("The shop confirmed with “{evidence}” on {confirmed_at}.", { evidence: o.confirmation.evidence, confirmed_at: fmtFull(o.confirmation.confirmed_at) })}</p>
      )}

      {err && <p className="error-text">{err instanceof ApiError ? errorText(err) : t("Could not save. Try again.")}</p>}
      {canDecide && pending ? (
        <div className="decide">
          <div className="chips">
            {REASONS[pending.kind].map((r) => (
              <button key={r} type="button" className={`chip${reason === t(r) ? " on" : ""}`} onClick={() => setReason(t(r))}>
                {t(r)}
              </button>
            ))}
          </div>
          <textarea className="textarea" rows={2} placeholder={pending.kind === "reject" ? t("Reason to reject (the shop sees this)") : t("Reason to cancel (the shop sees this)")} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
          <span className="hint">{t("The shop is told this order was")}{" "}{pending.kind === "reject" ? "not accepted" : "cancelled"} {" "}{t("and sees this reason, so write it for them.")}</span>
          <div className="row-actions">
            <button className="btn" onClick={() => setPending(null)}>
              {t("Back")}</button>
            <button className="btn danger" disabled={reason.trim().length < 3 || decide.isPending} onClick={() => decide.mutate(pending.kind)}>
              {pending.kind === "reject" ? t("Reject order") : t("Cancel order")}
            </button>
          </div>
        </div>
      ) : (
        <div className="sheet-actions">
          {canApprove && (
            <button className="btn primary" disabled={!ready || approve.isPending} onClick={() => approve.mutate()} title={ready ? "" : t("Tick or resolve the checks above first")}>
              <Icon name="check" size={17} />
              {approve.isPending ? t("Accepting…") : t("Accept order")}
              {keys && <kbd>A</kbd>}
            </button>
          )}
          {canDecide && o.allowed.includes("reject") && (
            <button className="btn" onClick={() => setPending({ kind: "reject" })}>
              {t("Reject")}{keys && <kbd>R</kbd>}
            </button>
          )}
          {canDecide && o.allowed.includes("cancel") && o.status === "APPROVED" && (
            <button className="btn danger" onClick={() => setPending({ kind: "cancel" })}>
              {t("Cancel order")}</button>
          )}
          {o.conversation_id && (
            <Link className="btn" to={`/conversations/${o.conversation_id}`}>
              <Icon name="chat" size={16} />
              {t("Chat")}</Link>
          )}
          <span className="sp" />
          <button className="btn" onClick={() => window.print()}>
            {t("Print slip")}</button>
        </div>
      )}
      {keys && (
        <div className="keys" aria-hidden="true">
          {canApprove && (
            <span>
              <kbd>A</kbd> {" "}{t("accept")}</span>
          )}
          {canDecide && (
            <span>
              <kbd>R</kbd> {" "}{t("reject")}</span>
          )}
          <span>
            <kbd>J</kbd>/<kbd>K</kbd> {" "}{t("next / previous")}</span>
          <span>
            <kbd>P</kbd> {" "}{t("print")}</span>
          <span>
            <kbd>?</kbd> {" "}{t("all shortcuts")}</span>
        </div>
      )}

      <details className="history">
        <summary className="hint" style={{ cursor: "pointer" }}>
          {t("History ({length})", { length: o.history.length })}</summary>
        <ol className="timeline" style={{ marginTop: 8 }}>
          {o.history.map((h, i) => (
            <li key={i}>
              <span className="when">{fmtFull(h.at)}</span>
              <span>
                <strong>{ACTION_TEXT[h.action] ? t(ACTION_TEXT[h.action]) : h.action}</strong>
                {h.by ? ` · ${h.by}` : ""}
                {typeof h.details.reason === "string" ? ` · “${h.details.reason}”` : ""}
                {typeof h.details.export_reference === "string" ? ` · ${h.details.export_reference}` : ""}
              </span>
            </li>
          ))}
        </ol>
      </details>
    </article>
  );
}

function errorText(e: ApiError): string {
  if (e.code === "ORDER_VERSION_CONFLICT") return t("Someone else changed this order. It has been reloaded; check it and try again.");
  if (e.code === "VALIDATION_FAILED") return t("This order can't be accepted: ") + ((e.details.blockers as Array<{ message: string }>) ?? []).map((b) => b.message).join(" ");
  return e.message;
}

// ---- activity feed and who is online --------------------------------------------------------------

function ActivityFeed() {
  const me = useMe();
  const { connected } = useLive();
  const presence = usePresence();
  const feed = useQuery({ queryKey: ["activity"], queryFn: () => api<{ events: ActivityEvent[] }>("/v1/activity?limit=40"), refetchInterval: 60_000 });
  const now = useNow(30_000);
  const people = (presence.data?.staff ?? []).filter((p) => p.state !== "offline");
  return (
    <div className="feed">
      <div className="pane-h">
        <h2>{t("Activity")}</h2>
        <span className="sp" />
        <span className={`live${connected ? "" : " off"}`}>{connected ? t("Live") : t("Offline")}</span>
      </div>
      <div className="feed-list">
        {feed.isPending && <div className="empty">{t("Loading…")}</div>}
        {feed.data?.events.length === 0 && <div className="empty">{t("Nothing yet today.")}</div>}
        {feed.data?.events.map((e) => {
          const fresh = now - Date.parse(e.at) < 2 * 60_000;
          const body = (
            <>
              <span className="ev-ico" style={e.actor.type === "staff" ? { background: faceColour(e.actor.name ?? ""), color: "#fff", borderColor: "transparent" } : undefined}>
                {e.actor.type === "staff" ? firstInitial(e.actor.name ?? "S") : e.actor.type === "shop" ? <Icon name="store" size={13} /> : <Icon name="list" size={13} />}
              </span>
              <span>
                {sentence(e)}
                <time dateTime={e.at} title={fmtFull(e.at)}>
                  {fmtRelativeDay(e.at)}
                  {fresh ? t(" · just now") : ""}
                </time>
              </span>
            </>
          );
          return e.entity.type === "order" && e.entity.id ? (
            <Link key={e.id} to={`/orders/${e.entity.id}`} className={`ev${fresh ? " fresh" : ""}`}>
              {body}
            </Link>
          ) : (
            <div key={e.id} className={`ev${fresh ? " fresh" : ""}`}>
              {body}
            </div>
          );
        })}
      </div>
      <div className="staff-online">
        <h4>{t("Staff online")}</h4>
        {people.length === 0 && <span className="hint">{t("Only you right now.")}</span>}
        {people.map((p) => (
          <div key={p.id} className="person">
            <span className={`face ${p.state}`} style={{ background: faceColour(p.id) }}>
              {firstInitial(p.display_name)}
            </span>
            {p.display_name}
            {p.id === me.user.id ? t(" (you)") : ""}
            <span>{p.state === "away" ? t("away") : p.order_number ? t("on {no}", { no: shortNo(p.order_number) }) : PAGE_NAME[p.page ?? ""] ? t(PAGE_NAME[p.page ?? ""]!) : t("online")}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

const PAGE_NAME: Record<string, string> = { today: tk("on Today"), orders: tk("in Orders"), chats: tk("in Chats"), catalogue: tk("in Products"), shops: tk("in Shops"), staff: tk("in Staff") };

function sentence(e: ActivityEvent) {
  // Whole sentences, so each language can put the words in its own order; names stay as written.
  const who = <em>{e.actor.name ?? t("Someone")}</em>;
  const no = e.entity.label ? shortNo(e.entity.label) : "";
  const shop = e.entity.shop ?? "";
  const label = e.entity.label ?? t("a product");
  const total = e.entity.total ? ` · ${rupeesRound(e.entity.total)}` : "";
  switch (e.action) {
    case "order.confirmed_by_retailer":
      return (
        <>
          {tn("{shop} sent order {no}", { shop: <em>{shop}</em>, no: <span className="bad">{no}</span> })}
          {total}
        </>
      );
    case "order.changed_by_retailer":
      return tn("{shop} changed order {no}", { shop: <em>{shop}</em>, no });
    case "order.approved":
      return tn("{who} accepted {no} · {shop}", { who, no: <span className="good">{no}</span>, shop });
    case "order.rejected":
      return (
        <>
          {tn("{who} rejected {no} · {shop}", { who, no, shop })}
          {typeof e.details.reason === "string" ? ` (“${e.details.reason}”)` : ""}
        </>
      );
    case "order.cancelled":
      return tn("{who} cancelled {no} · {shop}", { who, no, shop });
    case "retailer.created":
      return tn("{who} added shop {shop}", { who, shop: e.entity.label });
    case "retailer.updated":
      return tn("{who} updated the details of {shop}", { who, shop: e.entity.label });
    case "retailer.app_code_created":
      return tn("{who} gave {shop} an app code", { who, shop: e.entity.label });
    case "retailers.imported":
      return t("Shops were imported from a file");
    case "conversation.takeover":
      return tn("{who} took over a chat", { who });
    case "conversation.resume":
      return tn("{who} handed a chat back to the assistant", { who });
    case "catalogue.imported":
      return t("Products were imported from a file");
    case "stock.changed":
      return tn("{who} changed the stock of {product}", { who, product: label });
    case "alias.approved":
      return tn("{who} approved a name for {product}", { who, product: label });
    case "invitation.accepted":
      return tn("{who} joined the team", { who });
    default:
      return e.entity.type === "order"
        ? t("Order {no} updated", { no }) + (shop ? ` · ${shop}` : "")
        : tn("{who} updated {thing}", { who, thing: e.entity.label ?? e.entity.type });
  }
}

function KeyHelp({ onClose }: { onClose: () => void }) {
  return (
    <div className="help-back" onClick={onClose}>
      <div className="help" role="dialog" aria-modal="true" aria-label={t("Keyboard shortcuts")} onClick={(e) => e.stopPropagation()}>
        <h2>{t("Keyboard shortcuts")}</h2>
        <dl>
          <dt>
            <kbd>A</kbd>
          </dt>
          <dd>{t("Accept the open order (when its checks are done)")}</dd>
          <dt>
            <kbd>R</kbd>
          </dt>
          <dd>{t("Reject the open order, with a reason for the shop")}</dd>
          <dt>
            <kbd>J</kbd> / <kbd>K</kbd>
          </dt>
          <dd>{t("Next / previous order in the queue")}</dd>
          <dt>
            <kbd>/</kbd>
          </dt>
          <dd>{t("Search for a shop or an order number")}</dd>
          <dt>
            <kbd>P</kbd>
          </dt>
          <dd>{t("Print the order slip")}</dd>
          <dt>
            <kbd>?</kbd>
          </dt>
          <dd>{t("Show or hide this list")}</dd>
          <dt>
            <kbd>Esc</kbd>
          </dt>
          <dd>{t("Close this list")}</dd>
        </dl>
        <button className="btn primary" onClick={onClose}>
          {t("Got it")}</button>
      </div>
    </div>
  );
}
