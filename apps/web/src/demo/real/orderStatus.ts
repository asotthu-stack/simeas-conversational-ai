import type { ShopCartStatus, ShopOrderState } from "@simeas/shared";
import type { TranslationKey } from "../../i18n";
import type { CartOrderStatus } from "../mock/types";
import { ORDER_STATUS_LABEL_KEYS } from "../state/orderStatusLabels";

/**
 * Bildet den echten Auftrags-/Warenkorbstatus (E5-01 §3) auf die bestehende Statuskette der
 * Mock-Demo ab (Konzept §15.4: Warenkorb → reserviert → Auftrag/Zahlung ausstehend → Demo-Zahlung
 * bestätigt → abgeschlossen), damit `OrderProgress`/`shop.orderStatus.*` unverändert wiederverwendbar bleiben.
 */
/**
 * `order.status` bleibt nach `POST .../order/modify` bewusst `payment_pending` (nur der Warenkorb
 * wird wieder änderbar, `demoCarts.status` → `reserved`) - erst ein erneutes `confirm:true` des
 * Agenten hebt denselben Auftrag mit neuer Version wieder auf `order_pending`/`payment_pending`
 * (siehe `createOrderFromCart` in `apps/api/src/lib/shop.ts`). Der Warenkorbstatus ist deshalb das
 * maßgebliche Signal dafür, ob gerade ein bestätigter, zahlungsbereiter Auftrag vorliegt.
 */
export function isOrderAwaitingPayment(order: Pick<ShopOrderState, "status"> | null | undefined, cartStatus: ShopCartStatus | undefined): boolean {
  return cartStatus === "order_pending" && order?.status === "payment_pending";
}

export function realCartOrderStatus(order: Pick<ShopOrderState, "status"> | null | undefined, cartStatus: ShopCartStatus | undefined): CartOrderStatus {
  switch (order?.status) {
    case "paid":
      return "paymentConfirmed";
    case "completed":
      return "completed";
    case "cancelled":
      return "cancelled";
    case "payment_failed":
      return "paymentFailed";
    default:
      if (isOrderAwaitingPayment(order, cartStatus)) return "orderPending";
      return cartStatus === "expired" ? "reservationExpired" : "shopping";
  }
}

export function realOrderStatusLabelKey(order: Pick<ShopOrderState, "status"> | null | undefined, cartStatus: ShopCartStatus | undefined): TranslationKey {
  return ORDER_STATUS_LABEL_KEYS[realCartOrderStatus(order, cartStatus)];
}
