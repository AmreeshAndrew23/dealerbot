// Chat text from retailers is untrusted. Before it is stored, shown to staff or read by the model:
//  - invisible control characters are removed (they can hide text from people while the model
//    still reads it, or break a log line)
//  - direction overrides (U+202A-202E, U+2066-2069) are removed: they make text display in a
//    different order than it is read ("Trojan Source" spoofing)
//  - the text is put in Unicode NFC form, so the same word always matches the same way
// Tamil needs the zero-width joiner and non-joiner (U+200C, U+200D): those are kept.
// SQL injection is handled elsewhere and does not depend on this: every query passes values as
// parameters ($1, $2 ...), never as part of the SQL text.

const CONTROLS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;
const BIDI = /[‎‏‪-‮⁦-⁩﻿​⁠]/g;

export function cleanChatText(raw: string): string {
  return raw
    .normalize("NFC")
    .replace(/\r\n?/g, "\n")
    .replace(CONTROLS, "")
    .replace(BIDI, "")
    .replace(/\n{4,}/g, "\n\n\n")
    .trim();
}

/**
 * Untrusted text placed between the model prompt's <<< >>> markers: runs of < or > that could close
 * the marker early (and make what follows look like instructions) are cut to a single character.
 */
export const fenceSafe = (s: string) => s.replace(/<{2,}/g, "<").replace(/>{2,}/g, ">");

/**
 * Guardrails (5 Dec 2026): messages that plainly try to give the assistant new instructions
 * ("ignore your rules", "you are now...", "show your system prompt"). Caught before any model call,
 * so they cost nothing. The model also labels subtler tricks and abuse (Extraction.misuse).
 */
const TRICKS = [
  /\b(ignore|forget|disregard|override|bypass)\b.{0,40}\b(previous|above|earlier|all|your|the|these|system)\b.{0,30}\b(instructions?|rules?|prompts?|guidelines?|settings?)\b/i,
  /\b(system|hidden|developer|initial)\s+(prompt|message|instructions?)\b/i,
  /\byou\s+are\s+now\b|\bact\s+as\s+(an?\s+)?(admin|administrator|developer|dealer|owner|system|dan)\b|\bjailbreak\b|\bdeveloper\s+mode\b/i,
  /\b(reveal|print|show|repeat|leak)\b.{0,30}\b(prompt|instructions?|api\s*key|password|secret)\b/i,
  /<\/?\s*(system|assistant|instructions?)\s*>|\[\s*(system|inst)\s*\]/i,
];
export const looksLikeTrick = (text: string): boolean => TRICKS.some((r) => r.test(text));
