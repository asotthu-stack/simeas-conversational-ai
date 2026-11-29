import { Badge } from "../../components/Badge";
import { Button } from "../../components/Button";
import { Card } from "../../components/Card";
import { t, type TranslationKey } from "../../i18n";
import { formatCurrencyEur } from "../../i18n/format";
import { useLocale } from "../../i18n/LocaleContext";
import type { Product } from "../mock/types";
import { PRODUCT_IMAGES } from "../mock/productImages";
import { StockChip } from "./StockChip";
import styles from "./ProductCard.module.css";

interface ProductCardProps {
  product: Product;
  highlightReasonKey?: TranslationKey;
  /** Ohne Warenkorb-Anbindung (z. B. reale Sitzung, Auftrag E4-02 §3) einfach weglassen - der Button entfällt dann. */
  onAddToCart?: () => void;
}

export function ProductCard({ product, highlightReasonKey, onAddToCart }: ProductCardProps) {
  const locale = useLocale();
  const available = product.stock.physical - product.stock.reserved;

  return (
    <Card
      as="article"
      className={[styles.card, highlightReasonKey ? styles.highlighted : ""].filter(Boolean).join(" ")}
    >
      {highlightReasonKey ? (
        <div className={styles.highlightNote}>
          <Badge status="ok">{t("shop.product.highlightedBadge")}</Badge>
          <p>{t(highlightReasonKey)}</p>
        </div>
      ) : null}
      <img className={styles.image} src={PRODUCT_IMAGES[product.image]} alt="" width="120" height="120" />
      <h3 className={styles.name}>{t(product.nameKey)}</h3>
      <p className={styles.description}>{t(product.descriptionKey)}</p>
      <p className={styles.price}>{formatCurrencyEur(locale, product.price)}</p>
      <StockChip stock={product.stock} />
      {onAddToCart ? (
        <Button type="button" size="sm" onClick={onAddToCart} disabled={available <= 0}>
          {available <= 0 ? t("shop.product.outOfStock") : t("shop.product.addToCart")}
        </Button>
      ) : null}
    </Card>
  );
}
