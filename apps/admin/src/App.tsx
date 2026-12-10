// Platform admin app (served at /admin/). The people who run this service add dealers
// (distributors), send each new dealer's owner a one-time invite link, and rename, suspend or
// reactivate dealers. The owner sets their own password from the link; the admin never sees it.
// Screens by URL hash:  #/  dealers   #/new  add a dealer   #/d/:id  one dealer
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import QRCode from "qrcode";
import { api, ApiError, dashboardOrigin, errorText, type Admin, type DealerDetail, type DealerRow, type Invite, type MeResp } from "./api";
import { AddDealerForm, BusinessDetails, Leads, useLeads, type Lead } from "./DealerDetails";
import { AiUse, useAiUsage } from "./AiUse";
import { ThemeSwitch } from "./theme";
import { t, LanguageSelect, tk, locale } from "@fmcg/i18n";

// ---------- small helpers ----------
function useHash(): string[] {
  const read = () => location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  const [parts, setParts] = useState(read);
  useEffect(() => {
    const on = () => setParts(read());
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  return parts;
}
const go = (path: string) => (location.hash = "#" + path);
const date = (s: string | null) => (s ? new Date(s).toLocaleDateString(locale(), { day: "numeric", month: "short", year: "numeric" }) : "—");
const dateTime = (s: string | null) =>
  s ? new Date(s).toLocaleString(locale(), { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : t("Never");
const ROLE = { OWNER: tk("Owner"), OPERATOR: tk("Operator"), VIEWER: tk("Viewer") } as const;

function StatusBadge({ status }: { status: DealerRow["status"] }) {
  return <span className={`badge ${status === "active" ? "ok" : "bad"}`}>{status === "active" ? t("Active") : t("Suspended")}</span>;
}

// ---------- app ----------
export function App() {
  const qc = useQueryClient();
  // Checked once on load (and after sign-in/out), never on a timer: a re-check must not wipe the sign-in form.
  const me = useQuery({ queryKey: ["me"], queryFn: () => api<MeResp>("/me"), retry: false, refetchOnWindowFocus: false, staleTime: Infinity });
  const setMe = (d: MeResp) => qc.setQueryData<MeResp>(["me"], d);
  const signedOut = me.error instanceof ApiError && me.error.status === 401;
  if (me.isPending && me.errorUpdateCount === 0) return <div className="splash">{t("Loading…")}</div>;
  if (!me.data || signedOut) {
    if (me.error && !signedOut) {
      return (
        <div className="splash">
          <p>{t("Could not reach the server.")}</p>
          <button className="btn primary" onClick={() => me.refetch()}>
            {t("Try again")}</button>
        </div>
      );
    }
    return <Login onDone={setMe} />;
  }
  if (me.data.step !== "done") return <SecondStep me={me.data} onDone={setMe} />;
  return <Shell admin={me.data.admin} />;
}

/** After the password: set up the authenticator app (first time), or enter its current code. */
function SecondStep({ me, onDone }: { me: MeResp; onDone: (d: MeResp) => void }) {
  const qc = useQueryClient();
  const [code, setCode] = useState("");
  const [qr, setQr] = useState("");
  const enrol = me.step === "enrol";
  const setup = useQuery({
    queryKey: ["2fa-setup"],
    queryFn: () => api<{ secret: string; otpauth_uri: string }>("/2fa/setup", { method: "POST" }),
    enabled: enrol,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    retry: false,
  });
  useEffect(() => {
    if (setup.data) void QRCode.toDataURL(setup.data.otpauth_uri, { margin: 1, width: 200 }).then(setQr);
  }, [setup.data]);
  const startAgain = () => {
    void api("/logout", { method: "POST" }).finally(() => void qc.resetQueries({ queryKey: ["me"] }));
  };
  const verify = useMutation({
    mutationFn: () => api<MeResp>("/2fa/verify", { method: "POST", body: { code } }),
    onSuccess: (d) => {
      qc.removeQueries({ queryKey: ["2fa-setup"] });
      onDone(d);
    },
    onError: (e) => {
      setCode("");
      if (e instanceof ApiError && e.status === 401) void qc.resetQueries({ queryKey: ["me"] });
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    verify.mutate();
  };
  return (
    <div className="login">
      <form className="card" onSubmit={submit}>
        <h1>{enrol ? t("Set up two-step sign-in") : t("Enter your code")}</h1>
        {enrol ? (
          <>
            <p className="muted">
              {t("App admin needs a code from an authenticator app as well as your password. Install")}{" "}<strong>{t("Google Authenticator")}</strong> {" "}{t("or")}{" "}
              <strong>{t("Microsoft Authenticator")}</strong> {" "}{t("on your phone, tap")}{" "}<strong>+</strong>{t(", and scan this code.")}</p>
            {setup.error && <p className="error-text">{errorText(setup.error)}</p>}
            <div className="qr">{qr ? <img src={qr} width={200} height={200} alt={t("QR code for your authenticator app")} /> : <span className="muted">{t("Loading…")}</span>}</div>
            {setup.data && (
              <details className="manual">
                <summary>{t("Can't scan? Type this key instead")}</summary>
                <code className="mono">{setup.data.secret.replace(/(.{4})/g, "$1 ").trim()}</code>
              </details>
            )}
            <p className="muted">{t("Then type the 6-digit code it shows to finish.")}</p>
          </>
        ) : (
          <p className="muted">{t("Open your authenticator app and type the 6-digit code for OrderHippo admin ({email}).", { email: me.admin.email })}</p>
        )}
        <div className="field">
          <label htmlFor="code">{t("6-digit code")}</label>
          <input
            id="code"
            className="input code-input"
            inputMode="numeric"
            autoComplete="one-time-code"
            required
            maxLength={6}
            pattern="[0-9]{6}"
            autoFocus
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
          />
        </div>
        {verify.error && (
          <p className="error-text" role="alert">
            {errorText(verify.error)}
          </p>
        )}
        <button className="btn primary wide" disabled={verify.isPending || code.length !== 6}>
          {verify.isPending ? t("Checking…") : enrol ? t("Turn on and sign in") : t("Sign in")}
        </button>
        <p className="muted small" style={{ marginTop: 14 }}>
          {t("Lost your phone? Another admin can reset it from the terminal:")}{" "}<code>pnpm admin:create --email … --reset-2fa</code>.{" "}
          <button type="button" className="linkish" onClick={startAgain}>
            {t("Start again")}</button>
        </p>
      </form>
    </div>
  );
}

function Login({ onDone }: { onDone: (d: MeResp) => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const login = useMutation({ mutationFn: () => api<MeResp>("/login", { method: "POST", body: { email, password } }), onSuccess: onDone });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    login.mutate();
  };
  return (
    <div className="login">
      <form className="card" onSubmit={submit}>
        <h1>{t("App admin")}</h1>
        <p className="muted">{t("For the team that runs this app. Dealers and their staff sign in on the staff dashboard instead.")}</p>
        <div className="field">
          <label htmlFor="email">{t("Email")}</label>
          <input id="email" className="input" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="pw">{t("Password")}</label>
          <input id="pw" className="input" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>
        {login.error && (
          <p className="error-text" role="alert">
            {errorText(login.error)}
          </p>
        )}
        <button className="btn primary wide" disabled={login.isPending}>
          {login.isPending ? t("Signing in…") : t("Sign in")}
        </button>
      </form>
    </div>
  );
}

function Shell({ admin }: { admin: Admin }) {
  const qc = useQueryClient();
  const [section, id] = useHash();
  const logout = useMutation({
    mutationFn: () => api("/logout", { method: "POST" }),
    onSettled: () => {
      go("/");
      qc.removeQueries({ predicate: (q) => q.queryKey[0] !== "me" });
      void qc.resetQueries({ queryKey: ["me"] });
    },
  });
  const list = useQuery({ queryKey: ["dealers"], queryFn: () => api<{ dealers: DealerRow[] }>("/dealers") });
  const leads = useLeads();
  const newLeads = (leads.data?.leads ?? []).filter((l) => l.status === "new").length;
  const ai = useAiUsage();
  const aiWarnings = (ai.data?.alerts ?? []).filter((a) => !a.seen_at).length;
  // The sign-up being turned into a dealer (pre-fills the Add dealer form).
  const [leadFor, setLeadFor] = useState<Lead | undefined>(undefined);
  useEffect(() => {
    if (section !== "new") setLeadFor(undefined);
  }, [section]);
  // Signed out elsewhere (session expired): back to sign-in.
  useEffect(() => {
    if (list.error instanceof ApiError && list.error.status === 401) void qc.invalidateQueries({ queryKey: ["me"] });
  }, [list.error, qc]);

  return (
    <div className="web">
      <header className="topbar">
        <button className="brand" onClick={() => go("/")}>
          <span className="admin-mark" aria-hidden="true"><img className="mark-img" src={import.meta.env.BASE_URL + "favicon.svg"} alt="" /></span>
          <span className="brand-text">{t("OrderHippo admin")}</span>
        </button>
        <nav className="admin-nav">
          <button aria-current={section !== "leads" && section !== "ai" ? "page" : undefined} onClick={() => go("/")}>
            {t("Dealers")}</button>
          <button aria-current={section === "leads" ? "page" : undefined} onClick={() => go("/leads")}>
            {t("Sign-ups")}{" "}{newLeads > 0 && <span className="nav-count">{newLeads}</span>}
          </button>
          <button aria-current={section === "ai" ? "page" : undefined} onClick={() => go("/ai")}>
            {t("AI use")}{" "}{aiWarnings > 0 && <span className="nav-count">{aiWarnings}</span>}
          </button>
        </nav>
        <span className="grow" />
        <ThemeSwitch />
        <LanguageSelect className="lang-select" id="admin-language" />
        <span className="who">{admin.display_name}</span>
        <button className="btn ghost-light small" onClick={() => logout.mutate()} disabled={logout.isPending}>
          {t("Sign out")}</button>
      </header>
      <div className="split">
        <section className="list-pane">
          <DealerList rows={list.data?.dealers} loading={list.isPending} error={list.error} current={section === "d" ? id : undefined} />
        </section>
        <section className={`detail-pane ${section === "new" || section === "d" || section === "leads" || section === "ai" ? "open" : ""}`}>
          {section === "new" ? (
            <AddDealer key={leadFor?.id ?? "new"} lead={leadFor} />
          ) : section === "d" && id ? (
            <DealerPanel key={id} id={id} />
          ) : section === "ai" ? (
            <AiUse title={<PaneTitle title={t("AI use")} />} />
          ) : section === "leads" ? (
            <Leads
              title={<PaneTitle title={t("Website sign-ups")} />}
              onAddDealer={(l) => {
                setLeadFor(l);
                go("/new");
              }}
              onOpenDealer={(d) => go(`/d/${d}`)}
            />
          ) : (
            <Overview rows={list.data?.dealers} />
          )}
        </section>
      </div>
    </div>
  );
}

/** Days since an order, or null when there was none. */
const daysSince = (iso: string | null) => (iso ? Math.floor((Date.now() - Date.parse(iso)) / 86_400_000) : null);
const ago = (iso: string | null) => {
  const d = daysSince(iso);
  return d === null ? "never" : d === 0 ? "today" : d === 1 ? "yesterday" : t("{d} days ago", { d: d });
};
/** A dealer with no order for this many days needs a look. */
const QUIET = 7;

/** The right pane when no dealer is open: totals across dealers and the ones that need a look. */
function Overview({ rows }: { rows?: DealerRow[] }) {
  if (!rows) return <p className="note">{t("Loading…")}</p>;
  const active = rows.filter((r) => r.status === "active");
  const shops = active.reduce((n, r) => n + r.app_shops, 0);
  const week = active.reduce((n, r) => n + r.orders_week, 0);
  const invited = rows.filter((r) => !r.owners.length && r.pending_owner).length;
  const reasons = [
    ...rows.filter((r) => !r.owners.length).map((r) => ({ r, why: r.pending_owner ? t("Owner invited ({pending_owner}), not joined yet", { pending_owner: r.pending_owner }) : t("No owner: send an invite") })),
    ...active
      .filter((r) => r.owners.length && (daysSince(r.last_order_at) ?? Infinity) >= QUIET)
      .map((r) => ({ r, why: r.last_order_at ? t("No order for {last_order_at} days", { last_order_at: daysSince(r.last_order_at) }) : t("No orders yet") })),
    ...active.filter((r) => r.details_missing).map((r) => ({ r, why: t("Business details missing (GSTIN, PAN, address…)") })),
  ];
  // One entry per dealer, with all its reasons.
  const needs: Array<{ r: DealerRow; why: string }> = [];
  for (const x of reasons) {
    const hit = needs.find((n) => n.r.id === x.r.id);
    if (hit) hit.why += ` · ${x.why}`;
    else needs.push({ ...x });
  }
  return (
    <div className="panel-body">
      <PaneTitle title={t("All dealers")} />
      <div className="stats">
        <div className="stat">
          <span>{t("Active dealers")}</span>
          <strong>{active.length}</strong>
        </div>
        <div className="stat">
          <span>{t("Shops on the app")}</span>
          <strong>{shops}</strong>
        </div>
        <div className="stat">
          <span>{t("Orders, last 7 days")}</span>
          <strong>{week}</strong>
        </div>
        <div className={`stat${invited ? " warn" : ""}`}>
          <span>{t("Owner invites open")}</span>
          <strong>{invited}</strong>
        </div>
      </div>
      <h3 className="section-h">{t("Needs a look")}</h3>
      {needs.length === 0 ? (
        <p className="muted">{t("Every dealer has an owner, full business details and an order in the last {QUIET} days.", { QUIET: QUIET })}</p>
      ) : (
        <ul className="needs">
          {needs.map(({ r, why }) => (
            <li key={r.id}>
              <button onClick={() => go(`/d/${r.id}`)}>
                <strong>{r.name}</strong>
                <span className="muted">{why}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---------- dealer list ----------
const SHOW = {
  all: { label: tk("All"), test: (_r: DealerRow) => true },
  active: { label: tk("Active"), test: (r: DealerRow) => r.status === "active" },
  suspended: { label: tk("Suspended"), test: (r: DealerRow) => r.status === "suspended" },
  invite: { label: tk("Invite pending"), test: (r: DealerRow) => !r.owners.length && !!r.pending_owner },
};
type Show = keyof typeof SHOW;

function DealerList({ rows, loading, error, current }: { rows?: DealerRow[]; loading: boolean; error: unknown; current?: string }) {
  const [q, setQ] = useState("");
  const [show, setShow] = useState<Show>("all");
  const shown = useMemo(
    () => (rows ?? []).filter((r) => SHOW[show].test(r) && (r.name + " " + r.owners.join(" ")).toLowerCase().includes(q.trim().toLowerCase())),
    [rows, q, show],
  );
  const suspended = (rows ?? []).filter((r) => r.status === "suspended").length;
  return (
    <>
      <div className="pane-head">
        <div>
          <h1>{t("Dealers")}</h1>
          <p className="muted">
            {rows ? `${rows.length} dealer${rows.length === 1 ? "" : "s"}${suspended ? ` · ${suspended} suspended` : ""}` : " "}
          </p>
        </div>
        <button className="btn primary" onClick={() => go("/new")}>
          {t("+ Add dealer")}</button>
      </div>
      <div className="toolbar">
        <input className="input" type="search" placeholder={t("Search name or owner email")} value={q} onChange={(e) => setQ(e.target.value)} aria-label={t("Search dealers")} />
      </div>
      <div className="chips" role="group" aria-label={t("Show")}>
        {(Object.keys(SHOW) as Show[]).map((k) => (
          <button key={k} className="chip" aria-pressed={show === k} onClick={() => setShow(k)}>
            {t(SHOW[k].label)} <span className="chip-n">{(rows ?? []).filter(SHOW[k].test).length}</span>
          </button>
        ))}
      </div>
      {loading && <p className="note">{t("Loading…")}</p>}
      {!!error && !(error instanceof ApiError && error.status === 401) && <p className="error-text">{errorText(error)}</p>}
      {rows && !shown.length && <p className="note">{rows.length ? t("No dealer matches.") : t("No dealers yet. Add the first one.")}</p>}
      {!!shown.length && (
        <table className="table">
          <thead>
            <tr>
              <th>{t("Dealer")}</th>
              <th>{t("Owner")}</th>
              <th className="num">{t("Shops")}</th>
              <th>{t("Last order")}</th>
              <th>{t("Status")}</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr
                key={r.id}
                className={`clickable ${r.id === current ? "on" : ""}`}
                tabIndex={0}
                onClick={() => go(`/d/${r.id}`)}
                onKeyDown={(e) => e.key === "Enter" && go(`/d/${r.id}`)}
              >
                <td>
                  <strong>{r.name}</strong>
                  <div className="muted small">
                    {r.city ? `${r.city} · ` : ""}{t("Added")}{" "}{date(r.created_at)} · {r.staff} {" "}{t("staff")}</div>
                </td>
                <td data-label="Owner">
                  {r.owners.length ? r.owners.join(", ") : r.pending_owner ? <span className="warn-text">{t("Invited: {pending_owner}", { pending_owner: r.pending_owner })}</span> : <span className="bad-text">{t("No owner")}</span>}
                </td>
                <td className="num" data-label="Shops">
                  {r.retailers}
                  <div className="muted small">{t("{app_shops} on app", { app_shops: r.app_shops })}</div>
                </td>
                <td data-label="Last order">
                  <span className={r.status === "active" && (daysSince(r.last_order_at) ?? Infinity) >= QUIET ? "warn-text" : ""}>{ago(r.last_order_at)}</span>
                  <div className="muted small">{t("{orders_week} in 7 days", { orders_week: r.orders_week })}</div>
                </td>
                <td>
                  <StatusBadge status={r.status} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

// ---------- add a dealer ----------
function AddDealer({ lead }: { lead?: Lead }) {
  const [added, setAdded] = useState<{ dealer: { id: string; name: string }; invite: Invite } | null>(null);
  const [round, setRound] = useState(0);
  if (added) {
    return (
      <div className="panel-body">
        <PaneTitle title={`${added.dealer.name} added`} />
        <InviteLink invite={added.invite} dealerName={added.dealer.name} />
        <div className="actions">
          <button className="btn primary" onClick={() => go(`/d/${added.dealer.id}`)}>
            {t("Open dealer")}</button>
          <button
            className="btn"
            onClick={() => {
              setAdded(null);
              setRound(round + 1);
            }}
          >
            {t("Add another")}</button>
        </div>
      </div>
    );
  }
  return <AddDealerForm key={round} lead={round === 0 ? lead : undefined} title={<PaneTitle title={t("Add a dealer")} />} onAdded={setAdded} onCancel={() => go(lead ? "/leads" : "/")} />;
}

function PaneTitle({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="pane-title">
      <button className="btn ghost back" aria-label={t("Back to dealers")} onClick={() => go("/")}>
        ←
      </button>
      <h2>{title}</h2>
      {children}
    </div>
  );
}

/** The one-time link, shown once: only its hash is stored, so it cannot be shown again later. */
function InviteLink({ invite, dealerName }: { invite: Invite; dealerName: string }) {
  const link = dashboardOrigin + invite.accept_path;
  const [copied, setCopied] = useState(false);
  const message = t("You're invited to run {dealerName} on the order assistant. Open this link to set your password (works once, until {expires_at}):\n{link}", { dealerName: dealerName, expires_at: date(invite.expires_at), link: link });
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* the link is selectable below */
    }
  };
  return (
    <div className="invite-box">
      <p>
        {t("Send this link to")}{" "}<strong>{invite.email}</strong>{t(". It works once and expires on")}{" "}<strong>{date(invite.expires_at)}</strong>.
      </p>
      <input className="input mono" readOnly value={link} onFocus={(e) => e.target.select()} aria-label={t("Invite link")} />
      <div className="actions">
        <button className="btn primary" type="button" onClick={() => copy(link)}>
          {copied ? t("Copied") : t("Copy link")}
        </button>
        <a className="btn" href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noreferrer">
          {t("Send on WhatsApp")}</a>
      </div>
      <p className="warn-text small">{t("Copy it now: for safety it can't be shown again. If it's lost, make a new link below.")}</p>
    </div>
  );
}

// ---------- one dealer ----------
function DealerPanel({ id }: { id: string }) {
  const qc = useQueryClient();
  const d = useQuery({ queryKey: ["dealer", id], queryFn: () => api<DealerDetail>(`/dealers/${id}`) });
  const refresh = (next?: DealerDetail) => {
    if (next) qc.setQueryData(["dealer", id], next);
    else void qc.invalidateQueries({ queryKey: ["dealer", id] });
    void qc.invalidateQueries({ queryKey: ["dealers"] });
  };
  if (d.isPending) return <p className="note">{t("Loading…")}</p>;
  if (d.error) return <p className="error-text">{errorText(d.error)}</p>;
  const x = d.data;
  return (
    <div className="panel-body">
      <PaneTitle title={x.name}>
        <StatusBadge status={x.status} />
      </PaneTitle>
      <div className="stats">
        <div className="stat">
          <span>{t("Shops")}</span>
          <strong>{x.retailers}</strong>
        </div>
        <div className="stat">
          <span>{t("Products")}</span>
          <strong>{x.products}</strong>
        </div>
        <div className="stat">
          <span>{t("Orders")}</span>
          <strong>{x.orders}</strong>
        </div>
        <div className="stat">
          <span>{t("Last order")}</span>
          <strong className="small-strong">{ago(x.last_order_at)}</strong>
        </div>
      </div>
      <WeeklyOrders weeks={x.weekly_orders} appShops={x.app_shops} added={x.created_at} />
      <BusinessDetails key={x.updated_at} dealer={x} onDone={refresh} />
      <Rename dealer={x} onDone={refresh} />
      <Suspend dealer={x} onDone={refresh} />
      <Staff dealer={x} onChange={() => refresh()} />
    </div>
  );
}

/** Orders per week for the last 8 weeks as small bars, so a dealer who stopped using it shows. */
function WeeklyOrders({ weeks, appShops, added }: { weeks: DealerDetail["weekly_orders"]; appShops: number; added: string }) {
  const max = Math.max(1, ...weeks.map((w) => w.orders));
  const total = weeks.reduce((n, w) => n + w.orders, 0);
  const label = (d: string) => new Date(d + "T00:00:00").toLocaleDateString(locale(), { day: "numeric", month: "short" });
  return (
    <section className="block">
      <div className="block-head">
        <h3>{t("Orders per week")}</h3>
        <span className="muted small">
          {total} {" "}{t("in 8 weeks ·")}{" "}{appShops} {" "}{t("shop")}{appShops === 1 ? "" : "s"} {" "}{t("on the app · added")}{" "}{date(added)}
        </span>
      </div>
      {total === 0 ? (
        <p className="chart-empty">{t("No orders in the last 8 weeks.")}{appShops === 0 ? t(" No shop has the app yet: the dealer needs to send app codes.") : ""}</p>
      ) : (
        <div className="bars" role="img" aria-label={t("Orders per week, last 8 weeks: {x}", { x: weeks.map((w) => w.orders).join(", ") })}>
          {weeks.map((w, i) => (
            <div key={w.week} className={`bar${i === weeks.length - 1 ? " now" : ""}`} title={`Week of ${label(w.week)}: ${w.orders} order${w.orders === 1 ? "" : "s"}`}>
              <span className="bar-n">{w.orders || ""}</span>
              <span className="bar-track">
                <span className="bar-fill" style={{ height: `${(w.orders / max) * 100}%` }} />
              </span>
              <span className="bar-x">{i === weeks.length - 1 ? t("This week") : label(w.week)}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function Rename({ dealer, onDone }: { dealer: DealerDetail; onDone: (d: DealerDetail) => void }) {
  const [name, setName] = useState(dealer.name);
  useEffect(() => setName(dealer.name), [dealer.name]);
  const save = useMutation({ mutationFn: () => api<DealerDetail>(`/dealers/${dealer.id}`, { method: "PATCH", body: { name } }), onSuccess: onDone });
  return (
    <section className="block">
      <h3>{t("Name")}</h3>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <input className="input" required minLength={2} maxLength={100} value={name} onChange={(e) => setName(e.target.value)} aria-label={t("Dealer name")} />
        <button className="btn" disabled={save.isPending || name.trim() === dealer.name || name.trim().length < 2}>
          {save.isPending ? t("Saving…") : t("Rename")}
        </button>
      </form>
      {save.error && <p className="error-text">{errorText(save.error)}</p>}
    </section>
  );
}

function Suspend({ dealer, onDone }: { dealer: DealerDetail; onDone: (d: DealerDetail) => void }) {
  const [confirming, setConfirming] = useState(false);
  const [reason, setReason] = useState("");
  const change = useMutation({
    mutationFn: (status: "active" | "suspended") => api<DealerDetail>(`/dealers/${dealer.id}`, { method: "PATCH", body: { status, reason: reason || undefined } }),
    onSuccess: (d) => {
      setConfirming(false);
      setReason("");
      onDone(d);
    },
  });
  if (dealer.status === "suspended") {
    return (
      <section className="block suspended">
        <h3>{t("Suspended")}</h3>
        <p>
          {t("Since")}{" "}{dateTime(dealer.suspended_at)}
          {dealer.suspended_reason ? ` · ${dealer.suspended_reason}` : ""}{t(". Staff can't sign in and shops can't use the order app. Nothing has been deleted.")}</p>
        <button className="btn primary" disabled={change.isPending} onClick={() => change.mutate("active")}>
          {change.isPending ? t("Reactivating…") : t("Reactivate dealer")}
        </button>
        {change.error && <p className="error-text">{errorText(change.error)}</p>}
      </section>
    );
  }
  return (
    <section className="block">
      <h3>{t("Suspend")}</h3>
      {!confirming ? (
        <>
          <p className="muted">{t("Stops the dealer's staff signing in and its shops ordering. Nothing is deleted; you can reactivate any time.")}</p>
          <button className="btn danger" onClick={() => setConfirming(true)}>
            {t("Suspend dealer…")}</button>
        </>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            change.mutate("suspended");
          }}
        >
          <div className="field">
            <label htmlFor="reason">{t("Reason (only admins see it)")}</label>
            <input id="reason" className="input" maxLength={300} placeholder={t("e.g. payment overdue")} value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
          <p className="warn-text">
            {dealer.name}{t("'s staff will be signed out now and")}{" "}{dealer.retailers} {" "}{t("shop")}{dealer.retailers === 1 ? "" : "s"} {" "}{t("will lose access until you reactivate.")}</p>
          <div className="actions">
            <button className="btn danger-solid" disabled={change.isPending}>
              {change.isPending ? t("Suspending…") : `Suspend ${dealer.name}`}
            </button>
            <button type="button" className="btn" onClick={() => setConfirming(false)}>
              {t("Cancel")}</button>
          </div>
          {change.error && <p className="error-text">{errorText(change.error)}</p>}
        </form>
      )}
    </section>
  );
}

function Staff({ dealer, onChange }: { dealer: DealerDetail; onChange: () => void }) {
  const [email, setEmail] = useState("");
  const invite = useMutation({
    mutationFn: () => api<Invite>(`/dealers/${dealer.id}/invitations`, { method: "POST", body: { email } }),
    onSuccess: () => {
      setEmail("");
      onChange();
    },
  });
  const revoke = useMutation({ mutationFn: (inv: string) => api(`/dealers/${dealer.id}/invitations/${inv}`, { method: "DELETE" }), onSuccess: onChange });
  const owners = dealer.staff.filter((s) => s.active && s.role === "OWNER");
  return (
    <section className="block">
      <h3>{t("Staff")}</h3>
      {!owners.length && <p className="bad-text">{t("No owner has signed in yet")}{dealer.invitations.length ? t(" — the invite below is waiting.") : ". Send an owner invite below."}</p>}
      {!!dealer.staff.length && (
        <table className="table compact">
          <thead>
            <tr>
              <th>{t("Name")}</th>
              <th>{t("Role")}</th>
              <th>{t("Last seen")}</th>
            </tr>
          </thead>
          <tbody>
            {dealer.staff.map((s) => (
              <tr key={s.id} className={s.active ? "" : "off"}>
                <td>
                  {s.display_name}
                  <div className="muted small">{s.email}</div>
                </td>
                <td>{s.active ? t(ROLE[s.role]) : t("Removed")}</td>
                <td>{dateTime(s.last_seen_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="muted small">{t("The owner adds and removes other staff from the staff dashboard.")}</p>

      {!!dealer.invitations.length && (
        <>
          <h4>{t("Waiting invites")}</h4>
          <ul className="invites">
            {dealer.invitations.map((i) => (
              <li key={i.id}>
                <span>
                  {t("{email} · {ROLE} · expires {expires_at}", { email: i.email, ROLE: t(ROLE[i.role]), expires_at: date(i.expires_at) })}
                </span>
                <button className="btn small danger" disabled={revoke.isPending} onClick={() => revoke.mutate(i.id)}>
                  {t("Cancel")}</button>
              </li>
            ))}
          </ul>
        </>
      )}

      {invite.data ? (
        <>
          <h4>{t("New owner invite")}</h4>
          <InviteLink invite={invite.data} dealerName={dealer.name} />
          <button className="btn small" onClick={() => invite.reset()}>
            {t("Done")}</button>
        </>
      ) : (
        <form
          className="invite-form"
          onSubmit={(e) => {
            e.preventDefault();
            invite.mutate();
          }}
        >
          <h4>{t("Invite an owner")}</h4>
          <p className="muted small">{t("For a lost or expired link, or a second owner. A new link replaces any unused one for that email.")}</p>
          <div className="row">
            <input className="input" type="email" required placeholder={t("owner@example.com")} value={email} onChange={(e) => setEmail(e.target.value)} aria-label={t("Owner email")} />
            <button className="btn" disabled={invite.isPending}>
              {invite.isPending ? t("Making link…") : t("Make invite link")}
            </button>
          </div>
          {invite.error && <p className="error-text">{errorText(invite.error)}</p>}
        </form>
      )}
      {revoke.error && <p className="error-text">{errorText(revoke.error)}</p>}
    </section>
  );
}
