import { useEffect, useState } from "react";

/** A computer-sized window (list and detail side by side); the phone layout is below 861px. */
const WIDE = "(min-width: 861px)";
export function useWide(): boolean {
  const [wide, setWide] = useState(() => matchMedia(WIDE).matches);
  useEffect(() => {
    const mq = matchMedia(WIDE);
    const on = () => setWide(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return wide;
}
