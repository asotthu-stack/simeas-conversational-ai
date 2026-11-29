import { useId, useRef } from "react";
import type { KeyboardEvent } from "react";
import { Button } from "../../../components/Button";
import { Card } from "../../../components/Card";
import { t, tf } from "../../../i18n";
import { renderLegalInline } from "../../../legal/inline";
import { useRealScenarioSession } from "../RealScenarioSessionContext";
import stepStyles from "../../real/components/StartFlowSteps.module.css";
import styles from "./EmotiveStartSteps.module.css";

/**
 * Vorgesprächsfläche des Patientenservice (Auftrag E15-04a §3): Kopfhinweis, was getestet wird,
 * Demo-Identität (aus dem Backend, nie festgeschrieben) und Datenhinweis. Bewusst ohne jede
 * gemessene Gefühlslage, ohne Gefühlsetikett und ohne Prozentwert - es findet keine Audioanalyse
 * statt.
 */
export function EmotivePreface() {
  const { state } = useRealScenarioSession();
  const identity = state.demoIdentity;

  return (
    <div className={styles.preface}>
      <p className={styles.notice} role="note">
        {t("realScenario.emotive.preface.notice")}
      </p>

      <section aria-labelledby="emotive-tested-heading" className={styles.block}>
        <h2 id="emotive-tested-heading">{t("realScenario.emotive.preface.testedHeading")}</h2>
        <p>{renderLegalInline(t("realScenario.emotive.preface.tested"), "emotive-tested")}</p>
      </section>

      {identity ? (
        <section aria-labelledby="emotive-identity-heading" className={styles.block}>
          <h2 id="emotive-identity-heading">{t("realScenario.emotive.preface.identityHeading")}</h2>
          <p>
            {tf("realScenario.emotive.preface.identity", {
              name: identity.patientName,
              id: identity.patientId,
              appointment: identity.cancelledAppointmentLabel,
            })}
          </p>
        </section>
      ) : null}

      <p className={styles.dataNotice} role="note">
        {t("realScenario.emotive.preface.dataNotice")}
      </p>
    </div>
  );
}

/**
 * Startkartenwahl (Auftrag E15-04a §3.5/§3.6): die vier Karten EM-R01..EM-R04 aus
 * `GET /api/session/roles?scenario=emotive`. Die Wahl ist freiwillig - „Weiter“ ist immer möglich;
 * ohne Karte gilt die neutrale Durchführung (siehe `startCall`). Der Schalter „Hinweis vor dem
 * Agenten verbergen“ (Vorgabe aus) geht als `hideHintFromAgent` an die Rollenwahl.
 */
export function EmotiveRoleStep() {
  const { state, actions } = useRealScenarioSession();
  const groupRef = useRef<HTMLDivElement>(null);
  const switchId = useId();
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
    return <p className={stepStyles.statusText}>{t("realScenario.role.loading")}</p>;
  }

  if (roles.length === 0) {
    return (
      <Card as="section" className={stepStyles.step} aria-labelledby="emotive-role-heading">
        <h2 id="emotive-role-heading">{t("realScenario.emotive.role.title")}</h2>
        <p className={stepStyles.errorText}>{state.rolesLoadFailed ? t("realScenario.role.loadFailed") : t("realScenario.role.empty")}</p>
      </Card>
    );
  }

  return (
    <Card as="section" className={stepStyles.step} aria-labelledby="emotive-role-heading">
      <h2 id="emotive-role-heading">{t("realScenario.emotive.role.title")}</h2>
      <p>{t("realScenario.emotive.role.body")}</p>

      <div ref={groupRef} role="radiogroup" aria-label={t("realScenario.emotive.role.groupLabel")} className={stepStyles.customerGroup} onKeyDown={handleKeyDown}>
        {roles.map((role) => (
          <button
            key={role.id}
            type="button"
            role="radio"
            aria-checked={state.selectedRoleId === role.id}
            data-option={role.id}
            tabIndex={state.selectedRoleId === role.id || (state.selectedRoleId === null && role === roles[0]) ? 0 : -1}
            className={stepStyles.customerCard}
            onClick={() => actions.selectRoleOption(role.id)}
          >
            <span className={stepStyles.customerName}>{role.displayName}</span>
            <span className={stepStyles.customerSegment}>{role.summary}</span>
          </button>
        ))}
      </div>

      {state.selectedRoleId ? (
        <div className={stepStyles.actions}>
          <Button type="button" variant="secondary" onClick={() => actions.selectRoleOption(null)}>
            {t("realScenario.emotive.role.clear")}
          </Button>
        </div>
      ) : null}

      <div className={styles.hideHint}>
        <label className={stepStyles.consentRow} htmlFor={switchId}>
          <input id={switchId} type="checkbox" role="switch" checked={state.hideHintFromAgent} onChange={(event) => actions.setHideHintFromAgent(event.target.checked)} />
          {t("realScenario.emotive.hideHint.label")}
        </label>
        <p className={stepStyles.consentBody}>{t("realScenario.emotive.hideHint.explain")}</p>
      </div>

      <div className={stepStyles.actions}>
        <Button type="button" onClick={actions.confirmRoleSelection}>
          {t("realScenario.emotive.role.continue")}
        </Button>
      </div>
    </Card>
  );
}
