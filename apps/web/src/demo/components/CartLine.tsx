import { useEffect, useRef, useState } from "react";
import { Button } from "../../components/Button";
import { t } from "../../i18n";
import { formatCurrencyEur } from "../../i18n/format";
import { useLocale } from "../../i18n/LocaleContext";
import { useReducedMotion } from "../hooks/useReducedMotion";
import type { Product } from "../mock/types";
import styles from "./CartLine.module.css";

interface CartLineProps {
  product: Product;
  quantity: number;
  editable: boolean;
  expired?: boolean;
  onIncrease: () => void;
  onDecrease: () => void;
  onRemove: () => void;
}

const FLASH_DURATION_MS = 700;

export function CartLine({ product, quantity, editable, expired, onIncrease, onDecrease, onRemove }: CartLineProps) {
  const locale = useLocale();
  const reducedMotion = useReducedMotion();
  const [flash, setFlash] = useState(false);
  const previousQuantity = useRef(quantity);

  useEffect(() => {
    if (previousQuantity.current === quantity) return;
    previousQuantity.current = quantity;
    if (reducedMotion) return;
    setFlash(true);
    const handle = setTimeout(() => setFlash(false), FLASH_DURATION_MS);
    return () => clearTimeout(handle);
  }, [quantity, reducedMotion]);

  const lineTotal = product.price * quantity;

  return (
    <li className={[styles.line, flash ? styles.flash : ""].filter(Boolean).join(" ")}>
      <div className={styles.info}>
        <span className={styles.name}>{t(product.nameKey)}</span>
        {expired ? <span className={styles.expiredTag}>{t("cart.line.expired")}</span> : null}
        <span className={styles.unitPrice}>
          {formatCurrencyEur(locale, product.price)} · {t("cart.line.perUnit")}
        </span>
      </div>
      <div className={styles.quantity}>
        <button type="button" onClick={onDecrease} disabled={!editable} aria-label={t("cart.line.decrease")}>
          −
        </button>
        <span aria-live="polite">{quantity}</span>
        <button type="button" onClick={onIncrease} disabled={!editable} aria-label={t("cart.line.increase")}>
          +
        </button>
      </div>
      <span className={styles.lineTotal}>
        {formatCurrencyEur(locale, lineTotal)}
      </span>
      <Button type="button" size="sm" variant="ghost" onClick={onRemove} disabled={!editable}>
        {t("cart.line.remove")}
      </Button>
    </li>
  );
}
