/** `TT.MM.JJJJ, HH:MM` für Zeitstempel in der Admin-Oberfläche (deutsches Format, Auftrag §4/§7). */
export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

/** `TT.MM.JJJJ` ohne Uhrzeit, für Datumsfilter (Auftrag §6/§7). */
export function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });
}
