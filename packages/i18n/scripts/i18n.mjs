// Screen translations: find, check, review sheet, import.
//   pnpm i18n check            every text on screen has all four languages (exit 1 if not)
//   pnpm i18n keys [file]      write the English texts (JSON list) for translating
//   pnpm i18n sheet [file]     review sheet (CSV, opens in Excel): English | Tamil | Telugu | Hindi | Malayalam | where
//   pnpm i18n import <file>    read a reviewed sheet back into the dictionaries
//   pnpm i18n prune            drop dictionary entries no screen uses any more
//   pnpm i18n translate [ta te hi ml]  machine translation for texts with no translation yet
//   pnpm i18n fix [ta te hi ml]        redo translations that still have English words in English letters
//   pnpm i18n glossary         machine-pick the shop-talk word for each key term (glossary.json)
//   pnpm i18n redo [ta te hi ml]       translate everything again following the glossary
//   pnpm i18n terms            list texts that do not use the glossary word (exit 1 if any)
// Wording rule (5 Dec 2026): "shop-talk", the words a shopkeeper actually says; English trade
// words people use (order, stock, bill, rate) are written in the local script. glossary.json fixes
// one word per idea so every screen says it the same way. Nothing here is hand-typed: change the
// TERMS list below and run glossary + redo.
// Texts come from t("..."), tn("...") and tk("...") in apps/*/src, plus the error messages the
// API sends to people (new ApiError(..., "...")) so they show in the chosen language too.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const DICT = path.join(ROOT, "packages/i18n/src/dict");
export const LANGS = ["ta", "te", "hi", "ml"];
// Loanwords written in each script, so the model does not leave them in English letters.
const LOAN = {
  ta: "For example: order → ஆர்டர், app → ஆப், dealer → டீலர், stock → ஸ்டாக், code → கோட், chat → சாட், invite → அழைப்பு, items → பொருட்கள், quantity → அளவு, version → பதிப்பு.",
  te: "For example: order → ఆర్డర్, app → యాప్, dealer → డీలర్, stock → స్టాక్, code → కోడ్, chat → చాట్, invite → ఆహ్వానం, items → వస్తువులు, quantity → పరిమాణం, version → వెర్షన్.",
  hi: "For example: order → ऑर्डर, app → ऐप, dealer → डीलर, stock → स्टॉक, code → कोड, chat → चैट, invite → निमंत्रण, items → सामान, quantity → मात्रा, version → वर्ज़न.",
  ml: "For example: order → ഓർഡർ, app → ആപ്പ്, dealer → ഡീലർ, stock → സ്റ്റോക്ക്, code → കോഡ്, chat → ചാറ്റ്, invite → ക്ഷണം, items → സാധനങ്ങൾ, quantity → അളവ്, version → പതിപ്പ്.",
};
const NAMES = { ta: "Tamil", te: "Telugu", hi: "Hindi", ml: "Malayalam" };
const GLOSSARY = path.join(ROOT, "packages/i18n/glossary.json");
// Key ideas that must read the same on every screen. Nouns are checked by "terms" (verbs change form too much).
const TERMS = [
  ["order", "noun", "a purchase order a shop sends to its dealer"], ["new order", "noun"], ["cart", "noun", "items picked before sending the order"],
  ["bill", "noun", "the order bill / invoice"], ["price", "noun"], ["rate", "noun", "selling rate given to a shop"], ["price list", "noun"],
  ["stock", "noun"], ["out of stock", "noun"], ["shop", "noun", "a kirana / retail shop that buys from the dealer"], ["dealer", "noun", "the FMCG distributor"],
  ["staff", "noun", "the dealer's office staff"], ["owner", "noun"], ["product", "noun"], ["item", "noun", "one line in an order"], ["quantity", "noun"],
  ["case", "noun", "pack size"], ["box", "noun", "pack size"], ["piece", "noun", "pack size"], ["catalogue", "noun", "the dealer's product list"],
  ["total", "noun"], ["amount", "noun"], ["discount", "noun"], ["scheme", "noun", "trade offer"], ["area", "noun", "sales area / beat"],
  ["chat", "noun"], ["voice order", "noun"], ["access code", "noun", "code a shop uses to sign in"], ["password", "noun"], ["phone", "noun"],
  ["account", "noun"], ["settings", "noun"], ["language", "noun"], ["status", "noun"], ["notes", "noun"], ["dashboard", "noun"], ["sign-up", "noun", "a dealer asking to join"],
  ["accept", "verb", "dealer approves an order (never means dispatched or delivered)"], ["accepted", "verb"], ["reject", "verb"], ["rejected", "verb"],
  ["cancel", "verb"], ["cancelled", "verb"], ["send", "verb"], ["confirm", "verb"], ["save", "verb"], ["edit", "verb"], ["remove", "verb"], ["add", "verb"],
  ["search", "verb"], ["sign in", "verb"], ["sign out", "verb"], ["invite", "verb"], ["upload", "verb"], ["download", "verb"], ["waiting", "verb", "order waiting for the dealer"],
];
const loadGlossary = () => (fs.existsSync(GLOSSARY) ? JSON.parse(fs.readFileSync(GLOSSARY, "utf8")) : null);
const glossaryText = (g, l) => (g ? TERMS.map(([e]) => g[e]?.[l] && `${e} → ${g[e][l]}`).filter(Boolean).join("; ") : "");
// A noun counts as used if its stem (trailing vowel sign / virama dropped) appears, so inflected forms pass.
const stem = (w) => w.split(" ")[0].replace(/[ൺ-ൿ]$/u, "").replace(/[ऀ-ःऺ-ॏஂா-்ఀ-ఃా-్ഀ-ഃാ-്ൗ]+$/u, "");
export function termMisses(g, l, k, v) {
  const out = [];
  // {shop}, {product}: names filled in later, not words to translate; emails likewise.
  k = k.replace(/\{\w+\}/g, "").replace(/\S+@\S+/g, "");
  for (const [e, kind] of TERMS) {
    if (kind !== "noun" || !g?.[e]?.[l]) continue;
    if (!new RegExp(`\\b${e}(s|es)?\\b`, "i").test(k)) continue;
    // A longer term that also matches (price list vs price) decides.
    if (TERMS.some(([e2, k2]) => k2 === "noun" && e2 !== e && e2.includes(e) && new RegExp(`\\b${e2}`, "i").test(k))) continue;
    if (!v.includes(stem(g[e][l]))) out.push(`${e} → ${g[e][l]}`);
  }
  return out;
}
const env = () =>
  Object.fromEntries(
    fs.readFileSync(path.join(ROOT, ".env"), "utf8").split(/\r?\n/).map((l) => /^([A-Z0-9_]+)=(.*)$/.exec(l)).filter(Boolean).map((m) => [m[1], m[2].replace(/^"|"$/g, "")]),
  );
const who = (where) => {
  const w = [...where];
  if (w.some((x) => x.startsWith("shop"))) return "a kirana shop owner on a phone";
  if (w.some((x) => x.startsWith("admin"))) return "the app's own admin team";
  if (w.some((x) => x.startsWith("api"))) return "whoever sees this error message";
  return "the dealer's office staff, or a visitor on the public website";
};
/** One chat call that must return JSON. */
async function ask(model, system, user) {
  const key = process.env.OPENAI_API_KEY ?? env().OPENAI_API_KEY;
  if (!key) throw new Error("OPENAI_API_KEY is not set");
  const reasoning = /^(gpt-5|o\d)/.test(model);
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model,
      ...(reasoning ? { reasoning_effort: "medium" } : { temperature: 0 }),
      response_format: { type: "json_object" },
      messages: [{ role: "system", content: system }, { role: "user", content: user }],
    }),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error?.message ?? res.statusText);
  return JSON.parse(body.choices?.[0]?.message?.content ?? "{}");
}
// The translator model; the app's own chat model (OPENAI_MODEL) is separate.
const I18N_MODEL = () => process.env.I18N_MODEL ?? env().I18N_MODEL ?? "gpt-5.5";

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(tsx?|mts)$/.test(e.name) && !e.name.endsWith(".d.ts")) out.push(p);
  }
  return out;
}

/** English text -> files it appears in. */
export function collect() {
  const keys = new Map();
  const add = (k, f) => {
    if (!keys.has(k)) keys.set(k, new Set());
    keys.get(k).add(path.relative(ROOT, f).replace(/\\/g, "/").replace(/^apps\//, "").replace("/src/", ": "));
  };
  for (const app of ["web", "shop", "admin"]) {
    for (const f of walk(path.join(ROOT, "apps", app, "src"))) {
      const s = fs.readFileSync(f, "utf8");
      for (const m of s.matchAll(/\b(?:t|tn|tk)\(\s*"((?:[^"\\]|\\.)*)"/g)) add(JSON.parse(`"${m[1]}"`), f);
    }
  }
  for (const f of walk(path.join(ROOT, "apps/api/src"))) {
    const s = fs.readFileSync(f, "utf8");
    for (const m of s.matchAll(/new ApiError\(\s*\d+,\s*"[A-Z_]+",\s*"((?:[^"\\]|\\.)*)"/g)) add(JSON.parse(`"${m[1]}"`), f);
    // Chat replies the API writes in the shop's language (lib/say.ts).
    for (const m of s.matchAll(/\bsay\(\s*"((?:[^"\\]|\\.)*)"/g)) add(JSON.parse(`"${m[1]}"`), f);
  }
  return keys;
}

const load = (l) => JSON.parse(fs.readFileSync(path.join(DICT, `${l}.json`), "utf8"));
const save = (l, d) => fs.writeFileSync(path.join(DICT, `${l}.json`), JSON.stringify(Object.fromEntries(Object.entries(d).sort(([a], [b]) => a.localeCompare(b))), null, 1) + "\n");
/** Ordinary English words left in English letters (names, codes, quoted examples and {placeholders} are fine). */
export const englishLeft = (k, v) =>
  /@|\n|“|"|box Good Day|Bourbon/.test(k) ? [] : (v.replace(/\{\w+\}/g, "").replace(/“[^”]*”|"[^"]*"/g, "").match(/\b[a-z]{3,}\b/g) ?? []);
const holes = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");

/** Problems: missing translations, and translations whose {placeholders} differ from the English. */
export function problems() {
  const keys = collect();
  const out = [];
  for (const l of LANGS) {
    const d = load(l);
    for (const k of keys.keys()) {
      if (!d[k]) out.push(`${l} missing: ${k}`);
      else if (holes(d[k]) !== holes(k)) out.push(`${l} placeholders differ: ${k} -> ${d[k]}`);
    }
  }
  return out;
}

const csvCell = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
function parseCsv(text) {
  const rows = [];
  let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

const [cmd, arg] = process.argv.slice(2);
if (cmd === "check") {
  const p = problems();
  p.slice(0, 80).forEach((x) => console.log(x));
  console.log(p.length ? `${p.length} problem(s)` : `All ${collect().size} texts have Tamil, Telugu, Hindi and Malayalam.`);
  process.exit(p.length ? 1 : 0);
} else if (cmd === "keys") {
  const keys = [...collect().keys()].sort();
  const file = arg ?? "i18n-keys.json";
  fs.writeFileSync(file, JSON.stringify(keys, null, 1));
  console.log(`${keys.length} texts -> ${file}`);
} else if (cmd === "sheet") {
  const keys = collect();
  const d = Object.fromEntries(LANGS.map((l) => [l, load(l)]));
  const head = ["English (do not change)", ...LANGS.map((l) => NAMES[l]), "Where it appears"];
  const lines = [head.map(csvCell).join(",")];
  for (const [k, where] of [...keys.entries()].sort(([a], [b]) => a.localeCompare(b))) lines.push([k, ...LANGS.map((l) => d[l][k] ?? ""), [...where].join("; ")].map(csvCell).join(","));
  const file = arg ?? path.join(ROOT, "docs/translations/orderhippo-screen-text.csv");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "﻿" + lines.join("\r\n") + "\r\n");
  console.log(`${keys.size} rows -> ${file}`);
} else if (cmd === "import") {
  if (!arg) throw new Error("pnpm i18n import <reviewed.csv>");
  const rows = parseCsv(fs.readFileSync(arg, "utf8").replace(/^﻿/, ""));
  const known = collect();
  const d = Object.fromEntries(LANGS.map((l) => [l, load(l)]));
  let changed = 0, skipped = 0;
  for (const r of rows.slice(1)) {
    const k = r[0];
    if (!k || !known.has(k)) { if (k) skipped++; continue; }
    LANGS.forEach((l, i) => {
      const v = (r[i + 1] ?? "").trim();
      if (!v || v === d[l][k]) return;
      if (holes(v) !== holes(k)) { console.log(`kept old ${l} (placeholders like {name} must stay): ${k}`); return; }
      d[l][k] = v;
      changed++;
    });
  }
  LANGS.forEach((l) => save(l, d[l]));
  console.log(`${changed} translation(s) updated${skipped ? `, ${skipped} row(s) no longer used` : ""}.`);
} else if (cmd === "glossary") {
  const sample = [...collect().keys()].filter((k) => k.length < 60).slice(0, 400);
  const g = {};
  await Promise.all(
    LANGS.map(async (l) => {
      const out = await ask(
        I18N_MODEL(),
        `You set the fixed wording for OrderHippo, an ordering app in India used by kirana shop owners, FMCG distributors (dealers) and dealer office staff. ` +
          `For each English term give the word a ${NAMES[l]}-speaking shopkeeper or distributor salesman actually says at the counter or on the phone today ("shop-talk"), in ${NAMES[l]} script. ` +
          `Where people really say the English trade word (order, stock, bill, rate, case, box, dealer, app), write that English word in ${NAMES[l]} script; where an everyday native word is what people say, use it. Not bookish or official-sounding, not slang either. ` +
          `Button verbs are short polite commands as on a phone app. "accept" for an order means the dealer approves it; it must never sound like dispatched or delivered. ${LOAN[l]} ` +
          `Reply JSON {"terms": {"<english term>": "<${NAMES[l]}>"}} with every term.`,
        JSON.stringify({ terms: TERMS.map(([e, kind, note]) => ({ term: e, kind, note })), examplesOfScreenText: sample }),
      );
      for (const [e] of TERMS) if (out.terms?.[e]) (g[e] ??= {})[l] = String(out.terms[e]).trim();
      console.log(`${NAMES[l]}: ${Object.keys(out.terms ?? {}).length} terms`);
    }),
  );
  fs.writeFileSync(GLOSSARY, JSON.stringify(Object.fromEntries(TERMS.map(([e]) => [e, g[e]])), null, 1) + "\n");
  console.log(`-> ${path.relative(ROOT, GLOSSARY)}`);
} else if (["translate", "fix", "redo", "terms"].includes(cmd)) {
  // translate: texts with no translation yet. fix: also texts with English words left in English
  // letters. redo: every text again. All follow the glossary.
  const g = loadGlossary();
  if (!g) throw new Error("run pnpm i18n glossary first");
  const keys = collect();
  const langs = process.argv.slice(3).length ? process.argv.slice(3) : LANGS;
  if (cmd === "terms") {
    let n = 0;
    for (const l of langs) {
      const d = load(l);
      for (const k of keys.keys()) {
        const miss = d[k] ? termMisses(g, l, k, d[k]) : [];
        if (miss.length && ++n <= 80) console.log(`${l}: ${k} -> ${d[k]}   [${miss.join(", ")}]`);
      }
    }
    console.log(n ? `${n} text(s) not using the glossary word` : "Every text uses the glossary words.");
    process.exit(n ? 1 : 0);
  }
  // Grouped by screen so the model sees neighbours (a button next to its heading).
  const ordered = [...keys.entries()].sort(([, a], [, b]) => [...a][0].localeCompare([...b][0])).map(([k]) => k);
  await Promise.all(
    langs.map(async (l) => {
      const d = load(l);
      const next = {};
      const system =
        `You translate the screen text of OrderHippo, an ordering app in India for kirana shop owners, FMCG distributors (dealers) and their office staff, into ${NAMES[l]}. ` +
        `Style: shop-talk, what a ${NAMES[l]}-speaking shopkeeper or distributor says every day; natural and warm, never bookish or word-for-word. English trade words people really say stay as loanwords written in ${NAMES[l]} script, never in English letters. ` +
        `ALWAYS use these fixed words for these ideas (inflect them as grammar needs): ${glossaryText(g, l)}. ` +
        `Only codes and names stay in English letters: OrderHippo, MRP, GST, GSTIN, PAN, SKU, PIN, OTP, Excel, Tally, WhatsApp, CSV, product and brand names (Good Day, Britannia). ` +
        `Buttons and labels stay short (2-3 words). An order being accepted never means dispatched or delivered. Keep {placeholders} exactly, keep leading/trailing spaces and separators such as " · ". ` +
        `Some texts are pieces of a sentence around a name or link: make them read naturally. Each input says who reads it and which screen it is on. ` +
        `Reply JSON {"t": [...]}: one translation per input (the text only), same order, same count.`;
      let todo = ordered.filter((k) => cmd === "redo" || !d[k] || (cmd === "fix" && englishLeft(k, d[k]).length));
      if (!todo.length) return console.log(`${NAMES[l]}: nothing to translate`);
      for (let round = 0; round < 3 && todo.length; round++) {
        const failed = [];
        const size = [40, 8, 1][round];
        const batches = [];
        for (let i = 0; i < todo.length; i += size) batches.push(todo.slice(i, i + size));
        let done = 0;
        // A few batches at once keeps a full run to minutes.
        await Promise.all(
          Array.from({ length: 5 }, async () => {
            for (let b; (b = batches.shift()); ) {
              let out = [];
              try {
                out = (await ask(I18N_MODEL(), system, JSON.stringify(b.map((k) => ({ text: k, reader: who(keys.get(k)), screen: [...keys.get(k)][0] }))))).t ?? [];
              } catch (e) {
                console.log(`  ${NAMES[l]}: ${e.message}`);
              }
              if (out.length !== b.length) { failed.push(...b); continue; }
              b.forEach((k, j) => {
                let v = String(out[j] ?? "").trim();
                if (/^\s/.test(k)) v = " " + v;
                if (/\s$/.test(k)) v = v + " ";
                if (v.trim() && holes(v) === holes(k) && (round === 2 || !englishLeft(k, v).length)) next[k] = v;
                else failed.push(k);
              });
              done += b.length;
            }
          }),
        );
        console.log(`  ${NAMES[l]} round ${round + 1}: ${done - failed.length}/${todo.length}`);
        todo = failed;
      }
      // Anything still failing keeps its old translation rather than going blank; entries the
      // screens do not list (the chat greeting overrides) stay as they were.
      save(l, { ...d, ...next });
      const misses = Object.keys(next).filter((k) => termMisses(g, l, k, next[k]).length).length;
      console.log(`${NAMES[l]}: done${todo.length ? `, ${todo.length} kept old` : ""}; ${misses} not using a glossary word`);
    }),
  );
} else if (cmd === "chat") {
  // The assistant's chat replies are code (packages/orders/src/messages*.ts), not dictionary
  // entries. This rewrites only their wording to the glossary's shop-talk; a change to anything
  // else (a ${value}, an English keyword such as YES or STAFF, an emoji, the code) is refused.
  const g = loadGlossary();
  if (!g) throw new Error("run pnpm i18n glossary first");
  const SRC = path.join(ROOT, "packages/orders/src");
  const CHUNKS = {
    ta: [["messages.ts", /^const TA_STATUS/, /^};$/], ["messages.ts", /^const TA_UNITS/, null], ["messages.ts", /^const ta: Messages/, /^};$/], ["messages.ts", /^  ta: \{$/, /^  },$/]],
    te: [["messages-more.ts", /^const TE_UNITS/, /^\/\/ -+ Hindi/]],
    hi: [["messages-more.ts", /^const HI_UNITS/, /^\/\/ -+ Malayalam/]],
    ml: [["messages-more.ts", /^const ML_UNITS/, /^\/\/ -+ /]], // no section after Malayalam: runs to the end of the file
  };
  // What must not change: everything except the Indian-script words and spacing.
  const skeleton = (c) => c.replace(/[ऀ-෿‌‍\s]/g, "");
  const langs = process.argv.slice(3).length ? process.argv.slice(3) : LANGS;
  await Promise.all(
    langs.map(async (l) => {
      for (const [file, start, end] of CHUNKS[l]) {
        const f = path.join(SRC, file);
        const lines = fs.readFileSync(f, "utf8").split("\n");
        const a = lines.findIndex((x) => start.test(x));
        if (a < 0) throw new Error(`${file}: ${start} not found`);
        let b = a;
        if (end) {
          b = lines.findIndex((x, i) => i > a && end.test(x));
          if (b < 0) b = lines.length;
          if (!end.test("};") && !end.test("  },")) b -= 1; // a section comment ends the chunk; keep it out
        }
        const old = lines.slice(a, b + 1).join("\n");
        let out = null;
        for (let tries = 0; tries < 3 && out === null; tries++) {
          const r = await ask(
            I18N_MODEL(),
            `You polish the ${NAMES[l]} chat replies of OrderHippo, an ordering assistant that kirana shop owners in India chat with to order from their dealer. ` +
              `Rewrite ONLY the ${NAMES[l]}-script wording inside the strings into shop-talk: what a ${NAMES[l]}-speaking shopkeeper and a distributor's salesman say every day; warm, short, natural, never bookish or official. English trade words people really say are written in ${NAMES[l]} script. ` +
              `ALWAYS use these words for these ideas (inflect as grammar needs): ${glossaryText(g, l)}. An order being accepted never means dispatched or delivered. ` +
              `Do NOT change anything else: keep every \${...} expression, every word in English letters (YES, STAFF, English, cancel, case, box), every emoji, *bold* marker, \\n, punctuation, quote and the code exactly as they are. ` +
              `Reply JSON {"code": "<the same code with only the wording changed>"}.`,
            old,
          ).catch((e) => ({ error: e.message }));
          const c = typeof r.code === "string" ? r.code.replace(/\s+$/, "") : null;
          if (c && skeleton(c) === skeleton(old)) out = c;
          else console.log(`  ${NAMES[l]} ${file}: ${r.error ?? "changed more than the wording"}; retrying`);
        }
        if (out === null) { console.log(`${NAMES[l]} ${file} ${start}: kept as it was`); continue; }
        const now = fs.readFileSync(f, "utf8").split("\n"); // another language may have written this file meanwhile
        const a2 = now.findIndex((x) => start.test(x));
        now.splice(a2, b - a + 1, ...out.split("\n"));
        fs.writeFileSync(f, now.join("\n"));
        console.log(`${NAMES[l]} ${file}: ${old === out ? "no change" : "updated"}`);
      }
    }),
  );
} else if (cmd === "prune") {
  const keys = collect();
  for (const l of LANGS) {
    const d = load(l);
    const kept = Object.fromEntries(Object.entries(d).filter(([k]) => keys.has(k)));
    save(l, kept);
    console.log(`${l}: removed ${Object.keys(d).length - Object.keys(kept).length}`);
  }
} else {
  console.log("usage: pnpm i18n check | keys [file] | sheet [file] | import <file> | prune | translate | fix | glossary | redo | terms");
}
