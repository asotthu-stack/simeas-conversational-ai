import type { ReactNode } from "react";
import styles from "./ResponsiveTable.module.css";

export interface TableColumn<T> {
  key: string;
  header: string;
  render: (row: T) => ReactNode;
}

interface ResponsiveTableProps<T> {
  columns: TableColumn<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  emptyLabel: string;
  caption?: string;
}

/**
 * Tabelle mit expliziten ARIA-Table-Rollen statt eines nativen `<table>` (Auftrag §9:
 * "Tabellen brechen in Karten um", "mit Bildschirmleser nutzbar"). Native Tabellen verlieren
 * ihre implizite Rolle oft, sobald `display` per Media Query auf `block`/`flex` wechselt (der
 * für das Karten-Layout unter 768px nötige Trick) - explizite Rollen bleiben davon unberührt,
 * die Tabellensemantik bleibt für Screenreader auf jeder Breite erhalten.
 */
export function ResponsiveTable<T>({ columns, rows, rowKey, emptyLabel, caption }: ResponsiveTableProps<T>) {
  if (rows.length === 0) {
    return <p>{emptyLabel}</p>;
  }
  return (
    <div className={styles.table} role="table" aria-label={caption}>
      <div className={styles.headerRow} role="row">
        {columns.map((column) => (
          <span key={column.key} role="columnheader" className={styles.headerCell}>
            {column.header}
          </span>
        ))}
      </div>
      <div role="rowgroup">
        {rows.map((row) => (
          <div key={rowKey(row)} className={styles.row} role="row">
            {columns.map((column) => (
              <span key={column.key} role="cell" data-label={column.header} className={styles.cell}>
                {column.render(row)}
              </span>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
