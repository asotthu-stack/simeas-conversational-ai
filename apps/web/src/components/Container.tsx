import type { ElementType, PropsWithChildren } from "react";
import styles from "./Container.module.css";

interface ContainerProps {
  as?: ElementType;
  className?: string;
  narrow?: boolean;
}

/** Zentrierter, seitlich begrenzter Layout-Rahmen für Seiteninhalte. */
export function Container({
  as: Tag = "div",
  className,
  narrow = false,
  children,
}: PropsWithChildren<ContainerProps>) {
  const classes = [styles.container, narrow ? styles.narrow : "", className].filter(Boolean).join(" ");
  return <Tag className={classes}>{children}</Tag>;
}
