import type { ReactNode } from "react";
import { Link } from "react-router-dom";

/**
 * Kleiner, selbst geschriebener Inline-Parser für Rechtstexte/UI-Kurztexte (Auftrag E9-01,
 * keine Markdown-Bibliothek): `**fett**` und `[Linktext](/pfad)`-Links (interne Routen, z. B.
 * auf `/datenschutz`).
 */
const INLINE_PATTERN = /(\*\*.+?\*\*|\[[^\]]+\]\([^)]+\))/g;
const LINK_PATTERN = /^\[([^\]]+)\]\(([^)]+)\)$/;

export function renderLegalInline(text: string, keyPrefix: string): ReactNode[] {
  return text
    .split(INLINE_PATTERN)
    .filter((part) => part.length > 0)
    .map((part, index) => {
      const key = `${keyPrefix}-${index}`;
      if (part.startsWith("**") && part.endsWith("**")) {
        return <strong key={key}>{part.slice(2, -2)}</strong>;
      }
      const linkMatch = LINK_PATTERN.exec(part);
      if (linkMatch) {
        return (
          <Link key={key} to={linkMatch[2]}>
            {linkMatch[1]}
          </Link>
        );
      }
      return <span key={key}>{part}</span>;
    });
}
