// Light / dark switch. "auto" follows the phone or computer setting (the CSS media query); "light"
// and "dark" set data-theme on <html>, which the stylesheet obeys over the device setting.
// The choice is kept in this browser only.
import { useEffect, useState } from "react";
import { t, tk } from "@fmcg/i18n";

export type Theme = "auto" | "light" | "dark";
const KEY = "fmcg-theme";

function read(): Theme {
  try {
    const tv = localStorage.getItem(KEY);
    return tv === "light" || tv === "dark" ? tv : "auto";
  } catch {
    return "auto";
  }
}

function apply(tv: Theme) {
  const root = document.documentElement;
  if (tv === "auto") delete root.dataset.theme;
  else root.dataset.theme = tv;
}

// Before the first paint, so a dark choice never flashes light.
apply(read());

export function useTheme(): [Theme, (tv: Theme) => void] {
  const [theme, setState] = useState<Theme>(read);
  useEffect(() => {
    // Another tab changed it.
    const onStorage = (e: StorageEvent) => e.key === KEY && (apply(read()), setState(read()));
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
  const set = (tv: Theme) => {
    try {
      if (tv === "auto") localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, tv);
    } catch {
      // Private mode: the choice lasts for this page only.
    }
    apply(tv);
    setState(tv);
  };
  return [theme, set];
}

const OPTIONS: Array<{ value: Theme; label: string }> = [
  { value: "auto", label: tk("Auto") },
  { value: "light", label: tk("Light") },
  { value: "dark", label: tk("Dark") },
];

/** Three buttons: Auto (device setting), Light, Dark. */
export function ThemeSwitch({ className = "" }: { className?: string }) {
  const [theme, setTheme] = useTheme();
  return (
    <div className={`theme-switch ${className}`} role="radiogroup" aria-label={t("Colours")}>
      {OPTIONS.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={theme === o.value} onClick={() => setTheme(o.value)}>
          {t(o.label)}
        </button>
      ))}
    </div>
  );
}
