// Voice orders: record with the phone's or computer's microphone, then the server turns the
// recording into words that land in the message box for the shop to check before sending.
// Recording needs HTTPS (or localhost) and the browser's microphone permission.
import { useEffect, useRef, useState } from "react";
import { ApiError } from "./api";
import { t } from "@fmcg/i18n";

/** The architecture's limit for a voice order. */
export const MAX_SECONDS = 120;
/** Loudness (RMS, 0-1) that counts as someone speaking near the microphone; quiet rooms sit near 0.003. */
const SPEECH_RMS = 0.02;
/** At least half a second (5 x 100 ms) of speech-level sound, or the recording is not sent. */
const MIN_VOICED_TICKS = 5;

// First the browser can record wins. Chrome/Android: webm (Opus); Safari/iPhone: mp4 (AAC).
const TYPES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];

export const canRecord = () =>
  typeof window !== "undefined" && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== "undefined" && window.isSecureContext;

export type VoiceState = { kind: "idle" } | { kind: "recording"; seconds: number } | { kind: "working" } | { kind: "error"; message: string };

/** Sends a recording; returns the words heard. */
export async function transcribe(dealerId: string, audio: Blob): Promise<string> {
  const res = await fetch(`/v1/app/dealers/${dealerId}/voice`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": audio.type.split(";")[0] || "audio/webm" },
    body: audio,
  });
  let json: any = null;
  try {
    json = await res.json();
  } catch {
    /* not JSON: the server could not be reached */
  }
  if (!res.ok) {
    const e = json?.error ?? {};
    throw new ApiError(res.status, e.code ?? "HTTP_" + res.status, e.message ?? t("Could not send the recording. Please try again."));
  }
  return String(json?.text ?? "");
}

/**
 * Hold-free recorder: start(), then stop() to keep it or cancel() to throw it away. Stops by itself
 * at MAX_SECONDS. onDone gets the recording.
 */
export function useRecorder(onDone: (audio: Blob) => void) {
  const [state, setState] = useState<VoiceState>({ kind: "idle" });
  const rec = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const keep = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  // Sound level while recording: a recording with no speech is not sent (on silence or noise the
  // speech-to-text model can make up words, even a product name).
  const meter = useRef<{ ctx: AudioContext; poll: number; voiced: number } | null>(null);
  const done = useRef(onDone);
  done.current = onDone;

  const release = () => {
    window.clearInterval(timer.current);
    if (meter.current) {
      window.clearInterval(meter.current.poll);
      void meter.current.ctx.close().catch(() => undefined);
    }
    rec.current?.stream.getTracks().forEach((tv) => tv.stop());
    rec.current = null;
  };
  useEffect(() => () => {
    keep.current = false;
    if (rec.current?.state === "recording") rec.current.stop();
    release();
  }, []);

  const start = async () => {
    if (rec.current) return;
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (e) {
      const denied = e instanceof DOMException && (e.name === "NotAllowedError" || e.name === "SecurityError");
      setState({ kind: "error", message: denied ? t("Allow the microphone for this site in your browser settings, then try again.") : t("No microphone was found on this device.") });
      return;
    }
    const mimeType = TYPES.find((tv) => MediaRecorder.isTypeSupported(tv));
    const r = new MediaRecorder(stream, mimeType ? { mimeType, audioBitsPerSecond: 32_000 } : undefined);
    chunks.current = [];
    keep.current = true;
    r.ondataavailable = (ev) => ev.data.size && chunks.current.push(ev.data);
    r.onstop = () => {
      const blob = new Blob(chunks.current, { type: r.mimeType || mimeType || "audio/webm" });
      const voiced = meter.current?.voiced ?? Infinity; // no meter (old browser): let the server decide
      release();
      meter.current = null;
      if (!keep.current) setState({ kind: "idle" });
      else if (voiced < MIN_VOICED_TICKS) setState({ kind: "error", message: t("We could not hear you. Hold the phone closer and speak your order again.") });
      else {
        setState({ kind: "working" });
        done.current(blob);
      }
    };
    rec.current = r;
    try {
      const ctx = new AudioContext();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      ctx.createMediaStreamSource(stream).connect(analyser);
      const buf = new Float32Array(analyser.fftSize);
      const m = { ctx, voiced: 0, poll: 0 };
      m.poll = window.setInterval(() => {
        analyser.getFloatTimeDomainData(buf);
        let sum = 0;
        for (const v of buf) sum += v * v;
        if (Math.sqrt(sum / buf.length) > SPEECH_RMS) m.voiced++;
      }, 100);
      meter.current = m;
    } catch {
      meter.current = null;
    }
    r.start(1000);
    const began = Date.now();
    setState({ kind: "recording", seconds: 0 });
    timer.current = window.setInterval(() => {
      const seconds = Math.floor((Date.now() - began) / 1000);
      if (seconds >= MAX_SECONDS) stop();
      else setState({ kind: "recording", seconds });
    }, 250);
  };
  const stop = () => {
    keep.current = true;
    if (rec.current?.state === "recording") rec.current.stop();
  };
  const cancel = () => {
    keep.current = false;
    if (rec.current?.state === "recording") rec.current.stop();
    else setState({ kind: "idle" });
  };
  return { state, setState, start, stop, cancel };
}
