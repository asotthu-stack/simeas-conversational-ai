import type { PropsWithChildren } from "react";
import styles from "./Badge.module.css";

export type BadgeStatus = "ok" | "warn" | "err" | "neutral";

interface BadgeProps {
  status?: BadgeStatus;
  className?: string;
}

const icons: Record<BadgeStatus, JSX.Element> = {
  ok: (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <path
        fill="currentColor"
        d="M6.4 11.2 3.2 8l1.13-1.13L6.4 8.94l5.27-5.27L12.8 4.8z"
      />
    </svg>
  ),
  warn: (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <path
        fill="currentColor"
        d="M8 1.6 15.2 14.4H0.8L8 1.6Zm0 4.53a0.8 0.8 0 0 0-0.8 0.8v2.94a0.8 0.8 0 0 0 1.6 0V6.93a0.8 0.8 0 0 0-0.8-0.8Zm0 5.87a0.9 0.9 0 1 0 0 1.8 0.9 0.9 0 0 0 0-1.8Z"
      />
    </svg>
  ),
  err: (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <path
        fill="currentColor"
        d="M8 0a8 8 0 1 0 0 16A8 8 0 0 0 8 0Zm3.03 9.9-1.13 1.13L8 9.13l-1.9 1.9-1.13-1.13 1.9-1.9-1.9-1.9L6.1 4.97l1.9 1.9 1.9-1.9 1.13 1.13-1.9 1.9Z"
      />
    </svg>
  ),
  neutral: (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <path
        fill="currentColor"
        d="M8 0a8 8 0 1 0 0 16A8 8 0 0 0 8 0Zm0.8 12H7.2V7.2h1.6Zm0-6.4H7.2V3.6h1.6Z"
      />
    </svg>
  ),
};

/** Status-Chip: zeigt Zustände immer über Text und Symbol, nie nur über Farbe. */
export function Badge({ status = "neutral", className, children }: PropsWithChildren<BadgeProps>) {
  const classes = [styles.badge, styles[status], className].filter(Boolean).join(" ");
  return (
    <span className={classes}>
      {icons[status]}
      <span>{children}</span>
    </span>
  );
}
