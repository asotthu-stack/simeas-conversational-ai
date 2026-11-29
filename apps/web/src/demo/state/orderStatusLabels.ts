import type { TranslationKey } from "../../i18n";
import type { CartOrderStatus } from "../mock/types";

export const ORDER_STATUS_LABEL_KEYS: Record<CartOrderStatus, TranslationKey> = {
  shopping: "shop.orderStatus.shopping",
  orderPending: "shop.orderStatus.orderPending",
  paymentConfirmed: "shop.orderStatus.paymentConfirmed",
  completed: "shop.orderStatus.completed",
  cancelled: "shop.orderStatus.cancelled",
  paymentFailed: "shop.orderStatus.paymentFailed",
  reservationExpired: "shop.orderStatus.reservationExpired",
};
