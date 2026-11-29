import { Badge } from "../../../components/Badge";
import { Button } from "../../../components/Button";
import { t, tf } from "../../../i18n";
import { formatCurrencyEur } from "../../../i18n/format";
import { useLocale } from "../../../i18n/LocaleContext";
import { OrderProgress } from "../../components/OrderProgress";
import { useRealSession } from "../RealSessionContext";
import { CART_ACTION_ERROR_MESSAGE_KEYS } from "../types";
import { isOrderAwaitingPayment, realCartOrderStatus } from "../orderStatus";
import { RealComplaintCard } from "../components/RealComplaintCard";
import { ProductImage } from "../components/ProductImage";
import { RealRestockNotificationCard } from "../components/RealRestockNotificationCard";
import cartLineStyles from "../../components/CartLine.module.css";
import styles from "../../views/CartView.module.css";

/**
 * Reale Warenkorb-Ansicht (Auftrag E5-02 §4): Positionen/Summen/Status kommen ausschließlich
 * aus dem Server-Snapshot. Bewusst ohne Mengen-±/Entfernen-Buttons - Warenkorbänderungen laufen
 * nur über das Gespräch (Konzept §15.4).
 */
export function RealCartView() {
  const { state, actions } = useRealSession();
  const locale = useLocale();
  const formatEur = (value: number) => formatCurrencyEur(locale, value);
  const shopState = state.shopState;

  if (!shopState) {
    return <p className={styles.empty}>{t("demoShell.loadingState")}</p>;
  }

  const { cart, order } = shopState;
  const paymentPending = isOrderAwaitingPayment(order, cart.status);
  const actionError = state.cartAction?.status === "error" ? state.cartAction : null;
  const actionPending = state.cartAction?.status === "pending" ? state.cartAction.kind : null;

  // Nach Zahlung/Stornierung ist `cart.items` geleert (Konzept §15.4); die Positionen bleiben
  // über den unveränderlichen Auftrags-Snapshot sichtbar (Auftrag E5-02 §4/§7).
  const showOrderSnapshot = cart.items.length === 0 && order !== null;
  const positions = showOrderSnapshot
    ? order!.items.map((item) => ({ sku: item.sku, name: item.name, quantity: item.quantity, unitPriceEur: item.unit_price_eur, lineTotalEur: item.unit_price_eur * item.quantity }))
    : cart.items.map((item) => ({ sku: item.sku, name: item.name, quantity: item.quantity, unitPriceEur: item.unit_price_eur, lineTotalEur: item.line_total_eur }));
  const totalEur = showOrderSnapshot ? order!.total_eur : cart.total_eur;

  return (
    <div className={styles.view}>
      <h2>{t("cart.heading")}</h2>
      <OrderProgress status={realCartOrderStatus(order, cart.status)} hasItems={cart.items.length > 0} />

      {positions.length === 0 ? (
        <p className={styles.empty}>{t("cart.emptyState")}</p>
      ) : (
        <ul className={styles.list}>
          {positions.map((item) => (
            <li key={item.sku} className={[cartLineStyles.line, cartLineStyles.lineWithImage].join(" ")}>
              <ProductImage sku={item.sku} className={cartLineStyles.image} />
              <div className={cartLineStyles.info}>
                <span className={cartLineStyles.name}>{item.name}</span>
                <span className={cartLineStyles.unitPrice}>
                  {formatEur(item.unitPriceEur)} · {t("cart.line.perUnit")}
                </span>
              </div>
              <span aria-live="polite">{tf("realShop.cart.quantity", { quantity: item.quantity })}</span>
              <span className={cartLineStyles.lineTotal}>{formatEur(item.lineTotalEur)}</span>
            </li>
          ))}
        </ul>
      )}

      {!showOrderSnapshot ? <p className={styles.empty}>{t("realShop.cart.editHint")}</p> : null}

      <div className={styles.summary}>
        <span>{t("cart.total")}</span>
        <span className={styles.totalValue}>{formatEur(totalEur)}</span>
      </div>

      {order ? (
        <p className={styles.orderNumber}>
          {t("cart.orderNumberLabel")} {order.id}
        </p>
      ) : null}

      {actionError ? (
        <div className={styles.notice}>
          <p>{t(CART_ACTION_ERROR_MESSAGE_KEYS[actionError.errorCode ?? "unknown"] ?? "realShop.cart.orderAction.networkError")}</p>
        </div>
      ) : null}

      {order ? (
        <div className={styles.actions}>
          {paymentPending ? (
            <Button type="button" onClick={actions.payOrder} loading={actionPending === "pay"}>
              {t("cart.simulatePayment")}
            </Button>
          ) : null}
          {order.status === "paid" || order.status === "completed" ? <Badge status="ok">{t("realShop.cart.paid")}</Badge> : null}
        </div>
      ) : null}

      {paymentPending ? (
        <div className={styles.orderActions}>
          {/* Auftrag E5-02b §1: "Auftrag ändern" braucht den Agenten und ist in afterCall sinnlos. */}
          {state.phase !== "afterCall" ? (
            <Button type="button" variant="secondary" onClick={actions.modifyOrder} loading={actionPending === "modify"}>
              {t("cart.changeOrder")}
            </Button>
          ) : null}

          {state.cancelConfirmPending ? (
            <div className={styles.confirm} role="group" aria-label={t("cart.cancelOrder.confirmLabel")}>
              <span>{t("cart.cancelOrder.confirmQuestion")}</span>
              <Button type="button" size="sm" variant="secondary" onClick={actions.confirmCancelOrder} loading={actionPending === "cancel"}>
                {t("controlBar.confirmYes")}
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={actions.dismissCancelOrder}>
                {t("controlBar.confirmNo")}
              </Button>
            </div>
          ) : (
            <Button type="button" variant="ghost" onClick={actions.requestCancelOrder}>
              {t("cart.cancelOrder")}
            </Button>
          )}
        </div>
      ) : null}

      {order?.status === "completed" ? <p className={styles.completedNote}>{t("cart.completedNote")}</p> : null}
      {order?.status === "cancelled" ? <p className={styles.cancelledNote}>{t("cart.cancelledNote")}</p> : null}

      {state.lastRestockNotification ? <RealRestockNotificationCard notification={state.lastRestockNotification} /> : null}
      {state.lastComplaint ? <RealComplaintCard complaint={state.lastComplaint} /> : null}
    </div>
  );
}
