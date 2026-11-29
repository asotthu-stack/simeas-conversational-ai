import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { isReasonValid, ReasonField } from "../../../src/admin/components/ReasonField";

function Harness({ initialShowError = false }: { initialShowError?: boolean }) {
  const [value, setValue] = useState("");
  const [showError, setShowError] = useState(initialShowError);
  return (
    <div>
      <ReasonField id="test-reason" value={value} onChange={setValue} showError={showError} />
      <button type="button" onClick={() => setShowError(true)}>
        touch
      </button>
    </div>
  );
}

describe("isReasonValid", () => {
  it("requires at least 5 non-whitespace-trimmed characters (Vertrag §3.2 etc.)", () => {
    expect(isReasonValid("1234")).toBe(false);
    expect(isReasonValid("12345")).toBe(true);
    expect(isReasonValid("    12345    ")).toBe(true);
    expect(isReasonValid("  1234  ")).toBe(false);
  });
});

describe("ReasonField", () => {
  it("shows no error message before the field is touched, even when empty", () => {
    render(<Harness />);
    expect(screen.queryByText("Begründung muss mindestens 5 Zeichen haben.")).not.toBeInTheDocument();
  });

  it("shows the error once touched with a too-short value, and clears it once valid", () => {
    render(<Harness />);

    fireEvent.click(screen.getByText("touch"));
    expect(screen.getByText("Begründung muss mindestens 5 Zeichen haben.")).toBeInTheDocument();

    const textarea = screen.getByLabelText("Begründung");
    fireEvent.change(textarea, { target: { value: "genug Zeichen" } });
    expect(screen.queryByText("Begründung muss mindestens 5 Zeichen haben.")).not.toBeInTheDocument();
  });

  it("marks the field aria-invalid when the error is shown, for screen readers", () => {
    render(<Harness />);
    fireEvent.click(screen.getByText("touch"));
    expect(screen.getByLabelText("Begründung")).toHaveAttribute("aria-invalid", "true");
  });
});
