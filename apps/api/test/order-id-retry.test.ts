import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { demoOrders, sessions } from "../src/db/schema.js";
import { copyDemoStockForSession } from "../src/lib/events.js";
import { generateSessionToken, hashToken } from "../src/lib/session-token.js";
import { createOrderFromCart, reserveCartItem } from "../src/lib/shop.js";

// Auftrag E6-03 §4 (E5-04-Prüfbericht §5 Restpunkt): `generateOrderId` mit dem
// verwechslungsarmen Alphabet und Neuversuchen bei Unique-Kollision härten. Der Mock
// greift gezielt nur bei genau 6 angeforderten Bytes (ORDER_ID_LENGTH) ein - jeder
// andere Aufruf (Sitzungstoken mit 32 Bytes, aber auch der postgres-js-Treiber selbst,
// der bei jeder neuen physischen Verbindung per SCRAM-Auth randomBytes(18) für die
// Client-Nonce zieht) läuft unverändert über die echte Implementierung. Ein pauschaler
// Mock von node:crypto wäre hier falsch: die Anzahl neu geöffneter Pool-Verbindungen
// ist Laufzeitrauschen, kein Signal für die Auftragsnummern-Härtung.
const cryptoTestState = vi.hoisted(() => ({
  queue: [] as Buffer[],
  sixByteCalls: 0,
  real: undefined as unknown as (size: number) => Buffer,
}));

vi.mock("node:crypto", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:crypto")>();
  cryptoTestState.real = actual.randomBytes as (size: number) => Buffer;
  return {
    ...actual,
    randomBytes: vi.fn((size: number, ...rest: unknown[]) => {
      if (size === 6) {
        cryptoTestState.sixByteCalls++;
        const queued = cryptoTestState.queue.shift();
        if (queued) return queued;
      }
      return (actual.randomBytes as (...args: unknown[]) => unknown)(size, ...rest);
    }),
  };
});

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Auftragsnummern-Härtungstests (Auftrag E6-03 §4) werden übersprungen.");
}

const ORDER_ID_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

/** Bildet exakt nach, was `generateOrderId` (lib/shop.ts) aus denselben Bytes machen würde - nur um im Test einen kontrollierten Kollisionskandidaten vorherzusagen. */
function decodeOrderId(bytes: Buffer): string {
  let code = "";
  for (let i = 0; i < 6; i++) {
    code += ORDER_ID_ALPHABET[bytes[i] % ORDER_ID_ALPHABET.length];
  }
  return `DEMO-${code}`;
}

describe.skipIf(!realDatabaseUrl)("generateOrderId / Auftragsnummern-Härtung (Auftrag E6-03 §4)", () => {
  const { db, close } = createDbClient(realDatabaseUrl ?? "postgres://invalid");
  afterAll(async () => {
    await close();
  });

  async function createSession(): Promise<string> {
    const [row] = await db
      .insert(sessions)
      .values({
        env: "test",
        scenario: "shop",
        mode: "dry",
        state: "active",
        sessionTokenHash: hashToken(generateSessionToken()),
        budgetSeconds: 900,
        reservedUntil: new Date(Date.now() + 900_000),
      })
      .returning({ id: sessions.id });
    await copyDemoStockForSession(db, row.id);
    return row.id;
  }

  it("generates order ids as DEMO- followed by 6 characters from the confusable-free alphabet (no 0/O/1/I)", async () => {
    const sessionId = await createSession();
    await reserveCartItem(db, { operationId: randomUUID(), sessionId, sku: "luna-stuhl", action: "add", quantity: 1 });
    const created = await createOrderFromCart(db, { operationId: randomUUID(), sessionId });
    expect(created.ok).toBe(true);
    if (!created.ok || !created.order) throw new Error("unreachable");
    expect(created.order.id).toMatch(/^DEMO-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/);
  });

  it("retries with a fresh candidate (savepoint rollback) when the first generated id collides with an existing order", async () => {
    // Alle Session-Vorbereitungsschritte laufen vor der Mock-Konfiguration, damit sie den
    // realen randomBytes-Aufruf (Sitzungstoken) nicht versehentlich aus der Warteschlange
    // konsumieren, die unten ausschließlich für generateOrderId gedacht ist.
    const blockerSessionId = await createSession();
    const sessionId = await createSession();
    await reserveCartItem(db, { operationId: randomUUID(), sessionId, sku: "luna-stuhl", action: "add", quantity: 1 });

    // Ein echter Zufallskandidat wird vorab als bereits vergebene Auftragsnummer angelegt;
    // dieselben Bytes werden unten als ERSTES Ergebnis von generateOrderId zurückgegeben -
    // garantierte Kollision ohne einen über Testläufe hinweg fest kodierten, ggf. schon von
    // einem früheren Lauf belegten Wert (die Testdatenbank wird zwischen Läufen nicht
    // zurückgesetzt, siehe helpers.ts).
    const collidingBytes = cryptoTestState.real(6);
    const collidingOrderId = decodeOrderId(collidingBytes);
    await db.insert(demoOrders).values({
      id: collidingOrderId,
      sessionId: blockerSessionId,
      version: 1,
      status: "payment_pending",
      totalCents: 100,
      currency: "EUR",
      items: [],
      deleteAfter: new Date(Date.now() + 86_400_000),
    });
    const retryBytes = cryptoTestState.real(6);
    const retryOrderId = decodeOrderId(retryBytes);
    expect(retryOrderId).not.toBe(collidingOrderId); // astronomisch unwahrscheinlich, aber der Test soll bei einer Kollision klar scheitern statt trügerisch grün zu sein.

    cryptoTestState.sixByteCalls = 0;
    cryptoTestState.queue.push(collidingBytes, retryBytes);

    const created = await createOrderFromCart(db, { operationId: randomUUID(), sessionId });

    expect(cryptoTestState.sixByteCalls).toBe(2);
    expect(created.ok).toBe(true);
    if (!created.ok || !created.order) throw new Error("unreachable");
    expect(created.order.id).toBe(retryOrderId);
  });
});
