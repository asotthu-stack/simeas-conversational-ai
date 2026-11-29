import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
// Bewusst aus dem zod-freien Unterpfad (Bundle-Befund E7-02, siehe
// packages/shared/src/admin-constants.ts), nicht aus dem Haupt-Barrel "@simeas/shared".
import { ADMIN_MAINTENANCE_MESSAGE_MAX_LENGTH, ADMIN_NUMERIC_SETTING_BOUNDS } from "@simeas/shared/admin-constants";
import type { AdminSettingEntry, AdminSettingKey, ScenarioEnabledMap, ScenarioId, ScenarioModeStatus } from "@simeas/shared";
import { Button } from "../../components/Button";
import { Card } from "../../components/Card";
import { fetchSessionMode } from "../../demo/session/api";
import { t, tf, type TranslationKey } from "../../i18n";
import { fetchAdminOverview, fetchAdminSettings, patchAdminSetting, postEmergencyStop, postEmergencyStopRelease } from "../api";
import { ConfirmTypedAction } from "../components/ConfirmTypedAction";
import { Notice } from "../components/Notice";
import { isReasonValid, ReasonField } from "../components/ReasonField";
import { formatDateTime } from "../formatDateTime";
import { useAdminSession } from "../session/AdminSessionContext";
import { AdminApiError, isAdminSessionExpired, type AdminApiErrorCode } from "../types";
import styles from "./OpsPage.module.css";

const NUMERIC_KEYS: AdminSettingKey[] = [
  "TICKETS_PER_EMAIL_PER_DAY",
  "TICKETS_PER_DAY_GLOBAL",
  "TICKET_BUDGET_SECONDS",
  "MAX_CONCURRENT_SESSIONS",
  "MAX_MINUTES_PER_DAY",
  "MAX_MINUTES_PER_MONTH",
  "CREDITS_WARN_PERCENT",
  "CREDITS_BLOCK_REMAINING",
];

const NUMERIC_KEY_LABEL: Record<AdminSettingKey, TranslationKey> = {
  TICKETS_PER_EMAIL_PER_DAY: "admin.ops.settings.key.TICKETS_PER_EMAIL_PER_DAY",
  TICKETS_PER_DAY_GLOBAL: "admin.ops.settings.key.TICKETS_PER_DAY_GLOBAL",
  TICKET_BUDGET_SECONDS: "admin.ops.settings.key.TICKET_BUDGET_SECONDS",
  MAX_CONCURRENT_SESSIONS: "admin.ops.settings.key.MAX_CONCURRENT_SESSIONS",
  MAX_MINUTES_PER_DAY: "admin.ops.settings.key.MAX_MINUTES_PER_DAY",
  MAX_MINUTES_PER_MONTH: "admin.ops.settings.key.MAX_MINUTES_PER_MONTH",
  MAINTENANCE_MODE: "admin.ops.maintenance.modeLabel",
  MAINTENANCE_MESSAGE: "admin.ops.maintenance.messageLabel",
  SCENARIOS_ENABLED: "admin.ops.scenarios.heading",
  QUALITY_ANALYSIS_MODE: "admin.ops.qualityAnalysis.heading",
  CREDITS_WARN_PERCENT: "admin.ops.settings.key.CREDITS_WARN_PERCENT",
  CREDITS_BLOCK_REMAINING: "admin.ops.settings.key.CREDITS_BLOCK_REMAINING",
  // E16-02: nur Typpflicht der Zuordnung; keine Oberfläche in diesem Auftrag (Einstellung per Agentenzugang).
  ELEVENLABS_SWEEP_SCOPE: "admin.ops.settings.key.ELEVENLABS_SWEEP_SCOPE",
};

const QUALITY_ANALYSIS_MODE_OPTIONS = ["off", "claude_api"] as const;
const QUALITY_ANALYSIS_MODE_LABEL: Record<(typeof QUALITY_ANALYSIS_MODE_OPTIONS)[number], TranslationKey> = {
  off: "admin.ops.qualityAnalysis.mode.off",
  claude_api: "admin.ops.qualityAnalysis.mode.claude_api",
};

/**
 * Reihenfolge der Freigabeschalter. Auftrag E15-07d: `emotive` ergänzt - ein Test
 * (`OpsPage.test.tsx`) prüft die Liste gegen alle Werte von `ScenarioIdSchema`.
 */
export const SCENARIO_ORDER = ["shop", "support", "hotel", "techsupport", "emotive"] as const;
const SCENARIO_TITLE_KEY: Record<(typeof SCENARIO_ORDER)[number], TranslationKey> = {
  shop: "scenario.shop.title",
  support: "scenario.support.title",
  hotel: "scenario.hotel.title",
  techsupport: "scenario.techsupport.title",
  emotive: "scenario.emotive.title",
};
const DEFAULT_SCENARIOS_ENABLED: ScenarioEnabledMap = { shop: true, support: false, hotel: false, techsupport: false, emotive: false };

const OPS_ERROR_KEYS: Partial<Record<AdminApiErrorCode, TranslationKey>> = {
  invalid_value: "admin.ops.error.invalid_value",
  unknown_key: "admin.ops.error.unknown_key",
  agent_not_configured: "admin.ops.error.agent_not_configured",
  analysis_not_configured: "admin.ops.error.analysis_not_configured",
};

function errorTextFor(error: unknown): string {
  const code = error instanceof AdminApiError ? error.code : "unknown";
  return t(OPS_ERROR_KEYS[code] ?? "admin.ops.error.unknown");
}

type SettingsMap = Partial<Record<AdminSettingKey, AdminSettingEntry>>;

interface EmergencyStatus {
  active: boolean;
  reason?: string;
  since?: string;
}

interface SectionProps {
  settings: SettingsMap;
  onSaved: () => void;
  onUnauthorized: () => void;
}

/**
 * Lokalen Formularzustand nur bei einem ECHTEN Neuladen von `settings` zurücksetzen (z. B. nach
 * `onSaved`), NICHT beim allerersten Rendern - `useState(initial…)` liefert dort bereits den
 * richtigen Wert. Auftrag E12-04e Punkt 6a: ohne diese Ausnahme lief der Reset als eigener,
 * asynchron verzögerter Passive Effect des ersten Renderns (React führt `useEffect` immer auch
 * nach dem allerersten Commit aus) - geriet die erste Nutzereingabe zeitlich dazwischen (z. B. ein
 * `fireEvent.change` direkt nach dem ersten Rendern in einem Test), überschrieb der verspätet
 * ausgeführte Effekt die frische Eingabe wieder mit dem alten Wert (Ursache des flakigen
 * `OpsPage.test.tsx`, schlug nur gelegentlich fehl, weil die Verzögerung des Passive Effects nicht
 * deterministisch ist).
 */
function useResyncOnReload(settings: SettingsMap, resync: () => void): void {
  const mounted = useRef(false);
  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      return;
    }
    resync();
  }, [settings]);
}

function MaintenanceSection({ settings, onSaved, onUnauthorized }: SectionProps) {
  const initialMode = Boolean(settings.MAINTENANCE_MODE?.value);
  const initialMessage = typeof settings.MAINTENANCE_MESSAGE?.value === "string" ? settings.MAINTENANCE_MESSAGE.value : "";
  const [mode, setMode] = useState(initialMode);
  const [message, setMessage] = useState(initialMessage);
  const [reason, setReason] = useState("");
  const [reasonTouched, setReasonTouched] = useState(false);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<{ status: "ok" | "err"; text: string } | null>(null);

  useResyncOnReload(settings, () => {
    setMode(initialMode);
    setMessage(initialMessage);
  });

  const dirty = mode !== initialMode || message !== initialMessage;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setReasonTouched(true);
    if (!isReasonValid(reason) || !dirty) {
      return;
    }
    setPending(true);
    setFeedback(null);
    try {
      if (mode !== initialMode) {
        await patchAdminSetting("MAINTENANCE_MODE", mode, reason);
      }
      if (message !== initialMessage) {
        await patchAdminSetting("MAINTENANCE_MESSAGE", message, reason);
      }
      setFeedback({ status: "ok", text: t("admin.ops.maintenance.saved") });
      setReason("");
      setReasonTouched(false);
      onSaved();
    } catch (error) {
      if (isAdminSessionExpired(error)) {
        onUnauthorized();
        return;
      }
      setFeedback({ status: "err", text: errorTextFor(error) });
    } finally {
      setPending(false);
    }
  }

  return (
    <Card as="section" className={styles.section} aria-labelledby="ops-maintenance-heading">
      <h2 id="ops-maintenance-heading">{t("admin.ops.maintenance.heading")}</h2>
      <div aria-live="polite">{feedback ? <Notice status={feedback.status}>{feedback.text}</Notice> : null}</div>
      <form onSubmit={handleSubmit} className={styles.field}>
        <label className={styles.checkboxRow}>
          <input type="checkbox" checked={mode} onChange={(event) => setMode(event.target.checked)} />
          {t("admin.ops.maintenance.modeLabel")}
        </label>
        <div className={styles.field}>
          <label htmlFor="ops-maintenance-message">{t("admin.ops.maintenance.messageLabel")}</label>
          <textarea
            id="ops-maintenance-message"
            maxLength={ADMIN_MAINTENANCE_MESSAGE_MAX_LENGTH}
            rows={2}
            value={message}
            onChange={(event) => setMessage(event.target.value)}
          />
          <p className={styles.hint}>{t("admin.ops.maintenance.messageHint")}</p>
        </div>
        <ReasonField id="ops-maintenance-reason" value={reason} onChange={setReason} showError={reasonTouched} />
        <div>
          <Button type="submit" loading={pending} disabled={!dirty}>
            {t("admin.ops.maintenance.save")}
          </Button>
        </div>
      </form>
    </Card>
  );
}

interface ScenariosSectionProps extends SectionProps {
  scenarioMode: Record<ScenarioId, ScenarioModeStatus>;
}

function ScenariosSection({ settings, scenarioMode, onSaved, onUnauthorized }: ScenariosSectionProps) {
  const initial = (settings.SCENARIOS_ENABLED?.value as ScenarioEnabledMap | undefined) ?? DEFAULT_SCENARIOS_ENABLED;
  const [values, setValues] = useState<ScenarioEnabledMap>(initial);
  const [reason, setReason] = useState("");
  const [reasonTouched, setReasonTouched] = useState(false);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<{ status: "ok" | "err"; text: string } | null>(null);

  useResyncOnReload(settings, () => setValues(initial));

  // Ein älterer gespeicherter Wert ohne Kennung (z. B. vor E15-01 ohne `emotive`) gilt als aus.
  const dirty = SCENARIO_ORDER.some((scenario) => Boolean(values[scenario]) !== Boolean(initial[scenario]));

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setReasonTouched(true);
    if (!isReasonValid(reason) || !dirty) {
      return;
    }
    setPending(true);
    setFeedback(null);
    try {
      await patchAdminSetting("SCENARIOS_ENABLED", { ...initial, ...values }, reason);
      setFeedback({ status: "ok", text: t("admin.ops.scenarios.saved") });
      setReason("");
      setReasonTouched(false);
      onSaved();
    } catch (error) {
      if (isAdminSessionExpired(error)) {
        onUnauthorized();
        return;
      }
      setFeedback({ status: "err", text: errorTextFor(error) });
    } finally {
      setPending(false);
    }
  }

  return (
    <Card as="section" className={styles.section} aria-labelledby="ops-scenarios-heading">
      <h2 id="ops-scenarios-heading">{t("admin.ops.scenarios.heading")}</h2>
      <div aria-live="polite">{feedback ? <Notice status={feedback.status}>{feedback.text}</Notice> : null}</div>
      <form onSubmit={handleSubmit} className={styles.field}>
        <div className={styles.scenarioGrid} role="group" aria-labelledby="ops-scenarios-heading">
          {SCENARIO_ORDER.map((scenario) => {
            const agentConfigured = scenarioMode[scenario]?.agentConfigured ?? false;
            return (
              <label key={scenario} className={styles.checkboxRow}>
                <input
                  type="checkbox"
                  checked={Boolean(values[scenario])}
                  disabled={!agentConfigured}
                  onChange={(event) => setValues((current) => ({ ...current, [scenario]: event.target.checked }))}
                />
                {t(SCENARIO_TITLE_KEY[scenario])}
                {agentConfigured ? null : ` (${t("admin.ops.scenarios.agentNotConfigured")})`}
              </label>
            );
          })}
        </div>
        <ReasonField id="ops-scenarios-reason" value={reason} onChange={setReason} showError={reasonTouched} />
        <div>
          <Button type="submit" loading={pending} disabled={!dirty}>
            {t("admin.ops.scenarios.save")}
          </Button>
        </div>
      </form>
    </Card>
  );
}

/**
 * Auftrag E9-02 §B1: Umschalter für die Qualitätsanalyse (off/claude_api). Ein Wechsel auf
 * "claude_api" ohne konfigurierten ANTHROPIC_API_KEY liefert 409 "analysis_not_configured"
 * (siehe OPS_ERROR_KEYS) - kein clientseitiger Vorab-Check, das Backend bleibt maßgeblich.
 */
function QualityAnalysisSection({ settings, onSaved, onUnauthorized }: SectionProps) {
  const initial = typeof settings.QUALITY_ANALYSIS_MODE?.value === "string" ? (settings.QUALITY_ANALYSIS_MODE.value as (typeof QUALITY_ANALYSIS_MODE_OPTIONS)[number]) : "off";
  const [mode, setMode] = useState(initial);
  const [reason, setReason] = useState("");
  const [reasonTouched, setReasonTouched] = useState(false);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<{ status: "ok" | "err"; text: string } | null>(null);

  useResyncOnReload(settings, () => setMode(initial));

  const dirty = mode !== initial;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setReasonTouched(true);
    if (!isReasonValid(reason) || !dirty) {
      return;
    }
    setPending(true);
    setFeedback(null);
    try {
      await patchAdminSetting("QUALITY_ANALYSIS_MODE", mode, reason);
      setFeedback({ status: "ok", text: t("admin.ops.qualityAnalysis.saved") });
      setReason("");
      setReasonTouched(false);
      onSaved();
    } catch (error) {
      if (isAdminSessionExpired(error)) {
        onUnauthorized();
        return;
      }
      setFeedback({ status: "err", text: errorTextFor(error) });
    } finally {
      setPending(false);
    }
  }

  return (
    <Card as="section" className={styles.section} aria-labelledby="ops-quality-analysis-heading">
      <h2 id="ops-quality-analysis-heading">{t("admin.ops.qualityAnalysis.heading")}</h2>
      <div aria-live="polite">{feedback ? <Notice status={feedback.status}>{feedback.text}</Notice> : null}</div>
      <form onSubmit={handleSubmit} className={styles.field}>
        <div role="radiogroup" aria-label={t("admin.ops.qualityAnalysis.modeLabel")}>
          {QUALITY_ANALYSIS_MODE_OPTIONS.map((option) => (
            <label key={option} className={styles.checkboxRow}>
              <input type="radio" name="quality-analysis-mode" checked={mode === option} onChange={() => setMode(option)} />
              {t(QUALITY_ANALYSIS_MODE_LABEL[option])}
            </label>
          ))}
        </div>
        <ReasonField id="ops-quality-analysis-reason" value={reason} onChange={setReason} showError={reasonTouched} />
        <div>
          <Button type="submit" loading={pending} disabled={!dirty}>
            {t("admin.ops.qualityAnalysis.save")}
          </Button>
        </div>
      </form>
    </Card>
  );
}

function SettingsSection({ settings, onSaved, onUnauthorized }: SectionProps) {
  const initialValues = Object.fromEntries(NUMERIC_KEYS.map((key) => [key, Number(settings[key]?.value ?? 0)])) as Record<AdminSettingKey, number>;
  const [values, setValues] = useState(initialValues);
  const [reason, setReason] = useState("");
  const [reasonTouched, setReasonTouched] = useState(false);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<{ status: "ok" | "err"; text: string } | null>(null);

  useResyncOnReload(settings, () => setValues(initialValues));

  const dirty = NUMERIC_KEYS.some((key) => values[key] !== initialValues[key]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setReasonTouched(true);
    if (!isReasonValid(reason) || !dirty) {
      return;
    }
    setPending(true);
    setFeedback(null);
    try {
      for (const key of NUMERIC_KEYS) {
        if (values[key] !== initialValues[key]) {
          await patchAdminSetting(key, values[key], reason);
        }
      }
      setFeedback({ status: "ok", text: t("admin.ops.settings.saved") });
      setReason("");
      setReasonTouched(false);
      onSaved();
    } catch (error) {
      if (isAdminSessionExpired(error)) {
        onUnauthorized();
        return;
      }
      setFeedback({ status: "err", text: errorTextFor(error) });
    } finally {
      setPending(false);
    }
  }

  return (
    <Card as="section" className={styles.section} aria-labelledby="ops-settings-heading">
      <h2 id="ops-settings-heading">{t("admin.ops.settings.heading")}</h2>
      <div aria-live="polite">{feedback ? <Notice status={feedback.status}>{feedback.text}</Notice> : null}</div>
      <form onSubmit={handleSubmit} className={styles.field}>
        <div className={styles.settingsGrid}>
          {NUMERIC_KEYS.map((key) => {
            const bounds = ADMIN_NUMERIC_SETTING_BOUNDS[key];
            return (
              <div className={styles.field} key={key}>
                <label htmlFor={`ops-setting-${key}`}>{t(NUMERIC_KEY_LABEL[key])}</label>
                <input
                  id={`ops-setting-${key}`}
                  type="number"
                  min={bounds?.min}
                  max={bounds?.max}
                  value={values[key]}
                  onChange={(event) => setValues((current) => ({ ...current, [key]: Number(event.target.value) }))}
                />
                {bounds ? <p className={styles.hint}>{tf("admin.ops.settings.bounds", { min: bounds.min, max: bounds.max })}</p> : null}
              </div>
            );
          })}
        </div>
        <ReasonField id="ops-settings-reason" value={reason} onChange={setReason} showError={reasonTouched} />
        <div>
          <Button type="submit" loading={pending} disabled={!dirty}>
            {t("admin.ops.settings.save")}
          </Button>
        </div>
      </form>
    </Card>
  );
}

function EmergencySection({ emergency, onUpdated, onUnauthorized }: { emergency: EmergencyStatus; onUpdated: () => void; onUnauthorized: () => void }) {
  const [reason, setReason] = useState("");
  const [reasonTouched, setReasonTouched] = useState(false);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<{ status: "ok" | "err"; text: string } | null>(null);

  async function activate() {
    setReasonTouched(true);
    if (!isReasonValid(reason)) {
      return;
    }
    setPending(true);
    setFeedback(null);
    try {
      const result = await postEmergencyStop(reason);
      setFeedback({
        status: "ok",
        text: result.alreadyActive ? t("admin.ops.emergency.alreadyActive") : tf("admin.ops.emergency.activated", { count: result.terminatedSessions }),
      });
      setReason("");
      setReasonTouched(false);
      onUpdated();
    } catch (error) {
      if (isAdminSessionExpired(error)) {
        onUnauthorized();
        return;
      }
      setFeedback({ status: "err", text: t("admin.ops.emergency.error") });
    } finally {
      setPending(false);
    }
  }

  async function release() {
    setReasonTouched(true);
    if (!isReasonValid(reason)) {
      return;
    }
    setPending(true);
    setFeedback(null);
    try {
      await postEmergencyStopRelease(reason);
      setFeedback({ status: "ok", text: t("admin.ops.emergency.released") });
      setReason("");
      setReasonTouched(false);
      onUpdated();
    } catch (error) {
      if (isAdminSessionExpired(error)) {
        onUnauthorized();
        return;
      }
      setFeedback({ status: "err", text: t("admin.ops.emergency.error") });
    } finally {
      setPending(false);
    }
  }

  return (
    <Card as="section" className={styles.emergencySection} aria-labelledby="ops-emergency-heading">
      <h2 id="ops-emergency-heading">{t("admin.ops.emergency.heading")}</h2>
      <p>{t("admin.ops.emergency.consequence")}</p>
      <div aria-live="polite">
        {emergency.active ? <Notice status="warn">{tf("admin.ops.emergency.activeSince", { time: emergency.since ? formatDateTime(emergency.since) : "" })}</Notice> : null}
        {feedback ? <Notice status={feedback.status}>{feedback.text}</Notice> : null}
      </div>
      <ReasonField id="ops-emergency-reason" value={reason} onChange={setReason} showError={reasonTouched} />
      {emergency.active ? (
        <Button type="button" variant="primary" size="lg" loading={pending} onClick={() => void release()}>
          {t("admin.ops.emergency.releaseButton")}
        </Button>
      ) : (
        <ConfirmTypedAction
          confirmWord="STOPP"
          switchLabel={t("admin.ops.emergency.switchLabel")}
          inputLabel={t("admin.ops.emergency.confirmInputLabel")}
          actionLabel={t("admin.ops.emergency.activateButton")}
          onConfirm={() => void activate()}
          loading={pending}
        />
      )}
    </Card>
  );
}

/** Betrieb (Auftrag §5): Wartung, Szenariofreigaben, Laufzeiteinstellungen, Notstopp. */
export function OpsPage() {
  const { reportUnauthorized } = useAdminSession();
  const [settings, setSettings] = useState<SettingsMap | null>(null);
  const [scenarioMode, setScenarioMode] = useState<Record<ScenarioId, ScenarioModeStatus> | null>(null);
  const [emergency, setEmergency] = useState<EmergencyStatus | null>(null);
  const [loadError, setLoadError] = useState(false);

  const load = useCallback(async () => {
    try {
      const [settingsRes, overview, sessionMode] = await Promise.all([fetchAdminSettings(), fetchAdminOverview(), fetchSessionMode()]);
      const map: SettingsMap = {};
      for (const entry of settingsRes.settings) {
        map[entry.key] = entry;
      }
      setSettings(map);
      setScenarioMode(sessionMode.scenarios);
      setEmergency(
        overview.demoState === "emergency_stop" && overview.emergency
          ? { active: true, reason: overview.emergency.reason, since: overview.emergency.since }
          : { active: false },
      );
      setLoadError(false);
    } catch (error) {
      if (isAdminSessionExpired(error)) {
        reportUnauthorized();
        return;
      }
      setLoadError(true);
    }
  }, [reportUnauthorized]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className={styles.page}>
      <h1>{t("admin.ops.heading")}</h1>
      <div aria-live="polite">{loadError ? <Notice status="err">{t("admin.ops.loadError")}</Notice> : null}</div>

      {settings && scenarioMode ? (
        <>
          <MaintenanceSection settings={settings} onSaved={() => void load()} onUnauthorized={reportUnauthorized} />
          <ScenariosSection settings={settings} scenarioMode={scenarioMode} onSaved={() => void load()} onUnauthorized={reportUnauthorized} />
          <SettingsSection settings={settings} onSaved={() => void load()} onUnauthorized={reportUnauthorized} />
          <QualityAnalysisSection settings={settings} onSaved={() => void load()} onUnauthorized={reportUnauthorized} />
        </>
      ) : null}

      {emergency ? <EmergencySection emergency={emergency} onUpdated={() => void load()} onUnauthorized={reportUnauthorized} /> : null}
    </div>
  );
}
