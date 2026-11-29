import type { ElementType, PropsWithChildren } from "react";

interface VisuallyHiddenProps {
  as?: ElementType;
}

const hiddenStyle = {
  position: "absolute",
  width: "1px",
  height: "1px",
  padding: 0,
  margin: "-1px",
  overflow: "hidden",
  clip: "rect(0, 0, 0, 0)",
  whiteSpace: "nowrap",
  border: 0,
} as const;

/** Macht Inhalte für Screenreader verfügbar, ohne sie visuell darzustellen. */
export function VisuallyHidden({ as: Tag = "span", children }: PropsWithChildren<VisuallyHiddenProps>) {
  return <Tag style={hiddenStyle}>{children}</Tag>;
}
