// Screen translations: find, check, review sheet, import.
//   pnpm i18n check            every text on screen has all four languages (exit 1 if not)
//   pnpm i18n keys [file]      write the English texts (JSON list) for translating
//   pnpm i18n sheet [file]     review sheet (CSV, opens in Excel): English | Tamil | Telugu | Hindi | Malayalam | where
//   pnpm i18n import <file>    read a reviewed sheet back into the dictionaries
//   pnpm i18n prune            drop dictionary entries no screen uses any more
//   pnpm i18n translate [ta te hi ml]  machine first draft for texts with no translation yet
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
  const file = arg ?? path.join(ROOT, "docs/translations/orderlion-screen-text.csv");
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
} else if (cmd === "translate" || cmd === "fix") {
  // Machine first draft for every text that has no translation yet (reviewed ones are never
  // overwritten). Sends only the fixed English screen texts, never shop or order data.
  const env = Object.fromEntries(
    fs.readFileSync(path.join(ROOT, ".env"), "utf8").split(/\r?\n/).map((l) => /^([A-Z0-9_]+)=(.*)$/.exec(l)).filter(Boolean).map((m) => [m[1], m[2].replace(/^"|"$/g, "")]),
  );
  const key = process.env.OPENAI_API_KEY ?? env.OPENAI_API_KEY;
  const model = process.env.OPENAI_MODEL ?? env.OPENAI_MODEL ?? "gpt-4.1";
  if (!key) throw new Error("OPENAI_API_KEY is not set");
  const langs = process.argv.slice(3).length ? process.argv.slice(3) : LANGS;
  const keys = [...collect().keys()];
  for (const l of langs) {
    const d = load(l);
    // "fix" also redoes translations that still have English words in English letters.
    let todo = keys.filter((k) => !d[k] || (cmd === "fix" && englishLeft(k, d[k]).length));
    console.log(`${NAMES[l]}: ${todo.length} to translate`);
    for (let round = 0; round < 3 && todo.length; round++) {
      const failed = [];
      // Retries go in smaller batches, so one awkward text cannot hold back the rest.
      const size = [80, 10, 1][round];
      for (let i = 0; i < todo.length; i += size) {
        const batch = todo.slice(i, i + size);
        const res = await fetch("https://api.openai.com/v1/chat/completions", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
          body: JSON.stringify({
            model,
            temperature: 0,
            response_format: { type: "json_object" },
            messages: [
              {
                role: "system",
                content:
                  `You translate the screen text of OrderLion, an ordering app used in India by kirana shop owners, FMCG distributors (dealers) and their office staff, into ${NAMES[l]}. ` +
                  `Write simple, everyday ${NAMES[l]} that a shopkeeper uses, in ${NAMES[l]} script; common English trade words people actually say (order, dealer, app, stock, case, box) may stay as loanwords but written in ${NAMES[l]} script, never in English letters; only codes and names (MRP, GST, GSTIN, PAN, SKU, Excel, WhatsApp, CSV) stay in English letters. ${LOAN[l]} ` +
                  `Buttons and labels stay short. Keep {placeholders} exactly as written, keep brand and product names (OrderLion, Tally, Good Day, Britannia) in English, keep leading or trailing spaces and punctuation such as " · ". ` +
                  `Some texts are pieces of a longer sentence around a name or link: translate them so they still read naturally. ` +
                  `Reply with JSON {"t": [...]}: one translation per input, same order, same count.`,
              },
              { role: "user", content: JSON.stringify(batch) },
            ],
          }),
        });
        const body = await res.json();
        let out = [];
        try {
          out = JSON.parse(body.choices?.[0]?.message?.content ?? "{}").t ?? [];
        } catch {}
        if (!res.ok || out.length !== batch.length) {
          console.log(`  batch ${i / size + 1}: ${res.ok ? "count mismatch" : body.error?.message}; will retry`);
          failed.push(...batch);
          continue;
        }
        batch.forEach((k, j) => {
          let v = String(out[j] ?? "").trim();
          if (/^\s/.test(k)) v = " " + v;
          if (/\s$/.test(k)) v = v + " ";
          const lastTry = round === 2;
          if (v.trim() && holes(v) === holes(k) && (lastTry || !englishLeft(k, v).length)) d[k] = v;
          else failed.push(k);
        });
        save(l, d);
        process.stdout.write(`  ${Math.min(i + 80, todo.length)}/${todo.length}\r`);
      }
      todo = failed;
    }
    console.log(`${NAMES[l]}: done${todo.length ? `, ${todo.length} left in English (run again)` : ""}          `);
  }
} else if (cmd === "prune") {
  const keys = collect();
  for (const l of LANGS) {
    const d = load(l);
    const kept = Object.fromEntries(Object.entries(d).filter(([k]) => keys.has(k)));
    save(l, kept);
    console.log(`${l}: removed ${Object.keys(d).length - Object.keys(kept).length}`);
  }
} else {
  console.log("usage: pnpm i18n check | keys [file] | sheet [file] | import <file> | prune");
}
