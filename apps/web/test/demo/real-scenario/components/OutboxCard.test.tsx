import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { OutboxCard } from "../../../../src/demo/real-scenario/components/OutboxCard";

describe("OutboxCard (Auftrag E8-02 §4, Briefing §0.3)", () => {
  it("shows subject, an example.com recipient and body, clearly marked as a simulation", () => {
    render(<OutboxCard subject="Terminbestätigung SV-O101" recipient="lea.sommer@example.com" body="Ihr Termin wurde verschoben." />);

    expect(screen.getByText(/Terminbestätigung SV-O101/)).toBeInTheDocument();
    expect(screen.getByText(/lea\.sommer@example\.com/)).toBeInTheDocument();
    expect(screen.getByText("Ihr Termin wurde verschoben.")).toBeInTheDocument();
    expect(screen.getByText("Demo-Bestätigung - nicht versendet")).toBeInTheDocument();
    expect(screen.getByText("Simulation")).toBeInTheDocument();
  });
});
