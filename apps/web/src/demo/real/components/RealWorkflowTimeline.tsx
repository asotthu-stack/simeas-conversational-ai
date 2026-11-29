import type { WorkflowEvent, WorkflowEventStatus } from "@simeas/shared";
import { Badge, type BadgeStatus } from "../../../components/Badge";
import { t, type TranslationKey } from "../../../i18n";
import styles from "../../components/WorkflowTimeline.module.css";

const STATUS_BADGE: Record<WorkflowEventStatus, BadgeStatus> = {
  requested: "neutral",
  running: "warn",
  succeeded: "ok",
  failed: "err",
  skipped: "neutral",
};

export const STATUS_LABEL_KEYS: Record<WorkflowEventStatus, TranslationKey> = {
  requested: "workflow.status.requested",
  running: "workflow.status.running",
  succeeded: "workflow.status.succeeded",
  failed: "workflow.status.failed",
  skipped: "workflow.status.skipped",
};

/** Schritt-IDs aus E5-01 §3 (Konzept §16.1: „Anfrage geprüft“ → … → „Auftrag abgeschlossen“). */
const STEP_LABEL_KEYS: Record<string, TranslationKey> = {
  request_check: "shop.flow.step.requestChecked",
  customer_lookup: "shop.flow.step.customerFound",
  stock_read: "shop.flow.step.stockRead",
  reserve_release: "shop.flow.step.reserveRelease",
  cart_update: "shop.flow.step.cartUpdated",
  cart_check: "shop.flow.step.cartCheck",
  order_create: "shop.flow.step.orderCreate",
  payment_received: "shop.flow.step.paymentReceived",
  order_check: "shop.flow.step.orderCheck",
  stock_settle: "shop.flow.step.stockSettle",
  order_complete: "shop.flow.step.orderComplete",
  // Auftrag E8-12 §4 (B-01/B-02): Schritt-IDs aus workflows/shop-open-complaint.json/shop-notify-restock.json.
  shop_complaint_create: "shop.flow.step.complaintCreate",
  shop_restock_notify: "shop.flow.step.restockNotify",
};

/** `extra` (Auftrag E8-02 §3, `ScenarioDefinition.stepLabelKeys`): szenariospezifische Schritt-IDs, die über die Shop-Schritte hinausgehen. */
export function stepLabelKey(stepId: string, extra?: Record<string, TranslationKey>): TranslationKey {
  return extra?.[stepId] ?? STEP_LABEL_KEYS[stepId] ?? "shop.flow.step.unknown";
}

interface RealWorkflowTimelineProps {
  events: WorkflowEvent[];
  layout?: "vertical" | "horizontal";
  /** Auftrag E8-02 §3: `RealScenarioFlow` registriert hier die Schritt-Labels künftiger Szenario-Werkzeuge. */
  stepLabelKeys?: Record<string, TranslationKey>;
  /** Text für den Leerzustand - Standard bleibt der bisherige Shop-Wortlaut, `RealScenarioFlow` übergibt einen generischen. */
  emptyKey?: TranslationKey;
}

/**
 * Ablauf-Zeitleiste aus echten `WorkflowEvent`s (Auftrag E4-02 §3). Anders als
 * die Beispielablauf-Zeitleiste der Mock-Demo (fester 5-Schritt-Skript) zeigt
 * "Status wird abgeglichen" bei einer Lücke in `sequence` - also wenn Ereignisse
 * fehlen, die zwischen dem zuletzt bekannten und dem höchsten empfangenen Wert
 * liegen müssten (z. B. während eines SSE-Reconnects).
 */
export function RealWorkflowTimeline({ events, layout = "vertical", stepLabelKeys, emptyKey = "realShop.flow.empty" }: RealWorkflowTimelineProps) {
  if (events.length === 0) {
    return <p className={styles.empty}>{t(emptyKey)}</p>;
  }

  const sorted = [...events].sort((a, b) => a.sequence - b.sequence);
  const maxSequence = sorted[sorted.length - 1].sequence;
  const hasGap = maxSequence > sorted.length;

  return (
    <ol className={[styles.list, layout === "horizontal" ? styles.horizontal : ""].filter(Boolean).join(" ")}>
      {sorted.map((event) => (
        <li key={event.eventId} className={styles.item}>
          <div className={styles.itemHeader}>
            <span className={styles.itemLabel}>{t(stepLabelKey(event.stepId, stepLabelKeys))}</span>
            <Badge status={STATUS_BADGE[event.status]}>{t(STATUS_LABEL_KEYS[event.status])}</Badge>
          </div>
        </li>
      ))}
      {hasGap ? (
        <li className={[styles.item, styles.reconciling].join(" ")}>
          <span className={styles.itemLabel}>{t("shop.flow.reconciling")}</span>
        </li>
      ) : null}
    </ol>
  );
}
