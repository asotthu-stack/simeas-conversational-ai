import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { DemoShell } from "../../src/demo/DemoShell";

function renderShop() {
  return render(
    <MemoryRouter initialEntries={["/demo/shop"]}>
      <DemoShell scenario="shop" hasContent />
    </MemoryRouter>,
  );
}

describe("DemoShell – Ansichtswechsel", () => {
  it("behält den Warenkorb bei einem Tab-Wechsel per Tastatur (Pfeiltasten)", () => {
    renderShop();

    const addButtons = screen.getAllByRole("button", { name: "In den Warenkorb" });
    fireEvent.click(addButtons[0]);

    const tablist = screen.getByRole("tablist", { name: "Ansicht wählen" });
    const shopTab = within(tablist).getByRole("tab", { name: /Shop/ });
    shopTab.focus();
    fireEvent.keyDown(tablist, { key: "ArrowRight" });

    const cartTab = within(tablist).getByRole("tab", { name: /Warenkorb/ });
    expect(cartTab).toHaveAttribute("aria-selected", "true");

    expect(screen.getByText("Gesamtsumme")).toBeInTheDocument();
    expect(screen.queryByText("Der Warenkorb ist leer. Fügen Sie im Shop ein Produkt hinzu.")).not.toBeInTheDocument();

    fireEvent.keyDown(tablist, { key: "ArrowLeft" });
    const shopTabAgain = within(tablist).getByRole("tab", { name: /Shop/ });
    expect(shopTabAgain).toHaveAttribute("aria-selected", "true");
    expect(screen.getAllByRole("button", { name: "In den Warenkorb" }).length).toBeGreaterThan(0);
  });
});
