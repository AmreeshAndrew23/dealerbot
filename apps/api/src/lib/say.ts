// Chat replies the API writes itself (guardrails), in the shop's language. The English text is the
// key into the same machine-translated dictionaries as the screens (packages/i18n/src/dict), so
// `pnpm i18n translate` covers these too; a text not translated yet is sent in English.
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const DICTS: Record<string, Record<string, string>> = {};
for (const l of ["ta", "te", "hi", "ml"]) {
  try {
    DICTS[l] = require(`@fmcg/i18n/dict/${l}.json`) as Record<string, string>;
  } catch {
    DICTS[l] = {};
  }
}

/** `text` is a fixed English sentence (never data); {name} placeholders are filled from `vars`. */
export function say(text: string, lang: string | null | undefined, vars?: Record<string, string | number>): string {
  const s = (lang && DICTS[lang]?.[text]) || text;
  return vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s;
}
