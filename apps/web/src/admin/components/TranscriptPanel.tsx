import { useCallback, useEffect, useState } from "react";
import { t, tf } from "../../i18n";
import { fetchAdminTranscript } from "../api";
import { useAdminSession } from "../session/AdminSessionContext";
import { formatDateTime } from "../formatDateTime";
import { isAdminSessionExpired, type AdminTranscriptResponse } from "../types";
import { Button } from "../../components/Button";
import { stripAudioTags } from "../../demo/audioTags";
import { ResponsiveTable, type TableColumn } from "./ResponsiveTable";
import { Notice } from "./Notice";
import styles from "./TranscriptPanel.module.css";

interface ParsedTurn {
  index: number;
  role: string;
  message: string;
  timestamp: string | null;
  toolCalls: unknown;
  toolResults: unknown;
  /** Auftrag E8-12 §7 (B-04): mindestens ein Werkzeugergebnis dieses Redebeitrags meldet `is_error`/"abandoned". */
  abandoned: boolean;
}

/**
 * Auftrag E8-12 §7 (B-04, E8-11-Transkriptanalyse.md §3): ein abgebrochenes `end_call` bzw. jedes
 * andere Werkzeugergebnis mit `is_error:true` (z. B. "Tool execution was abandoned due to user
 * input", wenn der Anrufer noch spricht) soll lesbar markiert werden, statt stillschweigend im
 * rohen JSON unterzugehen. Toleranter Blick auf `tool_results` (Array oder Einzelobjekt, wie
 * `parseTurn` unten) - dieselbe "mehrere Formen statt eine annehmen"-Vorsicht wie beim übrigen
 * Transkriptparsing, da das genaue ElevenLabs-Feldschema nicht unabhängig bestätigt ist.
 */
function hasAbandonedToolResult(toolResults: unknown): boolean {
  const items = Array.isArray(toolResults) ? toolResults : toolResults ? [toolResults] : [];
  return items.some((item) => {
    if (!item || typeof item !== "object") return false;
    const record = item as Record<string, unknown>;
    if (record.is_error === true) return true;
    const resultText = typeof record.result === "string" ? record.result : typeof record.error === "string" ? record.error : "";
    return /abandoned/i.test(resultText);
  });
}

/**
 * Besuchertranskripte sind NICHT vertrauenswürdige Daten (CLAUDE.md Regel 6, Konzept §8): das
 * genaue Turn-Feldschema wurde von ElevenLabs nicht unabhängig bestätigt (siehe Bericht E7-03
 * Restpunkt 6) - diese Funktion liest deshalb mehrere übliche Feldnamen tolerant statt eines
 * einzelnen anzunehmen, fällt sonst auf eine rohe JSON-Anzeige zurück, wirft aber nie.
 */
function parseTurn(raw: unknown, index: number): ParsedTurn {
  const record = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const role = typeof record.role === "string" ? record.role : "?";
  const rawMessage = typeof record.message === "string" ? record.message : typeof record.text === "string" ? record.text : JSON.stringify(raw);
  // Auftrag E8-12 §7 (B-06): dieselbe Bereinigung wie in der Demo-Ansicht (E8-06) - Rohdaten
  // bleiben in `content`/`raw` unverändert, nur die Anzeige blendet Audio-Tags aus (seit E15-07c
  // an jeder Stelle der Zeile, Positivliste in `demo/audioTags.ts`).
  const message = stripAudioTags(rawMessage);
  const timestampValue = record.timestamp ?? record.time_in_call_secs ?? record.time ?? null;
  const timestamp = timestampValue === null || timestampValue === undefined ? null : String(timestampValue);
  const toolResults = record.tool_results ?? null;
  return { index, role, message, timestamp, toolCalls: record.tool_calls ?? null, toolResults, abandoned: hasAbandonedToolResult(toolResults) };
}

function speakerLabel(role: string): string {
  if (role === "agent") return t("admin.sessions.detail.transcript.speakerAgent");
  if (role === "user") return t("admin.sessions.detail.transcript.speakerVisitor");
  return role;
}

interface ToolLogRow {
  id: string;
  toolName: string;
  requestJson: unknown;
  responseJson: unknown;
  durationMs: number | null;
  createdAt: string;
}

/** Auftrag E8-10 §5 (Befund A-06): "312 ms", ohne zugeordneten `tool_calls`-Eintrag "–". */
function formatDurationMs(durationMs: number | null): string {
  return durationMs === null ? t("admin.sessions.detail.toolLog.duration.none") : tf("admin.sessions.detail.toolLog.duration.value", { ms: durationMs });
}

/**
 * Transkript- und Werkzeugprotokollansicht (Auftrag E7-04 §1): nur für Sitzungen mit
 * Einwilligung und innerhalb der Frist, sonst ein klarer Hinweis. Sprecherwechsel/Zeitmarken
 * erkennbar, Werkzeugaufrufe an der passenden Stelle (direkt im jeweiligen Redebeitrag)
 * eingebettet, dazu das separate redigierte Werkzeugprotokoll. Rendert Transkriptinhalte
 * AUSSCHLIESSLICH als React-Textknoten/`<pre>` - niemals über `dangerouslySetInnerHTML`, nie
 * mit automatischer Linkerkennung (Konzept §8/CLAUDE.md Regel 6: Besucherinhalte sind nicht
 * vertrauenswürdig und dürfen keine Befehle/Interaktionen auslösen).
 */
export function TranscriptPanel({ sessionId }: { sessionId: string }) {
  const { reportUnauthorized } = useAdminSession();
  const [data, setData] = useState<AdminTranscriptResponse | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [query, setQuery] = useState("");

  const load = useCallback(async () => {
    try {
      const result = await fetchAdminTranscript(sessionId);
      setData(result);
      setLoadError(false);
    } catch (error) {
      if (isAdminSessionExpired(error)) {
        reportUnauthorized();
        return;
      }
      setLoadError(true);
    }
  }, [sessionId, reportUnauthorized]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loadError) {
    return <Notice status="err">{t("admin.sessions.detail.transcript.loadError")}</Notice>;
  }
  if (!data) {
    return null;
  }
  if (data.status === "no_consent") {
    return <Notice status="warn">{t("admin.sessions.detail.transcript.noConsent")}</Notice>;
  }
  if (data.status === "deleted") {
    return <Notice status="warn">{tf("admin.sessions.detail.transcript.deleted", { date: data.deletedAt ? formatDateTime(data.deletedAt) : "?" })}</Notice>;
  }

  const turns = (data.transcript?.content ?? []).map(parseTurn);
  const needle = query.trim().toLowerCase();
  const filtered = needle ? turns.filter((turn) => `${turn.role} ${turn.message}`.toLowerCase().includes(needle)) : turns;

  const toolLogColumns: TableColumn<ToolLogRow>[] = [
    { key: "tool", header: t("admin.sessions.detail.toolLog.column.tool"), render: (row) => row.toolName },
    { key: "request", header: t("admin.sessions.detail.toolLog.column.request"), render: (row) => <pre className={styles.toolDetails}>{JSON.stringify(row.requestJson)}</pre> },
    { key: "response", header: t("admin.sessions.detail.toolLog.column.response"), render: (row) => <pre className={styles.toolDetails}>{JSON.stringify(row.responseJson)}</pre> },
    { key: "duration", header: t("admin.sessions.detail.toolLog.column.duration"), render: (row) => formatDurationMs(row.durationMs) },
    { key: "createdAt", header: t("admin.sessions.detail.toolLog.column.createdAt"), render: (row) => formatDateTime(row.createdAt) },
  ];

  return (
    <>
      <div className={styles.searchRow}>
        <label htmlFor="transcript-search">{t("admin.sessions.detail.transcript.searchLabel")}</label>
        <input id="transcript-search" type="text" value={query} onChange={(event) => setQuery(event.target.value)} />
        {query ? (
          <Button type="button" variant="secondary" size="sm" onClick={() => setQuery("")}>
            {t("admin.sessions.detail.transcript.searchClear")}
          </Button>
        ) : null}
      </div>
      <p className={styles.hint}>{tf("admin.sessions.detail.transcript.matchCount", { count: filtered.length, total: turns.length })}</p>

      {turns.length === 0 ? (
        <p>{t("admin.sessions.detail.transcript.empty")}</p>
      ) : (
        <ol className={styles.turns}>
          {filtered.map((turn) => (
            <li key={turn.index} className={turn.role === "agent" ? styles.turnAgent : styles.turnVisitor}>
              <div className={styles.turnMeta}>
                <span className={styles.turnSpeaker}>{speakerLabel(turn.role)}</span>
                {turn.timestamp ? <span>{turn.timestamp}</span> : null}
              </div>
              <p className={styles.turnMessage}>{turn.message}</p>
              {turn.abandoned ? <p className={styles.abandonedNotice}>{t("admin.sessions.detail.transcript.abandonedNotice")}</p> : null}
              {turn.toolCalls || turn.toolResults ? (
                <details className={styles.toolDetails}>
                  <summary>{t("admin.sessions.detail.transcript.toolCallSummary")}</summary>
                  {turn.toolCalls ? <pre>{JSON.stringify(turn.toolCalls, null, 2)}</pre> : null}
                  {turn.toolResults ? <pre>{JSON.stringify(turn.toolResults, null, 2)}</pre> : null}
                </details>
              ) : null}
            </li>
          ))}
        </ol>
      )}

      <h3>{t("admin.sessions.detail.toolLog.heading")}</h3>
      <ResponsiveTable columns={toolLogColumns} rows={data.toolLogs} rowKey={(row) => row.id} emptyLabel={t("admin.sessions.detail.toolLog.empty")} caption={t("admin.sessions.detail.toolLog.heading")} />
    </>
  );
}
