// "Today": what needs staff first. Four numbers, then a short list of what to do, oldest first.
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "../api";
import { useMe } from "../auth";
import { fmtAgo, fmtRelativeDay } from "../format";
import { rupees } from "./Orders";

interface Today {
  review: { count: number; total: string; oldest: Array<{ id: string; order_number: string; retailer_name: string; created_at: string; total: string; line_count: number }> };
  waiting_for_tally: number;
  today: { count: number; total: string };
  chats: { count: number; items: Array<{ id: string; name: string; reason: string | null; at: string | null }> } | null;
  quiet: { days: number; count: number; never_ordered: number; items: Array<{ id: string; shop_name: string; last_order_at: string }> };
  words_to_check: number | null;
}

const REASON: Record<string, string> = {
  question: "Asked a question",
  cancel_request: "Wants to cancel an order",
  handoff: "Asked for staff",
  missed_message: "Message arrived while offline",
};

const greeting = () => {
  const h = Number(new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", hour12: false }).format(new Date()));
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
};

export function TodayPage() {
  const me = useMe();
  const q = useQuery({ queryKey: ["today"], queryFn: () => api<Today>("/v1/today"), refetchInterval: 15_000 });
  const t = q.data;
  const nothing = t && t.review.count === 0 && !t.chats?.count && !t.words_to_check;
  return (
    <div className="page today">
      <div className="page-head">
        <div>
          <h1>
            {greeting()}, {me.user.display_name.split(" ")[0]}
          </h1>
          <p className="sub">{me.tenant?.name} · here is what needs you</p>
        </div>
      </div>
      {q.isPending && <div className="empty">Loading…</div>}
      {q.error && !t && <div className="empty">Could not load today's summary.</div>}
      {t && (
        <>
          <div className="kpis">
            <Link to="/orders" className={`kpi${t.review.count ? " hot" : ""}`}>
              <span className="kpi-n">{t.review.count}</span>
              <span className="kpi-l">order{t.review.count === 1 ? "" : "s"} to review</span>
              {t.review.count > 0 && <span className="kpi-s">{rupees(t.review.total)} waiting</span>}
            </Link>
            <div className="kpi">
              <span className="kpi-n">{t.today.count}</span>
              <span className="kpi-l">order{t.today.count === 1 ? "" : "s"} placed today</span>
              <span className="kpi-s">{rupees(t.today.total)}</span>
            </div>
            <div className="kpi">
              <span className="kpi-n">{t.waiting_for_tally}</span>
              <span className="kpi-l">approved, waiting for Tally</span>
            </div>
            <Link to="/retailers" className="kpi">
              <span className="kpi-n">{t.quiet.count}</span>
              <span className="kpi-l">
                shop{t.quiet.count === 1 ? "" : "s"} quiet {t.quiet.days}+ days
              </span>
              {t.quiet.never_ordered > 0 && <span className="kpi-s">{t.quiet.never_ordered} never ordered</span>}
            </Link>
          </div>

          <div className="today-grid">
            <section className="card">
              <div className="card-head">
                <h2>Needs you</h2>
                <span className="cell-sub">oldest first</span>
              </div>
              {nothing && <div className="empty">All clear. New orders and chats that need a person show up here.</div>}
              <ul className="todo-list">
                {t.review.oldest.map((o) => (
                  <li key={o.id}>
                    <div className="todo-main">
                      <strong>{o.order_number}</strong> · {o.retailer_name}
                      <div className="cell-sub">
                        {fmtRelativeDay(o.created_at)} · {o.line_count} item{o.line_count === 1 ? "" : "s"} · {rupees(o.total)}
                      </div>
                    </div>
                    <Link className="btn small primary" to={`/orders/${o.id}`}>
                      Review
                    </Link>
                  </li>
                ))}
                {t.review.count > t.review.oldest.length && (
                  <li className="todo-more">
                    <Link to="/orders">
                      {t.review.count - t.review.oldest.length} more order{t.review.count - t.review.oldest.length === 1 ? "" : "s"} to review
                    </Link>
                  </li>
                )}
                {t.chats?.items.map((c) => (
                  <li key={c.id}>
                    <div className="todo-main">
                      <strong>{c.name}</strong>
                      <div className="cell-sub">
                        {(c.reason && REASON[c.reason]) ?? "Needs a reply"}
                        {c.at ? ` · ${fmtRelativeDay(c.at)}` : ""}
                      </div>
                    </div>
                    <Link className="btn small primary" to={`/conversations/${c.id}`}>
                      Reply
                    </Link>
                  </li>
                ))}
                {!!t.words_to_check && (
                  <li>
                    <div className="todo-main">
                      <strong>
                        {t.words_to_check} word{t.words_to_check === 1 ? "" : "s"} from chats to check
                      </strong>
                      <div className="cell-sub">Approve them and the assistant understands them next time.</div>
                    </div>
                    <Link className="btn small" to="/catalogue">
                      Check
                    </Link>
                  </li>
                )}
              </ul>
            </section>

            <section className="card">
              <div className="card-head">
                <h2>Gone quiet</h2>
                <span className="cell-sub">no order in {t.quiet.days}+ days</span>
              </div>
              {t.quiet.items.length === 0 ? (
                <div className="empty">Every shop that orders has ordered in the last {t.quiet.days} days.</div>
              ) : (
                <ul className="todo-list">
                  {t.quiet.items.map((r) => (
                    <li key={r.id}>
                      <div className="todo-main">
                        <strong>{r.shop_name}</strong>
                        <div className="cell-sub">last order {fmtAgo(r.last_order_at)}</div>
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
