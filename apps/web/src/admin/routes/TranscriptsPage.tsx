import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import type { ScenarioId } from "@simeas/shared";
import { Button } from "../../components/Button";
import { t, tf, type TranslationKey } from "../../i18n";
import { searchAdminTranscripts } from "../api";
import { Notice } from "../components/Notice";
import { formatDateTime } from "../formatDateTime";
import { useAdminSession } from "../session/AdminSessionContext";
import { isAdminSessionExpired, type AdminTranscriptSearchItem } from "../types";
import styles from "./TranscriptsPage.module.css";

const SCENARIOS: LabelledScenarioId[] = ["shop", "support", "hotel", "techsupport", "emotive"];
// `emotive` (Patientenservice, Auftrag E15-04b §5): deutsche Bezeichnung statt roher Kennung.
type LabelledScenarioId = ScenarioId;
const SCENARIO_LABEL_KEY: Record<LabelledScenarioId, TranslationKey> = {
  shop: "scenario.shop.title",
  support: "scenario.support.title",
  hotel: "scenario.hotel.title",
  techsupport: "scenario.techsupport.title",
  emotive: "scenario.emotive.title",
};

/**
 * Suche über Gespräche (Auftrag E7-04 §2): Volltextsuche über eingewilligte, nicht abgelaufene
 * Transkripte. Ausschnitte (`snippet`) sind wie das Transkript selbst NICHT vertrauenswürdige
 * Besucherdaten (CLAUDE.md Regel 6) - reines Textrendering, kein HTML-Interpretieren.
 */
export function TranscriptsPage() {
  const { reportUnauthorized } = useAdminSession();
  const [q, setQ] = useState("");
  const [scenario, setScenario] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [onlyWithFindings, setOnlyWithFindings] = useState(false);
  const [items, setItems] = useState<AdminTranscriptSearchItem[] | null>(null);
  const [error, setError] = useState<"none" | "too_short" | "other">("none");

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (q.trim().length < 2) {
      setError("too_short");
      return;
    }
    try {
      const result = await searchAdminTranscripts({
        q: q.trim(),
        scenario: scenario || undefined,
        from: from ? new Date(from).toISOString() : undefined,
        to: to ? new Date(to).toISOString() : undefined,
        onlyWithFindings: onlyWithFindings || undefined,
      });
      setItems(result.items);
      setError("none");
    } catch (err) {
      if (isAdminSessionExpired(err)) {
        reportUnauthorized();
        return;
      }
      setError("other");
    }
  }

  return (
    <div className={styles.page}>
      <h1>{t("admin.transcripts.heading")}</h1>
      <p>{t("admin.transcripts.intro")}</p>
      <div aria-live="polite">
        {error === "too_short" ? <Notice status="err">{t("admin.transcripts.error.tooShort")}</Notice> : null}
        {error === "other" ? <Notice status="err">{t("admin.transcripts.error.other")}</Notice> : null}
      </div>

      <form className={styles.filters} onSubmit={handleSubmit}>
        <div className={styles.field}>
          <label htmlFor="transcripts-q">{t("admin.transcripts.filter.qLabel")}</label>
          <input id="transcripts-q" type="text" value={q} onChange={(event) => setQ(event.target.value)} />
        </div>
        <div className={styles.field}>
          <label htmlFor="transcripts-scenario">{t("admin.transcripts.filter.scenarioLabel")}</label>
          <select id="transcripts-scenario" value={scenario} onChange={(event) => setScenario(event.target.value)}>
            <option value="">{t("admin.transcripts.filter.allScenarios")}</option>
            {SCENARIOS.map((value) => (
              <option key={value} value={value}>
                {t(SCENARIO_LABEL_KEY[value])}
              </option>
            ))}
          </select>
        </div>
        <div className={styles.field}>
          <label htmlFor="transcripts-from">{t("admin.transcripts.filter.fromLabel")}</label>
          <input id="transcripts-from" type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
        </div>
        <div className={styles.field}>
          <label htmlFor="transcripts-to">{t("admin.transcripts.filter.toLabel")}</label>
          <input id="transcripts-to" type="date" value={to} onChange={(event) => setTo(event.target.value)} />
        </div>
        <label className={styles.checkboxRow}>
          <input type="checkbox" checked={onlyWithFindings} onChange={(event) => setOnlyWithFindings(event.target.checked)} />
          {t("admin.transcripts.filter.onlyWithFindings")}
        </label>
        <Button type="submit">{t("admin.transcripts.searchButton")}</Button>
      </form>

      {items ? (
        items.length === 0 ? (
          <p>{t("admin.transcripts.empty")}</p>
        ) : (
          <div className={styles.results}>
            {items.map((item) => (
              <article key={item.sessionId} className={styles.result}>
                <p>
                  <Link to={`/admin/sitzungen/${item.sessionId}`}>
                    {SCENARIO_LABEL_KEY[item.scenario as LabelledScenarioId] ? t(SCENARIO_LABEL_KEY[item.scenario as LabelledScenarioId]) : item.scenario}
                  </Link>{" "}
                  · {formatDateTime(item.createdAt)}
                  {item.findingsCount > 0 ? ` · ${tf("admin.transcripts.findingsCount", { count: item.findingsCount })}` : ""}
                </p>
                <p className={styles.snippet}>{item.snippet}</p>
              </article>
            ))}
          </div>
        )
      ) : null}
    </div>
  );
}
