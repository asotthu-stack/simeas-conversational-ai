import { useEffect, useState } from "react";

const QUERY = "(prefers-reduced-motion: reduce)";

function supportsMatchMedia(): boolean {
  return typeof window.matchMedia === "function";
}

export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => (supportsMatchMedia() ? window.matchMedia(QUERY).matches : false));

  useEffect(() => {
    if (!supportsMatchMedia()) return;
    const media = window.matchMedia(QUERY);
    const listener = (event: MediaQueryListEvent) => setReduced(event.matches);
    media.addEventListener("change", listener);
    return () => media.removeEventListener("change", listener);
  }, []);

  return reduced;
}
