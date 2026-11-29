import { t } from "../../../i18n";
import { findProduct } from "../../mock/catalog";
import { customers } from "../../mock/customers";
import { useRealSession } from "../RealSessionContext";
import { realOrderStatusLabelKey } from "../orderStatus";
import styles from "../../components/DemodataPanel.module.css";

function lineLabel(sku: string, quantity: number, fallbackName: string): string {
  const product = findProduct(sku);
  return `${quantity}× ${product ? t(product.nameKey) : fallbackName}`;
}

/**
 * Demodaten-Unterbereich der echten Shop-Ansicht (Auftrag E5-02 §3): Bestand kommt aus dem
 * Server-Snapshot; Kunden/historische Aufträge stammen weiterhin aus den lokalen Mock-Daten,
 * da `GET .../shop/state` nur den gewählten Kunden liefert - deutlich als "aus Demodaten"
 * gekennzeichnet. Der aktuelle Auftrag dieser Sitzung (falls vorhanden) ist echt.
 */
export function RealDemodataPanel() {
  const { state } = useRealSession();
  const catalog = state.shopState?.catalog ?? [];
  const order = state.shopState?.order;
  const customerName = state.shopState?.customer?.name;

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
              {catalog.map((entry) => (
                <tr key={entry.sku}>
                  <td data-label={t("shop.demodata.stock.name")}>{entry.name}</td>
                  <td data-label={t("shop.demodata.stock.physical")}>{entry.physical}</td>
                  <td data-label={t("shop.demodata.stock.reserved")}>{entry.reserved}</td>
                  <td data-label={t("shop.demodata.stock.available")}>{entry.available}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>

      <details className={styles.section}>
        <summary>{t("shop.demodata.customers.heading")}</summary>
        <p className={styles.note}>{t("realShop.demodata.staticNote")}</p>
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
        <p className={styles.note}>{t("realShop.demodata.staticNote")}</p>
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
                customer.orderHistory.map((historyOrder) => (
                  <tr key={historyOrder.orderNumber}>
                    <td data-label={t("shop.demodata.orders.number")}>{historyOrder.orderNumber}</td>
                    <td data-label={t("shop.demodata.orders.customer")}>{t(customer.nameKey)}</td>
                    <td data-label={t("shop.demodata.orders.lines")}>
                      {historyOrder.lines.map((line) => lineLabel(line.productId, line.quantity, line.productId)).join(", ")}
                    </td>
                    <td data-label={t("shop.demodata.orders.status")}>{t("shop.demodata.orders.statusDelivered")}</td>
                  </tr>
                )),
              )}
              {order ? (
                <tr>
                  <td data-label={t("shop.demodata.orders.number")}>{order.id}</td>
                  <td data-label={t("shop.demodata.orders.customer")}>{customerName ?? t("realShop.customer.none")}</td>
                  <td data-label={t("shop.demodata.orders.lines")}>{order.items.map((item) => lineLabel(item.sku, item.quantity, item.name)).join(", ")}</td>
                  <td data-label={t("shop.demodata.orders.status")}>{t(realOrderStatusLabelKey(order, state.shopState?.cart.status))}</td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
