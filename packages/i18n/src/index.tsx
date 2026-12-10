// Screen language for every OrderHippo web app (2 Dec 2026): English, Tamil, Telugu, Hindi, Malayalam.
//
// How it works:
// - Every piece of screen text is written in English and wrapped: t("Add shop"), or with values
//   t("{n} orders waiting", { n }). The English text is the key.
// - One dictionary per language (dict/<lang>.json) maps the English text to that language. A text
//   that is missing falls back to English, so a new screen never shows a blank.
// - The person picks a language in the menu. It is remembered in this browser only.
// - Changing language redraws the whole app once (the app is keyed by language), so plain t()
//   calls anywhere in render code update; nothing has to subscribe.
// - Product names, shop names and prices are never translated: they are the dealer's data.
//
// Translations are reviewed by native speakers: `pnpm i18n sheet` writes a spreadsheet, and
// `pnpm i18n import <file>` reads their corrections back (packages/i18n/scripts/i18n.mjs).
import { createContext, Fragment, useContext, useEffect, useState, type ReactNode } from "react";

export const LANGS = [
  { code: "en", name: "English", native: "English" },
  { code: "ta", name: "Tamil", native: "தமிழ்" },
  { code: "te", name: "Telugu", native: "తెలుగు" },
  { code: "hi", name: "Hindi", native: "हिंदी" },
  { code: "ml", name: "Malayalam", native: "മലയാളം" },
] as const;
export type Lang = (typeof LANGS)[number]["code"];
export type Vars = Record<string, string | number | null | undefined>;

const isLang = (v: unknown): v is Lang => LANGS.some((l) => l.code === v);
const LOADERS: Record<Exclude<Lang, "en">, () => Promise<{ default: Record<string, string> }>> = {
  ta: () => import("./dict/ta.json"),
  te: () => import("./dict/te.json"),
  hi: () => import("./dict/hi.json"),
  ml: () => import("./dict/ml.json"),
};

let current: { lang: Lang; dict: Record<string, string> } = { lang: "en", dict: {} };

/** Every language's wording of some texts at once (the website's language strip). */
export async function inEveryLang(texts: string[]): Promise<Array<{ lang: Lang; native: string; text: Record<string, string> }>> {
  return Promise.all(
    LANGS.map(async (l) => {
      const dict = l.code === "en" ? {} : (await LOADERS[l.code]()).default;
      return { lang: l.code, native: l.native, text: Object.fromEntries(texts.map((x) => [x, dict[x] || x])) };
    }),
  );
}

const fill = (text: string, vars?: Vars) =>
  vars ? text.replace(/\{(\w+)\}/g, (m, k: string) => (vars[k] === undefined || vars[k] === null ? m : String(vars[k]))) : text;

/** Screen text in the chosen language. `text` is the English wording (a fixed string, never data). */
export function t(text: string | null | undefined, vars?: Vars): string {
  if (!text) return "";
  return fill(current.dict[text] || text, vars);
}

/** Like t(), but a value can be an element: tn("No orders with {dealer} yet. {open}", { dealer, open: <button…/> }).
 *  Keeps a sentence whole around a link or button, so each language can order its words. */
export function tn(text: string, vars: Record<string, ReactNode>): ReactNode {
  const parts = (current.dict[text] || text).split(/\{(\w+)\}/);
  return parts.map((p, i) => (i % 2 ? <Fragment key={i}>{p in vars ? vars[p] : `{${p}}`}</Fragment> : p));
}

/** Marks a fixed English text for translation without translating it yet (for lists defined
 *  outside render code). Show it with t(value) where it is drawn. */
export const tk = <S extends string>(text: S): S => text;

/** The current screen language. */
export const lang = (): Lang => current.lang;
/** Locale for dates and month names ("ta-IN"). Numbers and rupees stay in en-IN digits. */
export const locale = (): string => `${current.lang}-IN`;

const fmts = new Map<string, Intl.DateTimeFormat>();
/** A date format that follows the screen language (month and day names), e.g. dateFmt({ day: "numeric", month: "short" }). */
export const dateFmt = (opts: Intl.DateTimeFormatOptions) => ({
  format(d: Date | number): string {
    const k = locale() + JSON.stringify(opts);
    if (!fmts.has(k)) fmts.set(k, new Intl.DateTimeFormat(locale(), opts));
    return fmts.get(k)!.format(d);
  },
});

const KEY = "orderhippo.lang";
// The app was called OrderLion until 10 Dec 2026: carry a language picked under the old name over once.
try {
  const old = localStorage.getItem("orderlion.lang");
  if (old && !localStorage.getItem(KEY)) localStorage.setItem(KEY, old);
  if (old) localStorage.removeItem("orderlion.lang");
} catch {
  /* storage blocked: English by default */
}
function stored(): Lang {
  try {
    const v = localStorage.getItem(KEY);
    return isLang(v) ? v : "en";
  } catch {
    return "en";
  }
}

/** The language the person picked in the menu, or null if they never picked one (the app is in
 *  English by default). The shop app sends this with chat messages so replies follow the menu;
 *  without a choice the chat keeps the language the shop chose there. */
export function chosenLang(): Lang | null {
  try {
    const v = localStorage.getItem(KEY);
    return isLang(v) ? v : null;
  } catch {
    return null;
  }
}

const Ctx = createContext<{ lang: Lang; setLang: (l: Lang) => void }>({ lang: "en", setLang: () => {} });

export function I18nProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ lang: Lang; ready: boolean }>(() => ({ lang: stored(), ready: stored() === "en" }));

  async function load(l: Lang) {
    const dict = l === "en" ? {} : (await LOADERS[l]()).default;
    current = { lang: l, dict };
    document.documentElement.lang = l;
    setState({ lang: l, ready: true });
  }

  useEffect(() => {
    void load(state.lang).catch(() => load("en"));
    // Load once on start; later changes go through setLang.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setLang = (l: Lang) => {
    try {
      localStorage.setItem(KEY, l);
    } catch {
      /* private window: the choice lasts until the tab closes */
    }
    void load(l).catch(() => load("en"));
  };

  // Until a stored language is loaded nothing is drawn, so the app never flashes in English.
  if (!state.ready) return null;
  return (
    <Ctx.Provider value={{ lang: state.lang, setLang }}>
      <Fragment key={state.lang}>{children}</Fragment>
    </Ctx.Provider>
  );
}

export const useLang = () => useContext(Ctx);

/** The language menu: each language written in its own script. */
export function LanguageSelect({ className, id = "app-language" }: { className?: string; id?: string }) {
  const { lang: l, setLang } = useLang();
  return (
    <select id={id} className={className} value={l} aria-label="Language / மொழி / భాష / भाषा / ഭാഷ" onChange={(e) => isLang(e.target.value) && setLang(e.target.value)}>
      {LANGS.map((x) => (
        <option key={x.code} value={x.code}>
          {x.native}
        </option>
      ))}
    </select>
  );
}
