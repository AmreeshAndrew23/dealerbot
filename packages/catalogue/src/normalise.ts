// Text normalisation for matching (architecture 8.3 step 1): Unicode NFC, Tamil numerals, rupee
// prefixes, common Romanised/Tamil unit words and number words. Pure functions, no I/O.

const TAMIL_DIGITS = "௦௧௨௩௪௫௬௭௮௯";

/** Lower-case, NFC, Tamil/Devanagari/Telugu/Malayalam digits -> ASCII, "Rs10"/"₹10" -> "10", "250g" -> "250 g", punctuation -> space. */
export function normaliseText(s: string): string {
  return s
    .normalize("NFC")
    .toLowerCase()
    .replace(/[௦-௯]/g, (d) => String(TAMIL_DIGITS.indexOf(d)))
    .replace(/[०-९౦-౯൦-൯]/g, (d) => String((d.charCodeAt(0) & 0xf) - 6))
    .replace(/(?:\brs\.?|₹)\s*(?=\d)/g, " ")
    .replace(/(\d)([a-z])/g, "$1 $2")
    .replace(/([a-z])(\d)/g, "$1 $2")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

// ---- market vocabulary used only for matching (stored data is never rewritten) -----------------

/** Common spellings and short forms retailers type, mapped to the word used on packs. */
const WORD_SYNONYMS: Record<string, string> = {
  biskut: "biscuit", biscut: "biscuit", biskit: "biscuit", bisket: "biscuit", biscuts: "biscuits", biskets: "biscuits",
  cookie: "cookies", cooky: "cookies", kukis: "cookies",
  choco: "chocolate", choc: "chocolate", chocolat: "chocolate", chakleet: "chocolate",
  gluco: "glucose", glucos: "glucose", glukose: "glucose",
  crm: "cream", creme: "cream", crem: "cream",
  bred: "bread", brad: "bread", rusks: "rusk", rask: "rusk",
  cake: "cake", kek: "cake", cakes: "cake",
  digestiv: "digestive", digetive: "digestive",
  cashews: "cashew", kaju: "cashew", mundhiri: "cashew", munthiri: "cashew",
  butr: "butter", buttr: "butter", pista: "pista", badam: "badam",
  gm: "g", gms: "g", gram: "g", grams: "g", grm: "g", kg: "kg", kgs: "kg",
  big: "big", periya: "big", periyadhu: "big", large: "big",
  small: "small", chinna: "small", chinnadhu: "small", chotta: "small",
};

/** Words that carry no product meaning in an order line ("anna", "venum", "please"...). */
const FILLER = new Set([
  "anna", "annachi", "bro", "sir", "madam", "pa", "da", "ma", "ji", "boss", "thambi",
  "venum", "vennum", "veanum", "venam", "kudunga", "kodunga", "anuppunga", "anupunga", "podunga", "podu", "send", "pls", "please", "plz",
  "the", "of", "and", "also", "um", "innum", "more", "rupees", "rupee", "rs", "ruba", "rooba", "rupa", "only",
  "packet", "packets", "pkt", "pkts",
  // Tamil script: rupees, packet/piece words, "I need", "brother", "please send"
  "ரூபாய்", "ரூபா", "ருபாய்", "ரூ", "பாக்கெட்", "பாக்கெட்டு", "பாக்கட்", "பீஸ்", "எனக்கு", "வேணும்", "வேண்டும்", "அண்ணா", "கொடுங்க", "அனுப்புங்க",
]);

/** Price points said as words ("pathu rupees", "பத்து ரூபாய்") are numbers on the pack: "Rs10". */
const PRICE_WORDS: Record<string, string> = {
  pathu: "10", patthu: "10", paththu: "10", "பத்து": "10",
  anju: "5", ainthu: "5", aindhu: "5", "ஐந்து": "5", "அஞ்சு": "5",
  padhinanju: "15", pathinanju: "15", "பதினைந்து": "15", "பதினஞ்சு": "15",
  irupathu: "20", irubadhu: "20", "இருபது": "20",
  muppathu: "30", muppadhu: "30", "முப்பது": "30",
  aimbathu: "50", aimbadhu: "50", "ஐம்பது": "50",
};

/** Words that describe a kind of product, not which one ("marie biscuit" = Marie). */
const GENERIC = new Set(["biscuit", "biscuits", "cookies", "item", "items", "product", "brand", "variety", "flavour", "flavor"]);

/** matchForm without generic words, or "" when nothing specific would be left. */
export function specificForm(form: string): string {
  const words = form.split(" ").filter((w) => w && !GENERIC.has(w));
  return words.length && words.length < form.split(" ").length ? words.join(" ") : "";
}

/** Normalised text with synonyms applied and filler words removed: what the matcher compares. */
export function matchForm(s: string): string {
  return normaliseText(s)
    .split(" ")
    .map((w) => WORD_SYNONYMS[w] ?? PRICE_WORDS[w] ?? w)
    .filter((w) => w && !FILLER.has(w))
    .join(" ");
}

// ---- sound-alike form, for Tamil script against English names ---------------------------------
// Voice and typed Tamil spell brands by sound (போர்வன், மில்க்பேக்கிஸ், குட்டே காசூ). Tamil script has
// one letter for k/g, t/d, p/b, so both sides are reduced to a rough sound skeleton before comparing.
// Used only to offer a guess ("Did you mean ...?"), never as an exact match.

const TA_VOWELS: Record<string, string> = {
  "அ": "a", "ஆ": "aa", "இ": "i", "ஈ": "ii", "உ": "u", "ஊ": "uu", "எ": "e", "ஏ": "ee", "ஐ": "ai", "ஒ": "o", "ஓ": "oo", "ஔ": "au",
};
const TA_SIGNS: Record<string, string> = {
  "ா": "aa", "ி": "i", "ீ": "ii", "ு": "u", "ூ": "uu", "ெ": "e", "ே": "ee", "ை": "ai", "ொ": "o", "ோ": "oo", "ௌ": "au", "்": "",
};
const TA_CONSONANTS: Record<string, string> = {
  "க": "k", "ங": "ng", "ச": "s", "ஞ": "ny", "ட": "t", "ண": "n", "த": "t", "ந": "n", "ப": "p", "ம": "m", "ய": "y", "ர": "r",
  "ல": "l", "வ": "v", "ழ": "l", "ள": "l", "ற": "r", "ன": "n", "ஜ": "j", "ஷ": "s", "ஸ": "s", "ஹ": "h",
};

/** Tamil script in rough English letters ("போர்பன்" -> "poorpan"); other characters unchanged. */
export function tamilToLatin(s: string): string {
  let out = "";
  const ch = [...s];
  for (let i = 0; i < ch.length; i++) {
    const c = ch[i]!;
    if (c === "ஃ") {
      // ஃப = f
      out += "f";
      if (ch[i + 1] === "ப") i++;
      if (ch[i + 1] && TA_SIGNS[ch[i + 1]!] !== undefined) out += TA_SIGNS[ch[++i]!];
      continue;
    }
    const k = TA_CONSONANTS[c];
    if (k !== undefined) {
      const next = ch[i + 1];
      if (next && TA_SIGNS[next] !== undefined) {
        out += k + TA_SIGNS[next];
        i++;
      } else out += k + "a";
      continue;
    }
    out += TA_VOWELS[c] ?? TA_SIGNS[c] ?? c;
  }
  return out;
}

export const hasTamil = (s: string) => /[஀-௿]/.test(s);

/** One word as a sound skeleton: voiced/unvoiced letters merged, vowels merged, doubles collapsed. */
function soundWord(w: string): string {
  if (/^\d+$/.test(w)) return w;
  const k = w
    .replace(/ph|f/g, "p")
    .replace(/sh|ch|z/g, "s")
    .replace(/th|dh/g, "t")
    .replace(/kh|gh|q|c/g, "k")
    .replace(/bh|b/g, "p")
    .replace(/d/g, "t")
    .replace(/g/g, "k")
    .replace(/w/g, "v")
    .replace(/x/g, "ks")
    .replace(/h/g, "")
    .replace(/[aeiouy]+/g, "a")
    .replace(/([^a])\1+/g, "$1")
    .replace(/(.)a$/, "$1");
  return k;
}

/** matchForm in Tamil-or-English sound skeleton form: what the cross-script guess compares. */
export function soundForm(s: string): string {
  return matchForm(s)
    .split(" ")
    .map((w) => soundWord(tamilToLatin(w)))
    .filter(Boolean)
    .join(" ");
}

const NUMBER_WORDS: Record<string, number> = {
  // English
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, fifteen: 15, twenty: 20, a: 1, an: 1, dozen: 12,
  // Romanised Tamil (common spellings)
  oru: 1, onnu: 1, ondru: 1, rendu: 2, irandu: 2, randu: 2, moonu: 3, munu: 3, moondru: 3, naalu: 4, nalu: 4,
  anju: 5, ainthu: 5, aindhu: 5, aaru: 6, aru: 6, ezhu: 7, elu: 7, ettu: 8, onbadhu: 9, ombodhu: 9, ombathu: 9,
  pathu: 10, patthu: 10, paththu: 10,
  // Tamil script
  "ஒன்று": 1, "ஒரு": 1, "இரண்டு": 2, "ரெண்டு": 2, "மூன்று": 3, "நான்கு": 4, "நாலு": 4, "ஐந்து": 5, "அஞ்சு": 5,
  "ஆறு": 6, "ஏழு": 7, "எட்டு": 8, "ஒன்பது": 9, "பத்து": 10,
  // Hindi (English letters and Devanagari)
  ek: 1, do: 2, teen: 3, tin: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, che: 6, chah: 6, saat: 7, sat: 7, aath: 8, nau: 9, das: 10,
  "एक": 1, "दो": 2, "तीन": 3, "चार": 4, "पांच": 5, "पाँच": 5, "छह": 6, "छः": 6, "सात": 7, "आठ": 8, "नौ": 9, "दस": 10, "दर्जन": 12,
  // Telugu (English letters and script)
  okati: 1, okka: 1, oka: 1, moodu: 3, mudu: 3, nalugu: 4, naalugu: 4, aidu: 5, edu: 7, enimidi: 8, tommidi: 9, padi: 10,
  "ఒకటి": 1, "ఒక": 1, "రెండు": 2, "మూడు": 3, "నాలుగు": 4, "ఐదు": 5, "ఆరు": 6, "ఏడు": 7, "ఎనిమిది": 8, "తొమ్మిది": 9, "పది": 10,
  // Malayalam (English letters and script)
  moonnu: 3, anchu: 5, onpathu: 9,
  "ഒന്ന്": 1, "ഒരു": 1, "രണ്ട്": 2, "മൂന്ന്": 3, "നാല്": 4, "അഞ്ച്": 5, "ആറ്": 6, "ഏഴ്": 7, "എട്ട്": 8, "ഒമ്പത്": 9, "പത്ത്": 10,
};

/** Whole positive quantity from "2", "௨", "rendu", "two"; null when unclear (asks the retailer). */
export function parseQuantity(text: string): number | null {
  const t = normaliseText(text);
  if (/^\d+$/.test(t)) {
    const n = Number(t);
    return n > 0 && n <= 100_000 ? n : null;
  }
  return NUMBER_WORDS[t] ?? null;
}

const UNIT_WORDS: Record<string, string> = {
  box: "BOX", boxes: "BOX", bx: "BOX", bxs: "BOX", bxes: "BOX", petti: "BOX", petty: "BOX", pettis: "BOX", petiti: "BOX",
  dabba: "BOX", dappa: "BOX", "பெட்டி": "BOX", "டப்பா": "BOX",
  case: "CASE", cases: "CASE", cs: "CASE", cse: "CASE", css: "CASE", carton: "CASE", cartons: "CASE", ctn: "CASE", ctns: "CASE",
  kes: "CASE", "கேஸ்": "CASE",
  pcs: "PCS", pc: "PCS", piece: "PCS", pieces: "PCS", peice: "PCS", peices: "PCS", nos: "PCS", no: "PCS",
  pkt: "PCS", pkts: "PCS", packet: "PCS", packets: "PCS", pack: "PCS", packs: "PCS", "பீஸ்": "PCS", "பாக்கெட்": "PCS",
  katta: "BUNDLE", kattu: "BUNDLE", bundle: "BUNDLE", bundles: "BUNDLE", bdl: "BUNDLE", "கட்டு": "BUNDLE",
  strip: "STRIP", strips: "STRIP", tray: "TRAY", trays: "TRAY",
  dozen: "DOZEN", dozens: "DOZEN", dz: "DOZEN", doz: "DOZEN",
  // Hindi
  peti: "BOX", "पेटी": "BOX", "डिब्बा": "BOX", "डब्बा": "BOX", "बॉक्स": "BOX", "केस": "CASE", "कार्टन": "CASE", "पीस": "PCS", "पैकेट": "PCS",
  "बंडल": "BUNDLE", darjan: "DOZEN", "दर्जन": "DOZEN",
  // Telugu
  pette: "BOX", "పెట్టె": "BOX", "డబ్బా": "BOX", "బాక్స్": "BOX", "కేస్": "CASE", "పీస్": "PCS", "ప్యాకెట్": "PCS", "కట్ట": "BUNDLE", "డజన్": "DOZEN",
  // Malayalam
  "പെട്ടി": "BOX", "ബോക്സ്": "BOX", "കേസ്": "CASE", "പീസ്": "PCS", "പാക്കറ്റ്": "PCS", "കെട്ട്": "BUNDLE", "ഡസൻ": "DOZEN",
};

/** "1 dozen" means 12 pieces even when no DOZEN pack is defined. */
export const DOZEN_PIECES = 12;

/** Canonical unit code ("petti" -> "BOX"), the upper-cased text if unknown, or null if empty. */
export function parseUnit(text: string): string | null {
  const t = normaliseText(text);
  if (!t) return null;
  return UNIT_WORDS[t] ?? t.toUpperCase().replace(/\s+/g, "");
}
