// Speech to text for voice orders in the customer app (OpenAI audio transcription).
// The audio is sent once and never stored by us: only the words come back, and the shop checks
// and edits them before sending. The words then go through the normal chat turn, so the model
// still only extracts and code still matches products and prices (architecture §8.3).
import { getConfig } from "@fmcg/config";

/** Audio formats the browsers record in, with the file extension OpenAI needs to read them. */
export const AUDIO_EXT: Record<string, string> = {
  "audio/webm": "webm",
  "audio/ogg": "ogg",
  "audio/mp4": "mp4",
  "audio/x-m4a": "m4a",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
};

export type Transcriber = (audio: Buffer, mime: string, hint: string, signal?: AbortSignal) => Promise<string>;

export const openAiTranscriber: Transcriber = async (audio, mime, hint, signal) => {
  const cfg = getConfig();
  if (!cfg.OPENAI_API_KEY) throw new Error("OPENAI_API_KEY is not set");
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(audio)], { type: mime }), `voice.${AUDIO_EXT[mime] ?? "webm"}`);
  form.append("model", cfg.OPENAI_TRANSCRIBE_MODEL);
  // No language is forced: shops speak English, Tamil, Telugu, Hindi, Malayalam or a mix. The hint only describes the
  // speaker (see transcriptionHint: no product names).
  form.append("prompt", hint);
  form.append("response_format", "json");
  const res = await fetch("https://api.openai.com/v1/audio/transcriptions", {
    method: "POST",
    headers: { Authorization: `Bearer ${cfg.OPENAI_API_KEY}` },
    body: form,
    signal,
  });
  if (!res.ok) throw new Error(`transcription failed: HTTP ${res.status} ${(await res.text()).slice(0, 300)}`);
  const body = (await res.json()) as { text?: string };
  return (body.text ?? "").trim();
};

/**
 * The prompt: only what kind of speech to expect. Product names are deliberately NOT included:
 * in testing (24 Nov 2026) gpt-4o-transcribe answered a plain tone with a product name taken from
 * such a list ("Milk Bikis Rs10."). Spelling is handled after this step anyway: the order matcher
 * reads loose spellings and the dealer's approved aliases.
 */
export function transcriptionHint(): string {
  return "A shop owner in India speaking English, Tamil, Telugu, Hindi or Malayalam, or a mix. Write only the words actually spoken; if nothing is said, return nothing.";
}
