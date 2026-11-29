import { useId, useState } from "react";
import { t } from "../../../i18n";
import { useRealSession } from "../RealSessionContext";
import { RealDemodataPanel } from "../components/RealDemodataPanel";
import { RealProductCard } from "../components/RealProductCard";
import { RealRecommendationSlot } from "../components/RealRecommendationSlot";
import styles from "../../views/ShopView.module.css";

/**
 * Reale Shop-Ansicht (Auftrag E5-02 §3): Katalog/Bestand kommen aus dem Server-Snapshot
 * `shopState.catalog` (nicht mehr aus dem lokalen Mock-Katalog); Bilder bleiben lokal über die
 * SKU zugeordnet (`RealProductCard`). Hervorhebung „Im Gespräch gefunden" kommt weiterhin aus der
 * Toolantwort, „Im Warenkorb" aus dem Snapshot.
 */
export function RealShopView() {
  const { state } = useRealSession();
  const [query, setQuery] = useState("");
  const searchId = useId();

  if (!state.shopState) {
    return <p className={styles.loading}>{t("demoShell.loadingState")}</p>;
  }

  const catalog = state.shopState.catalog;
  const cartSkus = new Set(state.shopState.cart.items.map((item) => item.sku));
  const filtered = catalog.filter((entry) => entry.name.toLowerCase().includes(query.trim().toLowerCase()));

  return (
    <div className={styles.view}>
      <div className={styles.searchRow}>
        <label htmlFor={searchId} className={styles.searchLabel}>
          {t("shop.search.label")}
        </label>
        <input
          id={searchId}
          type="search"
          className={styles.searchInput}
          placeholder={t("shop.search.placeholder")}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>

      {state.recommendations.length > 0 ? <RealRecommendationSlot recommendations={state.recommendations} /> : null}

      <div className={styles.grid}>
        {filtered.map((entry) => (
          <RealProductCard key={entry.sku} entry={entry} foundByAgent={state.highlightedSkus.includes(entry.sku)} inCart={cartSkus.has(entry.sku)} />
        ))}
        {filtered.length === 0 ? <p className={styles.noResults}>{t("shop.search.noResults")}</p> : null}
      </div>

      <details className={styles.demodata}>
        <summary>{t("shop.demodata.heading")}</summary>
        <RealDemodataPanel />
      </details>
    </div>
  );
}
