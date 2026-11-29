import { useNavigate } from "react-router-dom";
import { Button } from "../../components/Button";
import { Card } from "../../components/Card";
import { t, tf } from "../../i18n";
import { formatCurrencyEur } from "../../i18n/format";
import { useLocale, useLocalizedPath } from "../../i18n/LocaleContext";
import { findProduct } from "../mock/catalog";
import { ORDER_STATUS_LABEL_KEYS } from "../state/orderStatusLabels";
import { useSession } from "../state/SessionContext";
import styles from "./ResultSummary.module.css";

/** Ergebnisübersicht nach „Gespräch beenden“ (Konzept §15.3: keine belastbare Statistik). */
export function ResultSummary() {
  const { state } = useSession();
  const navigate = useNavigate();
  const locale = useLocale();
  const path = useLocalizedPath();

  const recommendationProduct = state.recommendation ? findProduct(state.recommendation.productId) : undefined;
  const upsellValue = state.recommendation?.accepted && recommendationProduct ? recommendationProduct.price : 0;

  return (
    <Card as="section" className={styles.summary} aria-labelledby="result-summary-heading">
      <h2 id="result-summary-heading">{t("resultSummary.heading")}</h2>

      {state.orderNumber ? (
        <p className={styles.orderNumber}>{tf("resultSummary.orderNumber", { order: state.orderNumber })}</p>
      ) : (
        <p className={styles.noOrder}>{t("resultSummary.noOrder")}</p>
      )}

      {state.cart.length > 0 ? (
        <ul className={styles.lines}>
          {state.cart.map((item) => {
            const product = findProduct(item.productId);
            if (!product) return null;
            return (
              <li key={item.productId}>
                {item.quantity}× {t(product.nameKey)}
              </li>
            );
          })}
        </ul>
      ) : null}

      <p className={styles.status}>{tf("resultSummary.status", { status: t(ORDER_STATUS_LABEL_KEYS[state.orderStatus]) })}</p>

      {state.recommendation?.offered ? (
        <p className={styles.recommendation}>
          {state.recommendation.accepted
            ? tf("resultSummary.recommendationAccepted", { value: formatCurrencyEur(locale, upsellValue) })
            : t("resultSummary.recommendationDeclined")}
        </p>
      ) : null}

      <p className={styles.disclaimer}>{t("resultSummary.disclaimer")}</p>

      <div className={styles.actions}>
        <Button type="button" onClick={() => navigate(path("demo"))}>
          {t("resultSummary.otherScenario")}
        </Button>
        <Button type="button" variant="secondary" onClick={() => navigate(path("home"))}>
          {t("resultSummary.home")}
        </Button>
      </div>
    </Card>
  );
}
