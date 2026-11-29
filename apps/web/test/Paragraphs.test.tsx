import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Paragraphs } from "../src/components/Paragraphs";

describe("Paragraphs", () => {
  it("rendert einen Text mit Leerzeile als mehrere <p>-Elemente", () => {
    const { container } = render(<Paragraphs text={"Erster Absatz.\n\nZweiter Absatz."} />);

    const paragraphs = container.querySelectorAll("p");
    expect(paragraphs).toHaveLength(2);
    expect(paragraphs[0].textContent).toBe("Erster Absatz.");
    expect(paragraphs[1].textContent).toBe("Zweiter Absatz.");
  });

  it("rendert einen einzeiligen Text als genau ein <p>", () => {
    const { container } = render(<Paragraphs text="Nur ein Absatz." />);

    expect(container.querySelectorAll("p")).toHaveLength(1);
  });
});
