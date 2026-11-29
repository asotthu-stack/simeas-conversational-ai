import type { PropsWithChildren } from "react";
import { vi } from "vitest";
import { RealScenarioSessionContext, type RealScenarioSessionActions } from "../../../../src/demo/real-scenario/RealScenarioSessionContext";
import { createInitialRealScenarioSessionState } from "../../../../src/demo/real-scenario/realScenarioSessionReducer";
import type { RealScenarioSessionState } from "../../../../src/demo/real-scenario/types";

export function noopActions(overrides: Partial<RealScenarioSessionActions> = {}): RealScenarioSessionActions {
  return {
    setTestCode: vi.fn(),
    submitTestCode: vi.fn(),
    runMicCheck: vi.fn(),
    retryMicCheck: vi.fn(),
    acceptPrivacy: vi.fn(),
    setAnalysisConsent: vi.fn(),
    selectRoleOption: vi.fn(),
    setHideHintFromAgent: vi.fn(),
    confirmRoleSelection: vi.fn(),
    dismissStartError: vi.fn(),
    startCall: vi.fn(),
    retryConnection: vi.fn(),
    requestEndCall: vi.fn(),
    cancelEndCall: vi.fn(),
    confirmEndCall: vi.fn(),
    endInterruptedSession: vi.fn(),
    endAfterCallSession: vi.fn(),
    switchScenario: vi.fn(),
    setTab: vi.fn(),
    toggleMic: vi.fn(),
    ...overrides,
  };
}

/**
 * Injiziert einen synthetischen `{state, actions}`-Wert in den generischen Szenario-Kontext, ohne
 * `RealScenarioSessionProvider` (und damit `@elevenlabs/react`/Fetch/SSE) mitzustarten - für reine
 * Präsentationskomponenten-Tests wie `ScenarioResultSummary`/`RoleCard` (Auftrag E8-02 §4/§8).
 */
export function RealScenarioSessionContextForTest({
  overrides = {},
  actions,
  children,
}: PropsWithChildren<{ overrides?: Partial<RealScenarioSessionState>; actions?: RealScenarioSessionActions }>) {
  const state: RealScenarioSessionState = { ...createInitialRealScenarioSessionState("support", "cases"), ...overrides };
  return <RealScenarioSessionContext.Provider value={{ state, actions: actions ?? noopActions() }}>{children}</RealScenarioSessionContext.Provider>;
}
