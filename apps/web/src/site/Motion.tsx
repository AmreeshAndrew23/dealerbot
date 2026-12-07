// Scroll reveals for the public website: sections slide in as they scroll into view, and stand
// still for people who ask for less motion. The showcase itself (real screens in device frames,
// the scroll story and the film) is in Showcase.tsx.
import { useEffect, type ReactNode } from "react";

const reduced = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** Adds "in" to every [data-reveal] element inside `root` as it scrolls into view. */
export function useReveal(root: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const items = [...el.querySelectorAll<HTMLElement>("[data-reveal]")];
    if (reduced() || !("IntersectionObserver" in window)) return;
    el.classList.add("reveal-on");
    const io = new IntersectionObserver(
      (es) => es.forEach((e) => e.isIntersecting && (e.target.classList.add("in"), io.unobserve(e.target))),
      { rootMargin: "0px 0px -8% 0px", threshold: 0.12 },
    );
    items.forEach((i) => io.observe(i));
    return () => io.disconnect();
  });
}

export function Reveal({ children, delay = 0, as: As = "div", className }: { children: ReactNode; delay?: number; as?: "div" | "li"; className?: string }) {
  return (
    <As data-reveal="" className={className} style={{ ["--d" as string]: `${delay}ms` }}>
      {children}
    </As>
  );
}
