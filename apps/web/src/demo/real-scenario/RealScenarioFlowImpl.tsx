import { ConversationProvider } from "@elevenlabs/react";
import type { ReactNode } from "react";
import { t, type TranslationKey } from "../../i18n";
import { DemoTabs, tabPanelId, type DemoTabDef } from "../components/DemoTabs";
import { VoiceStage } from "../components/VoiceStage";
import { RealWorkflowTimeline } from "../real/components/RealWorkflowTimeline";
import { RoleCard } from "./components/RoleCard";
import { EmotiveFeedback } from "./emotive/EmotiveFeedback";
import { ScenarioAfterCallBanner } from "./components/ScenarioAfterCallBanner";
import { ScenarioControlBar } from "./components/ScenarioControlBar";
import { ScenarioInterruptedBanner } from "./components/ScenarioInterruptedBanner";
import { ScenarioReconnectBanner } from "./components/ScenarioReconnectBanner";
import { ScenarioResultSummary } from "./components/ScenarioResultSummary";
import { ScenarioStatusLine } from "./components/ScenarioStatusLine";
import { ConnectingStep, LoadingStep, MicCheckStep, PrivacyStep, ReadyStep, RoleStep, TestCodeStep, UnavailableStep } from "./components/StartFlowSteps";
import { EmotivePreface, EmotiveRoleStep } from "./emotive/EmotiveStartSteps";
import { RealScenarioSessionProvider, useRealScenarioSession } from "./RealScenarioSessionContext";
import { scenarioDefinitions } from "./scenarioDefinitions";
import type { GenericScenarioId, ScenarioDefinition } from "./types";
import { ScenarioConversationView } from "./views/ScenarioConversationView";
import { ScenarioFlowView } from "./views/ScenarioFlowView";
import styles from "./RealScenarioFlow.module.css";

const SCENARIO_TITLE_KEYS: Record<GenericScenarioId, TranslationKey> = {
  support: "scenario.support.title",
  techsupport: "scenario.techsupport.title",
  hotel: "scenario.hotel.title",
  emotive: "scenario.emotive.title",
};

function StartFlow({ scenario }: { scenario: GenericScenarioId }) {
  const { state } = useRealScenarioSession();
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
    case "role":
      return scenario === "emotive" ? <EmotiveRoleStep /> : <RoleStep />;
    case "ready":
      return <ReadyStep />;
    case "connecting":
      return <ConnectingStep />;
  }
}

function ActiveView({ definition, tab }: { definition: ScenarioDefinition; tab: string }) {
  const [tabA, tabB] = definition.tabs;
  if (tab === tabA.id) return <tabA.View />;
  if (tab === tabB.id) return <tabB.View />;
  if (tab === "flow") return <ScenarioFlowView definition={definition} />;
  return <ScenarioConversationView />;
}

/**
 * Gemeinsames Gerüst für "active" und "afterCall" (Auftrag E8-02 §3, wie `ShopWorkspace` beim
 * Shop): mobil vier Reiter (zwei szenariospezifische + "Ablauf" + "Gespräch", Briefing §4.4), am
 * Desktop zusätzlich eine dritte Spalte mit der laufend aktualisierten Ergebnisübersicht
 * ("Ergebnis rechts"). Die beiden fachlichen Reiter werden - wie beim Shop - per Klick
 * umgeschaltet statt dauerhaft nebeneinander montiert; siehe Bericht für die Begründung.
 */
function ScenarioWorkspace({ definition, topExtra }: { definition: ScenarioDefinition; topExtra: ReactNode }) {
  const { state, actions } = useRealScenarioSession();
  const [tabA, tabB] = definition.tabs;
  const tabs: DemoTabDef[] = [tabA, tabB, { id: "flow", labelKey: "demoTabs.flow" }, { id: "conversation", labelKey: "demoTabs.conversation" }];
  const noUnseen: Record<string, boolean> = Object.fromEntries(tabs.map((tab) => [tab.id, false]));

  return (
    <div className={styles.shell}>
      <div className={styles.topGroup}>
        <h1 className={styles.heading}>{t(SCENARIO_TITLE_KEYS[definition.scenario])}</h1>
        <RoleCard />
        {topExtra}
        <div className={styles.desktopControlbar}>
          <ScenarioControlBar />
        </div>
      </div>

      <div className={styles.content} id={tabPanelId(state.activeTab)} role="tabpanel" aria-labelledby={`demo-tab-${state.activeTab}`}>
        <ActiveView definition={definition} tab={state.activeTab} />
      </div>

      <div className={styles.resultWrap}>
        <ScenarioResultSummary definition={definition} compact />
      </div>

      <div className={styles.mobileBottomGroup}>
        <div className={styles.tabsWrap}>
          <DemoTabs tabs={tabs} activeTab={state.activeTab} unseenChanges={noUnseen} onSelect={actions.setTab} />
        </div>
        <div className={styles.controlbarWrap}>
          <ScenarioControlBar />
        </div>
      </div>

      <div className={styles.footer}>
        <h2 className={styles.footerHeading}>{t("flow.heading")}</h2>
        <RealWorkflowTimeline events={state.events} layout="horizontal" stepLabelKeys={definition.stepLabelKeys} emptyKey="realScenario.flow.empty" />
      </div>
    </div>
  );
}

function RealScenarioFlowShell({ definition }: { definition: ScenarioDefinition }) {
  const { state } = useRealScenarioSession();
  const heading = t(SCENARIO_TITLE_KEYS[definition.scenario]);

  if (state.phase === "start") {
    return (
      <div className={styles.shell}>
        <div className={styles.topGroup}>
          <h1 className={styles.heading}>{heading}</h1>
          {/* Auftrag E15-04a §3: Vorgespräch des Patientenservice über allen Startschritten. */}
          {definition.scenario === "emotive" && state.startStep !== "loading" && state.startStep !== "unavailable" ? <EmotivePreface /> : null}
          <StartFlow scenario={definition.scenario} />
        </div>
      </div>
    );
  }

  if (state.phase === "interrupted") {
    return (
      <div className={styles.shell}>
        <div className={styles.topGroup}>
          <h1 className={styles.heading}>{heading}</h1>
          <ScenarioInterruptedBanner />
        </div>
      </div>
    );
  }

  if (state.phase === "ended") {
    return (
      <div className={styles.shell}>
        <ScenarioResultSummary definition={definition} />
        {/* Auftrag E15-04b §3: freiwillige Nachfragen nach Gesprächsende, nur Patientenservice. */}
        {definition.scenario === "emotive" ? <EmotiveFeedback /> : null}
      </div>
    );
  }

  if (state.phase === "afterCall") {
    return (
      <ScenarioWorkspace
        definition={definition}
        topExtra={
          <>
            <ScenarioAfterCallBanner definition={definition} />
            <ScenarioStatusLine definition={definition} />
            {definition.scenario === "emotive" ? <EmotiveFeedback /> : null}
          </>
        }
      />
    );
  }

  return (
    <ScenarioWorkspace
      definition={definition}
      topExtra={
        <>
          <ScenarioReconnectBanner />
          <VoiceStage voiceState={state.voiceState} micMuted={state.micMuted} calm={definition.scenario === "emotive"} />
          <ScenarioStatusLine definition={definition} />
        </>
      }
    />
  );
}

interface RealScenarioFlowImplProps {
  scenario: GenericScenarioId;
}

/**
 * Tatsächliche Implementierung von `/demo/support`, `/demo/techsupport`, `/demo/hotel` (Auftrag
 * E8-02): generischer Gegenpart zu `RealShopFlowImpl` - dieselbe Grundarchitektur (echte Sitzung,
 * ElevenLabs-WebRTC, Live-Ereignisse), aber mit Rollenwahl statt Kundenwahl und szenario-
 * registrierten Ansichten statt fest verdrahteter Shop-Ansichten.
 */
export function RealScenarioFlowImpl({ scenario }: RealScenarioFlowImplProps) {
  const definition = scenarioDefinitions[scenario];
  return (
    <ConversationProvider>
      <RealScenarioSessionProvider scenario={scenario} definition={definition}>
        <RealScenarioFlowShell definition={definition} />
      </RealScenarioSessionProvider>
    </ConversationProvider>
  );
}

export default RealScenarioFlowImpl;
