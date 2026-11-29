import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Logo } from "../src/components/Logo";

describe("Logo", () => {
  it("rendert ein img mit alt=\"SIMEAS\" und einer WebP-Quelle", () => {
    render(<Logo />);

    const image = screen.getByAltText("SIMEAS");
    expect(image.tagName).toBe("IMG");

    const source = image.closest("picture")?.querySelector("source[type=\"image/webp\"]");
    expect(source).not.toBeNull();
    expect(source?.getAttribute("srcset")).toContain(".webp");
  });
});
