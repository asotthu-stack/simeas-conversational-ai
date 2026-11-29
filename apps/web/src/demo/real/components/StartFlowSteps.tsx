import { useId, useRef } from "react";
import type { KeyboardEvent } from "react";
import { Button } from "../../../components/Button";
import { Card } from "../../../components/Card";
import { LinkButton } from "../../../components/LinkButton";
import { t, tf, type TranslationKey } from "../../../i18n";
import { formatTime } from "../../../i18n/format";
import { useLocale, useLocalizedPath } from "../../../i18n/LocaleContext";
import { renderLegalInline } from "../../../legal/inline";
import { findProduct } from "../../mock/catalog";
import { customers } from "../../mock/customers";
import { useRealSession } from "../RealSessionContext";
import { START_ERROR_MESSAGE_KEYS, TICKET_TERMINAL_ERROR_CODES } from "../types";
import styles from "./StartFlowSteps.module.css";

export function LoadingStep() {
  return <p className={styles.statusText}>{t("realShop.loading")}</p>;
}

export function UnavailableStep() {
  const path = useLocalizedPath();
  return (
    <Card as="section" className={styles.step} aria-labelledby="real-shop-unavailable-heading">
      <h2 id="real-shop-unavailable-heading">{t("realShop.unavailable.title")}</h2>
      <p>{t("realShop.unavailable.body")}</p>
      <div className={styles.actions}>
        <LinkButton to={path("demo")}>{t("realShop.unavailable.toAccess")}</LinkButton>
      </div>
    </Card>
  );
}

export function TestCodeStep() {
  const { state, actions } = useRealSession();
  const inputId = useId();

  return (
    <Card as="section" className={styles.step} aria-labelledby="real-shop-testcode-heading">
      <h2 id="real-shop-testcode-heading">{t("realShop.testCode.label")}</h2>
      <p>{t("realShop.testCode.intro")}</p>
      <form
        className={styles.field}
        onSubmit={(event) => {
          event.preventDefault();
          actions.submitTestCode();
        }}
      >
        <label htmlFor={inputId}>{t("realShop.testCode.label")}</label>
        <input
          id={inputId}
          type="text"
          autoComplete="off"
          placeholder={t("realShop.testCode.placeholder")}
          value={state.testCode}
          onChange={(event) => actions.setTestCode(event.target.value)}
        />
        <div className={styles.actions}>
          <Button type="submit" disabled={state.testCode.trim().length === 0}>
            {t("realShop.testCode.submit")}
          </Button>
        </div>
      </form>
    </Card>
  );
}

const MIC_ERROR_KEYS: Record<string, TranslationKey> = {
  denied: "realShop.micCheck.error.denied",
  "no-device": "realShop.micCheck.error.no-device",
  other: "realShop.micCheck.error.other",
};

export function MicCheckStep() {
  const { state, actions } = useRealSession();

  return (
    <Card as="section" className={styles.step} aria-labelledby="real-shop-miccheck-heading">
      <h2 id="real-shop-miccheck-heading">{t("realShop.micCheck.title")}</h2>
      <p>{t("realShop.micCheck.body")}</p>

      {state.micError ? <p className={styles.errorText}>{t(MIC_ERROR_KEYS[state.micError])}</p> : null}

      <div className={styles.actions}>
        {state.micError ? (
          <Button type="button" onClick={actions.runMicCheck}>
            {t("realShop.micCheck.retry")}
          </Button>
        ) : (
          <Button type="button" onClick={actions.runMicCheck}>
            {t("realShop.micCheck.button")}
          </Button>
        )}
      </div>
    </Card>
  );
}

export function PrivacyStep() {
  const { state, actions } = useRealSession();
  const consentId = useId();

  return (
    <Card as="section" className={styles.step} aria-labelledby="real-shop-privacy-heading">
      <h2 id="real-shop-privacy-heading">{t("realShop.privacy.title")}</h2>
      <p>{renderLegalInline(t("realShop.privacy.body"), "real-shop-privacy")}</p>

      {/*
        Auftrag E7-03 §1 (Konzept §5 Punkt 5/§8): freiwillige, standardmäßig NICHT gesetzte
        Einwilligung zur Qualitätsanalyse - klar getrennt vom obigen Datenschutzhinweis/der
        Mikrofonfreigabe (die ist keine Einwilligung). "Verstanden, weiter" oben gilt
        unverändert nur für den Datenschutzhinweis; das Ankreuzen hier ändert nichts am
        Ablauf, nur am gesendeten `analysisConsent`-Wert bei Gesprächsstart. Auftrag E9-02 §B4:
        im Modus "off" nicht angezeigt - der Server verwirft `analysisConsent` dort ohnehin
        (siehe `routes/session.ts`), das Kästchen wäre irreführend.
      */}
      {state.modeInfo?.qualityAnalysis === "claude_api" ? (
        <div className={styles.consentBlock}>
          <label className={styles.consentRow} htmlFor={consentId}>
            <input id={consentId} type="checkbox" checked={state.analysisConsent} onChange={(event) => actions.setAnalysisConsent(event.target.checked)} />
            {t("realShop.consent.checkboxLabel")}
          </label>
          <p className={styles.consentBody}>{renderLegalInline(t("realShop.consent.body"), "real-shop-consent")}</p>
        </div>
      ) : null}

      <div className={styles.actions}>
        <Button type="button" onClick={actions.acceptPrivacy}>
          {t("realShop.privacy.accept")}
        </Button>
      </div>
    </Card>
  );
}

const NONE_OPTION = "none" as const;
type CustomerOptionId = string | typeof NONE_OPTION;

function optionIds(): CustomerOptionId[] {
  return [...customers.map((customer) => customer.id), NONE_OPTION];
}

/** Kurze Bestellhistorie als Text, wie in `DemodataPanel` (Auftrag E5-02 §2: "kurze Historie" auf der Kundenkarte). */
function historySummary(customerId: string): string {
  const customer = customers.find((entry) => entry.id === customerId);
  if (!customer || customer.orderHistory.length === 0) return t("realShop.customer.noHistory");
  return customer.orderHistory
    .map((order) => order.lines.map((line) => `${line.quantity}× ${t(findProduct(line.productId)?.nameKey ?? "shop.flow.step.unknown")}`).join(", "))
    .join(" · ");
}

/**
 * Kundenwahl vor Gesprächsstart (Auftrag E5-02 §2): `role="radiogroup"` mit Pfeiltasten-Navigation
 * wie `DemoTabs`. IDs entsprechen exakt den Backend-Seed-IDs (`demo/mock/customers.ts`).
 */
export function CustomerStep() {
  const { state, actions } = useRealSession();
  const groupRef = useRef<HTMLDivElement>(null);
  const selected: CustomerOptionId = state.selectedCustomerId ?? NONE_OPTION;
  const order = optionIds();

  function focusOption(id: CustomerOptionId) {
    groupRef.current?.querySelector<HTMLElement>(`[data-option="${id}"]`)?.focus();
  }

  function select(id: CustomerOptionId) {
    actions.selectCustomerOption(id === NONE_OPTION ? null : id);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const currentIndex = order.indexOf(selected);
    let nextIndex: number | null = null;
    if (event.key === "ArrowDown" || event.key === "ArrowRight") nextIndex = (currentIndex + 1) % order.length;
    else if (event.key === "ArrowUp" || event.key === "ArrowLeft") nextIndex = (currentIndex - 1 + order.length) % order.length;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = order.length - 1;

    if (nextIndex !== null) {
      event.preventDefault();
      const next = order[nextIndex];
      select(next);
      focusOption(next);
    }
  }

  return (
    <Card as="section" className={styles.step} aria-labelledby="real-shop-customer-heading">
      <h2 id="real-shop-customer-heading">{t("realShop.customer.title")}</h2>
      <p>{t("realShop.customer.body")}</p>

      <div ref={groupRef} role="radiogroup" aria-label={t("realShop.customer.groupLabel")} className={styles.customerGroup} onKeyDown={handleKeyDown}>
        {customers.map((customer) => (
          <button
            key={customer.id}
            type="button"
            role="radio"
            aria-checked={selected === customer.id}
            data-option={customer.id}
            tabIndex={selected === customer.id ? 0 : -1}
            className={styles.customerCard}
            onClick={() => select(customer.id)}
          >
            <span className={styles.customerName}>{t(customer.nameKey)}</span>
            <span className={styles.customerSegment}>{t(customer.segmentKey)}</span>
            <span className={styles.customerHistory}>{historySummary(customer.id)}</span>
          </button>
        ))}
        <button
          type="button"
          role="radio"
          aria-checked={selected === NONE_OPTION}
          data-option={NONE_OPTION}
          tabIndex={selected === NONE_OPTION ? 0 : -1}
          className={styles.customerCard}
          onClick={() => select(NONE_OPTION)}
        >
          <span className={styles.customerName}>{t("realShop.customer.none")}</span>
        </button>
      </div>

      <div className={styles.actions}>
        <Button type="button" onClick={actions.confirmCustomerSelection}>
          {t("realShop.customer.continue")}
        </Button>
      </div>
    </Card>
  );
}

export function ReadyStep() {
  const { state, actions } = useRealSession();
  const locale = useLocale();
  const path = useLocalizedPath();
  // Auftrag E6-02 §3: 401/410 des Ticketwegs sind Endzustände - kein erneuter "Gespräch starten"-
  // Versuch mit demselben (jetzt ungültigen) Ticket, stattdessen zurück zur Zugangsseite.
  const ticketTerminal = Boolean(state.startErrorCode && TICKET_TERMINAL_ERROR_CODES.has(state.startErrorCode));
  // Auftrag E12-01 §2: ElevenLabs-Guthaben unter der Sperrschwelle - dieselbe Besuchermeldung wie
  // bei einem Fehlstart nach Gesprächsbeginn (realShop.startFailed.body), Start-Schaltfläche
  // deaktiviert statt erst nach einem gescheiterten Versuch.
  const creditsBlocked = state.modeInfo?.capacityUnavailableReason === "credits";

  return (
    <Card as="section" className={styles.step} aria-labelledby="real-shop-ready-heading">
      <h2 id="real-shop-ready-heading">{t("realShop.ready.title")}</h2>
      <p>{t("realShop.ready.body")}</p>

      {creditsBlocked ? (
        <p className={styles.errorText}>{t("realShop.startError.credits")}</p>
      ) : state.startErrorCode ? (
        <p className={styles.errorText}>
          {state.startErrorCode === "session_active" && state.startErrorExpiresAt
            ? tf("realShop.startError.sessionActiveUntil", { time: formatTime(locale, state.startErrorExpiresAt) })
            : t(START_ERROR_MESSAGE_KEYS[state.startErrorCode] ?? "realShop.startError.unknown")}
        </p>
      ) : null}

      <div className={styles.actions}>
        {ticketTerminal ? (
          <LinkButton to={path("demo")}>{t("realShop.startError.backToAccess")}</LinkButton>
        ) : (
          <Button type="button" onClick={actions.startCall} disabled={creditsBlocked}>
            {t("realShop.ready.start")}
          </Button>
        )}
      </div>
    </Card>
  );
}

export function ConnectingStep() {
  return <p className={styles.statusText}>{t("realShop.ready.starting")}</p>;
}
