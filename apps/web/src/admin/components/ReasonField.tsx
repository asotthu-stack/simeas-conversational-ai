import { t } from "../../i18n";
import styles from "./ReasonField.module.css";

export const REASON_MIN_LENGTH = 5;

/** Vertrag §3.2/§3.3/§3.4: jede Betriebs-/Ticketaktion verlangt eine Begründung ab 5 Zeichen. */
export function isReasonValid(value: string): boolean {
  return value.trim().length >= REASON_MIN_LENGTH;
}

interface ReasonFieldProps {
  id: string;
  value: string;
  onChange: (value: string) => void;
  /** Zeigt den Fehlertext erst, nachdem das Feld verlassen oder ein Absenden versucht wurde. */
  showError: boolean;
}

/** Pflichtfeld „Begründung“ (Auftrag §5/§6: Pflichteingabe bei jeder kritischen Aktion). */
export function ReasonField({ id, value, onChange, showError }: ReasonFieldProps) {
  const invalid = showError && !isReasonValid(value);
  const errorId = `${id}-error`;
  return (
    <div className={styles.field}>
      <label htmlFor={id}>{t("admin.reason.label")}</label>
      <textarea
        id={id}
        // Bewusst kein natives `required`/`minLength`: das würde den `submit`-Event komplett
        // unterdrücken (Browser zeigt stattdessen eine native Sprechblase), bevor unser
        // eigener, übersetzter und mit `aria-describedby` verknüpfter Fehlertext je gerendert
        // würde - hier wird ausschließlich über `isReasonValid`/`showError` validiert.
        rows={2}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? errorId : undefined}
      />
      {invalid ? (
        <p id={errorId} className={styles.error}>
          {t("admin.reason.tooShort")}
        </p>
      ) : null}
    </div>
  );
}
