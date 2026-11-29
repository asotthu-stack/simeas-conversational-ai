import type { ServiceCaseKind, ServiceCaseStatus, ServiceCaseView, ServiceKind, ServiceOrderStatus, ServiceOrderView } from "@simeas/shared";
import { Badge, type BadgeStatus } from "../../../components/Badge";
import { Card } from "../../../components/Card";
import { t, tf, type TranslationKey } from "../../../i18n";
import stepStyles from "../../real/components/StartFlowSteps.module.css";
import { formatSlotDateTime } from "../components/CalendarSlots";
import { useRealScenarioSession } from "../RealScenarioSessionContext";
import { asSupportData, formatEur } from "../support/data";
import styles from "../components/ScenarioFlow.module.css";

const SERVICE_KIND_LABEL_KEYS: Record<ServiceKind, TranslationKey> = {
  office: "realScenario.support.serviceKind.office",
  stairwell: "realScenario.support.serviceKind.stairwell",
  windows: "realScenario.support.serviceKind.windows",
};

const ORDER_STATUS_BADGE: Record<ServiceOrderStatus, BadgeStatus> = {
  open: "neutral",
  appointment_confirmed: "ok",
  manual_review: "warn",
  completed: "neutral",
};

const ORDER_STATUS_LABEL_KEYS: Record<ServiceOrderStatus, TranslationKey> = {
  open: "realScenario.support.orders.status.open",
  appointment_confirmed: "realScenario.support.orders.status.appointmentConfirmed",
  manual_review: "realScenario.support.orders.status.manualReview",
  completed: "realScenario.support.orders.status.completed",
};

const CASE_KIND_LABEL_KEYS: Record<ServiceCaseKind, TranslationKey> = {
  complaint: "realScenario.support.cases.kind.complaint",
  callback: "realScenario.support.cases.kind.callback",
};

const CASE_STATUS_BADGE: Record<ServiceCaseStatus, BadgeStatus> = {
  open: "warn",
  scheduled: "ok",
  manual_review: "warn",
};

const CASE_STATUS_LABEL_KEYS: Record<ServiceCaseStatus, TranslationKey> = {
  open: "realScenario.support.cases.status.open",
  scheduled: "realScenario.support.cases.status.scheduled",
  manual_review: "realScenario.support.cases.status.manualReview",
};

const REASON_LABEL_KEYS: Record<string, TranslationKey> = {
  within_remediation_window: "realScenario.support.reason.withinRemediationWindow",
  order_not_completed: "realScenario.support.reason.orderNotCompleted",
  no_service_record: "realScenario.support.reason.noServiceRecord",
  window_expired: "realScenario.support.reason.windowExpired",
  already_remediated: "realScenario.support.reason.alreadyRemediated",
  callback_requested: "realScenario.support.reason.callbackRequested",
};

function reasonLabel(reason: string): string {
  const key = REASON_LABEL_KEYS[reason];
  return key ? t(key) : reason;
}

/** Kundenkarte (Auftrag E8-04 §2, Briefing §1.8: "aufklappbar: Rolle, Objekt, Kennungen") - ergänzt die generische `RoleCard` um den fachlichen Objektbezug und die Kennungen aus dem Service-Sitzungsstand. */
function CustomerCard() {
  const { state } = useRealScenarioSession();
  const data = asSupportData(state.scenarioData);
  const role = data.service?.role;
  if (!role) {
    return (
      <Card as="section" className={stepStyles.step}>
        <p className={stepStyles.statusText}>{t("realScenario.support.customerCard.empty")}</p>
      </Card>
    );
  }
  const ids = [role.id, ...(data.service?.orders.map((order) => order.orderRef) ?? []), ...(data.service?.cases.map((serviceCase) => serviceCase.caseId) ?? [])];

  return (
    <Card as="section" className={stepStyles.step}>
      <details className={styles.roleCard} open>
        <summary>{tf("realScenario.support.customerCard.summary", { name: role.displayName })}</summary>
        <div className={styles.roleCardBody}>
          <p>{tf("realScenario.support.customerCard.object", { object: role.objectLabel })}</p>
          <p>{tf("realScenario.support.customerCard.ids", { ids: ids.join(", ") })}</p>
          <p>{role.summary}</p>
        </div>
      </details>
    </Card>
  );
}

function OrderItem({ order }: { order: ServiceOrderView }) {
  return (
    <li className={styles.resultItem}>
      <span>{t(SERVICE_KIND_LABEL_KEYS[order.serviceKind])}</span>
      <span className={styles.resultItemDetail}>
        <Badge status={ORDER_STATUS_BADGE[order.status]}>{t(ORDER_STATUS_LABEL_KEYS[order.status])}</Badge> · {formatEur(order.priceEur)}
      </span>
      <span className={styles.resultItemDetail}>{order.appointment ? formatSlotDateTime(order.appointment.start) : t("realScenario.support.orders.noAppointment")}</span>
    </li>
  );
}

function OrdersSection() {
  const { state } = useRealScenarioSession();
  const data = asSupportData(state.scenarioData);
  const orders = data.service?.orders ?? [];
  return (
    <Card as="section" className={stepStyles.step}>
      <h2>{t("realScenario.support.orders.heading")}</h2>
      {orders.length === 0 ? (
        <p className={styles.resultEmpty}>{t("realScenario.support.orders.empty")}</p>
      ) : (
        <ul className={styles.resultList}>
          {orders.map((order) => (
            <OrderItem key={order.orderRef} order={order} />
          ))}
        </ul>
      )}
    </Card>
  );
}

function CaseItem({ serviceCase }: { serviceCase: ServiceCaseView }) {
  return (
    <li className={styles.resultItem}>
      <span>
        {t(CASE_KIND_LABEL_KEYS[serviceCase.kind])} · {serviceCase.caseId}
      </span>
      <span className={styles.resultItemDetail}>
        <Badge status={CASE_STATUS_BADGE[serviceCase.status]}>{t(CASE_STATUS_LABEL_KEYS[serviceCase.status])}</Badge>
        {serviceCase.priority === "high" ? <Badge status="warn">{t("realScenario.support.cases.priority.high")}</Badge> : null}
      </span>
      <span className={styles.resultItemDetail}>{tf(serviceCase.eligible ? "realScenario.support.cases.eligibleYes" : "realScenario.support.cases.eligibleNo", { reason: reasonLabel(serviceCase.reason) })}</span>
      {/* Briefing §1.8: ein Fall ohne Termin ist erkennbar "offen/weitergegeben", nie "erledigt". */}
      <span className={styles.resultItemDetail}>
        {serviceCase.appointment ? `${t("realScenario.support.cases.freeAppointment")}: ${formatSlotDateTime(serviceCase.appointment.start)}` : t("realScenario.support.cases.noAppointment")}
      </span>
    </li>
  );
}

function CasesSection() {
  const { state } = useRealScenarioSession();
  const data = asSupportData(state.scenarioData);
  const cases = data.service?.cases ?? [];
  return (
    <Card as="section" className={stepStyles.step}>
      <h2>{t("realScenario.support.cases.heading")}</h2>
      {cases.length === 0 ? (
        <p className={styles.resultEmpty}>{t("realScenario.support.cases.empty")}</p>
      ) : (
        <ul className={styles.resultList}>
          {cases.map((serviceCase) => (
            <CaseItem key={serviceCase.caseId} serviceCase={serviceCase} />
          ))}
        </ul>
      )}
    </Card>
  );
}

/** Quellenkarte (Auftrag E8-04 §4): nur nach einem echten `service_search_knowledge`-Aufruf sichtbar. */
function KnowledgeCard() {
  const { state } = useRealScenarioSession();
  const result = asSupportData(state.scenarioData).knowledgeResult;
  if (!result) return null;
  return (
    <Card as="section" className={stepStyles.step}>
      <h2>{t("realScenario.support.knowledge.heading")}</h2>
      <p>{tf("realScenario.support.knowledge.excerpt", { excerpt: result.excerpt, documentId: result.documentId, title: result.title })}</p>
    </Card>
  );
}

/** Ticketkarte (Auftrag E8-04 §4): Kennung, Status, nächster Schritt - nur nach einem echten `service_open_case`-Aufruf sichtbar. */
function CaseTicketCard() {
  const { state } = useRealScenarioSession();
  const lastCase = asSupportData(state.scenarioData).lastCase;
  if (!lastCase || !lastCase.caseId) return null;
  return (
    <Card as="section" className={stepStyles.step}>
      <h2>{t("realScenario.support.ticket.heading")}</h2>
      <p>{tf("realScenario.support.ticket.id", { caseId: lastCase.caseId })}</p>
      <p>{t(lastCase.eligible ? "realScenario.support.ticket.nextStepEligible" : "realScenario.support.ticket.nextStepManual")}</p>
    </Card>
  );
}

/** "Vorgänge" (Auftrag E8-04 §2, Briefing §1.8: erster Fachreiter). */
export function SupportCasesView() {
  return (
    <>
      <CustomerCard />
      <OrdersSection />
      <CasesSection />
      <KnowledgeCard />
      <CaseTicketCard />
    </>
  );
}
