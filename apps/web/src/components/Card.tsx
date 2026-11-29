import type { ComponentPropsWithoutRef, ElementType, PropsWithChildren } from "react";
import styles from "./Card.module.css";

interface CardProps extends Omit<ComponentPropsWithoutRef<"div">, "className"> {
  as?: ElementType;
  className?: string;
  raised?: boolean;
}

/** Grundlegende Oberflächenkarte des Designsystems. */
export function Card({
  as: Tag = "div",
  className,
  raised = false,
  children,
  ...rest
}: PropsWithChildren<CardProps>) {
  const classes = [styles.card, raised ? styles.raised : "", className].filter(Boolean).join(" ");
  return (
    <Tag className={classes} {...rest}>
      {children}
    </Tag>
  );
}
