import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SupportCasesView } from "../../../../src/demo/real-scenario/views/SupportCasesView";
import { EMPTY_SUPPORT_DATA, type SupportScenarioData } from "../../../../src/demo/real-scenario/support/types";
import { RealScenarioSessionContextForTest } from "../components/testHarness";

const LEA_DATA: SupportScenarioData = {
  ...EMPTY_SUPPORT_DATA,
  service: {
    role: { id: "SV-C101", displayName: "Lea Sommer", summary: "Büro „Atelier Morgen“.", objectLabel: "Atelier Morgen" },
    orders: [
      {
        orderRef: "SV-O101",
        serviceKind: "office",
        objectLabel: "Atelier Morgen",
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
};

const JONAS_DATA: SupportScenarioData = {
  ...EMPTY_SUPPORT_DATA,
  service: {
    role: { id: "SV-C102", displayName: "Jonas Feld", summary: "Hausverwaltung „Lindenhöfe“.", objectLabel: "Haus B" },
    orders: [{ orderRef: "SV-O102", serviceKind: "stairwell", objectLabel: "Haus B", status: "completed", priceEur: 49, durationMinutes: 60, version: 1, appointment: null }],
    cases: [
      {
        caseId: "SV-F654321",
        kind: "complaint",
        orderRef: "SV-O102",
        description: "Treppenabsatz ausgelassen.",
        eligible: true,
        reason: "within_remediation_window",
        allowedServiceKind: "stairwell",
        status: "open",
        priority: "normal",
        version: 1,
        appointment: null,
      },
    ],
    outbox: [],
  },
};

function renderView(scenarioData: SupportScenarioData) {
  render(
    <RealScenarioSessionContextForTest overrides={{ scenarioData }}>
      <SupportCasesView />
    </RealScenarioSessionContextForTest>,
  );
}

describe("SupportCasesView (Auftrag E8-04 §2)", () => {
  it("shows an empty-context hint before service_get_context has ever loaded", () => {
    renderView(EMPTY_SUPPORT_DATA);
    expect(screen.getByText("Noch kein Kundenkontext geladen.")).toBeInTheDocument();
  });

  it("shows the customer card (role, object, IDs) and the confirmed order with price and appointment", () => {
    renderView(LEA_DATA);
    expect(screen.getByText("Kundenkontext: Lea Sommer")).toBeInTheDocument();
    expect(screen.getByText("Objekt: Atelier Morgen")).toBeInTheDocument();
    expect(screen.getByText(/Kennungen: SV-C101, SV-O101/)).toBeInTheDocument();
    expect(screen.getByText("Büroreinigung")).toBeInTheDocument();
    expect(screen.getByText("Termin bestätigt")).toBeInTheDocument();
    expect(screen.getByText(/89/)).toBeInTheDocument();
  });

  it("a case without an appointment is shown as open/handed-off, never as done", () => {
    renderView(JONAS_DATA);
    expect(screen.getByText(/Reklamation ·/)).toBeInTheDocument();
    expect(screen.getByText("Noch kein Termin - offen/weitergegeben.")).toBeInTheDocument();
    expect(screen.queryByText("Kostenlose Nachbesserung")).not.toBeInTheDocument();
  });

  it("shows a source card only after a real knowledge-search hit", () => {
    renderView(EMPTY_SUPPORT_DATA);
    expect(screen.queryByText("Quelle gefunden")).not.toBeInTheDocument();

    renderView({ ...EMPTY_SUPPORT_DATA, knowledgeResult: { documentId: "SV-03", version: "1", title: "Umbuchungsregeln", excerpt: "Bis 24 Stunden vor Beginn kostenfrei umbuchbar." } });
    expect(screen.getByText("Quelle gefunden")).toBeInTheDocument();
    expect(screen.getByText(/Umbuchungsregeln/)).toBeInTheDocument();
  });

  it("shows a ticket card with the next step once a case has been opened, distinguishing eligible from manual review", () => {
    renderView({ ...EMPTY_SUPPORT_DATA, lastCase: { ok: true, message: "…", caseId: "SV-F1", eligible: true, reason: "within_remediation_window" } });
    expect(screen.getByText("Kennung: SV-F1")).toBeInTheDocument();
    expect(screen.getByText("Nächster Schritt: Termin auswählen")).toBeInTheDocument();

    renderView({ ...EMPTY_SUPPORT_DATA, lastCase: { ok: true, message: "…", caseId: "SV-F2", eligible: false, reason: "already_remediated" } });
    expect(screen.getByText("Nächster Schritt: manuelle Prüfung durch das Team")).toBeInTheDocument();
  });

  it("shows no ticket card for a rejection without a caseId (e.g. order_required)", () => {
    renderView({ ...EMPTY_SUPPORT_DATA, lastCase: { ok: false, message: "Auftrags-ID erforderlich." } });
    expect(screen.queryByText("Vorgang angelegt")).not.toBeInTheDocument();
  });
});
