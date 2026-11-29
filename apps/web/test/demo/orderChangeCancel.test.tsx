import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { DemoShell } from "../../src/demo/DemoShell";

function renderShopAtCart() {
  render(
    <MemoryRouter initialEntries={["/demo/shop"]}>
      <DemoShell scenario="shop" hasContent />
    </MemoryRouter>,
  );

  fireEvent.click(screen.getAllByRole("button", { name: "In den Warenkorb" })[0]);
  fireEvent.click(screen.getByRole("tab", { name: /Warenkorb/ }));
  fireEvent.click(screen.getByRole("button", { name: "Bestellung bestätigen" }));
}

describe("CartView – Auftrag ändern/stornieren vor Zahlungsfreigabe (Konzept §15.4)", () => {
  it("macht den Warenkorb nach 'Auftrag ändern' und erneuter Bestätigung wieder bearbeitbar", () => {
    renderShopAtCart();

    expect(screen.getByText(/Auftrag\/Zahlung ausstehend/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Auftrag ändern" }));

    const confirmGroup = screen.getByRole("group", { name: "Auftrag wirklich ändern?" });
    fireEvent.click(within(confirmGroup).getByRole("button", { name: "Ja" }));

    expect(screen.getByRole("button", { name: "Menge erhöhen" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Bestellung bestätigen" })).toBeEnabled();
  });

  it("storniert den Auftrag erst nach erneuter Bestätigung, gibt Reservierungen frei und leert den Warenkorb", () => {
    renderShopAtCart();

    fireEvent.click(screen.getByRole("button", { name: "Stornieren" }));
    const confirmGroup = screen.getByRole("group", { name: "Auftrag wirklich stornieren?" });
    fireEvent.click(within(confirmGroup).getByRole("button", { name: "Nein" }));
    expect(screen.getByText("Gesamtsumme")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Stornieren" }));
    fireEvent.click(within(screen.getByRole("group", { name: "Auftrag wirklich stornieren?" })).getByRole("button", { name: "Ja" }));

    expect(screen.getByText("Der Warenkorb ist leer. Fügen Sie im Shop ein Produkt hinzu.")).toBeInTheDocument();
    expect(screen.getByText("Auftrag storniert. Reservierungen wurden freigegeben.")).toBeInTheDocument();
  });
});
