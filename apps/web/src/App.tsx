import { Link, NavLink, Navigate, Route, Routes, useMatch, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type Me } from "./api";
import { RequireAuth, useMe } from "./auth";
import { LoginPage } from "./pages/Login";
import { AcceptInvitePage } from "./pages/AcceptInvite";
import { ForgotPasswordPage, ResetPasswordPage } from "./pages/ResetPassword";
import { ConversationsPage } from "./pages/Conversations";
import { UsersPage } from "./pages/Users";
import { ComingSoon } from "./pages/ComingSoon";
import { CataloguePage } from "./pages/Catalogue";
import { OrdersPage } from "./pages/Orders";
import { RetailersPage } from "./pages/Retailers";
import { MorePage } from "./pages/More";
import { TodayPage } from "./pages/Today";
import { Icon } from "./icons";
import { ThemeSwitch } from "./theme";
import { LiveProvider, faceColour, firstInitial, useLive, usePresence, type OrderStats } from "./live";
import { AboutPage, ContactPage, JoinPage, Landing, PrivacyPage, TermsPage } from "./site/Site";

export const ROLE_LABEL = { OWNER: "Owner", OPERATOR: "Operator", VIEWER: "Viewer" } as const;

export function useSignOut() {
  const qc = useQueryClient();
  const nav = useNavigate();
  return useMutation({
    mutationFn: () => api("/v1/auth/logout", { method: "POST", body: {} }),
    onSettled: () => {
      qc.clear();
      nav("/login");
    },
  });
}

interface NavItem {
  to: string;
  label: string;
  short: string;
  icon: string;
  soon?: boolean;
  perm?: string;
}

const NAV: NavItem[] = [
  { to: "/today", label: "Today", short: "Today", icon: "home", perm: "orders.view" },
  { to: "/orders", label: "Orders", short: "Orders", icon: "orders", perm: "orders.view" },
  { to: "/conversations", label: "Chats", short: "Chats", icon: "chat" },
  { to: "/catalogue", label: "Products", short: "Products", icon: "box", perm: "catalogue.view" },
  { to: "/retailers", label: "Shops", short: "Shops", icon: "store", perm: "orders.view" },
  { to: "/integration", label: "Tally integration", short: "Tally", icon: "plug", soon: true },
  { to: "/staff", label: "Staff", short: "Staff", icon: "users", perm: "users.manage" },
];

/** Desktop: the navy top bar with the menu, live status, who is online and the account menu. */
function TopBar() {
  const me = useMe();
  const qc = useQueryClient();
  const nav = useNavigate();
  const signOut = useSignOut();
  const { connected } = useLive();
  const presence = usePresence();
  const canOrders = me.permissions.includes("orders.view");
  const stats = useQuery({ queryKey: ["orders-stats"], queryFn: () => api<OrderStats>("/v1/orders/stats"), enabled: canOrders, refetchInterval: 60_000 });
  const switchTenant = useMutation({
    mutationFn: (tenant_id: string) => api<Me>("/v1/auth/switch-tenant", { method: "POST", body: { tenant_id } }),
    onSuccess: () => {
      qc.clear();
      nav("/");
    },
  });
  const here = (presence.data?.staff ?? []).filter((p) => p.state !== "offline");
  const online = here.filter((p) => p.state === "online").length;
  return (
    <header className="topbar">
      <Link to="/" className="brand" aria-label="OrderLion home">
        <span className="brand-mark">
          <img className="mark-img" src={import.meta.env.BASE_URL + "favicon.svg"} alt="" />
        </span>
        <span style={{ minWidth: 0 }}>
          <span className="brand-name">OrderLion</span>
          <span className="tenant-name">{me.tenant?.name}</span>
        </span>
      </Link>
      <nav className="nav" aria-label="Main navigation">
        {NAV.filter((n) => !n.soon && (!n.perm || me.permissions.includes(n.perm))).map((n) => (
          <NavLink key={n.to} to={n.to}>
            <Icon name={n.icon} />
            {n.short}
            {n.to === "/orders" && (stats.data?.to_check ?? 0) > 0 && <span className="n">{stats.data!.to_check}</span>}
          </NavLink>
        ))}
      </nav>
      <span className="sp" />
      <div className="top-right">
        <span className={`live${connected ? "" : " off"}`} title={connected ? "Updates arrive by themselves" : "Reconnecting…"}>
          {connected ? "Live" : "Offline"}
        </span>
        {here.length > 0 && (
          <span className="faces" title={here.map((p) => `${p.display_name}: ${p.state}`).join(", ")}>
            {here.slice(0, 4).map((p) => (
              <span key={p.id} className={`face ${p.state}`} style={{ background: faceColour(p.id) }}>
                {firstInitial(p.display_name)}
              </span>
            ))}
            <span className="faces-n">{online} online</span>
          </span>
        )}
        <details className="me-menu">
          <summary aria-label="Account">
            <span className="face plain" style={{ background: faceColour(me.user.id) }}>
              {firstInitial(me.user.display_name)}
            </span>
          </summary>
          <div className="me-pop">
            <div>
              <div className="who">{me.user.display_name}</div>
              <div className="role">
                {ROLE_LABEL[me.role]} · {me.tenant?.name}
              </div>
            </div>
            {me.tenants.length > 1 && (
              <label className="field" style={{ margin: 0 }}>
                <span className="role">Distributor</span>
                <select className="select" value={me.tenant?.id} onChange={(e) => switchTenant.mutate(e.target.value)}>
                  {me.tenants.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <ThemeSwitch />
            <hr />
            <Link to="/integration" className="linkbtn muted">
              Tally integration (coming soon)
            </Link>
            <button className="btn small" onClick={() => signOut.mutate()}>
              Sign out
            </button>
          </div>
        </details>
      </div>
    </header>
  );
}

/** The phone's bottom tabs; everything else is under "More". */
export const PHONE_TABS = ["/today", "/orders", "/conversations"];

/** Phones: bottom tab bar with the four most used destinations; the rest live under "More". */
function TabBar() {
  const me = useMe();
  const tabs = NAV.filter((n) => PHONE_TABS.includes(n.to) && (!n.perm || me.permissions.includes(n.perm)));
  return (
    <nav className="tabbar" aria-label="Main navigation">
      {tabs.map((n) => (
        <NavLink key={n.to} to={n.to}>
          <Icon name={n.icon} size={22} />
          <span>{n.short}</span>
        </NavLink>
      ))}
      <NavLink to="/more">
        <Icon name="more" size={22} />
        <span>More</span>
      </NavLink>
    </nav>
  );
}

function Shell() {
  // An open chat on a phone is full screen, like WhatsApp: no tab bar under the composer.
  const chatOpen = useMatch("/conversations/:id") !== null;
  const orderOpen = useMatch("/orders/:id") !== null;
  const inThread = chatOpen || orderOpen;
  return (
    <LiveProvider>
    <div className={`shell${inThread ? " in-thread" : ""}`}>
      <TopBar />
      <main className="main">
        <Routes>
          <Route path="/today" element={<TodayPage />} />
          <Route path="/conversations" element={<ConversationsPage />} />
          <Route path="/conversations/:id" element={<ConversationsPage />} />
          <Route path="/staff" element={<UsersPage />} />
          <Route path="/more" element={<MorePage nav={NAV} />} />
          <Route path="/orders" element={<OrdersPage />} />
          <Route path="/orders/:id" element={<OrdersPage />} />
          <Route path="/catalogue" element={<CataloguePage />} />
          <Route path="/retailers" element={<RetailersPage />} />
          <Route
            path="/integration"
            element={
              <ComingSoon title="Tally integration" icon="plug" points={["Connector status", "Last product and price sync", "Sales Orders sent to Tally"]} />
            }
          />
          <Route path="*" element={<Home />} />
        </Routes>
      </main>
      <TabBar />
    </div>
    </LiveProvider>
  );
}

/** Start on Today for staff who see orders, otherwise on Conversations. */
function Home() {
  const me = useMe();
  return <Navigate to={me.permissions.includes("orders.view") ? "/today" : "/conversations"} replace />;
}

export function App() {
  return (
    <Routes>
      {/* The public website: visitors see it, signed-in staff are sent to their dashboard from "/". */}
      <Route path="/" element={<Landing />} />
      <Route path="/about" element={<AboutPage />} />
      <Route path="/contact" element={<ContactPage />} />
      <Route path="/join" element={<JoinPage />} />
      <Route path="/privacy" element={<PrivacyPage />} />
      <Route path="/terms" element={<TermsPage />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/accept-invite" element={<AcceptInvitePage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route
        path="/*"
        element={
          <RequireAuth>
            <Shell />
          </RequireAuth>
        }
      />
    </Routes>
  );
}
