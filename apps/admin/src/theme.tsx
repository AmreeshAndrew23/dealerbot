// Light / dark switch. "auto" follows the phone or computer setting (the CSS media query); "light"
// and "dark" set data-theme on <html>, which the stylesheet obeys over the device setting.
// The choice is kept in this browser only.
import { useEffect, useState } from "react";

export type Theme = "auto" | "light" | "dark";
const KEY = "fmcg-theme";

function read(): Theme {
  try {
    const t = localStorage.getItem(KEY);
    return t === "light" || t === "dark" ? t : "auto";
  } catch {
    return "auto";
  }
}

function apply(t: Theme) {
  const root = document.documentElement;
  if (t === "auto") delete root.dataset.theme;
  else root.dataset.theme = t;
}

// Before the first paint, so a dark choice never flashes light.
apply(read());

export function useTheme(): [Theme, (t: Theme) => void] {
  const [theme, setState] = useState<Theme>(read);
  useEffect(() => {
    // Another tab changed it.
    const onStorage = (e: StorageEvent) => e.key === KEY && (apply(read()), setState(read()));
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
  const set = (t: Theme) => {
    try {
      if (t === "auto") localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, t);
    } catch {
      // Private mode: the choice lasts for this page only.
    }
    apply(t);
    setState(t);
  };
  return [theme, set];
}

const OPTIONS: Array<{ value: Theme; label: string }> = [
  { value: "auto", label: "Auto" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

/** Three buttons: Auto (device setting), Light, Dark. */
export function ThemeSwitch({ className = "" }: { className?: string }) {
  const [theme, setTheme] = useTheme();
  return (
    <div className={`theme-switch ${className}`} role="radiogroup" aria-label="Colours">
      {OPTIONS.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={theme === o.value} onClick={() => setTheme(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}
