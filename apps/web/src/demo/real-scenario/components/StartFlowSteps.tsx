import { useId, useRef } from "react";
import type { KeyboardEvent } from "react";
import { Button } from "../../../components/Button";
import { Card } from "../../../components/Card";
import { LinkButton } from "../../../components/LinkButton";
import { t, tf, type TranslationKey } from "../../../i18n";
import { formatTime } from "../../../i18n/format";
import { useLocale, useLocalizedPath } from "../../../i18n/LocaleContext";
import { renderLegalInline } from "../../../legal/inline";
import { useRealScenarioSession } from "../RealScenarioSessionContext";
import { START_ERROR_MESSAGE_KEYS, TICKET_TERMINAL_ERROR_CODES } from "../types";
import styles from "../../real/components/StartFlowSteps.module.css";

export function LoadingStep() {
  return <p className={styles.statusText}>{t("realScenario.loading")}</p>;
}

export function UnavailableStep() {
  const path = useLocalizedPath();
  return (
    <Card as="section" className={styles.step} aria-labelledby="real-scenario-unavailable-heading">
      <h2 id="real-scenario-unavailable-heading">{t("realScenario.unavailable.title")}</h2>
      <p>{t("realScenario.unavailable.body")}</p>
      <div className={styles.actions}>
        <LinkButton to={path("demo")}>{t("realScenario.unavailable.toAccess")}</LinkButton>
      </div>
    </Card>
  );
}

export function TestCodeStep() {
  const { state, actions } = useRealScenarioSession();
  const inputId = useId();

  return (
    <Card as="section" className={styles.step} aria-labelledby="real-scenario-testcode-heading">
      <h2 id="real-scenario-testcode-heading">{t("realScenario.testCode.label")}</h2>
      <p>{t("realScenario.testCode.intro")}</p>
      <form
        className={styles.field}
        onSubmit={(event) => {
          event.preventDefault();
          actions.submitTestCode();
        }}
      >
        <label htmlFor={inputId}>{t("realScenario.testCode.label")}</label>
        <input
          id={inputId}
          type="text"
          autoComplete="off"
          placeholder={t("realScenario.testCode.placeholder")}
          value={state.testCode}
          onChange={(event) => actions.setTestCode(event.target.value)}
        />
        <div className={styles.actions}>
          <Button type="submit" disabled={state.testCode.trim().length === 0}>
            {t("realScenario.testCode.submit")}
          </Button>
        </div>
      </form>
    </Card>
  );
}

const MIC_ERROR_KEYS: Record<string, TranslationKey> = {
  denied: "realScenario.micCheck.error.denied",
  "no-device": "realScenario.micCheck.error.no-device",
  other: "realScenario.micCheck.error.other",
};

export function MicCheckStep() {
  const { state, actions } = useRealScenarioSession();

  return (
    <Card as="section" className={styles.step} aria-labelledby="real-scenario-miccheck-heading">
      <h2 id="real-scenario-miccheck-heading">{t("realScenario.micCheck.title")}</h2>
      <p>{t("realScenario.micCheck.body")}</p>

      {state.micError ? <p className={styles.errorText}>{t(MIC_ERROR_KEYS[state.micError])}</p> : null}

      <div className={styles.actions}>
        <Button type="button" onClick={actions.runMicCheck}>
          {state.micError ? t("realScenario.micCheck.retry") : t("realScenario.micCheck.button")}
        </Button>
      </div>
    </Card>
  );
}

export function PrivacyStep() {
  const { state, actions } = useRealScenarioSession();
  const consentId = useId();

  return (
    <Card as="section" className={styles.step} aria-labelledby="real-scenario-privacy-heading">
      <h2 id="real-scenario-privacy-heading">{t("realScenario.privacy.title")}</h2>
      <p>{renderLegalInline(t("realScenario.privacy.body"), "real-scenario-privacy")}</p>

      {/* Auftrag E9-02 §B4: im Modus "off" nicht angezeigt - der Server verwirft `analysisConsent`
          dort ohnehin (siehe `routes/session.ts`), das Kästchen wäre irreführend. */}
      {state.modeInfo?.qualityAnalysis === "claude_api" ? (
        <div className={styles.consentBlock}>
          <label className={styles.consentRow} htmlFor={consentId}>
            <input id={consentId} type="checkbox" checked={state.analysisConsent} onChange={(event) => actions.setAnalysisConsent(event.target.checked)} />
            {t("realScenario.consent.checkboxLabel")}
          </label>
          <p className={styles.consentBody}>{renderLegalInline(t("realScenario.consent.body"), "real-scenario-consent")}</p>
        </div>
      ) : null}

      <div className={styles.actions}>
        <Button type="button" onClick={actions.acceptPrivacy}>
          {t("realScenario.privacy.accept")}
        </Button>
      </div>
    </Card>
  );
}

/**
 * Rollenwahl vor Gesprächsstart (Auftrag E8-02 §2, Briefing §0.3/§1.4/§2.4/§3.4): `role="radiogroup"`
 * mit derselben Pfeiltasten-/Home-/End-Navigation wie `CustomerStep`/`DemoTabs`. Anders als beim
 * Shop ist die Wahl hier verpflichtend - ohne geseedete Rollen bleibt "Weiter" deaktiviert und ein
 * Hinweistext erklärt warum (Auftrag E8-01 Befund: "Szenario freigeschaltet, aber ohne Rollen").
 */
export function RoleStep() {
  const { state, actions } = useRealScenarioSession();
  const groupRef = useRef<HTMLDivElement>(null);
  const roles = state.roles ?? [];

  function focusOption(id: string) {
    groupRef.current?.querySelector<HTMLElement>(`[data-option="${id}"]`)?.focus();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const ids = roles.map((role) => role.id);
    const currentIndex = state.selectedRoleId ? ids.indexOf(state.selectedRoleId) : -1;
    let nextIndex: number | null = null;
    if (event.key === "ArrowDown" || event.key === "ArrowRight") nextIndex = (currentIndex + 1 + ids.length) % ids.length;
    else if (event.key === "ArrowUp" || event.key === "ArrowLeft") nextIndex = (currentIndex - 1 + ids.length) % ids.length;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = ids.length - 1;

    if (nextIndex !== null) {
      event.preventDefault();
      const next = ids[nextIndex];
      actions.selectRoleOption(next);
      focusOption(next);
    }
  }

  if (state.roles === null && !state.rolesLoadFailed) {
    return <p className={styles.statusText}>{t("realScenario.role.loading")}</p>;
  }

  if (roles.length === 0) {
    return (
      <Card as="section" className={styles.step} aria-labelledby="real-scenario-role-heading">
        <h2 id="real-scenario-role-heading">{t("realScenario.role.title")}</h2>
        <p className={styles.errorText}>{state.rolesLoadFailed ? t("realScenario.role.loadFailed") : t("realScenario.role.empty")}</p>
      </Card>
    );
  }

  return (
    <Card as="section" className={styles.step} aria-labelledby="real-scenario-role-heading">
      <h2 id="real-scenario-role-heading">{t("realScenario.role.title")}</h2>
      <p>{t("realScenario.role.body")}</p>

      <div ref={groupRef} role="radiogroup" aria-label={t("realScenario.role.groupLabel")} className={styles.customerGroup} onKeyDown={handleKeyDown}>
        {roles.map((role) => (
          <button
            key={role.id}
            type="button"
            role="radio"
            aria-checked={state.selectedRoleId === role.id}
            data-option={role.id}
            tabIndex={state.selectedRoleId === role.id ? 0 : -1}
            className={styles.customerCard}
            onClick={() => actions.selectRoleOption(role.id)}
          >
            <span className={styles.customerName}>{role.displayName}</span>
            <span className={styles.customerSegment}>{role.summary}</span>
            {role.visibleIds.length > 0 ? <span className={styles.customerHistory}>{tf("realScenario.role.visibleIds", { ids: role.visibleIds.join(", ") })}</span> : null}
          </button>
        ))}
      </div>

      <div className={styles.actions}>
        <Button type="button" onClick={actions.confirmRoleSelection} disabled={!state.selectedRoleId}>
          {t("realScenario.role.continue")}
        </Button>
      </div>
    </Card>
  );
}

export function ReadyStep() {
  const { state, actions } = useRealScenarioSession();
  const locale = useLocale();
  const path = useLocalizedPath();
  const ticketTerminal = Boolean(state.startErrorCode && TICKET_TERMINAL_ERROR_CODES.has(state.startErrorCode));
  // Auftrag E12-01 §2: wie `demo/real/components/StartFlowSteps.tsx` ReadyStep.
  const creditsBlocked = state.modeInfo?.capacityUnavailableReason === "credits";

  return (
    <Card as="section" className={styles.step} aria-labelledby="real-scenario-ready-heading">
      <h2 id="real-scenario-ready-heading">{t("realScenario.ready.title")}</h2>
      <p>{t("realScenario.ready.body")}</p>

      {creditsBlocked ? (
        <p className={styles.errorText}>{t("realScenario.startError.credits")}</p>
      ) : state.startErrorCode ? (
        <p className={styles.errorText}>
          {state.startErrorCode === "session_active" && state.startErrorExpiresAt
            ? tf("realScenario.startError.sessionActiveUntil", { time: formatTime(locale, state.startErrorExpiresAt) })
            : t(START_ERROR_MESSAGE_KEYS[state.startErrorCode] ?? "realScenario.startError.unknown")}
        </p>
      ) : null}

      <div className={styles.actions}>
        {ticketTerminal ? (
          <LinkButton to={path("demo")}>{t("realScenario.startError.backToAccess")}</LinkButton>
        ) : (
          <Button type="button" onClick={actions.startCall} disabled={creditsBlocked}>
            {t("realScenario.ready.start")}
          </Button>
        )}
      </div>
    </Card>
  );
}

export function ConnectingStep() {
  return <p className={styles.statusText}>{t("realScenario.ready.starting")}</p>;
}
