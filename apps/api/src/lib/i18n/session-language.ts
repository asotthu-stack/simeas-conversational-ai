/**
 * Liest `sessions.language` nach (Auftrag E10-02b §1.2) - eigenes, schlankes Modul statt
 * Wiederverwendung von `lib/calendar.ts` `getSessionT0`, weil `calendar.ts` seinerseits
 * `lib/shop.ts` importiert (`withIdempotency`); `lib/shop.ts` braucht die Sprache ebenfalls und
 * ein Import zurück zu `calendar.ts` liefe in einen Zyklus.
 *
 * Auftrag E11-02a §1: Rückgabetyp auf den vollen `Language`-Typ (de/en/hu) erweitert, obwohl die
 * Spalte selbst weiterhin als `ReleasedWebLanguage` deklariert ist (`db/schema.ts`,
 * `RELEASED_WEB_LANGUAGES` bleibt unverändert de/en) - eine `hu`-Sitzung kann es auf dem echten
 * Webweg noch nicht geben, aber Tests legen sie direkt per Datenbank an, um den vollen
 * Werkzeugtext-/Demodaten-Katalog gegen `hu` zu prüfen.
 */

import type { Language } from "@simeas/shared";
import { eq } from "drizzle-orm";
import type { DbOrTx } from "../../db/client.js";
import { sessions } from "../../db/schema.js";

export async function getSessionLanguage(db: DbOrTx, sessionId: string): Promise<Language> {
  const [row] = await db.select({ language: sessions.language }).from(sessions).where(eq(sessions.id, sessionId)).limit(1);
  return (row?.language as Language | undefined) ?? "de";
}
