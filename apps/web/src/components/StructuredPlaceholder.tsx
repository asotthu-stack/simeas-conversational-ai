import type { ReactNode } from "react";
import { Container } from "./Container";
import { Paragraphs } from "./Paragraphs";
import styles from "./StructuredPlaceholder.module.css";

interface PlaceholderSection {
  heading: string;
  body: string;
  /** Zusätzlicher Inhalt vor Überschrift und Absätzen dieses Abschnitts, z. B. ein Bild. */
  before?: ReactNode;
}

interface StructuredPlaceholderProps {
  heading: string;
  intro?: string;
  sections: PlaceholderSection[];
  children?: ReactNode;
}

/**
 * Gestaltete Platzhalterseite mit vollständiger Überschriftenstruktur
 * (h1 → h2), für Infoseiten, deren Inhalt noch nicht feststeht.
 */
export function StructuredPlaceholder({ heading, intro, sections, children }: StructuredPlaceholderProps) {
  return (
    <Container as="article" narrow className={styles.page}>
      <h1>{heading}</h1>
      {intro ? <p className={styles.intro}>{intro}</p> : null}
      {sections.map((section) => (
        <section key={section.heading} className={styles.section}>
          {section.before}
          <h2>{section.heading}</h2>
          <Paragraphs text={section.body} />
        </section>
      ))}
      {children}
    </Container>
  );
}
