import { Card } from "../../../components/Card";
import { t, tf, type TranslationKey } from "../../../i18n";
import { findProduct } from "../../mock/catalog";
import type { RealRestockNotification } from "../types";
import stepStyles from "./StartFlowSteps.module.css";

const CHANNEL_LABEL_KEYS: Record<string, TranslationKey> = {
  rueckruf: "realShop.restock.channel.rueckruf",
  email: "realShop.restock.channel.email",
};

/**
 * "Benachrichtigung vorgemerkt"-Karte (Auftrag E8-12 §4, B-02): Referenz, Artikel, Menge, Kanal,
 * Termin - reine Demo-Anzeige, es werden keine echten Kontaktdaten verwendet (`lib/shop.ts`
 * `notifyRestock`).
 */
export function RealRestockNotificationCard({ notification }: { notification: RealRestockNotification }) {
  const productName = findProduct(notification.sku)?.nameKey ? t(findProduct(notification.sku)!.nameKey) : notification.sku;
  const channelLabel = t(CHANNEL_LABEL_KEYS[notification.channel] ?? "realShop.restock.channel.email");
  return (
    <Card as="section" className={stepStyles.step} aria-labelledby="real-shop-restock-heading">
      <h2 id="real-shop-restock-heading">{t("realShop.restock.heading")}</h2>
      <p>{`${t("realShop.restock.refLabel")} ${notification.notificationRef}`}</p>
      <p>{tf("realShop.restock.item", { quantity: notification.quantity, name: productName })}</p>
      <p>{notification.expectedAt ? tf("realShop.restock.expectedAt", { date: notification.expectedAt }) : t("realShop.restock.expectedUnknown")}</p>
      <p>{channelLabel}</p>
    </Card>
  );
}
