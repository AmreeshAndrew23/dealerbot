// Small formatting helpers shared by every reply language.

export const inr = (rupees: string | number) =>
  "₹" + Number(rupees).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** " Lakshmi" or "" — after "Hello", "நன்றி", ... */
export const hi = (name?: string) => (name ? ` ${name}` : "");

/** "17 Nov" (India time), month name in the reply language. */
export const fmtDay = (d: Date, lang: string) =>
  new Date(d).toLocaleDateString(`${lang}-IN`, { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
