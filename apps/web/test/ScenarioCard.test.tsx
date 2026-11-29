import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ScenarioCard } from "../src/components/ScenarioCard";

function TwoCardGroup() {
  const [selected, setSelected] = useState<"a" | "b">("a");

  return (
    <div role="radiogroup" aria-label="Test-Szenarien">
      <ScenarioCard
        selectable
        selected={selected === "a"}
        onSelect={() => setSelected("a")}
        icon={<span />}
        title="Szenario A"
        task="Aufgabe A"
        result="Ergebnis A"
      />
      <ScenarioCard
        selectable
        selected={selected === "b"}
        onSelect={() => setSelected("b")}
        icon={<span />}
        title="Szenario B"
        task="Aufgabe B"
        result="Ergebnis B"
      />
    </div>
  );
}

describe("ScenarioCard", () => {
  it("ist per Klick auswählbar und spiegelt aria-checked/tabIndex", () => {
    render(<TwoCardGroup />);

    const cardA = screen.getByRole("radio", { name: /szenario a/i });
    const cardB = screen.getByRole("radio", { name: /szenario b/i });

    expect(cardA).toHaveAttribute("aria-checked", "true");
    expect(cardA).toHaveAttribute("tabindex", "0");
    expect(cardB).toHaveAttribute("aria-checked", "false");
    expect(cardB).toHaveAttribute("tabindex", "-1");

    fireEvent.click(cardB);

    expect(cardB).toHaveAttribute("aria-checked", "true");
    expect(cardB).toHaveAttribute("tabindex", "0");
  });

  it("ist per Enter-Taste auswählbar", () => {
    render(<TwoCardGroup />);

    const cardB = screen.getByRole("radio", { name: /szenario b/i });
    fireEvent.keyDown(cardB, { key: "Enter" });

    expect(cardB).toHaveAttribute("aria-checked", "true");
  });

  it("ist per Leertaste auswählbar", () => {
    render(<TwoCardGroup />);

    const cardB = screen.getByRole("radio", { name: /szenario b/i });
    fireEvent.keyDown(cardB, { key: " " });

    expect(cardB).toHaveAttribute("aria-checked", "true");
  });
});
