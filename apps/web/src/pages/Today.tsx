// "Today": what needs staff first. Four numbers, then a short list of what to do, oldest first.
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "../api";
import { useMe } from "../auth";
import { fmtAgo, fmtRelativeDay } from "../format";
import { rupees } from "./Orders";
import { Icon } from "../icons";
import { t, tk } from "@fmcg/i18n";

/** The steps a new dealer goes through before shops can order. Hidden once every step is done. */
function GetStarted({ s, canManage }: { s: Today["setup"]; canManage: boolean }) {
  const steps: Array<{ done: boolean; title: string; text: string; to: string; action: string; optional?: boolean }> = [
    { done: s.products > 0, title: t("Add your products"), text: t("Upload your price list or add products one by one, with pack sizes and rates."), to: "/catalogue", action: t("Add products") },
    { done: s.shops > 0, title: t("Add your shops"), text: t("Each shop with its owner, phone, address, GSTIN and PAN. Bulk upload works for long lists."), to: "/retailers", action: t("Add shops") },
    { done: s.on_app > 0, title: t("Send shops their app code"), text: t("Open a shop and press App code, then send the message on WhatsApp."), to: "/retailers", action: t("Send codes") },
    { done: s.staff > 1, title: t("Invite your staff"), text: t("Give order-takers their own sign-in so you can see who approved what."), to: "/staff", action: t("Invite"), optional: true },
    { done: s.orders > 0, title: t("Take the first order"), text: t("When a shop sends an order it appears under Orders for you to approve."), to: "/orders", action: t("Open orders") },
  ];
  const done = steps.filter((x) => x.done).length;
  if (done === steps.length) return null;
  const next = steps.find((x) => !x.done && !x.optional) ?? steps.find((x) => !x.done)!;
  return (
    <section className="card setup">
      <div className="card-head">
        <h2>{t("Get started")}</h2>
        <span className="cell-sub">
          {t("{done} of {length} done", { done: done, length: steps.length })}</span>
      </div>
      <div className="setup-bar" aria-hidden="true">
        <span style={{ width: `${(done / steps.length) * 100}%` }} />
      </div>
      <ol className="setup-steps">
        {steps.map((x) => (
          <li key={x.title} className={x.done ? "done" : x === next ? "next" : ""}>
            <span className="setup-dot">{x.done ? <Icon name="check" size={14} /> : null}</span>
            <div className="todo-main">
              <strong>
                {x.title}
                {x.optional && <span className="cell-sub"> {" "}{t("· optional")}</span>}
              </strong>
              {!x.done && <div className="cell-sub">{x.text}</div>}
            </div>
            {!x.done && canManage && (
              <Link className={`btn small${x === next ? " primary" : ""}`} to={x.to}>
                {x.action}
              </Link>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}

interface Today {
  setup: { products: number; shops: number; on_app: number; incomplete: number; orders: number; staff: number };
  review: { count: number; total: string; oldest: Array<{ id: string; order_number: string; retailer_name: string; created_at: string; total: string; line_count: number }> };
  waiting_for_tally: number;
  today: { count: number; total: string };
  chats: { count: number; items: Array<{ id: string; name: string; reason: string | null; at: string | null }> } | null;
  quiet: { days: number; count: number; never_ordered: number; items: Array<{ id: string; shop_name: string; last_order_at: string }> };
  words_to_check: number | null;
}

const REASON: Record<string, string> = {
  question: tk("Asked a question"),
  cancel_request: tk("Wants to cancel an order"),
  handoff: tk("Asked for staff"),
  missed_message: tk("Message arrived while offline"),
  misuse: tk("Abusive or trick messages"),
  ai_limit: tk("Assistant's daily limit reached"),
};

const greeting = () => {
  const h = Number(new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", hour12: false }).format(new Date()));
  return h < 12 ? t("Good morning") : h < 17 ? t("Good afternoon") : t("Good evening");
};

export function TodayPage() {
  const me = useMe();
  const q = useQuery({ queryKey: ["today"], queryFn: () => api<Today>("/v1/today"), refetchInterval: 15_000 });
  const tv = q.data;
  const nothing = tv && tv.review.count === 0 && !tv.chats?.count && !tv.words_to_check && !tv.setup.incomplete;
  const canManage = me.permissions.includes("contacts.authorise");
  return (
    <div className="page today">
      <div className="page-head">
        <div>
          <h1>
            {greeting()}, {me.user.display_name.split(" ")[0]}
          </h1>
          <p className="sub">{t("{name} · here is what needs you", { name: me.tenant?.name })}</p>
        </div>
      </div>
      {q.isPending && <div className="empty">{t("Loading…")}</div>}
      {q.error && !tv && <div className="empty">{t("Could not load today's summary.")}</div>}
      {tv && (
        <>
          <GetStarted s={tv.setup} canManage={canManage} />
          <div className="kpis">
            <Link to="/orders" className={`kpi${tv.review.count ? " hot" : ""}`}>
              <span className="kpi-n">{tv.review.count}</span>
              <span className="kpi-l">{t("order")}{tv.review.count === 1 ? "" : "s"} {" "}{t("to check")}</span>
              {tv.review.count > 0 && <span className="kpi-s">{t("{total} waiting", { total: rupees(tv.review.total) })}</span>}
            </Link>
            <div className="kpi">
              <span className="kpi-n">{tv.today.count}</span>
              <span className="kpi-l">{t("order")}{tv.today.count === 1 ? "" : "s"} {" "}{t("placed today")}</span>
              <span className="kpi-s">{rupees(tv.today.total)}</span>
            </div>
            <div className="kpi">
              <span className="kpi-n">{tv.waiting_for_tally}</span>
              <span className="kpi-l">{t("accepted, waiting for Tally")}</span>
            </div>
            <Link to="/retailers" className="kpi">
              <span className="kpi-n">{tv.quiet.count}</span>
              <span className="kpi-l">
                {t("shop")}{tv.quiet.count === 1 ? "" : "s"} {" "}{t("quiet")}{" "}{tv.quiet.days}{t("+ days")}</span>
              {tv.quiet.never_ordered > 0 && <span className="kpi-s">{t("{never_ordered} never ordered", { never_ordered: tv.quiet.never_ordered })}</span>}
            </Link>
          </div>

          <div className="today-grid">
            <section className="card">
              <div className="card-head">
                <h2>{t("Needs you")}</h2>
                <span className="cell-sub">{t("oldest first")}</span>
              </div>
              {nothing && <div className="empty">{t("All clear. New orders and chats that need a person show up here.")}</div>}
              <ul className="todo-list">
                {tv.review.oldest.map((o) => (
                  <li key={o.id}>
                    <div className="todo-main">
                      <strong>{o.order_number}</strong> · {o.retailer_name}
                      <div className="cell-sub">
                        {fmtRelativeDay(o.created_at)} · {o.line_count} {" "}{t("item")}{o.line_count === 1 ? "" : "s"} · {rupees(o.total)}
                      </div>
                    </div>
                    <Link className="btn small primary" to={`/orders/${o.id}`}>
                      {t("Check")}</Link>
                  </li>
                ))}
                {tv.review.count > tv.review.oldest.length && (
                  <li className="todo-more">
                    <Link to="/orders">
                      {tv.review.count - tv.review.oldest.length} {" "}{t("more order")}{tv.review.count - tv.review.oldest.length === 1 ? "" : "s"} {" "}{t("to check")}</Link>
                  </li>
                )}
                {tv.chats?.items.map((c) => (
                  <li key={c.id}>
                    <div className="todo-main">
                      <strong>{c.name}</strong>
                      <div className="cell-sub">
                        {c.reason && REASON[c.reason] ? t(REASON[c.reason]) : t("Needs a reply")}
                        {c.at ? ` · ${fmtRelativeDay(c.at)}` : ""}
                      </div>
                    </div>
                    <Link className="btn small primary" to={`/conversations/${c.id}`}>
                      {t("Reply")}</Link>
                  </li>
                ))}
                {tv.setup.incomplete > 0 && (
                  <li>
                    <div className="todo-main">
                      <strong>
                        {tv.setup.incomplete} {" "}{t("shop")}{tv.setup.incomplete === 1 ? "" : "s"} {" "}{t("with details missing")}</strong>
                      <div className="cell-sub">{t("Owner, address, city, PIN, GSTIN or PAN. Open each shop and add them.")}</div>
                    </div>
                    <Link className="btn small" to="/retailers?show=missing">
                      {t("Complete")}</Link>
                  </li>
                )}
                {!!tv.words_to_check && (
                  <li>
                    <div className="todo-main">
                      <strong>
                        {tv.words_to_check} {" "}{t("word")}{tv.words_to_check === 1 ? "" : "s"} {" "}{t("from chats to check")}</strong>
                      <div className="cell-sub">{t("Approve them and the assistant understands them next time.")}</div>
                    </div>
                    <Link className="btn small" to="/catalogue">
                      {t("Check")}</Link>
                  </li>
                )}
              </ul>
            </section>

            <section className="card">
              <div className="card-head">
                <h2>{t("Gone quiet")}</h2>
                <span className="cell-sub">{t("no order in {days}+ days", { days: tv.quiet.days })}</span>
              </div>
              {tv.quiet.items.length === 0 ? (
                <div className="empty">{t("Every shop that orders has ordered in the last {days} days.", { days: tv.quiet.days })}</div>
              ) : (
                <ul className="todo-list">
                  {tv.quiet.items.map((r) => (
                    <li key={r.id}>
                      <div className="todo-main">
                        <strong>{r.shop_name}</strong>
                        <div className="cell-sub">{t("last order {last_order_at}", { last_order_at: fmtAgo(r.last_order_at) })}</div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
}
