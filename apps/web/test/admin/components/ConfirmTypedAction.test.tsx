import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ConfirmTypedAction } from "../../../src/admin/components/ConfirmTypedAction";

function setup(onConfirm = vi.fn()) {
  render(
    <ConfirmTypedAction confirmWord="STOPP" switchLabel="Ich verstehe die Folgen" inputLabel="Zur Bestätigung „STOPP“ eingeben" actionLabel="Notstopp jetzt auslösen" onConfirm={onConfirm} />,
  );
  return { onConfirm };
}

/** Konzept §19.1: kritische Aktionen gegen versehentliches Tippen geschützt. */
describe("ConfirmTypedAction", () => {
  it("keeps the action button disabled until both the switch is checked and the word is typed correctly", () => {
    setup();
    const button = screen.getByRole("button", { name: "Notstopp jetzt auslösen" });
    expect(button).toBeDisabled();

    fireEvent.click(screen.getByRole("checkbox", { name: "Ich verstehe die Folgen" }));
    expect(button).toBeDisabled();

    fireEvent.change(screen.getByLabelText("Zur Bestätigung „STOPP“ eingeben"), { target: { value: "STOPP" } });
    expect(button).toBeEnabled();
  });

  it("the confirm input is disabled until the switch is checked", () => {
    setup();
    expect(screen.getByLabelText("Zur Bestätigung „STOPP“ eingeben")).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: "Ich verstehe die Folgen" }));
    expect(screen.getByLabelText("Zur Bestätigung „STOPP“ eingeben")).toBeEnabled();
  });

  it("accepts the typed word case-insensitively but rejects a wrong word", () => {
    setup();
    fireEvent.click(screen.getByRole("checkbox", { name: "Ich verstehe die Folgen" }));
    const input = screen.getByLabelText("Zur Bestätigung „STOPP“ eingeben");
    const button = screen.getByRole("button", { name: "Notstopp jetzt auslösen" });

    fireEvent.change(input, { target: { value: "stopp" } });
    expect(button).toBeEnabled();

    fireEvent.change(input, { target: { value: "STOP" } });
    expect(button).toBeDisabled();
  });

  it("calls onConfirm only once both conditions are met and the button is clicked", () => {
    const { onConfirm } = setup();
    fireEvent.click(screen.getByRole("checkbox", { name: "Ich verstehe die Folgen" }));
    fireEvent.change(screen.getByLabelText("Zur Bestätigung „STOPP“ eingeben"), { target: { value: "STOPP" } });
    fireEvent.click(screen.getByRole("button", { name: "Notstopp jetzt auslösen" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});
