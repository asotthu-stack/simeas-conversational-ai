import type { WorkflowEventStatus } from "@simeas/shared";
import { Badge, type BadgeStatus } from "../../components/Badge";
import { t, type TranslationKey } from "../../i18n";
import type { DemoWorkflowEvent } from "../mock/types";
import { EXAMPLE_WORKFLOW_STEPS } from "../mock/workflowScript";
import styles from "./WorkflowTimeline.module.css";

const STATUS_BADGE: Record<WorkflowEventStatus, BadgeStatus> = {
  requested: "neutral",
  running: "warn",
  succeeded: "ok",
  failed: "err",
  skipped: "neutral",
};

const STATUS_LABEL_KEYS: Record<WorkflowEventStatus, TranslationKey> = {
  requested: "workflow.status.requested",
  running: "workflow.status.running",
  succeeded: "workflow.status.succeeded",
  failed: "workflow.status.failed",
  skipped: "workflow.status.skipped",
};

const DISPLAY_KEY_LABELS: Record<string, TranslationKey> = {
  artikel: "shop.flow.detail.artikel",
  menge: "shop.flow.detail.menge",
  hinweis: "shop.flow.detail.hinweis",
};

interface WorkflowTimelineProps {
  events: DemoWorkflowEvent[];
  detailLevel: "simple" | "detailed";
  layout?: "vertical" | "horizontal";
  reconciling?: boolean;
}

export function WorkflowTimeline({ events, detailLevel, layout = "vertical", reconciling = false }: WorkflowTimelineProps) {
  if (events.length === 0 && !reconciling) {
    return <p className={styles.empty}>{t("shop.flow.emptyState")}</p>;
  }

  return (
    <ol className={[styles.list, layout === "horizontal" ? styles.horizontal : ""].filter(Boolean).join(" ")}>
      {events.map((event) => (
        <li key={event.eventId} className={styles.item}>
          <div className={styles.itemHeader}>
            <span className={styles.itemLabel}>{t(event.labelKey)}</span>
            <Badge status={STATUS_BADGE[event.status]}>{t(STATUS_LABEL_KEYS[event.status])}</Badge>
          </div>
          {detailLevel === "detailed" ? (
            <details className={styles.details}>
              <summary>{t("shop.flow.detailsSummary")}</summary>
              <dl>
                <div>
                  <dt>{t("shop.flow.detail.attempt")}</dt>
                  <dd>{event.attempt}</dd>
                </div>
                {Object.entries(event.display).map(([key, value]) => (
                  <div key={key}>
                    <dt>{t(DISPLAY_KEY_LABELS[key] ?? "shop.flow.detail.hinweis")}</dt>
                    <dd>{String(value)}</dd>
                  </div>
                ))}
              </dl>
            </details>
          ) : null}
        </li>
      ))}
      {reconciling && events.length < EXAMPLE_WORKFLOW_STEPS.length ? (
        <li className={[styles.item, styles.reconciling].join(" ")}>
          <span className={styles.itemLabel}>{t("shop.flow.reconciling")}</span>
        </li>
      ) : null}
    </ol>
  );
}
