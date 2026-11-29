import { customers } from "../mock/customers";
import { findProduct } from "../mock/catalog";
import type { Product } from "../mock/types";
import { t } from "../../i18n";
import { useSession } from "../state/SessionContext";
import { ORDER_STATUS_LABEL_KEYS } from "../state/orderStatusLabels";
import styles from "./DemodataPanel.module.css";

function lineLabel(productId: string, quantity: number): string {
  const product: Product | undefined = findProduct(productId);
  const name = product ? t(product.nameKey) : productId;
  return `${quantity}× ${name}`;
}

/**
 * Aufklappbare Demodaten-Abschnitte (Konzept §19.4): Bestand, Kunden,
 * Aufträge. Eine Tabelle je Abschnitt; die Darstellung passt sich per CSS an
 * schmale Bildschirme an (siehe DemodataPanel.module.css), die Semantik
 * bleibt für Screenreader unverändert.
 */
export function DemodataPanel() {
  const { state } = useSession();

  return (
    <div className={styles.panel}>
      <details className={styles.section}>
        <summary>{t("shop.demodata.stock.heading")}</summary>
        <div className={styles.scrollArea}>
          <table>
            <thead>
              <tr>
                <th scope="col">{t("shop.demodata.stock.name")}</th>
                <th scope="col">{t("shop.demodata.stock.physical")}</th>
                <th scope="col">{t("shop.demodata.stock.reserved")}</th>
                <th scope="col">{t("shop.demodata.stock.available")}</th>
              </tr>
            </thead>
            <tbody>
              {state.catalog.map((product) => (
                <tr key={product.id}>
                  <td data-label={t("shop.demodata.stock.name")}>{t(product.nameKey)}</td>
                  <td data-label={t("shop.demodata.stock.physical")}>{product.stock.physical}</td>
                  <td data-label={t("shop.demodata.stock.reserved")}>{product.stock.reserved}</td>
                  <td data-label={t("shop.demodata.stock.available")}>
                    {product.stock.physical - product.stock.reserved}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>

      <details className={styles.section}>
        <summary>{t("shop.demodata.customers.heading")}</summary>
        <div className={styles.scrollArea}>
          <table>
            <thead>
              <tr>
                <th scope="col">{t("shop.demodata.customers.name")}</th>
                <th scope="col">{t("shop.demodata.customers.contact")}</th>
                <th scope="col">{t("shop.demodata.customers.address")}</th>
                <th scope="col">{t("shop.demodata.customers.notes")}</th>
              </tr>
            </thead>
            <tbody>
              {customers.map((customer) => (
                <tr key={customer.id}>
                  <td data-label={t("shop.demodata.customers.name")}>{t(customer.nameKey)}</td>
                  <td data-label={t("shop.demodata.customers.contact")}>
                    {t(customer.emailKey)} · {t(customer.phoneKey)}
                  </td>
                  <td data-label={t("shop.demodata.customers.address")}>{t(customer.addressKey)}</td>
                  <td data-label={t("shop.demodata.customers.notes")}>{t(customer.notesKey)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>

      <details className={styles.section}>
        <summary>{t("shop.demodata.orders.heading")}</summary>
        <div className={styles.scrollArea}>
          <table>
            <thead>
              <tr>
                <th scope="col">{t("shop.demodata.orders.number")}</th>
                <th scope="col">{t("shop.demodata.orders.customer")}</th>
                <th scope="col">{t("shop.demodata.orders.lines")}</th>
                <th scope="col">{t("shop.demodata.orders.status")}</th>
              </tr>
            </thead>
            <tbody>
              {customers.flatMap((customer) =>
                customer.orderHistory.map((order) => (
                  <tr key={order.orderNumber}>
                    <td data-label={t("shop.demodata.orders.number")}>{order.orderNumber}</td>
                    <td data-label={t("shop.demodata.orders.customer")}>{t(customer.nameKey)}</td>
                    <td data-label={t("shop.demodata.orders.lines")}>
                      {order.lines.map((line) => lineLabel(line.productId, line.quantity)).join(", ")}
                    </td>
                    <td data-label={t("shop.demodata.orders.status")}>{t("shop.demodata.orders.statusDelivered")}</td>
                  </tr>
                )),
              )}
              {state.orderNumber ? (
                <tr>
                  <td data-label={t("shop.demodata.orders.number")}>{state.orderNumber}</td>
                  <td data-label={t("shop.demodata.orders.customer")}>
                    {t(customers.find((customer) => customer.id === state.selectedCustomerId)?.nameKey ?? customers[0].nameKey)}
                  </td>
                  <td data-label={t("shop.demodata.orders.lines")}>
                    {state.cart.map((item) => lineLabel(item.productId, item.quantity)).join(", ")}
                  </td>
                  <td data-label={t("shop.demodata.orders.status")}>
                    {t(ORDER_STATUS_LABEL_KEYS[state.orderStatus])}
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
