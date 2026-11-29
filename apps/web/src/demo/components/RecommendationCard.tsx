import { useState } from "react";
import { Button } from "../../components/Button";
import { Card } from "../../components/Card";
import { t } from "../../i18n";
import { formatCurrencyEur } from "../../i18n/format";
import { useLocale } from "../../i18n/LocaleContext";
import { PRODUCT_IMAGES } from "../mock/productImages";
import type { Product } from "../mock/types";
import styles from "./RecommendationCard.module.css";

interface RecommendationCardProps {
  product: Product;
  onAccept: () => void;
  onDecline: () => void;
}

/** Cross-Selling-Karte, Konzept §15.3: belegbare Erklärung statt behaupteter Gedanken. */
export function RecommendationCard({ product, onAccept, onDecline }: RecommendationCardProps) {
  const locale = useLocale();
  const [expanded, setExpanded] = useState(false);

  return (
    <Card as="aside" className={styles.card} aria-label={t("shop.recommendation.heading")}>
      <p className={styles.heading}>{t("shop.recommendation.heading")}</p>
      <div className={styles.body}>
        <img className={styles.image} src={PRODUCT_IMAGES[product.image]} alt="" width="64" height="64" />
        <div>
          <p className={styles.name}>{t(product.nameKey)}</p>
          <p className={styles.price}>{formatCurrencyEur(locale, product.price)}</p>
        </div>
      </div>
      {expanded && product.recommendationReasonKey ? (
        <p className={styles.reason}>{t(product.recommendationReasonKey)}</p>
      ) : null}
      <div className={styles.actions}>
        <Button type="button" size="sm" variant="secondary" onClick={() => setExpanded((value) => !value)}>
          {t("shop.recommendation.show")}
        </Button>
        <Button type="button" size="sm" onClick={onAccept}>
          {t("shop.recommendation.add")}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onDecline}>
          {t("shop.recommendation.decline")}
        </Button>
      </div>
    </Card>
  );
}
