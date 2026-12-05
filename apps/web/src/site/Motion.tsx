// Moving parts of the public website (5 Dec 2026): the hero scene (a shop types an order on a
// phone, the order slip lands on the dealer's desk and is accepted), the language strip, short
// looping clips of the real app, and sections that slide in on scroll. Everything is drawn with
// code (no video or GIF to download), and stands still for people who ask for less motion.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { inEveryLang, LANGS, t, tk, type Lang } from "@fmcg/i18n";

const reduced = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** Adds "in" to every [data-reveal] element inside `root` as it scrolls into view. */
export function useReveal(root: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const items = [...el.querySelectorAll<HTMLElement>("[data-reveal]")];
    if (reduced() || !("IntersectionObserver" in window)) return;
    el.classList.add("reveal-on");
    const io = new IntersectionObserver(
      (es) => es.forEach((e) => e.isIntersecting && (e.target.classList.add("in"), io.unobserve(e.target))),
      { rootMargin: "0px 0px -8% 0px", threshold: 0.12 },
    );
    items.forEach((i) => io.observe(i));
    return () => io.disconnect();
  });
}

/** Scales a fixed-size drawing down to fit its column. */
function useFit(width: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [s, setS] = useState(1);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => e && setS(Math.min(1, e.contentRect.width / width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [width]);
  return [ref, s] as const;
}

const ORDER_TEXT = tk("2 case biscuits 10rs, 1 case rusk, 4 tea 250g, 2 atta 10kg");
const LINES: Array<[string, string, string]> = [
  [tk("Biscuits Rs10"), tk("×2 case"), "₹2,476"],
  [tk("Rusk 200g"), tk("×1 case"), "₹1,204"],
  [tk("Tea 250g"), "×4", "₹516"],
  [tk("Atta 10kg"), "×2", "₹990"],
];
// Scene steps and how long each lasts (ms). 0 typing, 1 sent, 2 summary, 3 YES, 4 slip lands,
// 5-8 lines, 9 timer runs, 10 accepted, then it all starts again.
const STEPS = [2600, 500, 1300, 900, 700, 260, 260, 260, 260, 1500, 3600];
const STAND_STILL = STEPS.length - 1;

/** The hero picture: a shop's phone and the order slip on the dealer's desk, playing in a loop. */
export function HeroScene() {
  const [ref, s] = useFit(540);
  const [step, setStep] = useState(() => (reduced() ? STAND_STILL : 0));
  const [typed, setTyped] = useState(0);
  const [secs, setSecs] = useState(0);
  const text = t(ORDER_TEXT);
  const visible = useVisible(ref);

  useEffect(() => {
    if (reduced() || !visible) return;
    const id = setTimeout(() => setStep((x) => (x + 1) % STEPS.length), STEPS[step] ?? 1000);
    return () => clearTimeout(id);
  }, [step, visible]);
  useEffect(() => {
    if (step !== 0) return;
    setTyped(0);
    setSecs(0);
    const chars = [...text].length;
    const id = setInterval(() => setTyped((n) => (n >= chars ? n : n + 1)), Math.max(18, ((STEPS[0] ?? 2600) - 400) / chars));
    return () => clearInterval(id);
  }, [step, text]);
  useEffect(() => {
    if (step !== 9) return;
    const id = setInterval(() => setSecs((n) => Math.min(n + 23, 372)), 80);
    return () => clearInterval(id);
  }, [step]);

  const full = step === STAND_STILL && reduced();
  const shown = step === 0 ? [...text].slice(0, typed).join("") : "";
  const clock = `${Math.floor((full ? 372 : secs) / 60)}:${String((full ? 372 : secs) % 60).padStart(2, "0")}`;
  return (
    <div className="hs-fit" ref={ref} style={{ height: 470 * s }} aria-hidden="true">
      <div className="hs" style={{ transform: `scale(${s})` }}>
        <div className={`hs-slip${step >= 4 ? " in" : ""}`}>
          <div className="site-slip">
            <div className="site-slip-h">
              <b>{t("Your shop")}</b>
              <span>{t("No. 1042")}</span>
            </div>
            <table>
              <tbody>
                {LINES.map(([n, q, a], i) => (
                  <tr key={n} className={step >= 5 + i ? "in" : ""}>
                    <td>{t(n)}</td>
                    <td>{t(q)}</td>
                    <td>{a}</td>
                  </tr>
                ))}
                <tr className={`tot${step >= 8 ? " in" : ""}`}>
                  <td>{t("Total")}</td>
                  <td />
                  <td>₹5,186</td>
                </tr>
              </tbody>
            </table>
            <span className={`site-slip-chip${step >= 9 ? " in" : ""}`}>
              {step >= 10 ? t("Accepted in") : t("Waiting")}
              <b>{clock}</b>
            </span>
            <span className={`site-stamp${step >= 10 ? " in" : ""}`}>
              {t("Accepted")}
              <small>{t("by your team")}</small>
            </span>
          </div>
        </div>
        <div className="hs-phone">
          <div className="hs-bar">
            <span className="hs-dot" />
            <b>{t("Your dealer")}</b>
          </div>
          <div className="hs-chat">
            <p className="hs-b hs-them in">{t("Vanakkam! What would you like to order today?")}</p>
            {(step >= 1 || full) && <p className="hs-b hs-me in">{t(ORDER_TEXT)}</p>}
            {(step >= 2 || full) && (
              <div className="hs-b hs-them in hs-sum">
                <b>{t("Your order so far 👇")}</b>
                {LINES.map(([n, q]) => (
                  <span key={n}>
                    {t(n)} {t(q)}
                  </span>
                ))}
                <span className="hs-tot">
                  {t("Total")} ₹5,186
                </span>
              </div>
            )}
            {(step >= 3 || full) && <p className="hs-b hs-me in">YES</p>}
            {step >= 10 && <p className="hs-b hs-them in hs-ok">✓ {t("Accepted")}</p>}
          </div>
          <div className="hs-input">
            <span>{shown || <i>{t("Type your order")}</i>}</span>
            {step === 0 && <em className="hs-caret" />}
          </div>
        </div>
      </div>
    </div>
  );
}

/** True while the element is on screen, so off-screen animation does not burn a phone battery. */
function useVisible(ref: React.RefObject<HTMLElement | null>) {
  const [v, setV] = useState(true);
  useEffect(() => {
    const el = ref.current;
    if (!el || !("IntersectionObserver" in window)) return;
    const io = new IntersectionObserver(([e]) => e && setV(e.isIntersecting));
    io.observe(el);
    return () => io.disconnect();
  }, [ref]);
  return v;
}

const STRIP = [tk("Biscuits Rs10"), tk("Case of 24"), tk("Add to cart"), tk("Send order"), tk("Order accepted"), tk("Out of stock")] as const;

/** True once the element comes within a screen of view: heavy parts wait until then. */
function useNear(ref: React.RefObject<HTMLElement | null>) {
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!("IntersectionObserver" in window)) return setNear(true);
    const io = new IntersectionObserver(([e]) => e?.isIntersecting && (setNear(true), io.disconnect()), { rootMargin: "600px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [ref]);
  return near;
}

/** One small shop screen that changes language every few seconds. The other languages' words are
 *  fetched only when the strip comes near the screen, so the first view of the page stays light. */
export function LanguageStrip() {
  const [all, setAll] = useState<Array<{ lang: Lang; native: string; text: Record<string, string> }> | null>(null);
  const [i, setI] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const visible = useVisible(ref);
  const near = useNear(ref);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (near && !all) void inEveryLang([...STRIP]).then(setAll);
  }, [near, all]);
  useEffect(() => {
    if (!all || reduced() || !visible || paused) return;
    const id = setTimeout(() => setI((x) => (x + 1) % all.length), 2400);
    return () => clearTimeout(id);
  }, [all, i, visible, paused]);
  const cur = all?.[i];
  const w = (k: (typeof STRIP)[number]) => cur?.text[k] ?? t(k);
  return (
    <div className="ls" ref={ref}>
      <div className="ls-tabs" role="tablist" aria-label={t("Language")}>
        {LANGS.map((l, j) => (
          <button
            key={l.code}
            role="tab"
            aria-selected={j === i}
            lang={l.code}
            onClick={() => {
              setI(j);
              setPaused(true);
            }}
          >
            {l.native}
          </button>
        ))}
      </div>
      <div className="ls-screen" lang={cur?.lang} key={cur?.lang ?? "en"}>
        <div className="ls-row">
          <span className="ls-thumb" aria-hidden="true">
            🍪
          </span>
          <span className="ls-name">
            <b>{w(STRIP[0])}</b>
            <small>{w(STRIP[1])} · ₹1,238</small>
          </span>
          <span className="ls-btn">{w(STRIP[2])}</span>
        </div>
        <div className="ls-row muted">
          <span className="ls-thumb" aria-hidden="true">
            🧂
          </span>
          <span className="ls-name">
            <b>{t("Salt 1kg")}</b>
            <small className="ls-red">{w(STRIP[5])}</small>
          </span>
        </div>
        <div className="ls-foot">
          <span className="ls-chip">✓ {w(STRIP[4])}</span>
          <span className="ls-btn big">{w(STRIP[3])}</span>
        </div>
      </div>
    </div>
  );
}

/** Runs a looping list of steps (ms each) while on screen; stands on the last step for reduced motion. */
function useLoop(ref: React.RefObject<HTMLElement | null>, steps: number[]) {
  const [step, setStep] = useState(() => (reduced() ? steps.length - 1 : 0));
  const visible = useVisible(ref);
  useEffect(() => {
    if (reduced() || !visible) return;
    const id = setTimeout(() => setStep((x) => (x + 1) % steps.length), steps[step] ?? 1000);
    return () => clearTimeout(id);
  }, [step, visible, steps]);
  return step;
}

const QUEUE = [
  { shop: "Selvam Traders", area: "RS Puram", total: "₹7,480", lines: 9, mins: 4 },
  { shop: "Annai Stores", area: "Gandhipuram", total: "₹4,120", lines: 6, mins: 11 },
  { shop: "Balaji Stores", area: "Peelamedu", total: "₹2,960", lines: 4, mins: 17 },
];
const NEW_ORDER = { shop: "Lakshmi Stores", area: "Saibaba Colony", total: "₹5,186", lines: 4, mins: 0 };
// 0 queue, 1 new order lands, 2 opened, 3 checked lines, 4 accepted stamp, 5 leaves the queue
const DESK_STEPS = [1600, 1800, 1500, 1500, 1700, 900];

/** The dealer's live order desk, drawn with code: a new order lands, is checked and accepted. */
export function DeskScene() {
  const ref = useRef<HTMLDivElement>(null);
  const step = useLoop(ref, DESK_STEPS);
  const rows = step >= 1 && step < 5 ? [NEW_ORDER, ...QUEUE] : step === 5 ? QUEUE : QUEUE;
  return (
    <div className="ds" ref={ref} aria-hidden="true">
      <div className="ds-bar">
        <b>{t("Live order desk")}</b>
        <span className="ds-live">{t("Live")}</span>
        <span className="ds-count">{t("{n} waiting", { n: rows.length })}</span>
      </div>
      <div className="ds-body">
        <ul className="ds-queue">
          {rows.map((r, i) => (
            <li key={r.shop} className={`ds-row${r === NEW_ORDER ? " new" : ""}${r === NEW_ORDER && step >= 2 ? " open" : ""}`} style={{ ["--i" as string]: i }}>
              <span className="ds-shop">
                <b>{r.shop}</b>
                <small>
                  {r.area} · {t("{n} items", { n: r.lines })}
                </small>
              </span>
              <span className="ds-total">{r.total}</span>
              <span className={`ds-timer${r.mins >= 15 ? " late" : ""}`}>{r === NEW_ORDER ? t("New") : `${r.mins}m`}</span>
            </li>
          ))}
        </ul>
        <div className={`ds-sheet${step >= 2 && step < 5 ? " in" : ""}`}>
          <div className="ds-sheet-h">
            <b>{NEW_ORDER.shop}</b>
            <span>{t("No. 1042")}</span>
          </div>
          {LINES.map(([n, q, a], i) => (
            <div key={n} className={`ds-line${step >= 3 ? " ok" : ""}`} style={{ ["--i" as string]: i }}>
              <span className="ds-tick">✓</span>
              <span>{t(n)}</span>
              <span>{t(q)}</span>
              <span>{a}</span>
            </div>
          ))}
          <div className="ds-sheet-foot">
            <span>
              {t("Total")} <b>₹5,186</b>
            </span>
            <span className={`ds-accept${step === 3 ? " press" : ""}`}>{t("Accept order")}</span>
          </div>
          <span className={`ds-stamp${step >= 4 ? " in" : ""}`}>{t("Accepted")}</span>
        </div>
      </div>
    </div>
  );
}

const SHOP_ITEMS: Array<[string, string, string]> = [
  [tk("Biscuits Rs10"), "🍪", "₹1,238"],
  [tk("Rusk 200g"), "🍞", "₹1,204"],
  [tk("Tea 250g"), "🍵", "₹129"],
  [tk("Atta 10kg"), "🌾", "₹495"],
];
// 0 list, 1-3 tap Add on three items, 4 cart bar glows, 5 sent
const SHOP_STEPS = [1200, 900, 900, 900, 1400, 2600];

/** The shop app, drawn with code: items are added from the price list and the order is sent. */
export function ShopScene() {
  const ref = useRef<HTMLDivElement>(null);
  const step = useLoop(ref, SHOP_STEPS);
  const added = Math.min(step, 3);
  const count = [0, 1, 2, 3][added] ?? 3;
  const total = ["₹0", "₹1,238", "₹2,442", "₹2,571"][added] ?? "₹2,571";
  return (
    <div className="ss-phone" ref={ref} aria-hidden="true">
      <div className="hs-bar">
        <span className="hs-dot" />
        <b>{t("Price list")}</b>
      </div>
      <div className="ss-search">{t("Search products")}</div>
      <ul className="ss-list">
        {SHOP_ITEMS.map(([n, icon, price], i) => {
          const on = i < added;
          const tapping = step === i + 1;
          return (
            <li key={n} className="ss-item">
              <span className="ss-thumb">{icon}</span>
              <span className="ss-name">
                <b>{t(n)}</b>
                <small>{price}</small>
              </span>
              <span className={`ss-add${on ? " on" : ""}${tapping ? " tap" : ""}`}>{on ? "1" : t("Add")}</span>
            </li>
          );
        })}
      </ul>
      <div className={`ss-cart${count ? " in" : ""}${step === 4 ? " glow" : ""}`}>
        <span>{count === 1 ? t("1 item") : t("{n} items", { n: count })} · {total}</span>
        <b>{t("Send order")}</b>
      </div>
      <div className={`ss-toast${step === 5 ? " in" : ""}`}>✓ {t("Order sent to your dealer")}</div>
    </div>
  );
}

export function Reveal({ children, delay = 0, as: As = "div", className }: { children: ReactNode; delay?: number; as?: "div" | "li"; className?: string }) {
  return (
    <As data-reveal="" className={className} style={{ ["--d" as string]: `${delay}ms` }}>
      {children}
    </As>
  );
}
