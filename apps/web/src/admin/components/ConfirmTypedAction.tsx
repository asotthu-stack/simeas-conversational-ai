import { useId, useState } from "react";
import { Button } from "../../components/Button";
import styles from "./ConfirmTypedAction.module.css";

interface ConfirmTypedActionProps {
  confirmWord: string;
  switchLabel: string;
  inputLabel: string;
  actionLabel: string;
  onConfirm: () => void;
  disabled?: boolean;
  loading?: boolean;
}

/**
 * Zweistufige Bestätigung für unumkehrbare/kritische Aktionen (Konzept §19.1: „gegen
 * versehentliches Tippen geschützt“; Auftrag §5: Notstopp braucht Schalter + Eingabe des
 * Wortes „STOPP“). Erst wenn beides erfüllt ist, wird die eigentliche Schaltfläche aktiv.
 */
export function ConfirmTypedAction({ confirmWord, switchLabel, inputLabel, actionLabel, onConfirm, disabled, loading }: ConfirmTypedActionProps) {
  const [acknowledged, setAcknowledged] = useState(false);
  const [typed, setTyped] = useState("");
  const inputId = useId();
  const canConfirm = acknowledged && typed.trim().toUpperCase() === confirmWord;

  return (
    <div className={styles.wrap}>
      <label className={styles.switchRow}>
        <input type="checkbox" checked={acknowledged} onChange={(event) => setAcknowledged(event.target.checked)} />
        {switchLabel}
      </label>
      <div className={styles.field}>
        <label htmlFor={inputId}>{inputLabel}</label>
        <input
          id={inputId}
          type="text"
          value={typed}
          disabled={!acknowledged}
          onChange={(event) => setTyped(event.target.value)}
          autoComplete="off"
        />
      </div>
      <Button type="button" variant="primary" disabled={!canConfirm || disabled} loading={loading} onClick={onConfirm}>
        {actionLabel}
      </Button>
    </div>
  );
}
