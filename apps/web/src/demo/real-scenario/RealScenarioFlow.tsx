import { lazy, Suspense } from "react";
import { t, type TranslationKey } from "../../i18n";
import type { GenericScenarioId } from "./types";
import styles from "./RealScenarioFlow.module.css";

const RealScenarioFlowImpl = lazy(() => import("./RealScenarioFlowImpl"));

const SCENARIO_TITLE_KEYS: Record<GenericScenarioId, TranslationKey> = {
  support: "scenario.support.title",
  techsupport: "scenario.techsupport.title",
  hotel: "scenario.hotel.title",
  emotive: "scenario.emotive.title",
};

function LoadingFallback({ scenario }: { scenario: GenericScenarioId }) {
  return (
    <div className={styles.shell}>
      <div className={styles.topGroup}>
        <h1 className={styles.heading}>{t(SCENARIO_TITLE_KEYS[scenario])}</h1>
        <p>{t("realScenario.loading")}</p>
      </div>
    </div>
  );
}

/**
 * Wie `demo/real/RealShopFlow.tsx` (Auftrag E5-02 §8/E8-02 §3): `@elevenlabs/react` und alles,
 * was davon abhängt, liegt nur in diesem dynamisch geladenen Chunk, nicht fest im
 * `DemoScenario`-Chunk.
 */
export function RealScenarioFlow({ scenario }: { scenario: GenericScenarioId }) {
  return (
    <Suspense fallback={<LoadingFallback scenario={scenario} />}>
      <RealScenarioFlowImpl scenario={scenario} />
    </Suspense>
  );
}
