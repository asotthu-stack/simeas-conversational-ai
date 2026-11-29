import type { PropsWithChildren } from "react";
import styles from "./Notice.module.css";

interface NoticeProps {
  status: "ok" | "warn" | "err";
}

/**
 * Rückmeldung nach einer Aktion (Erfolg/Warnung/Fehler). Wird von den aufrufenden Seiten
 * innerhalb eines `aria-live="polite"`-Containers gerendert (Auftrag §9: Rückmeldungen
 * müssen mit Bildschirmleser nutzbar sein) - dieser Baustein selbst trägt keine eigene
 * `aria-live`-Region, damit ein Container mehrere Notices ersetzen kann, ohne doppelt
 * anzukündigen.
 */
export function Notice({ status, children }: PropsWithChildren<NoticeProps>) {
  return (
    <p className={`${styles.notice} ${styles[status]}`} role={status === "err" ? "alert" : undefined}>
      {children}
    </p>
  );
}
