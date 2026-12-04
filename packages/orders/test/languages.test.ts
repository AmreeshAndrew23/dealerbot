// Reply languages: English, Tamil, Telugu, Hindi, Malayalam (2 Dec 2026).
import { describe, expect, it } from "vitest";
import { parseQuantity, parseUnit } from "@fmcg/catalogue";
import { asReplyLang, bill, CHOOSE_LANGUAGE, languageChoice, MESSAGES, REPLY_LANGS, scriptLanguage, summary } from "../src";

describe("reply languages", () => {
  it("offers all five languages in the first question, each in its own script", () => {
    for (const w of ["1. English", "2. தமிழ்", "3. తెలుగు", "4. हिंदी", "5. മലയാളം"]) expect(CHOOSE_LANGUAGE).toContain(w);
  });

  it("reads the choice by number (only when asked) or by name in any script", () => {
    expect(languageChoice("3", true)).toBe("te");
    expect(languageChoice("4", true)).toBe("hi");
    expect(languageChoice("5", true)).toBe("ml");
    expect(languageChoice("4", false)).toBeNull();
    expect(languageChoice("Hindi", false)).toBe("hi");
    expect(languageChoice("తెలుగు", false)).toBe("te");
    expect(languageChoice("മലയാളം.", false)).toBe("ml");
  });

  it("knows the script a message is written in", () => {
    expect(scriptLanguage("2 பெட்டி குட் டே")).toBe("ta");
    expect(scriptLanguage("రెండు బాక్స్ గుడ్ డే")).toBe("te");
    expect(scriptLanguage("दो डिब्बा गुड डे")).toBe("hi");
    expect(scriptLanguage("രണ്ട് ബോക്സ് ഗുഡ് ഡേ")).toBe("ml");
    expect(scriptLanguage("2 box good day")).toBeNull();
  });

  it("every language has every reply and bill label (no English left behind)", () => {
    const keys = Object.keys(MESSAGES.en).sort();
    for (const l of REPLY_LANGS) {
      expect(Object.keys(MESSAGES[l]).sort()).toEqual(keys);
      expect(MESSAGES[l].lang).toBe(l);
    }
    const line = { name: "Good Day", qty: 2, unit: "BOX", base_qty: 24, base_unit: "PCS", amount: "206.40", rate: "8.60" };
    const b = (l: (typeof REPLY_LANGS)[number]) => bill(MESSAGES[l], { distributor: "D", shop: "S", orderNumber: "1", at: new Date(), lines: [line], total: "206.40" });
    expect(b("hi")).toContain("कुल");
    expect(b("te")).toContain("మొత్తం");
    expect(b("ml")).toContain("ആകെ");
    expect(summary(MESSAGES.hi, [line], "206.40")).toContain("2 डिब्बा (24 पीस)");
  });

  it("unknown stored language falls back to English", () => {
    expect(asReplyLang("ta")).toBe("ta");
    expect(asReplyLang("fr")).toBe("en");
    expect(asReplyLang(null)).toBe("en");
  });

  it("reads quantities and packs in each language", () => {
    expect(parseQuantity("do")).toBe(2);
    expect(parseQuantity("तीन")).toBe(3);
    expect(parseQuantity("రెండు")).toBe(2);
    expect(parseQuantity("മൂന്ന്")).toBe(3);
    expect(parseQuantity("५")).toBe(5);
    expect(parseQuantity("౭")).toBe(7);
    expect(parseQuantity("൯")).toBe(9);
    expect(parseUnit("पेटी")).toBe("BOX");
    expect(parseUnit("డబ్బా")).toBe("BOX");
    expect(parseUnit("കേസ്")).toBe("CASE");
    expect(parseUnit("दर्जन")).toBe("DOZEN");
  });
});
