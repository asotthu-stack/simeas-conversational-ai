import { ConversationProvider } from "@elevenlabs/react";
import type { ReactNode } from "react";
import { t, tf, type TranslationKey } from "../../i18n";
import { DemoTabs, tabPanelId } from "../components/DemoTabs";
import { VoiceStage } from "../components/VoiceStage";
import styles from "../DemoShell.module.css";
import statusStyles from "../components/StatusLine.module.css";
import { AfterCallBanner } from "./components/AfterCallBanner";
import { InterruptedBanner } from "./components/InterruptedBanner";
import { ReconnectBanner } from "./components/ReconnectBanner";
import { RealControlBar } from "./components/RealControlBar";
import { RealResultSummary } from "./components/RealResultSummary";
import { RealWorkflowTimeline, stepLabelKey, STATUS_LABEL_KEYS } from "./components/RealWorkflowTimeline";
import { ConnectingStep, CustomerStep, LoadingStep, MicCheckStep, PrivacyStep, ReadyStep, TestCodeStep, UnavailableStep } from "./components/StartFlowSteps";
import { RealSessionProvider, useRealSession } from "./RealSessionContext";
import type { RealTabId } from "./types";
import { RealCartView } from "./views/RealCartView";
import { RealConversationView } from "./views/RealConversationView";
import { RealFlowView } from "./views/RealFlowView";
import { RealShopView } from "./views/RealShopView";

const NO_UNSEEN: Record<RealTabId, boolean> = { shop: false, cart: false, flow: false, conversation: false };

const SHOP_TAB_DEFS: { id: RealTabId; labelKey: TranslationKey }[] = [
  { id: "shop", labelKey: "demoTabs.shop" },
  { id: "cart", labelKey: "demoTabs.cart" },
  { id: "flow", labelKey: "demoTabs.flow" },
  { id: "conversation", labelKey: "demoTabs.conversation" },
];

function RealStatusLine() {
  const { state } = useRealSession();
  // Auftrag E5-02b §4: eine frische Toolantwort-Statuszeile (echte Produktnamen/Mengen) hat
  // Vorrang vor der generischen SSE-Zeile; sie wird bei jedem neuen WORKFLOW_EVENT wieder
  // gelöscht (realSessionReducer), sodass diese Zeile für den jeweils nächsten Schritt zurückfällt.
  if (state.toolStatusMessage) {
    return (
      <p className={statusStyles.line} aria-live="polite">
        {state.toolStatusMessage}
      </p>
    );
  }
  const sorted = [...state.events].sort((a, b) => a.sequence - b.sequence);
  const last = sorted.at(-1);
  const text = last
    ? tf("realShop.status.lastEvent", { step: t(stepLabelKey(last.stepId)), status: t(STATUS_LABEL_KEYS[last.status]) })
    : t("realShop.status.empty");
  return (
    <p className={statusStyles.line} aria-live="polite">
      {text}
    </p>
  );
}

function StartFlow() {
  const { state } = useRealSession();
  switch (state.startStep) {
    case "loading":
      return <LoadingStep />;
    case "unavailable":
      return <UnavailableStep />;
    case "testCode":
      return <TestCodeStep />;
    case "micCheck":
      return <MicCheckStep />;
    case "privacy":
      return <PrivacyStep />;
    case "customer":
      return <CustomerStep />;
    case "ready":
      return <ReadyStep />;
    case "connecting":
      return <ConnectingStep />;
  }
}

function ActiveView({ tab }: { tab: RealTabId }) {
  switch (tab) {
    case "shop":
      return <RealShopView />;
    case "cart":
      return <RealCartView />;
    case "flow":
      return <RealFlowView />;
    case "conversation":
      return <RealConversationView />;
  }
}

/**
 * Gemeinsames Gerüst für "active" und "afterCall" (Auftrag E5-02b §1): Tabs/Warenkorb/Ablauf
 * bleiben in beiden Phasen voll bedienbar, nur der obere Bereich unterscheidet sich
 * (Sprachvisualisierung vs. Banner "Gespräch beendet").
 */
function ShopWorkspace({ topExtra }: { topExtra: ReactNode }) {
  const { state, actions } = useRealSession();

  return (
    <div className={styles.shell}>
      <div className={styles.topGroup}>
        <h1 className={styles.heading}>{t("scenario.shop.title")}</h1>
        {topExtra}
        <div className={styles.desktopControlbar}>
          <RealControlBar />
        </div>
      </div>

      <div className={styles.content} id={tabPanelId(state.activeTab)} role="tabpanel" aria-labelledby={`demo-tab-${state.activeTab}`}>
        <ActiveView tab={state.activeTab} />
      </div>

      <div className={styles.mobileBottomGroup}>
        <div className={styles.tabsWrap}>
          <DemoTabs tabs={SHOP_TAB_DEFS} activeTab={state.activeTab} unseenChanges={NO_UNSEEN} onSelect={actions.setTab} />
        </div>
        <div className={styles.controlbarWrap}>
          <RealControlBar />
        </div>
      </div>

      <div className={styles.footer}>
        <h2 className={styles.footerHeading}>{t("flow.heading")}</h2>
        <RealWorkflowTimeline events={state.events} layout="horizontal" />
      </div>
    </div>
  );
}

function RealShopFlowShell() {
  const { state } = useRealSession();

  if (state.phase === "start") {
    return (
      <div className={styles.shell}>
        <div className={styles.topGroup}>
          <h1 className={styles.heading}>{t("scenario.shop.title")}</h1>
          <StartFlow />
        </div>
      </div>
    );
  }

  if (state.phase === "interrupted") {
    return (
      <div className={styles.shell}>
        <div className={styles.topGroup}>
          <h1 className={styles.heading}>{t("scenario.shop.title")}</h1>
          <InterruptedBanner />
        </div>
      </div>
    );
  }

  if (state.phase === "ended") {
    return (
      <div className={styles.shell}>
        <RealResultSummary />
      </div>
    );
  }

  if (state.phase === "afterCall") {
    return (
      <ShopWorkspace
        topExtra={
          <>
            <AfterCallBanner />
            <RealStatusLine />
          </>
        }
      />
    );
  }

  return (
    <ShopWorkspace
      topExtra={
        <>
          <ReconnectBanner />
          <VoiceStage voiceState={state.voiceState} micMuted={state.micMuted} />
          <RealStatusLine />
        </>
      }
    />
  );
}

/**
 * Tatsächliche Implementierung von `/demo/shop` (Auftrag E4-02/E5-02): echte Sitzung,
 * ElevenLabs-WebRTC, Live-Ereignisse. Ausgelagert aus `RealShopFlow.tsx`, damit
 * `@elevenlabs/react` per `React.lazy()` in einen eigenen Chunk fällt (Auftrag E5-02 §8:
 * Bundlegrenze) statt fest im `DemoScenario`-Chunk zu liegen.
 */
export function RealShopFlowImpl() {
  return (
    <ConversationProvider>
      <RealSessionProvider>
        <RealShopFlowShell />
      </RealSessionProvider>
    </ConversationProvider>
  );
}

export default RealShopFlowImpl;
