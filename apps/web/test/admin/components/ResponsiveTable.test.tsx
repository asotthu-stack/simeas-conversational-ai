import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ResponsiveTable, type TableColumn } from "../../../src/admin/components/ResponsiveTable";

interface Row {
  id: string;
  name: string;
}

const columns: TableColumn<Row>[] = [
  { key: "name", header: "Name", render: (row) => row.name },
];

describe("ResponsiveTable (Auftrag §9: Tabellen brechen in Karten um, Bildschirmleser nutzbar)", () => {
  it("shows the empty label when there are no rows", () => {
    render(<ResponsiveTable columns={columns} rows={[]} rowKey={(row) => row.id} emptyLabel="Keine Einträge." />);
    expect(screen.getByText("Keine Einträge.")).toBeInTheDocument();
  });

  it("renders explicit ARIA table roles that survive the CSS card layout on narrow screens", () => {
    render(<ResponsiveTable columns={columns} rows={[{ id: "1", name: "Erster" }]} rowKey={(row) => row.id} emptyLabel="Keine Einträge." caption="Testliste" />);
    expect(screen.getByRole("table", { name: "Testliste" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Name" })).toBeInTheDocument();
    expect(screen.getByRole("row", { name: "Erster" })).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "Erster" })).toBeInTheDocument();
  });

  it("carries the column header as data-label on each cell, for the narrow-screen card layout", () => {
    render(<ResponsiveTable columns={columns} rows={[{ id: "1", name: "Erster" }]} rowKey={(row) => row.id} emptyLabel="Keine Einträge." />);
    expect(screen.getByRole("cell", { name: "Erster" })).toHaveAttribute("data-label", "Name");
  });
});
