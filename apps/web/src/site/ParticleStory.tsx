// Home page story (6 Dec 2026): one canvas of a few thousand particles that acts out what OrderHippo
// does as the visitor scrolls. Orders drift in from everywhere, split into the three ways shops order,
// draw the shop's phone (real app screens appear inside it), check every line, draw the dealer's
// laptop (the real live queue appears inside it), show the order accepted on both, spell "order"
// in five scripts, and settle into the OrderHippo mark. The mouse pushes particles away.
// Words stay short: the motion tells the story.
import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { t, tk, useLang } from "@fmcg/i18n";
import { shot, shotSet, type Shot, FilmButton } from "./Showcase";

type Pt = [number, number];
type Rgb = [number, number, number];
interface Rect { x: number; y: number; w: number; h: number; r: number }
interface Scene { pos: (i: number, time: number) => [number, number, number]; col: (i: number, k: number) => Rgb }

const C: Record<string, Rgb> = { white: [235, 240, 255], yellow: [255, 210, 63], blue: [130, 160, 255], green: [74, 222, 128], dim: [120, 140, 210] };
const SCRIPTS: Array<[string, string]> = [["ORDER", "800 {s}px 'Barlow Condensed'"], ["ஆர்டர்", "700 {s}px 'Noto Sans Tamil'"], ["ఆర్డర్", "700 {s}px 'Noto Sans Telugu'"], ["ऑर्डर", "700 {s}px 'Noto Sans Devanagari'"], ["ഓർഡർ", "700 {s}px 'Noto Sans Malayalam'"]];

// Scene order and how much scroll each one gets.
const NAMES = ["chaos", "streams", "phone", "check", "laptop", "both", "l0", "l1", "l2", "l3", "l4", "mark"] as const;
const WEIGHT = [1, 0.8, 1.4, 0.8, 1.4, 1.3, 0.35, 0.35, 0.35, 0.35, 0.4, 1];
const B = (() => { const s = WEIGHT.reduce((a, b) => a + b, 0); const out = [0]; for (const w of WEIGHT) out.push(out.at(-1)! + w / s); return out; })();
const sceneOf = (name: (typeof NAMES)[number]) => NAMES.indexOf(name);

// Real screens shown inside the particle devices: [shot, device, scene, part of the scene].
const SCREENS: Array<{ s: Shot; dev: "phone" | "laptop"; scene: number; from: number; to: number }> = [
  { s: "prices", dev: "phone", scene: sceneOf("phone"), from: 0.06, to: 0.33 },
  { s: "summary", dev: "phone", scene: sceneOf("phone"), from: 0.33, to: 0.6 },
  { s: "desk-queue", dev: "laptop", scene: sceneOf("laptop"), from: 0.06, to: 0.32 },
  { s: "desk", dev: "laptop", scene: sceneOf("laptop"), from: 0.32, to: 0.6 },
  { s: "desk-accepted", dev: "laptop", scene: sceneOf("both"), from: 0.06, to: 0.6 },
  { s: "accepted", dev: "phone", scene: sceneOf("both"), from: 0.06, to: 0.6 },
];

/** The dots on the right: scene each one jumps to, and its label. */
const DOTS: Array<[number, string]> = [[0, tk("Start")], [1, tk("Any way in")], [2, tk("On the shop's phone")], [3, tk("Every line")], [4, tk("On your desk")], [5, tk("One click")], [6, tk("Five languages")], [11, tk("Get started")]];
const reducedMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
const ease = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);
const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));

function Cap({ from, to, low = true, children }: { from: number; to: number; low?: boolean; children: ReactNode }) {
  return (
    <div className={`ps-cap${low ? " low" : " mid"}`} data-from={from} data-to={to}>
      {children}
    </div>
  );
}
/** Caption window inside scene j: after it settles, gone before it morphs away. */
const span = (j: number, j2 = j, a = 0.08, b = 0.55) => ({ from: B[j]! + (B[j + 1]! - B[j]!) * a, to: B[j2]! + (B[j2 + 1]! - B[j2]!) * b });

export function ParticleStory() {
  const { lang } = useLang();
  const root = useRef<HTMLElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const shots = useRef<Array<HTMLDivElement | null>>([]);
  const dots = useRef<HTMLDivElement>(null);
  const hint = useRef<HTMLDivElement>(null);
  const skip = useRef<HTMLButtonElement>(null);
  /** Scroll to a point of the story (0..1), or past it. */
  const goTo = (q: number) => {
    const el = root.current;
    if (!el) return;
    const top = el.getBoundingClientRect().top + window.scrollY;
    window.scrollTo({ top: q > 1 ? top + el.offsetHeight : top + q * (el.offsetHeight - window.innerHeight), behavior: reducedMotion() ? "auto" : "smooth" });
  };

  useEffect(() => {
    const cv = canvas.current!, cx = cv.getContext("2d")!, story = root.current!, stage = cv.parentElement!;
    const caps = [...story.querySelectorAll<HTMLElement>(".ps-cap")];
    const reduce = reducedMotion();
    const small = window.innerWidth < 760;
    const N = small ? 1500 : 3200;
    // weaker phones start with fewer particles; any device that stays slow drops more (see frame)
    const nav = navigator as Navigator & { deviceMemory?: number };
    const weak = (nav.hardwareConcurrency ?? 8) <= 4 || (nav.deviceMemory ?? 8) <= 4;
    let active = weak ? Math.round(N * 0.6) : N, slowSum = 0, slowN = 0, lastT = 0;
    let W = 0, H = 0, S: Scene[] = [], OUT: Array<{ scene: number; x: number; y: number; bw: number; bh: number; draw: (c: CanvasRenderingContext2D, w: number, h: number, inner?: boolean) => void }> = [], raf = 0, alive = true, visible = true;
    const geo: { phone: Rect; laptop: Rect; bothPhone: Rect; bothLaptop: Rect } = { phone: { x: 0, y: 0, w: 0, h: 0, r: 0 }, laptop: { x: 0, y: 0, w: 0, h: 0, r: 0 }, bothPhone: { x: 0, y: 0, w: 0, h: 0, r: 0 }, bothLaptop: { x: 0, y: 0, w: 0, h: 0, r: 0 } };

    const off = document.createElement("canvas"), oc = off.getContext("2d", { willReadFrequently: true })!;
    /** Points of a drawing, centred on (0,0), shuffled. */
    const sample = (w: number, h: number, step: number, draw: (c: CanvasRenderingContext2D, w: number, h: number) => void): Pt[] => {
      off.width = Math.max(1, Math.round(w)); off.height = Math.max(1, Math.round(h));
      oc.clearRect(0, 0, off.width, off.height); oc.fillStyle = "#fff"; oc.strokeStyle = "#fff";
      draw(oc, off.width, off.height);
      const d = oc.getImageData(0, 0, off.width, off.height).data, pts: Pt[] = [];
      for (let y = 0; y < off.height; y += step) for (let x = 0; x < off.width; x += step) if (d[(y * off.width + x) * 4 + 3]! > 120) pts.push([x - off.width / 2, y - off.height / 2]);
      for (let i = pts.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [pts[i], pts[j]] = [pts[j]!, pts[i]!]; }
      return pts.length ? pts : [[0, 0]];
    };
    const jit = Array.from({ length: N }, () => [Math.random() * 2 - 1, Math.random() * 2 - 1] as Pt);
    const at = (pts: Pt[], dx: number, dy: number, j = 0) => (i: number): [number, number, number] => { const p = pts[i % pts.length]!; return [p[0] + dx + jit[i]![0] * j, p[1] + dy + jit[i]![1] * j, 1]; };

    // device outlines (screen rect = where the real screenshot goes)
    const phoneShape = (ph: number) => {
      const pw = ph * 0.49, pad = pw * 0.05;
      const draw = (c: CanvasRenderingContext2D, w: number, h: number, inner = true) => {
        c.lineWidth = 2.5; c.beginPath(); c.roundRect(4, 4, w - 8, h - 8, pw * 0.15); c.stroke();
        if (inner) { c.lineWidth = 1.2; c.beginPath(); c.roundRect(4 + pad, 4 + pad, w - 8 - 2 * pad, h - 8 - 2 * pad, pw * 0.11); c.stroke(); }
        c.beginPath(); c.roundRect(w / 2 - pw * 0.15, 4 + pad + ph * 0.014, pw * 0.3, ph * 0.03, ph * 0.015); c.fill();
        c.fillRect(1, h * 0.2, 3, h * 0.07); c.fillRect(1, h * 0.3, 3, h * 0.1); c.fillRect(w - 4, h * 0.26, 3, h * 0.13);
      };
      const pts = sample(pw + 8, ph + 8, small ? 3 : 2, draw);
      return { pts, pw, draw, bw: pw + 8, bh: ph + 8, screen: { w: pw - 2 * pad, h: ph - 2 * pad, r: pw * 0.11 } };
    };
    const laptopShape = (lw: number) => {
      const lidH = lw * 0.64, baseH = lw * 0.035, pad = lw * 0.022;
      const draw = (c: CanvasRenderingContext2D, w: number, _h = 0, inner = true) => {
        const x0 = (w - lw) / 2;
        c.lineWidth = 2.5; c.beginPath(); c.roundRect(x0, 4, lw, lidH, lw * 0.022); c.stroke();
        if (inner) { c.lineWidth = 1.2; c.beginPath(); c.rect(x0 + pad, 4 + pad, lw - 2 * pad, lidH - pad * 1.6); c.stroke(); }
        c.lineWidth = 2.5; c.beginPath(); c.moveTo(4, 4 + lidH); c.lineTo(w - 4, 4 + lidH); c.lineTo(w - 4 - lw * 0.03, 4 + lidH + baseH); c.lineTo(4 + lw * 0.03, 4 + lidH + baseH); c.closePath(); c.stroke();
        c.beginPath(); c.arc(w / 2, 4 + pad / 2, 2, 0, 6.283); c.fill();
      };
      const bw = lw * 1.12 + 8, bh = lidH + baseH + 8;
      const pts = sample(bw, bh, small ? 3 : 2, draw);
      return { pts, lidH, baseH, draw, bw, bh, screen: { w: lw - 2 * pad, h: lidH - pad * 1.6, dy: 4 + pad + (lidH - pad * 1.6) / 2 - bh / 2 } };
    };

    // Loose particles (the cloud and the three streams) are tiny glyphs: "order" in five scripts,
    // a mic, a voice wave, a tap ripple and a rupee. They melt back into dots when a shape forms.
    const COLS = Object.values(C);
    const GW = 64, GH = 22, NG = 9;
    const atlas = document.createElement("canvas"), ac = atlas.getContext("2d")!;
    let gs = 1;
    const kind = new Int8Array(N);
    for (let i = 0; i < N; i++) { const m = i % 12, g = i % 3, n = Math.floor(i / 12); kind[i] = i % 40 >= 3 ? -1 : g === 2 ? n % 5 : g === 1 ? 5 + (n % 2) : 7 + (n % 2); }
    /** In the streams only every fourth glyph particle stays a glyph, so the lines stay readable. */
    const streamGlyph = (i: number) => kind[i]! >= 0;
    const looseOf = (n: number, i: number) => (n === 0 ? 1 : n === 1 ? (streamGlyph(i) ? 1 : 0) : 0);
    const buildAtlas = (dpr: number) => {
      gs = dpr; atlas.width = GW * NG * gs; atlas.height = GH * COLS.length * gs;
      ac.setTransform(gs, 0, 0, gs, 0, 0); ac.clearRect(0, 0, GW * NG, GH * COLS.length);
      const words: Array<[string, string]> = [["orders", "600 12px 'Barlow Condensed'"], ["ஆர்டர்", "600 10px 'Noto Sans Tamil'"], ["ఆర్డర్", "600 10px 'Noto Sans Telugu'"], ["ऑर्डर", "600 11px 'Noto Sans Devanagari'"], ["ഓർഡർ", "600 10px 'Noto Sans Malayalam'"]];
      COLS.forEach((col, r) => {
        ac.fillStyle = ac.strokeStyle = `rgb(${col.join(",")})`; ac.lineWidth = 1.4; ac.lineCap = "round";
        const y = r * GH + GH / 2;
        words.forEach(([w, f], n) => { ac.font = f; ac.textAlign = "center"; ac.textBaseline = "middle"; ac.fillText(w, n * GW + GW / 2, y + 1); });
        let x = 5 * GW + GW / 2; // mic
        ac.beginPath(); ac.roundRect(x - 3, y - 8, 6, 10, 3); ac.fill();
        ac.beginPath(); ac.arc(x, y - 1, 6, 0.15, Math.PI - 0.15); ac.stroke();
        ac.beginPath(); ac.moveTo(x, y + 5); ac.lineTo(x, y + 8); ac.stroke();
        x = 6 * GW + GW / 2; // voice wave
        [3, 6, 9, 5, 8, 4, 2].forEach((hh, n) => { ac.beginPath(); ac.moveTo(x - 12 + n * 4, y - hh); ac.lineTo(x - 12 + n * 4, y + hh); ac.stroke(); });
        x = 7 * GW + GW / 2; // tap ripple
        ac.beginPath(); ac.arc(x, y, 2.5, 0, 6.283); ac.fill();
        ac.beginPath(); ac.arc(x, y, 6.5, 0, 6.283); ac.stroke();
        ac.globalAlpha = 0.5; ac.beginPath(); ac.arc(x, y, 10, 0, 6.283); ac.stroke(); ac.globalAlpha = 1;
        ac.font = "700 14px 'Barlow'"; ac.fillText("₹", 8 * GW + GW / 2, y + 1); // rupee
      });
    };

    const build = () => {
      const dpr = Math.min(weak ? 1.5 : 2, window.devicePixelRatio || 1);
      buildAtlas(dpr);
      // the stage, not the window: the window width includes the scroll bar
      W = stage.clientWidth; H = stage.clientHeight;
      cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); cx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const step = small ? 5 : 4;
      const cy = -H * 0.07;
      // devices fit in the free band between the sticky header and the caption under them
      const hd = (document.querySelector(".site-head") as HTMLElement | null)?.offsetHeight ?? 64;
      const capTop = Math.min(H * 0.8, ...caps.filter((c) => c.classList.contains("low")).map((c) => c.offsetTop));
      const bandTop = hd + (small ? 14 : 22) - H / 2, bandBot = capTop - (small ? 14 : 24) - H / 2;
      const bandH = Math.max(160, bandBot - bandTop), bandC = (bandTop + bandBot) / 2;

      // 0 chaos: a slowly turning cloud
      const cloud = Array.from({ length: N }, () => { const u = Math.random() * 2 - 1, a = Math.random() * 6.283, r = Math.cbrt(Math.random()); return [Math.sqrt(1 - u * u) * Math.cos(a) * r, u * r, Math.sqrt(1 - u * u) * Math.sin(a) * r] as [number, number, number]; });
      const R = Math.max(W, H) * 0.55;
      const chaos: Scene = { pos: (i, tm) => { const [x, y, z] = cloud[i]!; const a = tm * 0.05, c = Math.cos(a), s = Math.sin(a); const X = x * c - z * s, Z = x * s + z * c; const k = 1.6 / (2.6 - Z); return [X * R * k, y * R * 0.75 * k, k]; }, col: (i) => [C.blue!, C.yellow!, C.green!, C.white!, C.dim!][i % 5]! };
      // 1 three streams meeting at one point
      const streams: Scene = { pos: (i, tm) => { const g = i % 3; const u = (((i * 0.6180339) % 1) + tm * 0.06) % 1; const x = -W * 0.55 + u * W * 0.55; const sp = (1 - u) ** 1.4; const y = (g - 1) * H * 0.26 * sp + Math.sin(u * 9 + tm * 1.6 + g * 2) * 26 * sp + (((i * 7.31) % 1) - 0.5) * (streamGlyph(i) ? 130 : 22) * sp; return [x, y + cy, 1]; }, col: (i) => [C.blue!, C.yellow!, C.green!][i % 3]! };
      // 2 the shop's phone
      const ph = Math.min(bandH - 8, 560, (W * 0.8) / 0.49);
      const pcy = bandC;
      const P = phoneShape(ph);
      geo.phone = { x: 0, y: pcy, w: P.screen.w, h: P.screen.h, r: P.screen.r };
      const phone: Scene = { pos: at(P.pts, 0, pcy, 1.2), col: (i) => (i % 9 === 0 ? C.yellow! : C.blue!) };
      // 3 every line checked: rows that light up
      const sw = Math.min(W * 0.8, 1000), sh = Math.min(H * 0.5, 400);
      const rowsW = sw * 0.62, rowsH = sh * 1.05;
      const rows = sample(rowsW, rowsH, step, (c, w, h) => { for (let r = 0; r < 5; r++) { const y = 20 + (r * (h - 40)) / 5, rh = (h - 40) / 5 - 16; c.lineWidth = 3; c.beginPath(); c.roundRect(10, y, w - 20, rh, 14); c.stroke(); c.fillRect(40, y + rh * 0.3, w * 0.32, 12); c.globalAlpha = 0.55; c.fillRect(40, y + rh * 0.62, w * 0.5, 8); c.globalAlpha = 1; c.beginPath(); c.arc(w - 60, y + rh / 2, 16, 0, 6.283); c.fill(); } });
      const check: Scene = { pos: at(rows, 0, cy - H * 0.02), col: (i, k) => { const p = rows[i % rows.length]!; const row = Math.floor((p[1] + rowsH / 2) / (rowsH / 5)); return row < Math.floor(k * 6) ? (p[0] > rowsW / 2 - 90 ? C.green! : C.yellow!) : C.white!; } };
      // 4 the dealer's laptop
      const lw = Math.min(small ? W * 0.84 : W * 0.62, 980, (bandH - 8) / 0.675);
      const L = laptopShape(lw);
      const lcy = bandC;
      geo.laptop = { x: 0, y: lcy + L.screen.dy, w: L.screen.w, h: L.screen.h, r: 2 };
      const laptop: Scene = { pos: at(L.pts, 0, lcy, 1.2), col: (i) => (i % 9 === 0 ? C.yellow! : C.blue!) };
      // 5 both: laptop left, phone in front on the right
      const lw2 = small ? W * 0.8 : Math.min(W * 0.5, 820, (bandH * 0.9) / 0.675), L2 = laptopShape(lw2);
      const ph2 = small ? Math.min(bandH * 0.62, 420) : Math.min(bandH * 0.9, 520), P2 = phoneShape(ph2);
      const lx = small ? -W * 0.06 : -W * 0.07;
      const ly = small ? bandTop + (lw2 * 0.675 + 8) / 2 : bandC - bandH * 0.04;
      const px2 = Math.min(small ? W * 0.22 : lx + lw2 / 2 + P2.pw * 0.12, W / 2 - P2.bw / 2 - 12);
      const py2 = small ? bandBot - P2.bh / 2 : bandC + bandH * 0.05;
      geo.bothLaptop = { x: lx, y: ly + L2.screen.dy, w: L2.screen.w, h: L2.screen.h, r: 2 };
      geo.bothPhone = { x: px2, y: py2, w: P2.screen.w, h: P2.screen.h, r: P2.screen.r };
      const nL = Math.round(N * 0.62);
      const both: Scene = { pos: (i) => (i < nL ? at(L2.pts, lx, ly, 1.2)(i) : at(P2.pts, px2, py2, 1.2)(i)), col: (i) => (i % 7 === 0 ? C.green! : C.blue!) };
      // 6-10 "order" in five scripts
      const langs: Scene[] = SCRIPTS.map(([word, font]) => {
        const pts = sample(sw, sh * 0.9, step, (c, w, h) => { let s = 260; c.textAlign = "center"; c.textBaseline = "middle"; do { c.font = font.replace("{s}", String(s)); s -= 6; } while (c.measureText(word).width > w * 0.92 && s > 20); c.fillText(word, w / 2, h / 2); });
        return { pos: at(pts, 0, cy - H * 0.03), col: (i) => (i % 7 === 0 ? C.yellow! : C.white!) };
      });
      // 11 the OrderHippo mark (only its bright symbol and frame)
      const ms = Math.min(W, H) * (small ? 0.5 : 0.34);
      let markPts: Pt[] = [[0, 0]];
      if (logo.complete && logo.naturalWidth) {
        markPts = sample(ms, ms, step - 1, (c, w, h) => { c.drawImage(logo, 0, 0, w, h); const im = c.getImageData(0, 0, w, h), d = im.data; for (let q = 0; q < d.length; q += 4) { const lum = d[q]! * 0.3 + d[q + 1]! * 0.59 + d[q + 2]! * 0.11; const x = (q / 4) % w, y = Math.floor(q / 4 / w); const edge = x < w * 0.035 || x > w * 0.965 || y < h * 0.035 || y > h * 0.965; if (!(lum > 150 || (edge && d[q + 3]! > 120))) d[q + 3] = 0; } c.putImageData(im, 0, 0); });
      }
      const mark: Scene = { pos: at(markPts, 0, cy - H * 0.06), col: (i) => (i % 4 === 0 ? C.yellow! : C.white!) };
      S = [chaos, streams, phone, check, laptop, both, ...langs, mark];
      OUT = [
        { scene: 2, x: 0, y: pcy, bw: P.bw, bh: P.bh, draw: P.draw },
        { scene: 4, x: 0, y: lcy, bw: L.bw, bh: L.bh, draw: L.draw },
        { scene: 5, x: lx, y: ly, bw: L2.bw, bh: L2.bh, draw: L2.draw },
        { scene: 5, x: px2, y: py2, bw: P2.bw, bh: P2.bh, draw: P2.draw },
      ];
    };

    const px = new Float32Array(N), py = new Float32Array(N), vx = new Float32Array(N), vy = new Float32Array(N);
    for (let i = 0; i < N; i++) { px[i] = (Math.random() - 0.5) * window.innerWidth; py[i] = (Math.random() - 0.5) * window.innerHeight; }
    let mouse: Pt = [-9999, -9999];
    const onMove = (e: PointerEvent) => { if (e.pointerType !== "mouse") return; const r = cv.getBoundingClientRect(); mouse = [e.clientX - r.left - W / 2, e.clientY - r.top - H / 2]; };
    const onLeave = () => (mouse = [-9999, -9999]);

    const place = (el: HTMLDivElement, g: Rect, o: number) => {
      el.style.opacity = String(o);
      el.style.visibility = o > 0.01 ? "visible" : "hidden";
      el.style.width = `${g.w}px`; el.style.height = `${g.h}px`;
      el.style.left = `${W / 2 + g.x - g.w / 2}px`; el.style.top = `${H / 2 + g.y - g.h / 2}px`;
      el.style.borderRadius = `${g.r}px`;
    };

    const t0 = performance.now();
    const frame = (now: number) => {
      raf = 0;
      if (!alive) return;
      const tm = (now - t0) / 1000;
      const r = story.getBoundingClientRect();
      const p = clamp(-r.top / Math.max(1, r.height - window.innerHeight));
      let j = 0; while (j < S.length - 1 && p >= B[j + 1]!) j++;
      const local = (p - B[j]!) / (B[j + 1]! - B[j]!);
      const k = j === S.length - 1 ? 0 : ease(clamp((local - 0.6) / 0.4));
      const A = S[j]!, Bn = S[Math.min(S.length - 1, j + 1)]!;

      for (const c of caps) {
        const f = +c.dataset.from!, to = +c.dataset.to!, fade = 0.012;
        const o = clamp(Math.min(f === 0 ? 1 : (p - f) / fade, (to - p) / fade));
        c.style.opacity = String(o);
        c.style.translate = `0 ${(1 - o) * 18}px`;
        c.style.pointerEvents = o > 0.5 ? "auto" : "none";
        c.style.visibility = o > 0.01 ? "visible" : "hidden";
      }
      SCREENS.forEach((s, n) => {
        const el = shots.current[n];
        if (!el) return;
        let o = 0;
        if (j === s.scene) o = clamp(Math.min((local - s.from) / 0.05, (s.to - local) / 0.05));
        const g = s.scene === sceneOf("both") ? (s.dev === "phone" ? geo.bothPhone : geo.bothLaptop) : s.dev === "phone" ? geo.phone : geo.laptop;
        place(el, g, o);
      });
      const dotIdx = j >= 6 && j <= 10 ? 6 : j;
      [...(dots.current?.children ?? [])].forEach((d, i) => d.classList.toggle("on", DOTS[i]![0] === dotIdx));
      if (hint.current) hint.current.style.opacity = String(clamp(1 - p * 40));
      if (skip.current) { const so = clamp(Math.min((p - 0.03) / 0.02, (0.9 - p) / 0.02)); skip.current.style.opacity = String(so); skip.current.style.visibility = so > 0.01 ? "visible" : "hidden"; }

      const devNow = (j === 2 || j === 4 || j === 5 ? (1 - k) * clamp(local / 0.22) : 0);
      cx.globalCompositeOperation = "source-over";
      cx.fillStyle = `rgba(5,10,30,${0.45 + 0.55 * devNow})`; cx.fillRect(0, 0, W, H);
      cx.globalCompositeOperation = "lighter";
      const ox = W / 2, oy = H / 2;
      const ck = j === sceneOf("check") ? local : 1;
      const isDev = (n: number) => (n === 2 || n === 4 || n === 5 ? 1 : 0);
      const arrive = clamp(local / 0.22);
      const dev = isDev(j) * (1 - k) * arrive + isDev(j + 1) * k;
      // frame-time check: if 60 frames average over 24 ms, drop 30% of the particles (never below a third)
      const nowT = performance.now();
      if (lastT && nowT - lastT < 200) { slowSum += nowT - lastT; slowN++; }
      lastT = nowT;
      if (slowN >= 60) { if (slowSum / slowN > 24 && active > N * 0.35) active = Math.round(active * 0.7); slowSum = 0; slowN = 0; }
      for (let i = 0; i < active; i++) {
        const a = A.pos(i, tm), b = Bn.pos(i, tm);
        let tx = a[0] + (b[0] - a[0]) * k, ty = a[1] + (b[1] - a[1]) * k;
        const depth = a[2] + (b[2] - a[2]) * k;
        tx += Math.sin(tm * 1.3 + i) * 1.4; ty += Math.cos(tm * 1.1 + i * 1.7) * 1.4;
        if (reduce) { px[i] = tx; py[i] = ty; } else {
          const dx = px[i]! - mouse[0], dy = py[i]! - mouse[1], d2 = dx * dx + dy * dy;
          if (d2 < 14400) { const f = (1 - d2 / 14400) * 6, d = Math.sqrt(d2) || 1; vx[i]! += (dx / d) * f; vy[i]! += (dy / d) * f; }
          vx[i] = (vx[i]! + (tx - px[i]!) * 0.045) * 0.82; vy[i] = (vy[i]! + (ty - py[i]!) * 0.045) * 0.82;
          px[i]! += vx[i]!; py[i]! += vy[i]!;
        }
        const ca = A.col(i, ck), cb = Bn.col(i, j + 1 === sceneOf("check") ? 0 : 1);
        const cr = ca[0] + (cb[0] - ca[0]) * k, cg = ca[1] + (cb[1] - ca[1]) * k, cbl = ca[2] + (cb[2] - ca[2]) * k;
        const s = (j === 0 ? 0.9 + depth * 1.3 : 1.6) * (1 - k) + 1.6 * k;
        const al = j === 0 ? 0.22 + 0.38 * Math.min(1, depth) : 0.75;
        const kd = kind[i]!;
        const gl = kd >= 0 ? looseOf(j, i) * (1 - k) + looseOf(j + 1, i) * k : 0;
        if (kd >= 0 && gl > 0.02) {
          const ci = Math.max(0, COLS.indexOf(k < 0.5 ? ca : cb));
          const sc = (j === 0 ? 0.45 + Math.min(1, depth) * 0.4 : 0.8) * (0.5 + 0.5 * gl);
          // keep words and buttons clear: glyphs fade out in an oval behind the captions
          const ex = Math.hypot(px[i]! / Math.max(W * 0.3, 230), (py[i]! - (j === 0 ? 0 : H * 0.36)) / (H * 0.26));
          cx.globalAlpha = Math.min(1, al * 1.1) * gl * clamp((ex - 0.75) / 0.45);
          cx.drawImage(atlas, kd * GW * gs, ci * GH * gs, GW * gs, GH * gs, ox + px[i]! - (GW * sc) / 2, oy + py[i]! - (GH * sc) / 2, GW * sc, GH * sc);
          cx.globalAlpha = 1;
        }
        const da = (kd >= 0 ? al * (1 - gl) : al) * (1 - dev);
        if (da > 0.01) {
          cx.fillStyle = `rgba(${cr | 0},${cg | 0},${cbl | 0},${da})`;
          cx.fillRect(ox + px[i]! - s / 2, oy + py[i]! - s / 2, s, s);
        }
      }
      cx.globalCompositeOperation = "source-over";
      for (const o of OUT) {
        const w = (o.scene === j ? (1 - k) * arrive : 0) + (o.scene === j + 1 ? k * k : 0);
        if (w < 0.02) continue;
        cx.save();
        cx.translate(ox + o.x - o.bw / 2, oy + o.y - o.bh / 2);
        cx.strokeStyle = cx.fillStyle = `rgba(190,205,255,${0.9 * w})`;
        cx.shadowColor = `rgba(110,150,255,${w})`; cx.shadowBlur = 14;
        o.draw(cx, o.bw, o.bh, false);
        cx.restore();
      }
      if (visible && !reduce) raf = requestAnimationFrame(frame);
    };
    const kick = () => { if (!raf && alive) raf = requestAnimationFrame(frame); };

    const logo = new Image();
    logo.src = import.meta.env.BASE_URL + "favicon.svg";
    let started = false;
    const start = () => { if (started || !alive) return; started = true; build(); kick(); };
    Promise.all([
      logo.decode().catch(() => undefined),
      ...SCRIPTS.map(([w, f]) => document.fonts.load(f.replace("{s}", "40"), w).catch(() => undefined)),
      document.fonts.load("600 12px 'Barlow Condensed'", "orders").catch(() => undefined),
      document.fonts.load("700 14px 'Barlow'", "₹").catch(() => undefined),
    ]).then(start);
    const fallback = setTimeout(start, 2500);

    const onResize = () => { if (started) { build(); kick(); } };
    const io = new IntersectionObserver(([e]) => { visible = !!e?.isIntersecting; if (visible) kick(); });
    io.observe(story);
    let rb = 0;
    const ro = new ResizeObserver(() => { cancelAnimationFrame(rb); rb = requestAnimationFrame(onResize); });
    ro.observe(stage); caps.forEach((c) => ro.observe(c));
    window.addEventListener("resize", onResize);
    window.addEventListener("pointermove", onMove);
    document.addEventListener("pointerleave", onLeave);
    window.addEventListener("scroll", kick, { passive: true, capture: true });
    return () => {
      alive = false; cancelAnimationFrame(raf); clearTimeout(fallback); io.disconnect(); ro.disconnect(); cancelAnimationFrame(rb);
      window.removeEventListener("resize", onResize); window.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerleave", onLeave); window.removeEventListener("scroll", kick, { capture: true });
    };
  }, []);

  const L = (j: (typeof NAMES)[number]) => sceneOf(j);
  return (
    <section className="ps" ref={root} style={{ height: `${Math.round(WEIGHT.reduce((a, b) => a + b, 0) * 62)}vh` } as CSSProperties}>
      <div className="ps-stage">
        <canvas ref={canvas} aria-hidden="true" />
        {SCREENS.map((s, n) => (
          <div key={s.s + s.scene} className={`ps-shot ${s.dev}`} ref={(el) => void (shots.current[n] = el)} aria-hidden="true">
            <img src={shot(s.s, lang)} srcSet={shotSet(s.s, lang)} sizes={s.dev === "phone" ? "(max-width: 760px) 50vw, 300px" : "(max-width: 760px) 86vw, 900px"} alt="" decoding="async" />
          </div>
        ))}
        <div className="ps-vignette" aria-hidden="true" />

        <Cap from={0} to={B[1]! * 0.55} low={false}>
          <span className="ps-k">{t("The live order desk for distributors")}</span>
          <h1>
            {t("Orders,")}<br /><em>{t("sorted.")}</em>
          </h1>
          <p>{t("Every shop, every way they order, in one calm, live place.")}</p>
          <div className="ps-row">
            <Link to="/join?as=dealer" className="ps-btn y">{t("Book a demo")}</Link>
            <FilmButton className="ps-film" />
          </div>
        </Cap>
        <Cap {...span(L("streams"))}>
          <span className="ps-k">{t("Any way in")}</span>
          <h2>{t("Tap.")} <em>{t("Speak.")}</em> {t("Type.")}</h2>
        </Cap>
        <Cap {...span(L("phone"))}>
          <span className="ps-k">{t("On the shop's phone")}</span>
          <h2>{t("They order their way.")}<br /><em>{t("You get it right.")}</em></h2>
        </Cap>
        <Cap {...span(L("check"))}>
          <span className="ps-k">{t("Every line")}</span>
          <h2>{t("Matched to your price list.")}<br /><em>{t("Confirmed by the shop.")}</em></h2>
        </Cap>
        <Cap {...span(L("laptop"))}>
          <span className="ps-k">{t("On your desk")}</span>
          <h2>{t("Live,")} <em>{t("oldest first.")}</em></h2>
        </Cap>
        <Cap {...span(L("both"))}>
          <span className="ps-k">{t("One click")}</span>
          <h2>{t("Accepted.")} <em>{t("The shop knows at once.")}</em></h2>
        </Cap>
        <Cap {...span(L("l0"), L("l4"))}>
          <span className="ps-k">{t("Five languages")}</span>
          <h2>{t("Speaks like")} <em>{t("your shops.")}</em></h2>
        </Cap>
        <Cap from={B[L("mark")]! + (B[L("mark") + 1]! - B[L("mark")]!) * 0.15} to={1.01}>
          <h2>{t("Bring every order")} <em>{t("home.")}</em></h2>
          <div className="ps-row">
            <Link to="/join?as=dealer" className="ps-btn y">{t("Book a demo")}</Link>
            <Link to="/contact" className="ps-btn o">{t("Talk to us")}</Link>
          </div>
        </Cap>

        <nav className="ps-dots" ref={dots} aria-label={t("Story")}>
          {DOTS.map(([scene, label]) => (
            <button key={scene} type="button" title={t(label)} aria-label={t(label)} onClick={() => goTo(B[scene]! + (B[scene + 1]! - B[scene]!) * (scene === 0 ? 0 : 0.3))} />
          ))}
        </nav>
        <button type="button" className="ps-skip" ref={skip} onClick={() => goTo(2)}>
          {t("Skip the story")} <span aria-hidden="true">↓</span>
        </button>
        <div className="ps-hint" ref={hint} aria-hidden="true">
          {t("Scroll")}
          <span />
        </div>
      </div>
    </section>
  );
}
