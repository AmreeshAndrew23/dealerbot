// The customer app. A shop owner signs in with their phone number and a dealer's access code, and
// can add more dealers (distributors) with their codes. For each dealer: chat (with the order
// assistant or the dealer's staff), the dealer's price list with a cart, and orders. Across dealers:
// all orders, and the account. Laid out as a web app: a top bar, the dealers in a sidebar and the
// open screen beside it (on a narrow window the sidebar folds into the overview). Screens are
// addressed by the URL hash, so the browser's back button and reloads work:
//   #/                 overview         #/d/:dealer/chat         chat with one dealer
//   #/orders           all orders       #/d/:dealer/prices       that dealer's price list (+ cart)
//   #/account          account          #/d/:dealer/orders[/:id] that dealer's orders
//   #/add              add a dealer
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type FormEvent } from "react";
import { api, ApiError, type Me } from "./api";
import { CartProvider, useCart } from "./cart";
import { Icon, go, initials, useRoute, useWide, type IconName } from "./ui";
import { AddDealer, DealerSidebar, Overview } from "./screens/Dealers";
import { DealerScreen } from "./screens/Dealer";
import { AllOrders } from "./screens/Orders";
import { Account } from "./screens/Account";
import { t, LanguageSelect } from "@fmcg/i18n";

export function App() {
  const qc = useQueryClient();
  // Signed out, nothing re-checks on a timer or on coming back to the tab: each re-check used to
  // swap the sign-in form for "Loading…" and wipe what was typed into it.
  const me = useQuery({
    queryKey: ["me"],
    queryFn: () => api<Me>("/me"),
    retry: false,
    refetchInterval: (q) => (q.state.data ? 15_000 : false),
    refetchOnWindowFocus: (q) => !!q.state.data,
  });
  const signedOut = me.error instanceof ApiError && me.error.status === 401;
  // Only the very first check shows the splash; later ones keep the current screen mounted.
  if (me.isPending && me.data === undefined && me.errorUpdateCount === 0) return <div className="splash">{t("Loading…")}</div>;
  if (signedOut || !me.data || me.data.dealers.length === 0) {
    if (me.error && !signedOut) {
      return (
        <div className="splash">
          <p>{t("Could not reach the server.")}</p>
          <button className="btn primary" onClick={() => me.refetch()}>
            {t("Try again")}</button>
        </div>
      );
    }
    return <Login onDone={(m) => (qc.setQueryData<Me>(["me"], m), go("/", true))} />;
  }
  return (
    <CartProvider>
      <Shell me={me.data} />
    </CartProvider>
  );
}

function Login({ onDone }: { onDone: (me: Me) => void }) {
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const login = useMutation({ mutationFn: () => api<Me>("/login", { method: "POST", body: { phone, code } }), onSuccess: onDone });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    login.mutate();
  };
  return (
    <div className="login">
      <section className="login-hero" aria-hidden="true">
        <span className="logo">
          <img className="mark-img" src={import.meta.env.BASE_URL + "favicon.svg"} alt="" />
        </span>
        <h2>{t("All your distributors in one place")}</h2>
        <ul>
          <li>{t("See each dealer's price list, your rates and margins")}</li>
          <li>{t("Order from the price list or by chat, in English, Tamil, Telugu, Hindi or Malayalam")}</li>
          <li>{t("Follow every order until the dealer accepts it")}</li>
        </ul>
      </section>
      <form className="card" onSubmit={submit}>
        <LanguageSelect className="lang-select login-lang" id="login-language" />
        <span className="logo" aria-hidden="true">
          <img className="mark-img" src={import.meta.env.BASE_URL + "favicon.svg"} alt="" />
        </span>
        <h1>{t("Order from your dealers")}</h1>
        <p className="sub">{t("Sign in with your shop's phone number and the access code a dealer sent you. You can add your other dealers after signing in.")}</p>
        <div className="field">
          <label htmlFor="phone">{t("Phone number")}</label>
          <input id="phone" className="input" inputMode="tel" autoComplete="tel" required placeholder="98765 43210" value={phone} onChange={(e) => setPhone(e.target.value)} />
          <span className="hint">{t("Outside India, start with the country code (+1…).")}</span>
        </div>
        <div className="field">
          <label htmlFor="code">{t("Access code")}</label>
          <input id="code" className="input code" inputMode="numeric" autoComplete="one-time-code" required maxLength={6} placeholder={t("6 digits")} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} />
        </div>
        {login.error && (
          <p className="error-text" role="alert">
            {login.error instanceof ApiError ? login.error.message : t("Could not reach the server. Check your internet and try again.")}
          </p>
        )}
        <button className="btn primary wide" disabled={login.isPending}>
          {login.isPending ? t("Signing in…") : t("Sign in")}
        </button>
      </form>
    </div>
  );
}

/** The dealer the phone's Chat and Prices tabs open when no dealer is on screen: the last one used. */
const LAST = "fmcg-shop-last-dealer";
const lastDealer = () => {
  try {
    return localStorage.getItem(LAST);
  } catch {
    return null;
  }
};

function Shell({ me }: { me: Me }) {
  const wide = useWide();
  const cart = useCart();
  const { parts, query } = useRoute();
  const [section = "", dealerId, tab, sub] = parts;
  const dealer = section === "d" ? me.dealers.find((d) => d.id === dealerId) : undefined;
  useEffect(() => {
    if (!dealer) return;
    try {
      localStorage.setItem(LAST, dealer.id);
    } catch {
      /* private mode */
    }
  }, [dealer]);
  if (section === "d" && !dealer) {
    // A dealer that was removed (or a stale link): back to the overview.
    queueMicrotask(() => go("/", true));
    return null;
  }
  const page = section === "orders" || section === "account" || section === "add" ? section : section === "d" ? "dealer" : "home";
  const unread = me.dealers.reduce((n, d) => n + d.unread, 0);
  const tabId = tab === "prices" || tab === "orders" ? tab : "chat";
  const content = (
    <>
      {dealer && <DealerScreen me={me} dealer={dealer} tab={tabId} orderId={tabId === "orders" ? sub : undefined} query={query} />}
      {page === "home" && <Overview me={me} />}
      {page === "orders" && <AllOrders />}
      {page === "account" && <Account me={me} />}
      {page === "add" && <AddDealer />}
    </>
  );

  if (!wide) {
    // Phone: one slim bar on top, the main sections along the bottom within thumb reach.
    const current = dealer ?? me.dealers.find((d) => d.id === lastDealer()) ?? me.dealers[0]!;
    const inCart = cart.items(current.id).filter((i) => i.qty > 0).length;
    const title = page === "orders" ? t("All orders") : page === "account" ? t("Account") : page === "add" ? t("Add a dealer") : me.dealers[0]!.shop_name;
    const tabs: Array<{ id: string; on: boolean; path: string; icon: IconName; label: string; badge?: number }> = [
      { id: "home", on: page === "home" || page === "add", path: "/", icon: "home", label: t("Home"), badge: me.dealers.length > 1 ? unread : 0 },
      { id: "chat", on: !!dealer && tabId === "chat", path: `/d/${current.id}/chat`, icon: "chat", label: t("Chat"), badge: current.unread },
      { id: "prices", on: !!dealer && tabId === "prices", path: `/d/${current.id}/prices`, icon: "list", label: t("Prices"), badge: inCart },
      {
        id: "orders",
        on: page === "orders" || (!!dealer && tabId === "orders"),
        path: dealer ? `/d/${dealer.id}/orders` : "/orders",
        icon: "orders",
        label: t("Orders"),
        badge: dealer ? dealer.waiting_orders : 0,
      },
    ];
    return (
      <div className="web phone">
        <header className="topbar slim">
          {dealer ? (
            <button className="bar-who" onClick={() => go("/")} aria-label={me.dealers.length > 1 ? t("Switch dealer") : t("Home")}>
              <span className="avatar small" aria-hidden="true">
                {initials(dealer.name)}
              </span>
              <span className="bar-text">
                <strong>{dealer.name}</strong>
                <span>
                  {dealer.with_staff ? t("Staff are replying") : t("As {shop_name}", { shop_name: dealer.shop_name })}
                  {me.dealers.length > 1 ? t(" · tap to switch") : ""}
                </span>
              </span>
            </button>
          ) : (
            <span className="bar-who">
              <span className="logo" aria-hidden="true">
                <img className="mark-img" src={import.meta.env.BASE_URL + "favicon.svg"} alt="" />
              </span>
              <span className="bar-text">
                <strong>{title}</strong>
                <span>{me.phone}</span>
              </span>
            </span>
          )}
          <button className="btn ghost bar-btn" aria-label={t("Account")} aria-current={page === "account" ? "page" : undefined} onClick={() => go("/account")}>
            <Icon name="user" />
          </button>
        </header>
        <main className="main">{content}</main>
        <nav className="bottom-tabs" aria-label={t("Sections")}>
          {tabs.map((x) => (
            <button key={x.id} aria-current={x.on ? "page" : undefined} onClick={() => go(x.path, !!dealer && x.path.startsWith(`/d/${dealer.id}/`))}>
              <span className="tab-icon">
                <Icon name={x.icon} size={23} />
                {!!x.badge && <span className="dot-count">{x.badge > 99 ? "99+" : x.badge}</span>}
              </span>
              <span>{x.label}</span>
            </button>
          ))}
        </nav>
      </div>
    );
  }

  const nav: Array<{ id: string; path: string; icon: IconName; label: string }> = [
    { id: "home", path: "/", icon: "home", label: t("Overview") },
    { id: "orders", path: "/orders", icon: "orders", label: t("All orders") },
    { id: "account", path: "/account", icon: "user", label: t("Account") },
  ];
  return (
    <div className="web">
      <header className="topbar">
        <button className="brand" onClick={() => go("/")}>
          <span className="logo" aria-hidden="true">
            <img className="mark-img" src={import.meta.env.BASE_URL + "favicon.svg"} alt="" />
          </span>
          <span className="brand-name">OrderHippo</span>
        </button>
        <nav className="topnav" aria-label={t("Sections")}>
          {nav.map((x) => (
            <button key={x.id} aria-current={page === x.id ? "page" : undefined} onClick={() => go(x.path)}>
              <Icon name={x.icon} size={18} />
              <span>{x.label}</span>
            </button>
          ))}
        </nav>
        <div className="me-chip">
          <strong>{me.dealers[0]!.shop_name}</strong>
          <span>{me.phone}</span>
        </div>
      </header>
      <div className="web-body">
        {/* One dealer: the header already names it, so the list would only take room. */}
        {me.dealers.length > 1 && (
          <aside className="sidebar" aria-label={t("Your dealers")}>
            <DealerSidebar me={me} current={dealer?.id} />
          </aside>
        )}
        <main className="main">{content}</main>
      </div>
    </div>
  );
}
