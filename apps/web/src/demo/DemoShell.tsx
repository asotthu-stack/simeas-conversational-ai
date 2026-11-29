import type { ScenarioId } from "@simeas/shared";
import { useSearchParams } from "react-router-dom";
import { t, type TranslationKey } from "../i18n";
import { ControlBar } from "./components/ControlBar";
import { DemoTabs, tabPanelId } from "./components/DemoTabs";
import { DevBanner } from "./components/DevBanner";
import { ResultSummary } from "./components/ResultSummary";
import { StatusLine } from "./components/StatusLine";
import { VoiceStage } from "./components/VoiceStage";
import { WorkflowTimeline } from "./components/WorkflowTimeline";
import { SessionProvider, useSession } from "./state/SessionContext";
import { DEMO_TAB_DEFS, DEV_STATES, type DevState } from "./state/types";
import { CartView } from "./views/CartView";
import { ConversationView } from "./views/ConversationView";
import { FlowView } from "./views/FlowView";
import { ShopView } from "./views/ShopView";
import styles from "./DemoShell.module.css";

const SCENARIO_TITLE_KEYS: Record<Exclude<ScenarioId, "emotive">, TranslationKey> = {
  support: "scenario.support.title",
  hotel: "scenario.hotel.title",
  techsupport: "scenario.techsupport.title",
  shop: "scenario.shop.title",
};

const DEV_STATE_LABEL_KEYS: Record<DevState, TranslationKey> = {
  none: "demoShell.devSwitcher.state.none",
  loading: "demoShell.devSwitcher.state.loading",
  emptyCart: "demoShell.devSwitcher.state.emptyCart",
  toolError: "demoShell.devSwitcher.state.toolError",
  micDenied: "demoShell.devSwitcher.state.micDenied",
  maintenance: "demoShell.devSwitcher.state.maintenance",
  disconnected: "demoShell.devSwitcher.state.disconnected",
  "payment-failed": "demoShell.devSwitcher.state.paymentFailed",
  "reservation-expired": "demoShell.devSwitcher.state.reservationExpired",
};

function isDevState(value: string | null): value is DevState {
  return value !== null && (DEV_STATES as string[]).includes(value);
}

interface DemoShellProps {
  scenario: ScenarioId;
  hasContent: boolean;
}

export function DemoShell({ scenario, hasContent }: DemoShellProps) {
  const [searchParams, setSearchParams] = useSearchParams();
  const stateFromQuery = searchParams.get("state");
  const initialDevState = isDevState(stateFromQuery) ? stateFromQuery : "none";

  return (
    <SessionProvider scenario={scenario} initialDevState={initialDevState}>
      <DemoShellInner
        scenario={scenario}
        hasContent={hasContent}
        devSwitcherAvailable={import.meta.env.DEV || isDevState(stateFromQuery)}
        onDevStateChange={(next) => {
          const nextParams = new URLSearchParams(searchParams);
          if (next === "none") nextParams.delete("state");
          else nextParams.set("state", next);
          setSearchParams(nextParams, { replace: true });
        }}
      />
    </SessionProvider>
  );
}

function DevStateSwitcher({ onChange }: { onChange: (state: DevState) => void }) {
  const { state } = useSession();
  return (
    <div className={styles.devSwitcher}>
      <label htmlFor="demo-shell-dev-state">{t("demoShell.devSwitcher.label")}</label>
      <select
        id="demo-shell-dev-state"
        value={state.devState}
        onChange={(event) => onChange(event.target.value as DevState)}
      >
        {DEV_STATES.map((devState) => (
          <option key={devState} value={devState}>
            {t(DEV_STATE_LABEL_KEYS[devState])}
          </option>
        ))}
      </select>
    </div>
  );
}

function DemoShellInner({
  scenario,
  hasContent,
  devSwitcherAvailable,
  onDevStateChange,
}: {
  scenario: ScenarioId;
  hasContent: boolean;
  devSwitcherAvailable: boolean;
  onDevStateChange: (state: DevState) => void;
}) {
  const { state, actions } = useSession();

  if (state.sessionEnded) {
    return (
      <div className={styles.shell}>
        <ResultSummary />
      </div>
    );
  }

  return (
    <div className={styles.shell}>
      <div className={styles.topGroup}>
        <h1 className={styles.heading}>{t(SCENARIO_TITLE_KEYS[scenario as Exclude<ScenarioId, "emotive">])}</h1>
        {devSwitcherAvailable ? <DevStateSwitcher onChange={onDevStateChange} /> : null}
        <DevBanner />
        <VoiceStage voiceState={state.voiceState} micMuted={state.micMuted} />
        <StatusLine />
        <div className={styles.desktopControlbar}>
          <ControlBar />
        </div>
      </div>

      <div className={styles.content} id={tabPanelId(state.activeTab)} role="tabpanel" aria-labelledby={`demo-tab-${state.activeTab}`}>
        {hasContent ? <ActiveView tab={state.activeTab} /> : <PlaceholderContent />}
      </div>

      <div className={styles.mobileBottomGroup}>
        <div className={styles.tabsWrap}>
          <DemoTabs tabs={DEMO_TAB_DEFS} activeTab={state.activeTab} unseenChanges={state.unseenChanges} onSelect={actions.setTab} />
        </div>
        <div className={styles.controlbarWrap}>
          <ControlBar />
        </div>
      </div>

      {hasContent ? (
        <div className={styles.footer}>
          <h2 className={styles.footerHeading}>{t("flow.heading")}</h2>
          <WorkflowTimeline events={state.events} detailLevel="simple" layout="horizontal" reconciling={state.scriptRunning} />
        </div>
      ) : null}
    </div>
  );
}

function ActiveView({ tab }: { tab: "shop" | "cart" | "flow" | "conversation" }) {
  switch (tab) {
    case "shop":
      return <ShopView />;
    case "cart":
      return <CartView />;
    case "flow":
      return <FlowView />;
    case "conversation":
      return <ConversationView />;
  }
}

function PlaceholderContent() {
  return (
    <div className={styles.placeholder}>
      <p>{t("demoShell.scenarioPending")}</p>
    </div>
  );
}
