import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SupportAppointmentsView } from "../../../../src/demo/real-scenario/views/SupportAppointmentsView";
import { EMPTY_SUPPORT_DATA, type SupportScenarioData } from "../../../../src/demo/real-scenario/support/types";
import { RealScenarioSessionContextForTest } from "../components/testHarness";

function renderView(scenarioData: SupportScenarioData) {
  render(
    <RealScenarioSessionContextForTest overrides={{ scenarioData }}>
      <SupportAppointmentsView />
    </RealScenarioSessionContextForTest>,
  );
}

describe("SupportAppointmentsView (Auftrag E8-04 §3)", () => {
  it("shows offered slots from service_find_slots as an offer, not as a booking", () => {
    renderView({
      ...EMPTY_SUPPORT_DATA,
      offeredSlots: {
        slots: [{ slotId: "team-a:3:840", date: "2026-09-30", weekdayLabel: "Mittwoch", startTime: "14:00", endTime: "15:30", team: "Team A" }],
        priceEur: 89,
        durationMinutes: 90,
        message: "1 Termin gefunden",
      },
    });
    expect(screen.getByText("Angebotene Termine")).toBeInTheDocument();
    expect(screen.getByText(/Mittwoch, 30\.09\.2026, 14:00–15:30 Uhr \(Team A\)/)).toBeInTheDocument();
    expect(screen.getByText("Noch kein Termin gebucht.")).toBeInTheDocument();
  });

  it("shows booked appointments from orders/cases as a booking", () => {
    renderView({
      ...EMPTY_SUPPORT_DATA,
      service: {
        role: null,
        orders: [
          {
            orderRef: "SV-O101",
            serviceKind: "office",
            objectLabel: "…",
            status: "appointment_confirmed",
            priceEur: 89,
            durationMinutes: 90,
            version: 1,
            appointment: { id: "a1", start: "2026-09-29T07:00:00.000Z", end: "2026-09-29T08:30:00.000Z", weekdayLabel: "Dienstag", status: "confirmed", version: 1 },
          },
        ],
        cases: [],
        outbox: [],
      },
    });
    expect(screen.getByText("Gebuchte Termine")).toBeInTheDocument();
    expect(screen.getByText("Di., 29.09., 09:00 Uhr")).toBeInTheDocument();
    expect(screen.getByText("bestätigt")).toBeInTheDocument();
  });

  it("shows a Vorher/Nachher comparison only for a reschedule with a known previous appointment", () => {
    renderView({
      ...EMPTY_SUPPORT_DATA,
      lastCommit: {
        ok: true,
        message: "Umbuchung bestätigt.",
        before: { id: "old", start: "2026-09-29T07:00:00.000Z", end: "2026-09-29T08:30:00.000Z", weekdayLabel: "Dienstag", status: "confirmed", version: 1 },
        after: { id: "new", start: "2026-09-30T12:00:00.000Z", end: "2026-09-30T13:30:00.000Z", weekdayLabel: "Mittwoch", status: "rescheduled", version: 2 },
      },
    });
    expect(screen.getByText(/Vorher:/)).toBeInTheDocument();
    expect(screen.getByText(/Nachher:/)).toBeInTheDocument();
    expect(screen.getByText("Termin gesichert")).toBeInTheDocument();
  });

  it("a rejected commit (slot_taken) shows as not-secured, never as a success, and without a Vorher/Nachher comparison", () => {
    renderView({ ...EMPTY_SUPPORT_DATA, lastCommit: { ok: false, message: "Termin bereits belegt.", before: null, after: null } });
    expect(screen.getByText("Termin nicht gesichert")).toBeInTheDocument();
    expect(screen.queryByText("Termin gesichert")).not.toBeInTheDocument();
    expect(screen.queryByText(/Vorher:/)).not.toBeInTheDocument();
  });

  it("shows a free-of-charge remediation appointment as such, not with a price", () => {
    renderView({
      ...EMPTY_SUPPORT_DATA,
      lastCommit: {
        ok: true,
        message: "Kostenloser Nachbesserungstermin bestätigt.",
        before: null,
        after: { id: "a2", start: "2026-09-26T09:00:00.000Z", end: "2026-09-26T10:00:00.000Z", weekdayLabel: "Samstag", status: "confirmed", version: 1 },
        freeOfCharge: true,
      },
    });
    expect(screen.getByText("Kostenlose Nachbesserung")).toBeInTheDocument();
  });
});
