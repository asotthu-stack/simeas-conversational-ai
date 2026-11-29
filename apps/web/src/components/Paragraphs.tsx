interface ParagraphsProps {
  text: string;
  className?: string;
}

/** Rendert einen Text mit `\n\n`-Absatztrennung als mehrere `<p>` (Auftrag E9-03 §B.2). */
export function Paragraphs({ text, className }: ParagraphsProps) {
  return (
    <>
      {text.split("\n\n").map((paragraph, index) => (
        <p key={index} className={className}>
          {paragraph}
        </p>
      ))}
    </>
  );
}
