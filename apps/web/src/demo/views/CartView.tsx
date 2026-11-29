import { Button } from "../../components/Button";
import { t } from "../../i18n";
import { formatCurrencyEur } from "../../i18n/format";
import { useLocale } from "../../i18n/LocaleContext";
import { CartLine } from "../components/CartLine";
import { OrderProgress } from "../components/OrderProgress";
import { findProduct } from "../mock/catalog";
import { useSession } from "../state/SessionContext";
import styles from "./CartView.module.css";

export function CartView() {
  const { state, actions } = useSession();
  const locale = useLocale();
  const editable = state.orderStatus === "shopping";
  const orderChangeable = state.orderStatus === "orderPending";

  if (state.devState === "loading") {
    return <p className={styles.empty}>{t("demoShell.loadingState")}</p>;
  }

  const total = state.cart.reduce((sum, item) => {
    const product = findProduct(item.productId);
    return product ? sum + product.price * item.quantity : sum;
  }, 0);

  return (
    <div className={styles.view}>
      <h2>{t("cart.heading")}</h2>
      <OrderProgress status={state.orderStatus} hasItems={state.cart.length > 0} />

      {state.cart.length === 0 ? (
        <p className={styles.empty}>{t("cart.emptyState")}</p>
      ) : (
        <ul className={styles.list}>
          {state.cart.map((item) => {
            const product = findProduct(item.productId);
            if (!product) return null;
            return (
              <CartLine
                key={item.productId}
                product={product}
                quantity={item.quantity}
                editable={editable}
                expired={item.expired}
                onIncrease={() => actions.changeQuantity(item.productId, 1)}
                onDecrease={() => actions.changeQuantity(item.productId, -1)}
                onRemove={() => actions.removeFromCart(item.productId)}
              />
            );
          })}
        </ul>
      )}

      <div className={styles.summary}>
        <span>{t("cart.total")}</span>
        <span className={styles.totalValue}>
          {formatCurrencyEur(locale, total)}
        </span>
      </div>

      {state.orderNumber ? (
        <p className={styles.orderNumber}>{t("cart.orderNumberLabel")} {state.orderNumber}</p>
      ) : null}

      <div className={styles.actions}>
        <Button
          type="button"
          onClick={actions.confirmOrder}
          disabled={state.orderStatus !== "shopping" || state.cart.length === 0}
        >
          {t("cart.confirmOrder")}
        </Button>
        <Button
          type="button"
          variant="secondary"
          onClick={actions.simulatePayment}
          disabled={state.orderStatus !== "orderPending"}
        >
          {t("cart.simulatePayment")}
        </Button>
      </div>

      {orderChangeable ? (
        <div className={styles.orderActions}>
          {state.changeOrderConfirmPending ? (
            <div className={styles.confirm} role="group" aria-label={t("cart.changeOrder.confirmLabel")}>
              <span>{t("cart.changeOrder.confirmQuestion")}</span>
              <Button type="button" size="sm" variant="secondary" onClick={actions.confirmChangeOrder}>
                {t("controlBar.confirmYes")}
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={actions.dismissChangeOrder}>
                {t("controlBar.confirmNo")}
              </Button>
            </div>
          ) : (
            <Button type="button" variant="secondary" onClick={actions.requestChangeOrder}>
              {t("cart.changeOrder")}
            </Button>
          )}

          {state.cancelOrderConfirmPending ? (
            <div className={styles.confirm} role="group" aria-label={t("cart.cancelOrder.confirmLabel")}>
              <span>{t("cart.cancelOrder.confirmQuestion")}</span>
              <Button type="button" size="sm" variant="secondary" onClick={actions.confirmCancelOrder}>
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

      {state.orderStatus === "paymentConfirmed" ? <p className={styles.processing}>{t("cart.paymentProcessing")}</p> : null}
      {state.orderStatus === "completed" ? <p className={styles.completedNote}>{t("cart.completedNote")}</p> : null}

      {state.orderStatus === "paymentFailed" ? (
        <div className={styles.notice}>
          <p>{t("cart.paymentFailed.hint")}</p>
          <Button type="button" onClick={actions.retryPayment}>
            {t("cart.paymentFailed.retry")}
          </Button>
        </div>
      ) : null}

      {state.orderStatus === "reservationExpired" ? (
        <div className={styles.notice}>
          <p>{t("cart.reservationExpired.hint")}</p>
          <Button type="button" onClick={actions.reserveAgain}>
            {t("cart.reservationExpired.retry")}
          </Button>
        </div>
      ) : null}

      {state.orderStatus === "cancelled" ? <p className={styles.cancelledNote}>{t("cart.cancelledNote")}</p> : null}
    </div>
  );
}
