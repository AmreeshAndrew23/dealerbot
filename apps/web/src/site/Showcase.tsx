// Website showcase (6 Dec 2026): real screens of the app in realistic phone and laptop frames,
// a scroll story that follows one real order from the shop's phone to the dealer's desk, and the
// one-minute film. Screens are pictures of the real app (public/site/<lang>/*.webp), shown in the
// visitor's language when we have it. The film loads only when someone presses play.
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as RPointerEvent, type ReactNode } from "react";
import { LANGS, t, tk, useLang, type Lang } from "@fmcg/i18n";
import { Icon } from "../icons";

const reduced = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
const SHOT_LANGS: Lang[] = ["en", "ta", "te", "hi", "ml"];
export type Shot = "prices" | "cart" | "summary" | "sent" | "accepted" | "orders" | "desk" | "desk-queue" | "desk-accepted" | "voice" | "heard" | "typed" | "typed-summary";
/** Voice and typed screens exist in English and Tamil only. */
const WAY_LANGS: Lang[] = ["en", "ta"];
const WAY_SHOTS: Shot[] = ["voice", "heard", "typed", "typed-summary"];
/** A real screen of the app, in the visitor's language when we have pictures for it. */
export const shot = (name: Shot, l: Lang) => `/site/${(WAY_SHOTS.includes(name) ? WAY_LANGS : SHOT_LANGS).includes(l) ? l : "en"}/${name}.webp`;
/** Small and full copies of a screen, so phones on mobile data download the small one. */
export const shotSet = (name: Shot, l: Lang) => {
  const full = shot(name, l), wide = name.startsWith("desk");
  return `${full.replace(/\.webp$/, "-s.webp")} ${wide ? 820 : 420}w, ${full} ${wide ? 1600 : 780}w`;
};
const FILM: Partial<Record<Lang, string>> = { en: "/media/orderhippo-film-en.mp4", ta: "/media/orderhippo-film-ta.mp4" };

/**
 * A real screenshot that a mouse can read up close: hovering shows a round magnifier with the
 * same picture at `zoom`×, so dense screens stay readable inside small device frames.
 * Touch screens and reduced motion get the plain picture.
 */
function ScreenImg({ src, alt, width, height, eager, zoom }: { src: string; alt: string; width: number; height: number; eager?: boolean; zoom: number }) {
  const lens = useRef<HTMLSpanElement>(null);
  const move = (e: RPointerEvent<HTMLImageElement>) => {
    const L = lens.current;
    if (!L || e.pointerType !== "mouse") return;
    const img = e.currentTarget, r = img.getBoundingClientRect();
    const fx = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), fy = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
    const W = img.offsetWidth, H = img.offsetHeight, R = L.offsetWidth / 2;
    L.style.left = `${img.offsetLeft + fx * W}px`;
    L.style.top = `${img.offsetTop + fy * H}px`;
    L.style.backgroundSize = `${W * zoom}px ${H * zoom}px`;
    L.style.backgroundPosition = `${R - fx * W * zoom}px ${R - fy * H * zoom}px`;
  };
  const show = (on: boolean) => (e: RPointerEvent<HTMLImageElement>) => {
    if (e.pointerType === "mouse" && !reduced()) lens.current?.classList.toggle("on", on);
  };
  return (
    <>
      <img src={src} srcSet={src.startsWith("/site/") ? `${src.replace(/\.webp$/, "-s.webp")} ${width > 1000 ? 820 : 420}w, ${src} ${width > 1000 ? 1600 : 780}w` : undefined} sizes={width > 1000 ? "(max-width: 760px) 90vw, 640px" : "(max-width: 760px) 45vw, 300px"} alt={alt} width={width} height={height} loading={eager ? "eager" : "lazy"} decoding="async" {...(eager ? { fetchPriority: "high" } : {})} onPointerMove={move} onPointerEnter={show(true)} onPointerLeave={show(false)} />
      <span className="dv-lens" ref={lens} style={{ backgroundImage: `url(${src})` }} aria-hidden="true" />
    </>
  );
}

export function Phone({ src, alt, eager, className = "", style, children }: { src: string; alt: string; eager?: boolean; className?: string; style?: CSSProperties; children?: ReactNode }) {
  return (
    <div className={`dv-phone ${className}`} style={style}>
      <i className="dv-btn a" aria-hidden="true" />
      <i className="dv-btn b" aria-hidden="true" />
      <i className="dv-btn c" aria-hidden="true" />
      <div className="dv-screen">
        <span className="dv-status" aria-hidden="true">
          <b>9:41</b>
          <span className="dv-status-ic">
            <svg viewBox="0 0 18 12"><rect x="0" y="8" width="3" height="4" rx="1" fill="currentColor" /><rect x="5" y="5" width="3" height="7" rx="1" fill="currentColor" /><rect x="10" y="2.5" width="3" height="9.5" rx="1" fill="currentColor" /><rect x="15" y="0" width="3" height="12" rx="1" fill="currentColor" /></svg>
            <svg viewBox="0 0 26 12"><rect x="0.5" y="0.5" width="22" height="11" rx="3" fill="none" stroke="currentColor" opacity="0.45" /><rect x="2" y="2" width="16" height="8" rx="1.8" fill="currentColor" /><rect x="23.5" y="4" width="2" height="4" rx="1" fill="currentColor" opacity="0.45" /></svg>
          </span>
        </span>
        <ScreenImg src={src} alt={alt} width={390} height={844} eager={eager} zoom={2.4} />
        <span className="dv-island" aria-hidden="true" />
        <span className="dv-glare" aria-hidden="true" />
        {children}
      </div>
    </div>
  );
}

export function Laptop({ src, alt, eager, className = "", children }: { src: string; alt: string; eager?: boolean; className?: string; children?: ReactNode }) {
  return (
    <div className={`dv-laptop ${className}`}>
      <div className="dv-lid">
        <i className="dv-cam" aria-hidden="true" />
        <div className="dv-screen">
          <ScreenImg src={src} alt={alt} width={1440} height={900} eager={eager} zoom={2.2} />
          <span className="dv-glare" aria-hidden="true" />
          {children}
        </div>
      </div>
      <div className="dv-base" aria-hidden="true" />
    </div>
  );
}

/** Leans its child back, then brings it flat as the page scrolls (not for reduced motion). */
function useScrollTilt() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || reduced()) return;
    let raf = 0;
    const set = () => {
      const r = el.getBoundingClientRect();
      const p = Math.min(1, Math.max(0, 1 - (r.top - window.innerHeight * 0.18) / (window.innerHeight * 0.55)));
      el.style.setProperty("--tilt", `${(16 * (1 - p)).toFixed(2)}deg`);
      el.style.setProperty("--grow", (0.9 + 0.1 * p).toFixed(3));
    };
    const on = () => (cancelAnimationFrame(raf), (raf = requestAnimationFrame(set)));
    set();
    window.addEventListener("scroll", on, { passive: true });
    window.addEventListener("resize", on);
    return () => (window.removeEventListener("scroll", on), window.removeEventListener("resize", on), cancelAnimationFrame(raf));
  }, []);
  return ref;
}

type Mode = "tap" | "voice" | "typed";
const MODE: Record<Mode, { icon: string; label: string }> = {
  tap: { icon: "list", label: tk("Tapped") },
  voice: { icon: "mic", label: tk("Spoken") },
  typed: { icon: "chat", label: tk("Typed") },
};
/** Made-up shops for the moving picture on the desk; not customers. */
const FEED: Array<{ shop: string; mode: Mode; lines: number; amount: string }> = [
  { shop: "Ganesh Provisions", mode: "voice", lines: 6, amount: "4,830" },
  { shop: "Anbu Super Market", mode: "tap", lines: 14, amount: "12,460" },
  { shop: "Meena Super Store", mode: "typed", lines: 3, amount: "4,179" },
  { shop: "Velmurugan Stores", mode: "tap", lines: 9, amount: "7,215" },
  { shop: "Sri Devi Traders", mode: "voice", lines: 4, amount: "3,906" },
  { shop: "Lakshmi Stores", mode: "typed", lines: 7, amount: "6,192" },
];
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

/** New orders slide in at the top, each with its waiting timer, like the real desk. */
function LiveFeed() {
  const still = reduced();
  const [n, setN] = useState(3);
  const [now, setNow] = useState(0);
  useEffect(() => {
    if (still) return;
    const tick = setInterval(() => setNow((x) => x + 1), 1000);
    const add = setInterval(() => setN((x) => x + 1), 3400);
    return () => (clearInterval(tick), clearInterval(add));
  }, [still]);
  // The newest four: order k arrived at (k - 3) * 3.4 s, and the first three were already waiting.
  const shown = Array.from({ length: 4 }, (_, i) => n - 1 - i).filter((k) => k >= 0);
  return (
    <div className="sx-feed" aria-hidden="true">
      <div className="sx-feed-head">
        <span className="site-live">{t("Live")}</span>
        <b>{t("New orders")}</b>
      </div>
      <ol>
        {shown.map((k, i) => {
          const o = FEED[k % FEED.length]!;
          const age = Math.max(0, Math.round(now - (k - 3) * 3.4) + (k < 3 ? (3 - k) * 41 : 0));
          return (
            <li key={k} className={i === 0 && k >= 3 ? "new" : ""}>
              <span className={`sx-feed-ic ${o.mode}`}>
                <Icon name={MODE[o.mode].icon} size={15} />
              </span>
              <span className="sx-feed-main">
                <b>{o.shop}</b>
                <small>
                  {t(MODE[o.mode].label)} · {t("{n} lines", { n: o.lines })}
                </small>
              </span>
              <span className="sx-feed-side">
                <b>₹{o.amount}</b>
                <small className={age > 120 ? "late" : ""}>{mmss(age)}</small>
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** Hero: the dealer's desk on a big laptop, the shop's phone in front, new orders arriving live. */
export function HeroStage() {
  const { lang } = useLang();
  const ref = useScrollTilt();
  return (
    <div className="sx-stage" ref={ref}>
      <div className="sx-stage-in">
        <Laptop src={shot("desk", lang)} alt={t("The dealer's order desk: a live queue of shop orders, with the open order ready to accept")} eager className="sx-hero-laptop" />
        <Phone src={shot("summary", lang)} alt={t("The shop app: the order summary the shop confirms")} eager className="sx-hero-phone" />
        <LiveFeed />
        <p className="sx-zoom-hint" aria-hidden="true">
          <Icon name="search" size={15} />
          {t("Point at any screen to see it up close")}
        </p>
        <div className="sx-chip b" aria-hidden="true">
          <span className="sx-chip-ic ok">
            <Icon name="check" size={16} />
          </span>
          <span>
            <b>{t("Accepted")}</b>
            <small>ORD-000007 · 0:58</small>
          </span>
        </div>
      </div>
    </div>
  );
}

/** "Watch the film" opens the film over the page; it loads only then. */
export function FilmButton({ className = "" }: { className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={`sx-play ${className}`} onClick={() => setOpen(true)}>
        <span className="sx-play-ic" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="18" height="18"><path d="M8 5.5v13l11-6.5z" fill="currentColor" /></svg>
        </span>
        {t("Watch the film")}
      </button>
      {open && <FilmDialog onClose={() => setOpen(false)} />}
    </>
  );
}

function FilmDialog({ onClose }: { onClose: () => void }) {
  const { lang } = useLang();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    d?.showModal();
    return () => d?.close();
  }, []);
  return (
    <dialog ref={ref} className="sx-film-dialog" onClose={onClose} onClick={(e) => e.target === ref.current && onClose()} aria-label={t("OrderHippo film")}>
      <button type="button" className="sx-film-x" onClick={onClose} aria-label={t("Close")}>
        <Icon name="close" size={22} />
      </button>
      <video src={FILM[lang] ?? FILM.en} poster={`/media/orderhippo-film-${lang === "ta" ? "ta" : "en"}.jpg`} controls autoPlay playsInline preload="auto" />
    </dialog>
  );
}

/** The film section: a big poster that plays the film in place. */
export function FilmSection() {
  const { lang } = useLang();
  const [play, setPlay] = useState(false);
  const l = lang === "ta" ? "ta" : "en";
  return (
    <div className="sx-film" data-reveal="">
      {play ? (
        <video src={FILM[lang] ?? FILM.en} controls autoPlay playsInline />
      ) : (
        <button type="button" className="sx-film-poster" onClick={() => setPlay(true)} aria-label={t("Play the film")}>
          <img src={`/media/orderhippo-film-${l}.jpg`} alt="" loading="lazy" decoding="async" width={1280} height={720} />
          <span className="sx-film-btn" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="38" height="38"><path d="M8 5.5v13l11-6.5z" fill="currentColor" /></svg>
          </span>
          <span className="sx-film-len">{l === "ta" ? "1:19" : "1:16"}</span>
        </button>
      )}
    </div>
  );
}

const WAYS: Array<{ icon: string; title: string; text: string; screen: Shot; alt: string }> = [
  { icon: "orders", title: tk("Tap"), text: tk("Pick from your price list, at the shop's own rates. Plus and minus, done."), screen: "prices", alt: tk("The shop picks items from the dealer's price list") },
  { icon: "mic", title: tk("Speak"), text: tk("Say the order in their own language. They check the words, fix any slip, and send."), screen: "heard", alt: tk("The shop checks the words the app heard, then sends") },
  { icon: "chat", title: tk("Type"), text: tk("Type it like a message, short forms and all. OrderHippo turns it into clean lines."), screen: "typed-summary", alt: tk("A typed order turned into a summary the shop confirms") },
];

/** Three ways a shop can order: tap, speak or type. Every one ends in a summary the shop confirms. */
export function WaysToOrder() {
  const { lang } = useLang();
  return (
    <div className="sx-ways">
      {WAYS.map((w, i) => (
        <figure key={w.title} className="sx-way" data-reveal="" style={{ "--d": `${i * 110}ms` } as CSSProperties}>
          <Phone src={shot(w.screen, lang)} alt={t(w.alt)} />
          <figcaption>
            <span className="sx-way-ic"><Icon name={w.icon} size={20} /></span>
            <b>{t(w.title)}</b>
            <span>{t(w.text)}</span>
          </figcaption>
        </figure>
      ))}
    </div>
  );
}

const STORY: Array<{ title: string; text: string; screen: Shot; on: "phone" | "laptop" }> = [
  { title: tk("The shop orders"), text: tk("In the OrderHippo app: by chat, by voice or from your price list. No setup for the shop beyond a code."), screen: "prices", on: "phone" },
  { title: tk("OrderHippo checks it"), text: tk("Matches every product and pack to your catalogue, shows the shop a summary, and waits for their YES."), screen: "summary", on: "phone" },
  { title: tk("It lands in your queue"), text: tk("Live, oldest first, with a timer on every order so nothing waits too long."), screen: "desk", on: "laptop" },
  { title: tk("Your staff accept it"), text: tk("Everyone sees who is on which order. The shop sees the result straight away."), screen: "accepted", on: "phone" },
];

/** How it works: steps on one side; the real screens change on the other as you scroll. */
export function Story() {
  const { lang } = useLang();
  const [step, setStep] = useState(0);
  const items = useRef<Array<HTMLLIElement | null>>([]);
  useEffect(() => {
    if (!("IntersectionObserver" in window)) return;
    const io = new IntersectionObserver(
      (es) => es.forEach((e) => e.isIntersecting && setStep(Number((e.target as HTMLElement).dataset.step))),
      { rootMargin: "-45% 0px -45% 0px" },
    );
    items.current.forEach((el) => el && io.observe(el));
    return () => io.disconnect();
  }, []);
  const cur = STORY[step]!;
  const phoneShot = STORY.slice(0, step + 1).filter((s) => s.on === "phone").at(-1)!.screen;
  return (
    <div className="sx-story">
      <ol className="sx-story-steps">
        {STORY.map((s, i) => (
          <li key={s.title} data-step={i} ref={(el) => void (items.current[i] = el)} className={i === step ? "on" : ""}>
            <span className="sx-story-n">{String(i + 1).padStart(2, "0")}</span>
            <h3>{t(s.title)}</h3>
            <p>{t(s.text)}</p>
            {/* On phones the screen sits under its step. */}
            <div className="sx-story-inline" aria-hidden="true">
              {s.on === "phone" ? <Phone src={shot(s.screen, lang)} alt="" /> : <Laptop src={shot(s.screen, lang)} alt="" />}
            </div>
          </li>
        ))}
      </ol>
      <div className="sx-story-view" aria-hidden="true">
        <div className={`sx-story-stage on-${cur.on}`}>
          <Laptop src={shot("desk", lang)} alt="" className="sx-story-laptop" />
          <div className="sx-story-phone-wrap">
            {(["prices", "summary", "accepted"] as Shot[]).map((s) => (
              <Phone key={s} src={shot(s, lang)} alt="" className={`sx-story-phone${s === phoneShot ? " on" : ""}`} />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Languages: the same real price list in each language; changes by itself until someone picks. */
export function LanguagePhones() {
  const [i, setI] = useState(1);
  const [held, setHeld] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const langs = LANGS.filter((l) => SHOT_LANGS.includes(l.code));
  useEffect(() => {
    if (held || reduced()) return;
    let visible = false;
    const io = new IntersectionObserver(([e]) => void (visible = !!e?.isIntersecting));
    if (ref.current) io.observe(ref.current);
    const id = setInterval(() => visible && setI((x) => (x + 1) % langs.length), 2600);
    return () => (clearInterval(id), io.disconnect());
  }, [held, langs.length]);
  return (
    <div className="sx-langs" ref={ref}>
      <div className="sx-langs-tabs" role="tablist" aria-label={t("Language")}>
        {langs.map((l, k) => (
          <button key={l.code} role="tab" aria-selected={k === i} lang={l.code} onClick={() => (setI(k), setHeld(true))}>
            {l.native}
          </button>
        ))}
      </div>
      <div className="sx-langs-phones">
        {langs.map((l, k) => (
          <Phone key={l.code} src={`/site/${l.code}/prices.webp`} alt={k === i ? t("The shop's price list in {x}", { x: l.native }) : ""} className={k === i ? "on" : ""} />
        ))}
      </div>
    </div>
  );
}
