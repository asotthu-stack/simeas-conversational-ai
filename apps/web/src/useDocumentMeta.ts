import { useEffect } from "react";

function setMetaContent(name: string, content: string): void {
  let tag = document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`);
  if (!tag) {
    tag = document.createElement("meta");
    tag.name = name;
    document.head.appendChild(tag);
  }
  tag.content = content;
}

/**
 * Auftrag E9-04 §B1: pro Route `document.title`/`<meta name="description">` setzen - kein Router-
 * Loader/keine neue Bibliothek, nur ein kleiner Hook (Vorschau-Crawler lesen ohnehin die
 * statischen Open-Graph-Tags aus `index.html`, nicht diesen clientseitigen Wert).
 */
export function useDocumentMeta(title: string, description: string): void {
  useEffect(() => {
    document.title = title;
    setMetaContent("description", description);
  }, [title, description]);
}

/** Auftrag E9-04 §B3: Admin-Seiten sind immer `noindex, nofollow`, unabhängig von der Umgebung. */
export function useNoIndex(): void {
  useEffect(() => {
    setMetaContent("robots", "noindex, nofollow");
  }, []);
}
