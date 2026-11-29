import { useEffect, useReducer, useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Badge, type BadgeStatus } from "../components/Badge";
import { Button } from "../components/Button";
import { Card } from "../components/Card";
import { Container } from "../components/Container";
import { ResponsiveImage } from "../components/ResponsiveImage";
import { ScenarioCard } from "../components/ScenarioCard";
import { alwaysVisibleScenarios, scenarios } from "../content/scenarios";
import { visibleScenarios } from "../content/scenarioAvailability";
import { formatMinutesSeconds } from "../demo/formatDuration";
import * as sessionApi from "../demo/session/api";
import { isTicketUsable, readStoredTicket, writeStoredTicket, TICKET_EXHAUSTED_THRESHOLD_SECONDS, type StoredTicket } from "../demo/session/ticketStorage";
import { SessionAdapterError } from "../demo/session/types";
import { t, tf } from "../i18n";
import { useLocale, useLocalizedPath } from "../i18n/LocaleContext";
import { routePath } from "../i18n/routes";
import { formatDateTime } from "../i18n/format";
import { renderLegalInline } from "../legal/inline";
import { useDocumentMeta } from "../useDocumentMeta";
import {
  createInitialTicketFlowState,
  isResendLocked,
  ticketFlowReducer,
  TICKET_REDEEM_ERROR_KEYS,
  TICKET_REQUEST_ERROR_KEYS,
} from "./demoTicketReducer";
import styles from "./Demo.module.css";

function StatusMessage({ status, title, body, children }: { status: BadgeStatus; title: string; body: string; children?: ReactNode }) {
  return (
    <div className={styles.statusMessage}>
      <Badge status={status}>{title}</Badge>
      <p>{body}</p>
      {children}
    </div>
  );
}

/**
 * Live-Demo-Einstieg (Auftrag E6-02 §2, erweitert in E8-10d §2): führt den E2-01-Rahmen
 * ("Demo-Zustand") in den echten Ticketweg über. Schritt 1 E-Mail → Schritt 2 Code → Schritt 3
 * Szenariokarte (alle fünf Szenarien, der Patientenservice nur wenn startbar; Freischaltstatus aus
 * `/api/session/mode`) →
 * `/demo/<scenario>`. Ein bereits gültiges Ticket aus `sessionStorage` überspringt Schritt 1/2.
 * "Ich habe bereits einen Zugangscode" auf der Startkarte führt direkt zu Schritt 2, ohne eine
 * E-Mail-Anforderung (Testtickets kennen keine Besucheradresse, siehe `lib/tickets.ts`
 * `findRedeemCandidates`).
 */
export function Demo() {
  useDocumentMeta(t("meta.demo.title"), t("meta.demo.description"));
  const locale = useLocale();
  const path = useLocalizedPath();
  const navigate = useNavigate();
  const [state, dispatch] = useReducer(ticketFlowReducer, undefined, createInitialTicketFlowState);
  const [now, setNow] = useState(() => Date.now());
  const shownScenarios = visibleScenarios(scenarios, state.modeInfo, locale);

  useEffect(() => {
    sessionApi
      .fetchSessionMode()
      .then((modeInfo) => dispatch({ type: "MODE_LOADED", modeInfo }))
      .catch(() => dispatch({ type: "MODE_LOAD_FAILED" }));
  }, []);

  // Auftrag E9-04 §A4: `/demo#code=XXXXXXXX` (z. B. aus einem Bewerbercode-Link) springt direkt
  // in Schritt 2 mit vorausgefülltem Code. Das Fragment wird NIE an den Server gesendet (anders
  // als Pfad/Abfrageparameter) und wird hier sofort aus der Adresszeile entfernt
  // (`history.replaceState`), damit der Code auch nicht in Browserverlauf/Lesezeichen verbleibt.
  useEffect(() => {
    const match = /^#code=([^&]+)/.exec(window.location.hash);
    if (!match) return;
    const code = decodeURIComponent(match[1]);
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
    dispatch({ type: "SET_CODE", value: code });
    dispatch({ type: "SHOW_CODE_STEP" });
  }, []);

  // Auftrag §2: bereits gültiges Ticket in sessionStorage → direkt Schritt 3 mit Restbudget. Der
  // Server bleibt maßgeblich (Konzept §5, Auslegungsregel) - deshalb hier ein frischer Statusabruf
  // statt des rein optimistischen Lokalwerts (der nur als Fallback bei Netzwerkfehlern dient).
  useEffect(() => {
    const stored = readStoredTicket();
    if (!stored) {
      dispatch({ type: "TICKET_HYDRATED", ticket: null });
      return;
    }
    let cancelled = false;
    sessionApi
      .fetchTicketStatus(stored.ticketToken)
      .then((status) => {
        if (cancelled) return;
        const usable = (status.state === "issued" || status.state === "active") && status.budgetRemainingSeconds > TICKET_EXHAUSTED_THRESHOLD_SECONDS;
        if (!usable) {
          writeStoredTicket(null);
          dispatch({ type: "TICKET_INVALID", reason: status.state === "exhausted" ? "exhausted" : "expired" });
          return;
        }
        const fresh: StoredTicket = { ticketToken: stored.ticketToken, expiresAt: status.expiresAt, budgetRemainingSeconds: status.budgetRemainingSeconds };
        writeStoredTicket(fresh);
        dispatch({ type: "TICKET_HYDRATED", ticket: fresh });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        if (error instanceof SessionAdapterError && error.status === 401) {
          writeStoredTicket(null);
          dispatch({ type: "TICKET_INVALID", reason: "expired" });
          return;
        }
        // Netzwerkfehler: optimistisch mit dem zuletzt bekannten Stand weiter - jeder Sitzungsstart
        // prüft ohnehin serverseitig erneut (Konzept §5, atomare Budgetreservierung).
        dispatch({ type: "TICKET_HYDRATED", ticket: isTicketUsable(stored) ? stored : null });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Countdown-Anzeige der 60-s-Sperre (Auftrag §2 "Erneut senden").
  useEffect(() => {
    if (state.resendAvailableAt === null) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [state.resendAvailableAt]);

  function submitRequest(event: FormEvent) {
    event.preventDefault();
    dispatch({ type: "REQUEST_STARTED" });
    sessionApi
      .requestTicket(state.email.trim(), state.acceptTerms, locale)
      .then(() => dispatch({ type: "REQUEST_SUCCEEDED", now: Date.now() }))
      .catch((error: unknown) => dispatch({ type: "REQUEST_FAILED", code: error instanceof SessionAdapterError ? error.code : "unknown" }));
  }

  function submitRedeem(event: FormEvent) {
    event.preventDefault();
    dispatch({ type: "REDEEM_STARTED" });
    sessionApi
      .redeemTicket(state.email.trim(), state.code)
      .then((result) => {
        const ticket: StoredTicket = { ticketToken: result.ticketToken, expiresAt: result.expiresAt, budgetRemainingSeconds: result.budgetRemainingSeconds };
        writeStoredTicket(ticket);
        dispatch({ type: "REDEEM_SUCCEEDED", ticket });
      })
      .catch((error: unknown) => dispatch({ type: "REDEEM_FAILED", code: error instanceof SessionAdapterError ? error.code : "unknown" }));
  }

  const modeInfo = state.modeInfo;
  const requestDisabled =
    !modeInfo ||
    modeInfo.maintenance ||
    !modeInfo.capacityAvailable ||
    !modeInfo.ticketing ||
    state.requestPending ||
    state.email.trim().length === 0 ||
    !state.acceptTerms;
  const resendLocked = isResendLocked(state, now);
  const resendRemainingSeconds = state.resendAvailableAt ? Math.max(0, Math.ceil((state.resendAvailableAt - now) / 1000)) : 0;

  return (
    <Container className={styles.page}>
      <h1>{t("demo.heading")}</h1>
      <p className={styles.intro}>{t("demo.intro")}</p>

      {state.step === "loading" ? <p className={styles.statusText}>{t("demo.ticket.stepLoading")}</p> : null}

      {state.step === "email" ? (
        <Card as="section" className={styles.ticketCard} aria-labelledby="ticket-email-heading">
          <h2 id="ticket-email-heading">{t("demo.ticket.emailStep.heading")}</h2>
          <p>{t("demo.ticket.emailStep.intro")}</p>

          <div aria-live="polite">
            {state.backToEmailReason === "expired" ? (
              <StatusMessage status="warn" title={t("demo.ticket.backReason.expired.title")} body={t("demo.ticket.backReason.expired.body")} />
            ) : null}
            {state.backToEmailReason === "exhausted" ? (
              <StatusMessage status="warn" title={t("demo.ticket.backReason.exhausted.title")} body={t("demo.ticket.backReason.exhausted.body")} />
            ) : null}
            {modeInfo?.maintenance ? (
              <StatusMessage status="warn" title={t("demo.state.maintenance.title")} body={t("demo.state.maintenance.body")} />
            ) : modeInfo?.capacityUnavailableReason === "credits" ? (
              // Auftrag E12-01 §2: dieselbe Besuchermeldung wie bei einem Fehlstart nach Gesprächsbeginn.
              <StatusMessage status="warn" title={t("demo.state.maintenance.title")} body={t("demo.state.creditsUnavailable.body")} />
            ) : modeInfo && !modeInfo.capacityAvailable ? (
              <StatusMessage status="warn" title={t("demo.state.quotaExceeded.title")} body={t("demo.state.quotaExceeded.body")} />
            ) : modeInfo && !modeInfo.ticketing ? (
              <StatusMessage status="warn" title={t("demo.ticket.disabled.title")} body={t("demo.ticket.disabled.body")} />
            ) : null}
            {state.requestErrorCode ? (
              <StatusMessage
                status="err"
                title={t("demo.state.error.title")}
                body={t(TICKET_REQUEST_ERROR_KEYS[state.requestErrorCode] ?? "demo.ticket.requestError.unknown")}
              />
            ) : null}
          </div>

          <form className={styles.ticketPanel} onSubmit={submitRequest}>
            <div className={styles.field}>
              <label htmlFor="demo-email">{t("demo.ticket.emailLabel")}</label>
              <input
                id="demo-email"
                type="email"
                autoComplete="email"
                required
                placeholder={t("demo.ticket.emailPlaceholder")}
                value={state.email}
                onChange={(event) => dispatch({ type: "SET_EMAIL", value: event.target.value })}
                disabled={Boolean(modeInfo?.maintenance) || (modeInfo ? !modeInfo.capacityAvailable : false)}
              />
            </div>
            <p className={styles.privacyNote}>{renderLegalInline(t("demo.ticket.emailPrivacyNote"), "email-privacy")}</p>
            <label className={styles.checkboxRow}>
              <input
                type="checkbox"
                checked={state.acceptTerms}
                onChange={(event) => dispatch({ type: "SET_ACCEPT_TERMS", value: event.target.checked })}
              />
              {renderLegalInline(t("demo.ticket.acceptTerms.label"), "accept-terms")}
            </label>
            <div className={styles.field}>
              <Button type="submit" disabled={requestDisabled} loading={state.requestPending} loadingLabel={t("demo.state.loading.message")}>
                {t("demo.ticket.requestButton")}
              </Button>
            </div>
          </form>

          <Button type="button" variant="ghost" size="sm" onClick={() => dispatch({ type: "SHOW_CODE_STEP" })}>
            {t("demo.ticket.haveCodeLink")}
          </Button>
        </Card>
      ) : null}

      {state.step === "code" ? (
        <Card as="section" className={styles.ticketCard} aria-labelledby="ticket-code-heading">
          <h2 id="ticket-code-heading">{t("demo.ticket.codeStep.heading")}</h2>
          {state.requestNotice ? <p className={styles.ticketNotice}>{t("demo.ticket.requestNotice")}</p> : null}

          {state.redeemErrorCode ? (
            <StatusMessage
              status="err"
              title={t("demo.state.error.title")}
              body={t(TICKET_REDEEM_ERROR_KEYS[state.redeemErrorCode] ?? "demo.ticket.redeemError.unknown")}
            />
          ) : null}

          <form className={styles.ticketPanel} onSubmit={submitRedeem}>
            <div className={styles.field}>
              <label htmlFor="demo-code">{t("demo.ticket.codeLabel")}</label>
              <input
                id="demo-code"
                type="text"
                inputMode="text"
                autoCapitalize="characters"
                autoComplete="one-time-code"
                maxLength={8}
                className={styles.codeInput}
                placeholder={t("demo.ticket.codePlaceholder")}
                value={state.code}
                onChange={(event) => dispatch({ type: "SET_CODE", value: event.target.value })}
              />
            </div>
            <div className={styles.field}>
              <label htmlFor="demo-code-email">{t("demo.ticket.emailLabel")}</label>
              <input
                id="demo-code-email"
                type="email"
                autoComplete="email"
                placeholder={t("demo.ticket.emailPlaceholder")}
                value={state.email}
                onChange={(event) => dispatch({ type: "SET_EMAIL", value: event.target.value })}
              />
              <p className={styles.privacyNote}>{t("demo.ticket.codeStep.emailHint")}</p>
            </div>
            <div className={styles.actions}>
              <Button type="submit" disabled={state.code.length === 0 || state.redeemPending} loading={state.redeemPending} loadingLabel={t("demo.state.loading.message")}>
                {t("demo.ticket.codeSubmitButton")}
              </Button>
              {state.requestNotice ? (
                <Button type="button" variant="secondary" disabled={resendLocked || state.requestPending} onClick={submitRequest}>
                  {resendLocked ? tf("demo.ticket.resendLocked", { seconds: resendRemainingSeconds }) : t("demo.ticket.resendButton")}
                </Button>
              ) : null}
            </div>
          </form>

          <Button type="button" variant="ghost" size="sm" onClick={() => dispatch({ type: "BACK_TO_START" })}>
            {t("demo.ticket.backToStart")}
          </Button>
        </Card>
      ) : null}

      {state.step === "scenario" ? (
        <>
          {state.ticket ? (
            <Card as="section" className={styles.ticketCard} aria-labelledby="ticket-ready-heading">
              <h2 id="ticket-ready-heading">{t("demo.ticket.ready.heading")}</h2>
              <p>{tf("demo.ticket.ready.validUntil", { date: formatDateTime(locale, state.ticket.expiresAt) })}</p>
              <p>{tf("demo.ticket.ready.budget", { time: formatMinutesSeconds(state.ticket.budgetRemainingSeconds) })}</p>
            </Card>
          ) : null}

          <section aria-labelledby="scenario-picker-heading" className={styles.section}>
            <h2 id="scenario-picker-heading">{t("demo.scenarioPicker.heading")}</h2>
            {/*
              Auftrag E10-02a (PM-Entscheidung), erweitert um Auftrag E11-01a: sind auf
              /en/demo bzw. /hu/demo alle immer sichtbaren Szenarien (vier der fünf; der
              Patientenservice erscheint nur, wenn startbar) in der jeweiligen Sprache nicht
              verfügbar, erscheint oberhalb der Karten ein schlichter Hinweis mit demselben
              Inhalt wie die einzelne Szenariokarte unten.
            */}
            {locale !== "de" && modeInfo && alwaysVisibleScenarios.every((scenario) => !modeInfo.scenarios[scenario.id]?.languages[locale]) ? (
              <StatusMessage
                status="warn"
                title={t("demo.scenarioPicker.allEnglishUnavailable.title")}
                body={t("demo.scenarioPicker.allEnglishUnavailable.body")}
              />
            ) : null}
            <div
              role="group"
              aria-label={t("demo.scenarioPicker.groupLabel")}
              className={[styles.scenarioGrid, shownScenarios.length === 5 ? styles.scenarioGridFive : ""].filter(Boolean).join(" ")}
            >
              {shownScenarios.map((scenario) => {
                // Auftrag E8-02 §1/E10-02a: startbar ist ein Szenario nur, wenn es freigeschaltet
                // UND ein Agent DIESER Sprache konfiguriert ist (`GET /api/session/mode`
                // `scenarios[].languages`) - vor dem ersten Laden von `modeInfo` gilt ein
                // Szenario vorsichtshalber als "folgt", kein leeres Versprechen (Konzept §3).
                const status = modeInfo?.scenarios[scenario.id];
                const startable = Boolean(status?.languages[locale]);
                // Auftrag E15-04a: Karten mit `onlyWhenStartable` (`emotive`) filtert `visibleScenarios`
                // (gemeinsame Regel `isScenarioStartable`, Auftrag E15-07d) - sonst gar nicht.
                const image = scenario.image === null ? undefined : (
                  <ResponsiveImage
                    group="scenario-cards"
                    name={scenario.image}
                    widths={[320, 640, 960]}
                    sizes="(min-width: 1200px) 22vw, (min-width: 768px) 46vw, 90vw"
                    width={960}
                    height={960}
                    alt=""
                  />
                );
                if (startable) {
                  return (
                    <ScenarioCard
                      key={scenario.id}
                      selectable
                      selected={false}
                      onSelect={() => navigate(path("demoScenario", { scenario: scenario.id }))}
                      icon={scenario.icon}
                      title={t(scenario.titleKey)}
                      task={t(scenario.taskKey)}
                      result={scenario.resultKey ? t(scenario.resultKey) : undefined}
                      subtitle={scenario.subtitleKey ? t(scenario.subtitleKey) : undefined}
                      badge={scenario.labelKey ? <Badge status="neutral">{t(scenario.labelKey)}</Badge> : undefined}
                      image={image}
                    />
                  );
                }
                // Auftrag E10-02a, erweitert um Auftrag E11-01a: auf /en/demo bzw. /hu/demo
                // zeigt eine (noch) nicht verfügbare fremdsprachige Sprachdemo einen eigenen
                // Hinweis samt Link auf die deutsche Szenarioseite, statt des allgemeinen
                // "folgt"-Badges.
                const badge =
                  locale !== "de" ? (
                    <>
                      <Badge status="neutral">{t("demo.scenarioPicker.comingSoonEnglish")}</Badge>{" "}
                      <Link to={routePath("demoScenario", "de", { scenario: scenario.id })}>{t("demo.scenarioPicker.tryInGerman")}</Link>
                    </>
                  ) : (
                    <Badge status="neutral">{t("demo.scenarioPicker.comingSoon")}</Badge>
                  );
                return (
                  <ScenarioCard
                    key={scenario.id}
                    icon={scenario.icon}
                    title={t(scenario.titleKey)}
                    task={t(scenario.taskKey)}
                    result={scenario.resultKey ? t(scenario.resultKey) : undefined}
                    subtitle={scenario.subtitleKey ? t(scenario.subtitleKey) : undefined}
                    badge={badge}
                    image={image}
                    imageDimmed
                  />
                );
              })}
            </div>
          </section>
        </>
      ) : null}
    </Container>
  );
}
