import type { ShopStockEntry } from "@simeas/shared";
import { useEffect, useRef, useState } from "react";
import { Badge } from "../../../components/Badge";
import { Card } from "../../../components/Card";
import { t, tf } from "../../../i18n";
import { formatCurrencyEur } from "../../../i18n/format";
import { useLocale } from "../../../i18n/LocaleContext";
import { useReducedMotion } from "../../hooks/useReducedMotion";
import { StockChip } from "../../components/StockChip";
import { ProductImage } from "./ProductImage";
import styles from "../../components/ProductCard.module.css";

interface RealProductCardProps {
  entry: ShopStockEntry;
  /** Aus der letzten `shop_check_stock`-Toolantwort (sofortige Hervorhebung, Auftrag E5-02 §3). */
  foundByAgent: boolean;
  /** Aus dem Server-Snapshot (`shopState.cart`), unabhängig von Toolantworten. */
  inCart: boolean;
}

const FLASH_DURATION_MS = 700;

/**
 * Produktkarte für die echte Shop-Ansicht: Katalog/Bestand kommen aus dem Server-Snapshot
 * (Auftrag E5-02 §3), nur das Bild wird weiterhin lokal über die SKU zugeordnet - der lokale
 * Mock-Katalog dient hier ausschließlich als Bildindex, nicht als Datenquelle.
 */
export function RealProductCard({ entry, foundByAgent, inCart }: RealProductCardProps) {
  const locale = useLocale();
  const highlighted = foundByAgent || inCart;

  // Auftrag E5-02 §3: Bestandsänderungen leuchten kurz auf (E2-02-Verhalten wie `CartLine`),
  // bei reduzierter Bewegung bleibt es bei der reinen Textänderung der Zahlen selbst.
  const reducedMotion = useReducedMotion();
  const [flash, setFlash] = useState(false);
  const previous = useRef({ physical: entry.physical, reserved: entry.reserved });
  useEffect(() => {
    if (previous.current.physical === entry.physical && previous.current.reserved === entry.reserved) return;
    previous.current = { physical: entry.physical, reserved: entry.reserved };
    if (reducedMotion) return;
    setFlash(true);
    const handle = setTimeout(() => setFlash(false), FLASH_DURATION_MS);
    return () => clearTimeout(handle);
  }, [entry.physical, entry.reserved, reducedMotion]);

  return (
    <Card as="article" className={[styles.card, highlighted ? styles.highlighted : "", flash ? styles.flash : ""].filter(Boolean).join(" ")}>
      {foundByAgent ? (
        <div className={styles.highlightNote}>
          <Badge status="ok">{t("shop.product.highlightedBadge")}</Badge>
          <p>{t("shop.product.foundByAgent")}</p>
        </div>
      ) : null}
      {inCart ? (
        <div className={styles.highlightNote}>
          <Badge status="neutral">{t("realShop.shop.inCart")}</Badge>
        </div>
      ) : null}
      <ProductImage sku={entry.sku} className={styles.image} />
      <h3 className={styles.name}>{entry.name}</h3>
      <p className={styles.price}>{formatCurrencyEur(locale, entry.price_eur)}</p>
      <StockChip stock={{ physical: entry.physical, reserved: entry.reserved }} />
      {/* Auftrag E8-12 §3/§4 (B-02): bei Unterdeckung (kein verfügbarer Bestand mehr) Nachbestandstermin nennen, sonst ehrlich "kein Liefertermin bekannt". */}
      {entry.available <= 0 ? (
        <p className={styles.restockNote}>
          {entry.restock_expected_at ? tf("shop.product.restockExpected", { date: entry.restock_expected_at, qty: entry.restock_qty ?? 0 }) : t("shop.product.restockUnknown")}
        </p>
      ) : null}
    </Card>
  );
}
