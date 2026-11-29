import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { RealConversationView } from "../../../../src/demo/real/views/RealConversationView";

const transcript = [
  { id: "t1", speaker: "agent" as const, text: "[warm] Gern helfe ich. [calm] Ihre Bestellung [B-1042] ist unterwegs." },
  { id: "t2", speaker: "visitor" as const, text: "[calm] Danke." },
];

vi.mock("../../../../src/demo/real/RealSessionContext", () => ({
  useRealSession: () => ({ state: { transcript, shopState: null, customerSelectFailed: false } }),
}));

describe("RealConversationView (Auftrag E15-07c §1)", () => {
  it("uses the shared audio-tag cleanup on agent lines only", () => {
    render(<RealConversationView />);
    expect(screen.getByText("Gern helfe ich. Ihre Bestellung [B-1042] ist unterwegs.")).toBeInTheDocument();
    // Besucherzeilen bleiben unangetastet.
    expect(screen.getByText("[calm] Danke.")).toBeInTheDocument();
  });
});
