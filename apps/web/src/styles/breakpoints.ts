/**
 * Einzige Quelle der Wahrheit für die zwei Breakpoints aus dem Designsystem
 * (siehe Kommentar in tokens.css). Werden von Komponenten-CSS als Literale
 * gespiegelt, hier für Tests/Skripte als Zahlen verfügbar.
 */
export const BREAKPOINTS = {
  tablet: 768,
  desktop: 1200,
} as const;
