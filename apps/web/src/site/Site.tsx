// The public OrderHippo website: home, about, contact / join, privacy, terms. Shown at the main
// address to visitors; signed-in staff are sent on to their dashboard. Wording describes only what
// the product really does today (no invented customers, prices or company details).
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, Navigate, NavLink, useLocation, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api, ApiError, type Me } from "../api";
import { meQuery } from "../auth";
import { Icon } from "../icons";
import { t, LanguageSelect, tk, tn, useLang } from "@fmcg/i18n";
import { Reveal, useReveal } from "./Motion";
import { FilmSection, Laptop, Phone, shot } from "./Showcase";
import { ParticleStory } from "./ParticleStory";
import "./site.css";

/** The shop (retailer) app: its own dev server locally, /shop/ when deployed. */
export const SHOP_URL = import.meta.env.DEV ? "http://localhost:5181/" : "/shop/";

interface Info {
  name: string;
  email: string | null;
  phone: string | null;
}
const useInfo = () => useQuery({ queryKey: ["public-info"], queryFn: () => api<Info>("/v1/public/info"), staleTime: Infinity });
const waLink = (phone: string) => `https://wa.me/${phone.replace(/\D/g, "")}`;

function Logo() {
  return (
    <Link to="/" className="site-logo" aria-label={t("OrderHippo home")}>
      <span className="site-mark" aria-hidden="true">
        <img className="mark-img" src={import.meta.env.BASE_URL + "favicon.svg"} alt="" />
      </span>
      OrderHippo
    </Link>
  );
}

/** The browser tab title for a website page (search engines get theirs from the server: apps/api/src/site-seo.ts). */
function useTitle(title?: string) {
  useEffect(() => {
    document.title = !title ? "OrderHippo" : title.includes("OrderHippo") ? title : `${title} · OrderHippo`;
  }, [title]);
}

/** Every page of the website shares the dark navy look of the home page. */
function SiteLayout({ children }: { children: ReactNode; dark?: boolean }) {
  const info = useInfo().data;
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  useEffect(() => {
    setOpen(false);
    window.scrollTo(0, 0);
  }, [loc.pathname]);
  return (
    <div className="site site-dark">
      <header className="site-head">
        <div className="site-wrap site-head-row">
          <Logo />
          <button className="site-menu-btn" aria-expanded={open} aria-label={t("Menu")} onClick={() => setOpen(!open)}>
            <Icon name={open ? "close" : "menu"} size={22} />
          </button>
          <nav className={`site-nav${open ? " open" : ""}`} aria-label={t("Website")}>
            <NavLink to="/" end>
              {t("Home")}</NavLink>
            <NavLink to="/about">{t("About us")}</NavLink>
            <NavLink to="/contact">{t("Contact")}</NavLink>
            <LanguageSelect className="site-lang" id="site-language" />
            <span className="site-nav-sep" />
            <a href={SHOP_URL}>{t("Shop app")}</a>
            <Link to="/login" className="site-btn ghost">
              {t("Dealer sign in")}</Link>
            <Link to="/join?as=dealer" className="site-btn">
              {t("Join as a dealer")}</Link>
          </nav>
        </div>
      </header>
      <main>{children}</main>
      <footer className="site-foot">
        <div className="site-wrap site-foot-grid">
          <div>
            <Logo />
            <p>{t("Orders from kirana shops to their distributors, in English, Tamil, Telugu, Hindi or Malayalam, typed or spoken.")}</p>
          </div>
          <div>
            <h4>{t("Product")}</h4>
            <Link to="/#dealers">{t("For dealers")}</Link>
            <Link to="/#shops">{t("For shops")}</Link>
            <Link to="/join?as=dealer">{t("Join as a dealer")}</Link>
            <a href={SHOP_URL}>{t("Shop app")}</a>
          </div>
          <div>
            <h4>{t("Company")}</h4>
            <Link to="/about">{t("About us")}</Link>
            <Link to="/contact">{t("Contact")}</Link>
            <Link to="/privacy">{t("Privacy")}</Link>
            <Link to="/terms">{t("Terms")}</Link>
          </div>
          <div>
            <h4>{t("Talk to us")}</h4>
            {info?.phone && (
              <a href={waLink(info.phone)} target="_blank" rel="noreferrer">
                {t("WhatsApp {phone}", { phone: info.phone })}
              </a>
            )}
            {info?.email && <a href={`mailto:${info.email}`}>{info.email}</a>}
            <Link to="/contact">{t("Send us a message")}</Link>
          </div>
        </div>
        <div className="site-wrap">
          <div className="site-copy">
            <span>{t("© {x} OrderHippo", { x: new Date().getFullYear() })}</span>
            <span>{t("Made for distributors and kirana shops in India")}</span>
          </div>
        </div>
      </footer>
    </div>
  );
}

/** "/": the website for visitors, the dashboard for signed-in staff. */
export function Landing() {
  // The website shows at once; a signed-in staff member is sent on when the check comes back.
  const me = useQuery({ ...meQuery(), retry: false });
  const m = me.data as Me | undefined;
  if (m) return <Navigate to={m.permissions.includes("orders.view") ? "/today" : "/conversations"} replace />;
  return <HomePage />;
}

const DEALER_POINTS: Array<[string, string, string]> = [
  ["check", tk("Every order checked"), tk("Products, pack sizes and rates are matched to your own price list and stock before anyone sees the order.")],
  ["orders", tk("Accept in one tap"), tk("Orders wait in one live queue, oldest first, each with a timer. Check the lines, accept or reject, and the next one opens.")],
  ["chat", tk("Understands how shops talk"), tk("English, Tamil, Telugu, Hindi or Malayalam, in any letters, with short forms and spelling mistakes. When unsure it asks the shop, never guesses.")],
  ["box", tk("Your catalogue, your rates"), tk("Upload your price list from Excel. Shops see only your rates; you decide who can order.")],
  ["users", tk("Your staff, your roles"), tk("Owners, operators and viewers each see what they need. Every change is recorded.")],
  ["lock", tk("Your data stays yours"), tk("Each dealer's shops, prices and orders are kept apart from every other dealer's.")],
];

const SHOP_POINTS: Array<[string, string, string]> = [
  ["mic", tk("Speak your order"), tk("Tap the mic and say it in your language. Check the text, then send.")],
  ["list", tk("See your rate and margin"), tk("The price list shows what you pay per piece, box and case, and your margin on MRP.")],
  ["store", tk("All your dealers in one app"), tk("Add each dealer with the access code they give you. Each one keeps its own chat and orders.")],
  ["orders", tk("Nothing is placed by mistake"), tk("You get an order summary first. It is placed only when you confirm.")],
];

function Points({ items }: { items: Array<[string, string, string]> }) {
  return (
    <ul className={`site-points${items.length === 4 ? " four" : ""}`}>
      {items.map(([icon, title, text], i) => (
        <li key={title} data-reveal="" style={{ ["--d" as string]: `${i * 80}ms` }}>
          <span className="site-point-icon" aria-hidden="true">
            <Icon name={icon} size={20} />
          </span>
          <h3>{t(title)}</h3>
          <p>{t(text)}</p>
        </li>
      ))}
    </ul>
  );
}

function DealerScreens() {
  const { lang } = useLang();
  return (
    <div className="sx-shots dealer">
      <Laptop src={shot("desk-queue", lang)} alt={t("The dealer's live order queue, oldest first, each order with a timer")} />
    </div>
  );
}

function ShopScreens() {
  const { lang } = useLang();
  return (
    <div className="sx-shots shop">
      <Phone src={shot("prices", lang)} alt={t("The shop's price list with their own rates and margin")} className="back" />
      <Phone src={shot("orders", lang)} alt={t("The shop's orders, each with its status")} className="front" />
    </div>
  );
}

function HomePage() {
  const loc = useLocation();
  const page = useRef<HTMLDivElement>(null);
  useReveal(page);
  useTitle();
  useEffect(() => {
    if (loc.hash) document.getElementById(loc.hash.slice(1))?.scrollIntoView();
  }, [loc.hash]);
  return (
    <SiteLayout dark>
      <div ref={page} className="ps-page">
      <ParticleStory />

      <section className="ps-sec" id="film">
        <div className="site-wrap">
          <p className="ps-k">{t("The film")}</p>
          <h2 className="ps-h2">{t("See it work,")} <em>{t("start to finish.")}</em></h2>
          <p className="ps-lead">{t("Real orders, start to finish: shops tap, speak and type their orders, and the dealer's desk accepts them.")}</p>
          <FilmSection />
        </div>
      </section>

      <section className="ps-sec" id="dealers">
        <div className="site-wrap">
          <p className="ps-k">{t("For dealers")}</p>
          <div className="site-split">
            <h2 className="ps-h2">{t("Less phone time.")} <em>{t("Fewer wrong orders.")}</em></h2>
            <Reveal className="site-split-media">
              <DealerScreens />
            </Reveal>
          </div>
          <Points items={DEALER_POINTS} />
        </div>
      </section>

      <section className="ps-sec" id="shops">
        <div className="site-wrap">
          <p className="ps-k">{t("For shops")}</p>
          <div className="site-split rev">
            <div>
              <h2 className="ps-h2">{t("Order from all your dealers")} <em>{t("in one place.")}</em></h2>
              <Points items={SHOP_POINTS} />
            </div>
            <Reveal className="site-split-media">
              <ShopScreens />
            </Reveal>
          </div>
          <p className="site-note">
            {t("Your dealer gives you an access code for your phone number. Already have one?")}{" "}
            <a href={SHOP_URL}>
              {t("Open the shop app")}{" "}<Icon name="chevron" size={14} />
            </a>
          </p>
        </div>
      </section>

      <section className="ps-final">
        <div className="site-wrap" data-reveal="">
          <h2 className="ps-h2">
            {t("See your own price list")}{" "}<em>{t("in OrderHippo.")}</em>
          </h2>
          <p className="ps-lead">{t("Send us your price list. We set up a demo desk with your products, so your team can try it on real orders before you decide.")}</p>
          <div className="ps-row center">
            <Link to="/join?as=dealer" className="ps-btn y">
              {t("Book a demo")}</Link>
            <Link to="/contact" className="ps-btn o">
              {t("Talk to us")}</Link>
          </div>
        </div>
      </section>
      </div>
    </SiteLayout>
  );
}

function Page({ title, lead, wide, children }: { title: string; lead?: string; wide?: boolean; children: ReactNode }) {
  useTitle(title);
  return (
    <SiteLayout>
      <section className="site-page">
        <div className={`site-wrap${wide ? "" : " narrow"}`}>
          <h1>{title}</h1>
          {lead && <p className="site-lead">{lead}</p>}
          {children}
        </div>
      </section>
    </SiteLayout>
  );
}

/** Any address that is not a page: a way back instead of a blank screen. */
export function NotFoundPage() {
  return (
    <Page title={t("Page not found")} lead={t("This address is not a page on OrderHippo. The link may be old or mistyped.")}>
      <div className="ps-row">
        <Link to="/" className="ps-btn y">
          {t("Go to the home page")}</Link>
        <Link to="/contact" className="ps-btn o">
          {t("Contact us")}</Link>
      </div>
    </Page>
  );
}

export function AboutPage() {
  return (
    <Page title={t("About OrderHippo")} lead={t("We build ordering software for the distributors who keep India's kirana shops stocked, and for the shops themselves.")}>
      <div className="site-prose">
        <p>
          {t("A distributor's day is full of orders that arrive by phone call, WhatsApp message and voice note, in Tamil, Telugu, Hindi, Malayalam, English and everything in between. Someone has to read each one, work out which product and which pack was meant, check the rate, and type it into the billing software. Mistakes cost money and trust.")}</p>
        <p>
          {t("OrderHippo does that first step for you. Shops order the way they already talk. OrderHippo matches every line to your own catalogue, asks the shop when something is unclear, and only puts an order in front of your staff once the shop has confirmed it.")}</p>
        <h2>{t("What we believe")}</h2>
        <ul>
          <li>
            <strong>{t("Never guess.")}</strong> {" "}{t("When OrderHippo is not sure which product a shop means, it asks. A wrong order is worse than a question.")}</li>
          <li>
            <strong>{t("People stay in charge.")}</strong> {" "}{t("Your staff approve every order. Prices come only from your price list, never from the assistant.")}</li>
          <li>
            <strong>{t("Built for the shop counter.")}</strong> {" "}{t("Big buttons, five languages, voice ordering, and pages that work on a basic phone.")}</li>
          <li>
            <strong>{t("Your data is yours.")}</strong> {" "}{t("Each dealer's shops, prices and orders are kept separate, and we do not sell data to anyone.")}</li>
        </ul>
        <h2>{t("Work with us")}</h2>
        <p>
          {t("We are onboarding our first distributors now. If you run a distribution business,")}{" "}<Link to="/join?as=dealer">{t("tell us about it")}</Link>{t(". If you run a shop, ask your dealer about OrderHippo, or")}{" "}<Link to="/join?as=shop">{t("leave your number")}</Link> {" "}{t("and we will let your dealer know.")}</p>
      </div>
    </Page>
  );
}

export function ContactPage() {
  const info = useInfo().data;
  return (
    <Page wide title={t("Contact us")} lead={t("Questions, a demo, or pricing for your business: send us your details and we will call or WhatsApp you back.")}>
      <div className="site-contact-grid">
        <aside className="site-contact-side">
          {info?.phone && (
            <a className="site-contact" href={waLink(info.phone)} target="_blank" rel="noreferrer">
              <Icon name="chat" size={20} />
              <span>
                <strong>{t("WhatsApp or call")}</strong>
                {info.phone}
              </span>
            </a>
          )}
          {info?.email && (
            <a className="site-contact" href={`mailto:${info.email}`}>
              <Icon name="mail" size={20} />
              <span>
                <strong>{t("Email")}</strong>
                {info.email}
              </span>
            </a>
          )}
          <h2>{t("What happens next")}</h2>
          <ol className="site-next">
            <li>
              <span>
                <strong>{t("We call you")}</strong>{t("within one working day, on the number you give.")}</span>
            </li>
            <li>
              <span>
                <strong>{t("We set it up together")}</strong>{t("your price list, your shops and your staff.")}</span>
            </li>
            <li>
              <span>
                <strong>{t("Your shops start ordering")}</strong>{t("with the access code you send them.")}</span>
            </li>
          </ol>
          <p className="site-signin">
            {t("Already using OrderHippo?")}{" "}<Link to="/login">{t("Dealer sign in")}</Link> · <a href={SHOP_URL}>{t("Shop app")}</a>
          </p>
        </aside>
        <JoinForm />
      </div>
    </Page>
  );
}

export function JoinPage() {
  return (
    <Page title={t("Join OrderHippo")} lead={t("Tell us a little about you. We reply within one working day.")}>
      <JoinForm />
    </Page>
  );
}

function JoinForm() {
  const [params] = useSearchParams();
  const [kind, setKind] = useState<"dealer" | "shop">(params.get("as") === "shop" ? "shop" : "dealer");
  const [f, setF] = useState({ name: "", business: "", phone: "", alt_phone: "", email: "", address_line: "", city: "", pincode: "", gstin: "", pan: "", message: "", website: "" });
  const [state, setState] = useState<"idle" | "sending" | "done">("idle");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setKind(params.get("as") === "shop" ? "shop" : "dealer"), [params]);
  // Sent with the form: a person needs a few seconds to fill it in, a script does not.
  const [openedAt] = useState(() => Date.now());
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setState("sending");
    setError(null);
    try {
      // A shop is not asked for PAN; anything typed there before switching is not sent.
      await api("/v1/public/leads", { method: "POST", body: { kind, ...f, pan: kind === "dealer" ? f.pan : "", elapsed_ms: Date.now() - openedAt } });
      setState("done");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("Could not send. Check your internet and try again."));
      setState("idle");
    }
  };
  if (state === "done") {
    return (
      <div className="site-form done" role="status">
        <span className="site-done-icon">
          <Icon name="check" size={26} />
        </span>
        <h2>{t("Thank you, {x}.", { x: f.name.split(" ")[0] })}</h2>
        <p>{t("We have your details and will call or WhatsApp you on {phone} within one working day.", { phone: f.phone })}</p>
      </div>
    );
  }
  return (
    <form className="site-form" onSubmit={submit}>
      <div className="site-kind" role="radiogroup" aria-label={t("I am")}>
        <button type="button" role="radio" aria-checked={kind === "dealer"} onClick={() => setKind("dealer")}>
          <strong>{t("I am a dealer / distributor")}</strong>
          <span>{t("I supply shops and want OrderHippo for my business")}</span>
        </button>
        <button type="button" role="radio" aria-checked={kind === "shop"} onClick={() => setKind("shop")}>
          <strong>{t("I run a shop")}</strong>
          <span>{t("I want to order from my dealers on OrderHippo")}</span>
        </button>
      </div>
      <div className="site-fields">
        <label>
          {t("Your name")}<input className="input" required minLength={2} maxLength={100} autoComplete="name" value={f.name} onChange={set("name")} />
        </label>
        <label>
          {kind === "dealer" ? t("Business / firm name") : t("Shop name")}
          <input className="input" required minLength={2} maxLength={160} autoComplete="organization" value={f.business} onChange={set("business")} />
        </label>
        <label>
          {t("Mobile (WhatsApp)")}<input className="input" required inputMode="tel" autoComplete="tel" placeholder="98765 43210" value={f.phone} onChange={set("phone")} />
        </label>
        <label>
          <span>
            {t("Second phone")}{" "}<span className="opt">{t("optional")}</span>
          </span>
          <input className="input" inputMode="tel" placeholder={t("Office or another mobile")} value={f.alt_phone} onChange={set("alt_phone")} />
        </label>
        <label className="wide">
          <span>
            {t("Email")}{" "}<span className="opt">{t("optional")}</span>
          </span>
          <input className="input" type="email" autoComplete="email" maxLength={200} value={f.email} onChange={set("email")} />
        </label>
        <label className="wide">
          {kind === "dealer" ? t("Business address") : t("Shop address")}
          <input className="input" required minLength={5} maxLength={300} autoComplete="street-address" placeholder={t("Door no., street, landmark")} value={f.address_line} onChange={set("address_line")} />
        </label>
        <label>
          {t("City or town")}<input className="input" required minLength={2} maxLength={80} autoComplete="address-level2" value={f.city} onChange={set("city")} />
        </label>
        <label>
          {t("PIN code")}<input className="input" required inputMode="numeric" maxLength={7} pattern="[1-9][0-9]{2} ?[0-9]{3}" title={t("6-digit PIN code")} autoComplete="postal-code" placeholder="600040" value={f.pincode} onChange={set("pincode")} />
        </label>
        <label>
          <span>
            GSTIN {kind === "shop" && <span className="opt">{t("optional")}</span>}
          </span>
          <input className="input" required={kind === "dealer"} maxLength={20} placeholder={t("33ABCDE1234F1Z5")} style={{ textTransform: "uppercase" }} value={f.gstin} onChange={set("gstin")} />
        </label>
        {kind === "dealer" && (
          <label>
            <span>
              {t("PAN")}{" "}<span className="opt">{t("taken from GSTIN if empty")}</span>
            </span>
            <input className="input" maxLength={12} placeholder={t("ABCDE1234F")} style={{ textTransform: "uppercase" }} value={f.pan} onChange={set("pan")} />
          </label>
        )}
        <label className="wide">
          <span>
            {kind === "dealer" ? t("Which companies do you distribute, and to how many shops?") : t("Which dealers do you buy from?")} <span className="opt">{t("optional")}</span>
          </span>
          <textarea className="input" rows={3} maxLength={1000} value={f.message} onChange={set("message")} />
        </label>
        {/* Spam trap: hidden from people, filled by bots. */}
        <label className="site-hp" aria-hidden="true">
          {t("Website")}<input tabIndex={-1} autoComplete="off" value={f.website} onChange={set("website")} />
        </label>
      </div>
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      <div className="site-form-foot">
        <p>
          {t("We use these details only to contact you about OrderHippo. See our")}{" "}<Link to="/privacy">{t("privacy notice")}</Link>.
        </p>
        <button className="site-btn big" disabled={state === "sending"}>
          {state === "sending" ? t("Sending…") : t("Send")}
        </button>
      </div>
    </form>
  );
}

const UPDATED = "27 November 2026";

export function PrivacyPage() {
  const info = useInfo().data;
  const contact = info?.email ? <a href={`mailto:${info.email}`}>{info.email}</a> : <Link to="/contact">{t("our contact page")}</Link>;
  return (
    <Page title={t("Privacy notice")} lead={t("Last updated {UPDATED}.", { UPDATED: UPDATED })}>
      <div className="site-prose">
        <p>
          {t("This notice explains what personal data OrderHippo handles, why, and the choices you have. It follows India's Digital Personal Data Protection Act, 2023.")}</p>
        <h2>{t("Who is responsible")}</h2>
        <p>
          {t("Each")}{" "}<strong>{t("dealer")}</strong> {" "}{t("(distributor) using OrderHippo decides which shops it serves and keeps its own records of them; for that data the dealer is responsible and OrderHippo processes it on the dealer's behalf. OrderHippo is responsible for the data of dealers' staff accounts and for details sent through this website.")}</p>
        <h2>{t("What we collect")}</h2>
        <ul>
          <li>
            <strong>{t("Shops:")}</strong> {" "}{t("shop name, contact name, mobile number and area (added by the dealer); the messages, voice orders and orders you send; the time and device you signed in from.")}</li>
          <li>
            <strong>{t("Dealer staff:")}</strong> {" "}{t("name, email, role, sign-in times, and the changes you make (approvals, prices, edits).")}</li>
          <li>
            <strong>{t("Website forms:")}</strong> {" "}{t("the name, phone, email, city and message you send us.")}</li>
        </ul>
        <h2>{t("Why we use it")}</h2>
        <ul>
          <li>{t("To take, check and pass on orders between a shop and its dealer.")}</li>
          <li>{t("To show a shop its dealer's price list and its own orders.")}</li>
          <li>{t("To keep accounts secure (sign-in, fraud and abuse prevention) and keep a record of who changed what.")}</li>
          <li>{t("To reply to you when you contact us.")}</li>
        </ul>
        <p>{t("We do not sell personal data and we do not use it for advertising.")}</p>
        <h2>{t("Who processes it for us")}</h2>
        <ul>
          <li>
            <strong>OpenAI</strong> {" "}{t("reads order messages to work out the products and quantities, and turns voice orders into text. Voice recordings are not kept after they are turned into text.")}</li>
          <li>
            <strong>{t("Railway")}</strong> {" "}{t("hosts the service and its database.")}</li>
          <li>
            <strong>Brevo</strong> {" "}{t("sends password-reset emails.")}</li>
        </ul>
        <p>{t("Some of these providers process data outside India.")}</p>
        <h2>{t("How long we keep it")}</h2>
        <p>
          {t("OrderHippo keeps a full record of orders, chats, shop and dealer details, and every change made to them, so that any order can be checked later. When something is removed in the app (a shop, a staff member, a product detail, a sign-up), it is hidden from the screens and marked as removed in our records, not erased.")}</p>
        <ul>
          <li>{t("Orders: at least 8 years, because they are business and tax records.")}</li>
          <li>{t("Chat messages, shop and dealer details: for as long as the dealer uses OrderHippo.")}</li>
          <li>{t("Website enquiries: for as long as we may need them to talk to you.")}</li>
        </ul>
        <h2>{t("Your rights")}</h2>
        <p>
          {tn("You can ask to see, correct or delete your personal data, or withdraw consent. Shops can also ask their dealer directly. Write to {contact}; we reply within 30 days. If you are not satisfied, you may complain to the Data Protection Board of India.", { contact })}</p>
        <h2>{t("Security")}</h2>
        <p>
          {t("Data is sent over encrypted connections, each dealer's data is kept separate in the database, passwords are stored only as secure hashes, and App admin accounts need two-step sign-in.")}</p>
        <h2>{t("Changes")}</h2>
        <p>{t("If we change this notice we will update the date above, and tell dealers about important changes.")}</p>
      </div>
    </Page>
  );
}

export function TermsPage() {
  const info = useInfo().data;
  const contact = info?.email ? <a href={`mailto:${info.email}`}>{info.email}</a> : <Link to="/contact">{t("our contact page")}</Link>;
  return (
    <Page title={t("Terms of use")} lead={t("Last updated {UPDATED}.", { UPDATED: UPDATED })}>
      <div className="site-prose">
        <h2>{t("The service")}</h2>
        <p>
          {t("OrderHippo helps shops send orders to their dealers and helps dealers check and approve them. OrderHippo is not a party to any sale: the contract for goods, prices, schemes, delivery, payment and invoices is between the shop and its dealer.")}</p>
        <h2>{t("Orders and prices")}</h2>
        <ul>
          <li>{t("An order is placed only when the shop confirms the order summary. Until the dealer accepts it, the shop can change it.")}</li>
          <li>{t("Rates shown come from the dealer's price list. The dealer's final bill may differ (schemes, taxes, stock).")}</li>
          <li>{t("The order copy shown in the app is not a tax invoice.")}</li>
        </ul>
        <h2>{t("Accounts")}</h2>
        <ul>
          <li>{t("Keep your password and access code private. You are responsible for what is done with your account.")}</li>
          <li>{t("Dealers decide which shops and staff can use OrderHippo with them, and can remove access at any time.")}</li>
          <li>{t("We may suspend accounts that are misused, for example for spam, fraud or attempts to break the service.")}</li>
        </ul>
        <h2>{t("Fair use")}</h2>
        <p>{t("Do not try to access other people's data, overload the service, or use it to send anything unlawful.")}</p>
        <h2>{t("Availability and liability")}</h2>
        <p>
          {t("We work to keep OrderHippo available and accurate, but we cannot promise it will always be uninterrupted or error-free. Staff should check orders before approving them. To the extent the law allows, OrderHippo is not liable for indirect losses or for the goods and payments between shops and dealers.")}</p>
        <h2>{t("Pricing")}</h2>
        <p>{t("Pricing for dealers is agreed separately. Contact us for details.")}</p>
        <h2>{t("Contact")}</h2>
        <p>{tn("Questions about these terms: {contact}.", { contact })}</p>
      </div>
    </Page>
  );
}
