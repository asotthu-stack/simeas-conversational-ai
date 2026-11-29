import { lazy, Suspense } from "react";
import { t } from "../../i18n";
import styles from "../DemoShell.module.css";

const RealShopFlowImpl = lazy(() => import("./RealShopFlowImpl"));

function LoadingFallback() {
  return (
    <div className={styles.shell}>
      <div className={styles.topGroup}>
        <h1 className={styles.heading}>{t("scenario.shop.title")}</h1>
        <p>{t("realShop.loading")}</p>
      </div>
    </div>
  );
}

/**
 * Auftrag E5-02 §8 (Bundlegrenze): `@elevenlabs/react` (und alles, was davon abhängt, allen
 * voran `RealSessionContext`) liegt nur noch in diesem dynamisch geladenen Chunk, nicht mehr
 * fest im `DemoScenario`-Chunk. Der Chunk lädt beim Betreten von `/demo/shop` (technisch früher
 * als "beim Gesprächsstart", siehe Bericht: `useConversation()` muss schon für die
 * Verbindungs-Zustandsverfolgung vor dem Start bereitstehen, nicht erst beim Klick).
 */
export function RealShopFlow() {
  return (
    <Suspense fallback={<LoadingFallback />}>
      <RealShopFlowImpl />
    </Suspense>
  );
}
