import type { ReactNode } from "react";
import { renderLegalInline as renderInline } from "./inline";
import type { LegalBlock, LegalSection } from "./content";
import styles from "./LegalContent.module.css";

function renderBlock(block: LegalBlock, index: number): ReactNode {
  switch (block.kind) {
    case "heading": {
      const Tag = block.level === 3 ? "h3" : "h4";
      return <Tag key={index}>{renderInline(block.text, `h${index}`)}</Tag>;
    }
    case "paragraph":
      return <p key={index}>{renderInline(block.text, `p${index}`)}</p>;
    case "lines":
      return (
        <p key={index}>
          {block.lines.map((line, lineIndex) => (
            <span key={lineIndex}>
              {renderInline(line, `b${index}-l${lineIndex}`)}
              {lineIndex < block.lines.length - 1 ? <br /> : null}
            </span>
          ))}
        </p>
      );
    case "list": {
      const ListTag = block.ordered ? "ol" : "ul";
      return (
        <ListTag key={index}>
          {block.items.map((item, itemIndex) => (
            <li key={itemIndex}>{renderInline(item, `li${index}-${itemIndex}`)}</li>
          ))}
        </ListTag>
      );
    }
    default:
      return null;
  }
}

/** Rendert einen der drei Rechtsabschnitte (B1/B2/B3) mit Sprunganker `id={section.id}`. */
export function LegalSectionView({ section }: { section: LegalSection }) {
  return (
    <section id={section.id} className={styles.section} aria-labelledby={`legal-${section.id}-heading`}>
      <h2 id={`legal-${section.id}-heading`}>{section.heading}</h2>
      {section.blocks.map((block, index) => renderBlock(block, index))}
    </section>
  );
}
