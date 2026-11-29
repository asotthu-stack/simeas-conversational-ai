import { t, tf } from "../../i18n";
import { useSession } from "../state/SessionContext";
import styles from "./StatusLine.module.css";

/** Knappe Statuszeile unter der Visualisierung, Konzept §19.3 ("2 Stühle reserviert"). */
export function StatusLine() {
  const { state } = useSession();
  const totalQuantity = state.cart.reduce((sum, item) => sum + item.quantity, 0);

  let text: string;
  if (state.orderStatus === "completed" && state.orderNumber) {
    text = tf("statusLine.completed", { order: state.orderNumber });
  } else if (state.orderStatus === "paymentConfirmed") {
    text = t("statusLine.paymentProcessing");
  } else if (state.orderStatus === "orderPending" && state.orderNumber) {
    text = tf("statusLine.orderPending", { order: state.orderNumber });
  } else if (totalQuantity > 0) {
    text = tf("statusLine.itemsReserved", { count: totalQuantity });
  } else {
    text = t("statusLine.empty");
  }

  return (
    <p className={styles.line} aria-live="polite">
      {text}
    </p>
  );
}
