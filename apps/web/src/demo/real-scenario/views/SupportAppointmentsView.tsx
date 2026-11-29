import type { AppointmentStatus } from "@simeas/shared";
import { Card } from "../../../components/Card";
import { t, tf } from "../../../i18n";
import stepStyles from "../../real/components/StartFlowSteps.module.css";
import { CalendarSlots, formatSlotDateTime, type CalendarBookedAppointment, type CalendarOfferedSlot } from "../components/CalendarSlots";
import { useRealScenarioSession } from "../RealScenarioSessionContext";
import { asSupportData, formatEur, formatOfferedSlotLabel } from "../support/data";
import styles from "../components/ScenarioFlow.module.css";

/** Ergebniskarte der letzten Buchung/Umbuchung (Auftrag E8-04 §4: "Commit -> ... Ergebnisübersicht 'gesichert'") - nur nach einem echten `service_commit_appointment`-Aufruf sichtbar. */
function CommitResultCard() {
  const { state } = useRealScenarioSession();
  const commit = asSupportData(state.scenarioData).lastCommit;
  if (!commit) return null;
  return (
    <Card as="section" className={stepStyles.step}>
      <h2>{t(commit.ok ? "realScenario.support.commit.heading" : "realScenario.support.commit.failedHeading")}</h2>
      <p>{commit.message}</p>
      {commit.ok ? <p>{commit.freeOfCharge ? t("realScenario.support.commit.free") : commit.priceEur !== undefined ? tf("realScenario.support.commit.price", { price: formatEur(commit.priceEur) }) : null}</p> : null}
    </Card>
  );
}

/** "Termine" (Auftrag E8-04 §3, Briefing §1.8: zweiter Fachreiter). */
export function SupportAppointmentsView() {
  const { state } = useRealScenarioSession();
  const data = asSupportData(state.scenarioData);

  const offered: CalendarOfferedSlot[] = (data.offeredSlots?.slots ?? []).map((slot) => ({ key: slot.slotId, label: formatOfferedSlotLabel(slot) }));

  const booked: CalendarBookedAppointment[] = [
    ...(data.service?.orders ?? []).filter((order) => order.appointment).map((order) => ({ id: order.appointment!.id, label: formatSlotDateTime(order.appointment!.start), status: order.appointment!.status as AppointmentStatus })),
    ...(data.service?.cases ?? []).filter((serviceCase) => serviceCase.appointment).map((serviceCase) => ({ id: serviceCase.appointment!.id, label: formatSlotDateTime(serviceCase.appointment!.start), status: serviceCase.appointment!.status as AppointmentStatus })),
  ];

  const change = data.lastCommit?.ok && data.lastCommit.before ? { beforeLabel: formatSlotDateTime(data.lastCommit.before.start), afterLabel: formatSlotDateTime(data.lastCommit.after!.start) } : null;

  return (
    <>
      <Card as="section" className={stepStyles.step}>
        <h2>{t("realScenario.tabs.support.appointments")}</h2>
        {data.offeredSlots && data.offeredSlots.slots.length > 0 ? <p className={styles.resultItemDetail}>{data.offeredSlots.message}</p> : null}
        <CalendarSlots offered={offered} booked={booked} change={change} />
      </Card>
      <CommitResultCard />
    </>
  );
}
