import { t } from "../../i18n";
import type { CartOrderStatus } from "../mock/types";
import { ORDER_STATUS_LABEL_KEYS } from "../state/orderStatusLabels";
import styles from "./OrderProgress.module.css";

const STEPS: CartOrderStatus[] = ["shopping", "orderPending", "paymentConfirmed", "completed"];

interface OrderProgressProps {
  status: CartOrderStatus;
  hasItems: boolean;
}

/** Statuskette Warenkorb → reserviert → Auftrag/Zahlung ausstehend → Demo-Zahlung bestätigt → abgeschlossen (Konzept §15.4). */
export function OrderProgress({ status, hasItems }: OrderProgressProps) {
  const stepIndex = STEPS.indexOf(status);

  return (
    <ol className={styles.progress} aria-label={t("cart.progress.label")}>
      <li className={stepIndex >= 0 ? styles.done : ""}>{t(ORDER_STATUS_LABEL_KEYS.shopping)}</li>
      <li className={hasItems ? styles.done : ""}>{t("cart.progress.reserved")}</li>
      <li className={stepIndex >= 1 ? styles.done : ""}>{t(ORDER_STATUS_LABEL_KEYS.orderPending)}</li>
      <li className={stepIndex >= 2 ? styles.done : ""}>{t(ORDER_STATUS_LABEL_KEYS.paymentConfirmed)}</li>
      <li className={stepIndex >= 3 ? styles.done : ""}>{t(ORDER_STATUS_LABEL_KEYS.completed)}</li>
    </ol>
  );
}
