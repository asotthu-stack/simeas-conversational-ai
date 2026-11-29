import type { TechActionView, TechDiagnosisState, TechDiagnosticView, TechTicketView } from "@simeas/shared";
import { Badge } from "../../../components/Badge";
import { Card } from "../../../components/Card";
import { t, tf } from "../../../i18n";
import stepStyles from "../../real/components/StartFlowSteps.module.css";
import { CalendarSlots, formatSlotDateTime, type CalendarBookedAppointment, type CalendarOfferedSlot } from "../components/CalendarSlots";
import { OutboxCard } from "../components/OutboxCard";
import { useRealScenarioSession } from "../RealScenarioSessionContext";
import {
  allDiagnostics,
  asTechData,
  diagnosticCodeLabel,
  formatOfferedCallbackSlotLabel,
  TECH_ACTION_STATUS_LABEL_KEYS,
  TECH_DIAGNOSIS_STATE_LABEL_KEYS,
  TECH_TEST_TYPE_LABEL_KEYS,
  TECH_TICKET_STATUS_LABEL_KEYS,
  techOutboxMapper,
} from "../techsupport/data";
import styles from "../components/ScenarioFlow.module.css";

const MAIN_CHAIN: TechDiagnosisState[] = ["unexamined", "diagnosed", "action_pending", "verified"];

/** Zustandskette (Auftrag E8-06 §3, Briefing §2.8): `escalated` ist ein Abzweig, kein fünfter Schritt nach `verified`. */
function DiagnosisChain({ current }: { current: TechDiagnosisState }) {
  return (
    <div>
      <ol className={styles.diagnosisChain}>
        {MAIN_CHAIN.map((step) => (
          <li key={step} className={styles.diagnosisChainStep} aria-current={current === step ? "step" : undefined}>
            {t(TECH_DIAGNOSIS_STATE_LABEL_KEYS[step])}
            {current === step ? <Badge status="ok">{t("realScenario.techsupport.diagnosisState.currentBadge")}</Badge> : null}
          </li>
        ))}
      </ol>
      <p className={styles.diagnosisChainBranch}>
        <span aria-hidden="true">↳</span>
        {t(TECH_DIAGNOSIS_STATE_LABEL_KEYS.escalated)}
        {current === "escalated" ? <Badge status="warn">{t("realScenario.techsupport.diagnosisState.currentBadge")}</Badge> : null}
      </p>
    </div>
  );
}

function formatDiagnosticValueEntry([key, value]: [string, string | number]): string {
  return key === "mbit_s" ? `${value} Mbit/s` : `${key}: ${value}`;
}

function FindingItem({ diagnostic }: { diagnostic: TechDiagnosticView }) {
  return (
    <li className={styles.resultItem}>
      <span>{tf("realScenario.techsupport.diagnostics.item.heading", { time: formatSlotDateTime(diagnostic.createdAt), device: diagnostic.deviceId })}</span>
      <span className={styles.resultItemDetail}>
        {t(TECH_TEST_TYPE_LABEL_KEYS[diagnostic.testType])} · {diagnosticCodeLabel(diagnostic.code)}
      </span>
      <span className={styles.resultItemDetail}>
        {Object.entries(diagnostic.values).map(formatDiagnosticValueEntry).join(" · ")} <Badge status="neutral">{t("realScenario.techsupport.simulationBadge")}</Badge>
      </span>
    </li>
  );
}

function ActionItem({ action }: { action: TechActionView }) {
  return (
    <li className={styles.resultItem}>
      <span>{action.deviceId}</span>
      <span className={styles.resultItemDetail}>
        <Badge status={action.status === "done" ? "ok" : "warn"}>{t(TECH_ACTION_STATUS_LABEL_KEYS[action.status])}</Badge>
      </span>
      {action.status === "in_progress" ? <span className={styles.resultItemDetail}>{t("realScenario.techsupport.action.inProgressHint")}</span> : null}
    </li>
  );
}

/** Ticketkarte (Auftrag E8-06 §3): ein Ticket ohne `callback` zeigt nie "erledigt" - die beiden möglichen Status sind "offen"/"Rückruf vereinbart". */
function TicketCard({ ticket }: { ticket: TechTicketView }) {
  return (
    <Card as="section" className={stepStyles.step}>
      <h3>{tf("realScenario.techsupport.ticket.heading", { ticketId: ticket.ticketId })}</h3>
      <p>{ticket.summary}</p>
      <p className={styles.resultItemDetail}>
        <Badge status={ticket.priority === "high" ? "warn" : "neutral"}>{t(ticket.priority === "high" ? "realScenario.techsupport.ticket.priorityHigh" : "realScenario.techsupport.ticket.priorityNormal")}</Badge>{" "}
        <Badge status={ticket.status === "callback_scheduled" ? "ok" : "warn"}>{t(TECH_TICKET_STATUS_LABEL_KEYS[ticket.status])}</Badge>
      </p>
      {ticket.stepsTaken.length > 0 ? <p className={styles.resultItemDetail}>{tf("realScenario.techsupport.ticket.stepsTaken", { steps: ticket.stepsTaken.join(", ") })}</p> : null}
      <p className={styles.resultItemDetail}>{tf("realScenario.techsupport.ticket.diagnosticIds", { ids: ticket.diagnosticIds.join(", ") })}</p>
      {ticket.callback ? <p>{tf("realScenario.techsupport.ticket.callbackAt", { when: formatSlotDateTime(ticket.callback.start) })}</p> : null}
    </Card>
  );
}

/** Rückrufslots (Auftrag E8-06 §3): reine Anzeige über den bestehenden `CalendarSlots`-Baustein, wie beim Service. */
function CallbackSlotsSection() {
  const { state } = useRealScenarioSession();
  const data = asTechData(state.scenarioData);

  const offered: CalendarOfferedSlot[] = (data.offeredCallbackSlots?.slots ?? []).map((slot) => ({ key: slot.slotId, label: formatOfferedCallbackSlotLabel(slot) }));
  const booked: CalendarBookedAppointment[] = (data.tech?.tickets ?? [])
    .filter((ticket) => ticket.callback)
    .map((ticket) => ({ id: ticket.callback!.id, label: formatSlotDateTime(ticket.callback!.start), status: ticket.callback!.status }));

  return (
    <Card as="section" className={stepStyles.step}>
      <h2>{t("realScenario.techsupport.callback.heading")}</h2>
      {data.offeredCallbackSlots ? <p className={styles.resultItemDetail}>{data.offeredCallbackSlots.message}</p> : null}
      {data.callbackNotFound ? (
        <div>
          <p>{data.callbackNotFound.message}</p>
          {data.callbackNotFound.alternatives.length > 0 ? (
            <ul className={styles.calendarGrid}>
              {data.callbackNotFound.alternatives.map((slot) => (
                <li key={slot.slotId}>
                  <span className={styles.slotButton} tabIndex={0}>
                    {formatOfferedCallbackSlotLabel(slot)}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
      <CalendarSlots offered={offered} booked={booked} />
    </Card>
  );
}

/** "Diagnose" (Auftrag E8-06 §3, zweiter Fachreiter): Zustandskette, Befundliste, Aktionsliste, Quellenkarte, Ticket/Rückruf. */
export function TechDiagnosisView() {
  const { state } = useRealScenarioSession();
  const data = asTechData(state.scenarioData);
  const tech = data.tech;
  const outbox = techOutboxMapper(state);

  if (!tech) {
    return (
      <Card as="section" className={stepStyles.step}>
        <p className={stepStyles.statusText}>{t("realScenario.techsupport.diagnosis.empty")}</p>
      </Card>
    );
  }

  const diagnostics = allDiagnostics(data);

  return (
    <>
      <Card as="section" className={stepStyles.step}>
        <h2>{t("realScenario.tabs.techsupport.diagnostics")}</h2>
        <DiagnosisChain current={tech.diagnosisState} />
      </Card>

      <Card as="section" className={stepStyles.step}>
        <h2>{t("realScenario.techsupport.diagnostics.heading")}</h2>
        {diagnostics.length === 0 ? (
          <p className={styles.resultEmpty}>{t("realScenario.techsupport.diagnostics.empty")}</p>
        ) : (
          <ul className={styles.resultList}>
            {diagnostics.map((diagnostic) => (
              <FindingItem key={diagnostic.diagnosticId} diagnostic={diagnostic} />
            ))}
          </ul>
        )}
      </Card>

      <Card as="section" className={stepStyles.step}>
        <h2>{t("realScenario.techsupport.actions.heading")}</h2>
        {tech.actions.length === 0 ? (
          <p className={styles.resultEmpty}>{t("realScenario.techsupport.actions.empty")}</p>
        ) : (
          <ul className={styles.resultList}>
            {tech.actions.map((action) => (
              <ActionItem key={action.actionId} action={action} />
            ))}
          </ul>
        )}
      </Card>

      {data.knowledgeResult ? (
        <Card as="section" className={stepStyles.step}>
          <h2>{t("realScenario.techsupport.knowledge.heading")}</h2>
          <p>{tf("realScenario.techsupport.knowledge.excerpt", { excerpt: data.knowledgeResult.excerpt, documentId: data.knowledgeResult.documentId, title: data.knowledgeResult.title })}</p>
        </Card>
      ) : null}

      {tech.tickets.length > 0 ? (
        <>
          {tech.tickets.map((ticket) => (
            <TicketCard key={ticket.ticketId} ticket={ticket} />
          ))}
          <CallbackSlotsSection />
        </>
      ) : null}

      {outbox ? <OutboxCard {...outbox} /> : null}
    </>
  );
}
