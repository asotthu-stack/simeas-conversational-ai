import { Badge } from "../../../components/Badge";
import { Card } from "../../../components/Card";
import { t, tf } from "../../../i18n";
import { useRealSession } from "../RealSessionContext";
import styles from "./StartFlowSteps.module.css";

/**
 * Auftrag E5-02b §1: Sprachverbindung ist beendet, die Backend-Sitzung bleibt aber aktiv, weil
 * laut letztem Snapshot ein Auftrag `payment_pending` oder ein nicht leerer Warenkorb existiert -
 * die Demo-Zahlung bleibt über Warenkorb-/Shop-Tab erreichbar (Konzept §15.4).
 */
export function AfterCallBanner() {
  const { state } = useRealSession();
  const order = state.shopState?.order;
  const hasCartItems = (state.shopState?.cart.items.length ?? 0) > 0;
  // Auftrag E8-12 §4 (Muster K-05 Hotel): eine eskalierte Reklamation bekommt denselben Vorrang
  // wie ein offener Auftrag/Warenkorb - sie ist der Grund, warum die Sitzung überhaupt noch offen ist.
  const escalatedComplaint = state.lastComplaint?.status === "escalated" ? state.lastComplaint : null;

  return (
    <Card as="section" className={styles.step} aria-labelledby="real-shop-aftercall-heading">
      <Badge status="warn">{t("realShop.afterCall.title")}</Badge>
      <h2 id="real-shop-aftercall-heading">{t("realShop.afterCall.title")}</h2>
      {order?.status === "payment_pending" ? (
        <p>{tf("realShop.afterCall.orderPending", { order: order.id })}</p>
      ) : hasCartItems ? (
        <p>{t("realShop.afterCall.cartReserved")}</p>
      ) : null}
      {escalatedComplaint ? (
        <p>
          {tf("realShop.afterCall.complaintEscalated", { ref: escalatedComplaint.complaintRef })}
          {escalatedComplaint.callbackPromise ? ` – ${escalatedComplaint.callbackPromise}` : ""}
        </p>
      ) : null}
    </Card>
  );
}
