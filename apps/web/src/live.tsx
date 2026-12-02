// Live desk on the dashboard: one live connection per tab (Server-Sent Events from /v1/live) that
// refreshes what changed, a presence heartbeat ("who is online and on which order"), and a ticking
// clock for waiting timers. The stream carries no data; queries refetch through the normal API.
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation } from "react-router-dom";
import { api } from "./api";

export interface StaffPresence {
  id: string;
  display_name: string;
  role: "OWNER" | "OPERATOR" | "VIEWER";
  state: "online" | "away" | "offline";
  last_seen_at: string | null;
  page: string | null;
  order_id: string | null;
  order_number: string | null;
}

export interface ActivityEvent {
  id: string;
  at: string;
  action: string;
  actor: { type: "staff" | "shop" | "system"; name: string | null };
  entity: { type: string; id: string | null; label: string | null; shop: string | null; total: string | null };
  details: Record<string, unknown>;
}

export interface OrderStats {
  to_check: number;
  new_last_10_min: number;
  oldest_waiting_since: string | null;
  oldest_order: { id: string; order_number: string; retailer_name: string } | null;
  accepted_today: number;
  avg_accept_seconds_today: number | null;
  avg_accept_seconds_last_7_days: number | null;
  value_today: string;
  shops_ordered_today: number;
  shops_active: number;
  server_time: string;
}

const LiveContext = createContext<{ connected: boolean }>({ connected: false });
export const useLive = () => useContext(LiveContext);

/** Which cached queries each kind of change refreshes. */
const REFRESH: Record<string, string[][]> = {
  activity: [["activity"], ["orders"], ["order"], ["orders-stats"], ["today"], ["retailers"], ["catalogue"]],
  orders: [["orders"], ["order"], ["orders-stats"], ["today"]],
  presence: [["presence"]],
  chats: [["conversations"], ["conversation"], ["thread"], ["today"]],
};

const PAGE_OF: Array<[RegExp, string]> = [
  [/^\/today/, "today"],
  [/^\/orders/, "orders"],
  [/^\/conversations/, "chats"],
  [/^\/catalogue/, "catalogue"],
  [/^\/retailers/, "shops"],
  [/^\/staff/, "staff"],
];
const HEARTBEAT_MS = 20_000;

export function LiveProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [connected, setConnected] = useState(false);
  const loc = useLocation();

  // The live stream. EventSource reconnects by itself (the server ends each stream after a few minutes).
  useEffect(() => {
    if (typeof EventSource === "undefined") return;
    const es = new EventSource("/v1/live");
    es.addEventListener("hello", () => setConnected(true));
    es.addEventListener("change", (e) => {
      setConnected(true);
      let what: string[] = [];
      try {
        what = (JSON.parse((e as MessageEvent).data) as { what: string[] }).what ?? [];
      } catch {
        what = Object.keys(REFRESH);
      }
      const keys = new Map<string, string[]>();
      for (const w of what) for (const k of REFRESH[w] ?? []) keys.set(k.join("/"), k);
      for (const k of keys.values()) void qc.invalidateQueries({ queryKey: k });
    });
    es.onerror = () => setConnected(false);
    return () => es.close();
  }, [qc]);

  // Presence heartbeat: now, whenever the page or open order changes, and every 20 s while visible.
  const page = PAGE_OF.find(([re]) => re.test(loc.pathname))?.[1] ?? "other";
  const orderId = /^\/orders\/([0-9a-f-]{36})/.exec(loc.pathname)?.[1] ?? null;
  const beat = useRef<() => void>(() => {});
  beat.current = () => {
    if (document.visibilityState !== "visible") return;
    api<{ staff: StaffPresence[] }>("/v1/presence", { method: "POST", body: { page, order_id: orderId } })
      .then((r) => qc.setQueryData(["presence"], r))
      .catch(() => {});
  };
  useEffect(() => beat.current(), [page, orderId]);
  useEffect(() => {
    const t = window.setInterval(() => beat.current(), HEARTBEAT_MS);
    const vis = () => beat.current();
    document.addEventListener("visibilitychange", vis);
    return () => {
      window.clearInterval(t);
      document.removeEventListener("visibilitychange", vis);
    };
  }, []);

  return <LiveContext.Provider value={{ connected }}>{children}</LiveContext.Provider>;
}

export function usePresence() {
  return useQuery({ queryKey: ["presence"], queryFn: () => api<{ staff: StaffPresence[] }>("/v1/presence"), refetchInterval: 30_000 });
}

/** Current time, re-rendering every `ms` (waiting timers). */
export function useNow(ms = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(t);
  }, [ms]);
  return now;
}

/** "08:12" under an hour, "1:05:12" under a day, "19d 9h" after that. */
export function fmtWait(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s >= 86_400) return `${Math.floor(s / 86_400)}d ${Math.floor((s % 86_400) / 3600)}h`;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const two = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${two(m)}:${two(sec)}` : `${two(m)}:${two(sec)}`;
}

/** Waiting state for colours: green under 10 minutes, amber under 15, red after. */
export const WAIT_MID_MIN = 10;
export const WAIT_LATE_MIN = 15;
export function waitTone(ms: number): "" | "mid" | "late" {
  const min = ms / 60_000;
  return min >= WAIT_LATE_MIN ? "late" : min >= WAIT_MID_MIN ? "mid" : "";
}

/** A steady colour per person, so the same face is always the same colour. */
const FACE_COLOURS = ["#e4572e", "#2a9d8f", "#7b3fe4", "#d97706", "#2563eb", "#be185d", "#0f766e", "#9333ea"];
export function faceColour(id: string): string {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return FACE_COLOURS[h % FACE_COLOURS.length]!;
}
export function firstInitial(name: string): string {
  return (name.trim()[0] ?? "?").toUpperCase();
}
