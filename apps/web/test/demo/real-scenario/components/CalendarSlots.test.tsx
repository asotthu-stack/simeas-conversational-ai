import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CalendarSlots, formatSlotDateTime, type CalendarBookedAppointment, type CalendarOfferedSlot } from "../../../../src/demo/real-scenario/components/CalendarSlots";

const OFFERED: CalendarOfferedSlot[] = [
  { key: "team-a-2026-09-28T07:00:00.000Z", label: "Mo., 28.09., 09:00 Uhr" },
  { key: "team-a-2026-09-29T08:00:00.000Z", label: "Di., 29.09., 10:00 Uhr" },
];

const BOOKED: CalendarBookedAppointment[] = [{ id: "appt-1", label: "Fr., 25.09., 10:00 Uhr", status: "confirmed" }];

describe("CalendarSlots (Auftrag E8-02 §5, an echte Daten angebunden E8-04 §3)", () => {
  it("formats an ISO instant with weekday and time in Europe/Budapest", () => {
    // 2026-09-28T07:00:00.000Z ist während der MESZ (UTC+2) -> 09:00 Ortszeit, Montag.
    expect(formatSlotDateTime("2026-09-28T07:00:00.000Z")).toBe("Mo., 28.09., 09:00 Uhr");
  });

  it("shows offered and booked slots as sprachlich getrennte Bereiche", () => {
    render(<CalendarSlots offered={OFFERED} booked={BOOKED} />);

    expect(screen.getByText("Angebotene Termine")).toBeInTheDocument();
    expect(screen.getByText("Gebuchte Termine")).toBeInTheDocument();
    expect(screen.getByText("bestätigt")).toBeInTheDocument();
    expect(screen.getByText(OFFERED[0].label)).toBeInTheDocument();
    expect(screen.getByText(BOOKED[0].label)).toBeInTheDocument();
  });

  it("shows empty-state text when there is nothing to offer or book yet", () => {
    render(<CalendarSlots offered={[]} booked={[]} />);
    expect(screen.getByText("Keine angebotenen Termine.")).toBeInTheDocument();
    expect(screen.getByText("Noch kein Termin gebucht.")).toBeInTheDocument();
  });

  it("offered and booked entries are individually keyboard-reachable (read-only, no click-to-book)", () => {
    render(<CalendarSlots offered={OFFERED} booked={BOOKED} />);
    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();

    const offeredEntry = screen.getByText(OFFERED[0].label);
    expect(offeredEntry).toHaveAttribute("tabIndex", "0");
    const bookedEntry = screen.getByText(BOOKED[0].label).closest("li");
    expect(bookedEntry).toHaveAttribute("tabIndex", "0");
  });

  it("shows a Vorher/Nachher comparison when a reschedule change is given", () => {
    render(<CalendarSlots offered={[]} change={{ beforeLabel: "Fr., 25.09., 08:00 Uhr", afterLabel: "Mi., 30.09., 13:00 Uhr" }} />);

    expect(screen.getByText(/Vorher:/)).toBeInTheDocument();
    expect(screen.getByText(/Nachher:/)).toBeInTheDocument();
  });
});
