import { Button } from "../../../components/Button";
import { Card } from "../../../components/Card";
import { t } from "../../../i18n";
import { findProduct } from "../../mock/catalog";
import type { RealRecommendation } from "../types";
import { ProductImage } from "./ProductImage";
import styles from "../../components/RecommendationCard.module.css";

interface RealRecommendationSlotProps {
  recommendations: RealRecommendation[];
}

/**
 * Empfehlungskarte als Slot (Auftrag E5-02 §3, Feld `recommendations` seit E5-03 §1 befüllt).
 * Warenkorbänderungen laufen nur über das Gespräch (Konzept §15.4) - "Hinzufügen" ist deshalb
 * hier deaktiviert.
 */
export function RealRecommendationSlot({ recommendations }: RealRecommendationSlotProps) {
  return (
    <>
      {recommendations.map((recommendation) => {
        const product = findProduct(recommendation.sku);
        return (
          <Card as="aside" key={recommendation.sku} className={styles.card} aria-label={t("shop.recommendation.heading")}>
            <p className={styles.heading}>{t("shop.recommendation.heading")}</p>
            <div className={styles.body}>
              <ProductImage sku={recommendation.sku} className={styles.image} />
              <p className={styles.name}>{product ? t(product.nameKey) : recommendation.sku}</p>
            </div>
            <p className={styles.reason}>{recommendation.reason}</p>
            <div className={styles.actions}>
              <Button type="button" size="sm" disabled>
                {t("shop.recommendation.add")}
              </Button>
              <span>{t("realShop.recommendation.addDisabledHint")}</span>
            </div>
          </Card>
        );
      })}
    </>
  );
}
