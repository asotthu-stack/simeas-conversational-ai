import { useId, useState } from "react";
import { Button } from "../../components/Button";
import { t } from "../../i18n";
import { DemodataPanel } from "../components/DemodataPanel";
import { ProductCard } from "../components/ProductCard";
import { RecommendationCard } from "../components/RecommendationCard";
import { findProduct } from "../mock/catalog";
import { useSession } from "../state/SessionContext";
import styles from "./ShopView.module.css";

const HIGHLIGHTED_PRODUCT_ID = "luna-stuhl";

export function ShopView() {
  const { state, actions } = useSession();
  const [query, setQuery] = useState("");
  const searchId = useId();

  const highlightActive =
    state.scriptRunning || state.events.some((event) => event.stepId === "ware-reserviert" && event.status === "succeeded");

  const filtered = state.catalog.filter((product) =>
    t(product.nameKey).toLowerCase().includes(query.trim().toLowerCase()),
  );

  const recommendationProduct = state.recommendation && !state.recommendation.declined && !state.recommendation.accepted
    ? findProduct(state.recommendation.productId)
    : undefined;

  if (state.devState === "loading") {
    return <p className={styles.loading}>{t("demoShell.loadingState")}</p>;
  }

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

      {state.events.length === 0 && !state.scriptRunning ? (
        <div className={styles.scriptPrompt}>
          <p>{t("shop.scriptPrompt.body")}</p>
          <Button type="button" size="sm" variant="secondary" onClick={actions.playExampleScript}>
            {t("shop.scriptPrompt.button")}
          </Button>
        </div>
      ) : null}

      {recommendationProduct ? (
        <RecommendationCard
          product={recommendationProduct}
          onAccept={actions.acceptRecommendation}
          onDecline={actions.declineRecommendation}
        />
      ) : null}

      <div className={styles.grid}>
        {filtered.map((product) => (
          <ProductCard
            key={product.id}
            product={product}
            highlightReasonKey={
              highlightActive && product.id === HIGHLIGHTED_PRODUCT_ID ? "shop.product.highlightReason" : undefined
            }
            onAddToCart={() => actions.addToCart(product.id)}
          />
        ))}
        {filtered.length === 0 ? <p className={styles.noResults}>{t("shop.search.noResults")}</p> : null}
      </div>

      <details className={styles.demodata}>
        <summary>{t("shop.demodata.heading")}</summary>
        <DemodataPanel />
      </details>
    </div>
  );
}
