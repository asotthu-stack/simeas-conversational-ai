import type {
  Language,
  ShopComplaintCategory,
  ShopComplaintMood,
  ShopComplaintPriority,
  ShopComplaintStatus,
  ShopComplaintWish,
  ShopInternalRecommendation,
  ShopNotifyRestockChannel,
  ShopOrderCreateResult,
  ShopOrderSettleResult,
  ShopReserveResult,
} from "@simeas/shared";
import { and, desc, eq, gt, inArray, lte, ne, sql } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import type { Db, DbOrTx } from "../db/client.js";
import {
  demoCartItems,
  demoCarts,
  demoCustomerOrders,
  demoCustomers,
  demoOperations,
  demoOrders,
  demoPaymentEvents,
  demoProducts,
  demoReservations,
  demoShopComplaints,
  demoShopRestockNotifications,
  demoStock,
  sessions,
} from "../db/schema.js";
import { type CivilDate, addCalendarDays, civilDateTimeToUtc, civilTimeInBudapest, formatCivilDate, parseCivilDate, t0Offset, weekdayOf } from "./demo-dates.js";
import { isUniqueViolation } from "./events.js";
import { customerSegmentText, productNameText } from "./i18n/demo-content.js";
import { weekdayLabel } from "./i18n/dates.js";
import { shopCallbackPromise, shopCartRecommendationReason, shopRestockChannelLabel, shopRestockConfirmationText, shopRestockRecipientLabel } from "./i18n/texts.js";
import { markSessionWriteAction } from "./roles.js";

/** Standard-Reservierungsdauer (Konzept §15.1), verlängert bei jeder Warenkorbänderung. */
export const RESERVATION_TTL_MS = 20 * 60 * 1000;

const OPEN_CART_STATUSES = new Set(["open", "reserved"]);

export function centsToEur(cents: number): number {
  return Math.round(cents) / 100;
}

/**
 * Idempotenz-Wrapper für schreibende interne Shop-Operationen (Auftrag E5-01:
 * "jede schreibende interne Operation eine operation_id; Wiederholung liefert
 * dasselbe Ergebnis, keine Doppelreservierung"). Ein bereits bekanntes
 * `operationId` liefert das gespeicherte Ergebnis, ohne `run` erneut
 * auszuführen. Ein Wettlauf zweier gleichzeitiger Aufrufe mit derselben ID
 * wird über den Primärschlüssel von `demo_operations` aufgelöst: der zweite
 * Insert verletzt die Eindeutigkeit, die gesamte Transaktion wird
 * zurückgerollt, und der Aufrufer erhält stattdessen das zuerst gespeicherte
 * Ergebnis.
 */
export async function withIdempotency<T>(
  db: Db,
  operationId: string,
  sessionId: string,
  kind: string,
  run: (tx: DbOrTx) => Promise<T>,
): Promise<T> {
  const [existing] = await db
    .select({ resultJson: demoOperations.resultJson })
    .from(demoOperations)
    .where(eq(demoOperations.operationId, operationId))
    .limit(1);
  if (existing) {
    return existing.resultJson as T;
  }

  try {
    return await db.transaction(async (tx) => {
      const result = await run(tx);
      const deleteAfter = await computeShopDeleteAfter(tx, sessionId);
      await tx.insert(demoOperations).values({ operationId, sessionId, kind, resultJson: result as Record<string, unknown>, deleteAfter });
      return result;
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      const [row] = await db
        .select({ resultJson: demoOperations.resultJson })
        .from(demoOperations)
        .where(eq(demoOperations.operationId, operationId))
        .limit(1);
      if (row) {
        return row.resultJson as T;
      }
    }
    throw error;
  }
}

async function lockCartRow(tx: DbOrTx, sessionId: string): Promise<void> {
  await tx.execute(sql`select ${demoCarts.sessionId} from ${demoCarts} where ${demoCarts.sessionId} = ${sessionId} for update`);
}

async function lockStockRow(tx: DbOrTx, sessionId: string, sku: string): Promise<void> {
  await tx.execute(
    sql`select ${demoStock.sessionId} from ${demoStock} where ${demoStock.sessionId} = ${sessionId} and ${demoStock.sku} = ${sku} for update`,
  );
}

async function lockOrderRow(tx: DbOrTx, orderId: string): Promise<void> {
  await tx.execute(sql`select ${demoOrders.id} from ${demoOrders} where ${demoOrders.id} = ${orderId} for update`);
}

async function lockSessionRow(tx: DbOrTx, sessionId: string): Promise<void> {
  await tx.execute(sql`select ${sessions.id} from ${sessions} where ${sessions.id} = ${sessionId} for update`);
}

async function ensureCartRow(tx: DbOrTx, sessionId: string): Promise<void> {
  const deleteAfter = await computeShopDeleteAfter(tx, sessionId);
  await tx.insert(demoCarts).values({ sessionId, deleteAfter }).onConflictDoNothing({ target: demoCarts.sessionId });
}

async function cartSnapshot(
  tx: DbOrTx,
  sessionId: string,
  cartRow: { status: string; version: number },
  lang: Language,
): Promise<ShopReserveResult["cart"]> {
  const rows = await tx
    .select({ sku: demoCartItems.sku, quantity: demoCartItems.quantity, unitPriceCents: demoCartItems.unitPriceCents, name: demoProducts.name })
    .from(demoCartItems)
    .innerJoin(demoProducts, eq(demoProducts.sku, demoCartItems.sku))
    .where(eq(demoCartItems.sessionId, sessionId));
  const items = rows.map((row) => ({ ...row, name: productNameText(row.sku, row.name, lang) }));
  const totalCents = items.reduce((sum, row) => sum + row.quantity * row.unitPriceCents, 0);
  return { items, totalCents, status: cartRow.status, version: cartRow.version };
}

/** Liest den aktuellen Warenkorb direkt (ohne n8n), für `cart-get` und Fallback-Antworten bei Werkzeugausfall. */
export async function readCartSnapshot(db: Db, sessionId: string, lang: Language = "de"): Promise<ShopReserveResult["cart"]> {
  const [cartRow] = await db.select().from(demoCarts).where(eq(demoCarts.sessionId, sessionId)).limit(1);
  return cartSnapshot(db, sessionId, { status: cartRow?.status ?? "open", version: cartRow?.version ?? 0 }, lang);
}

/** Wandelt die cent-basierte interne Warenkorbform in den Euro-Vertrag der Tool-/SPA-Routen (Auftrag E5-01). */
export function cartToEur(cart: ShopReserveResult["cart"]): {
  items: Array<{ sku: string; name: string; quantity: number; unit_price_eur: number; line_total_eur: number }>;
  total_eur: number;
  status: string;
  version: number;
} {
  return {
    items: cart.items.map((item) => ({
      sku: item.sku,
      name: item.name,
      quantity: item.quantity,
      unit_price_eur: centsToEur(item.unitPriceCents),
      line_total_eur: centsToEur(item.unitPriceCents * item.quantity),
    })),
    total_eur: centsToEur(cart.totalCents),
    status: cart.status,
    version: cart.version,
  };
}

const MAX_RECOMMENDATIONS = 2;

/**
 * Zusatzangebote zum gerade geänderten Artikel (Konzept §15.3, Auftrag E5-03
 * §1): abgeleitet aus `demo_products.compatible_with`; ist die Liste leer,
 * Fallback auf andere Artikel der Kategorie "accessories". Nur verfügbare
 * Artikel (`physical - reserved > 0`), die noch nicht im Warenkorb liegen;
 * höchstens zwei, in der Reihenfolge von `compatible_with` bzw. der
 * Fallback-Auswahl. Läuft in derselben Transaktion wie die Reservierung,
 * damit n8n dafür keinen zweiten Datenbankzugriff braucht.
 */
async function computeCartRecommendations(
  tx: DbOrTx,
  sessionId: string,
  sourceSku: string,
  cartSkus: ReadonlySet<string>,
  lang: Language,
): Promise<ShopInternalRecommendation[]> {
  const [source] = await tx
    .select({ name: demoProducts.name, compatibleWith: demoProducts.compatibleWith })
    .from(demoProducts)
    .where(eq(demoProducts.sku, sourceSku))
    .limit(1);
  if (!source) {
    return [];
  }

  const compatibleSkus = source.compatibleWith.filter((sku) => sku !== sourceSku);
  const usesFallback = compatibleSkus.length === 0;

  const candidates = await tx
    .select({ sku: demoProducts.sku, name: demoProducts.name, priceCents: demoProducts.priceCents, physical: demoStock.physical, reserved: demoStock.reserved })
    .from(demoProducts)
    .innerJoin(demoStock, and(eq(demoStock.sku, demoProducts.sku), eq(demoStock.sessionId, sessionId)))
    .where(usesFallback ? and(eq(demoProducts.category, "accessories"), ne(demoProducts.sku, sourceSku)) : inArray(demoProducts.sku, compatibleSkus));

  const bySku = new Map(candidates.map((row) => [row.sku, row]));
  const orderedSkus = usesFallback ? candidates.map((row) => row.sku) : compatibleSkus;

  const sourceName = productNameText(sourceSku, source.name, lang);
  const recommendations: ShopInternalRecommendation[] = [];
  for (const sku of orderedSkus) {
    if (recommendations.length >= MAX_RECOMMENDATIONS) break;
    if (cartSkus.has(sku)) continue;
    const row = bySku.get(sku);
    if (!row) continue;
    const available = row.physical - row.reserved;
    if (available <= 0) continue;
    const itemName = productNameText(row.sku, row.name, lang);
    recommendations.push({
      sku: row.sku,
      name: itemName,
      priceCents: row.priceCents,
      available,
      reason: shopCartRecommendationReason(usesFallback, itemName, sourceName, lang),
    });
  }
  return recommendations;
}

export type StockSearchRow = {
  sku: string;
  name: string;
  /** i18n-Schlüssel (`shop.product.<sku>.description`), nie aufgelöster Text - Auflösung per `productDescriptionText` in `routes/tools.ts` (Auftrag E13-02 §2). */
  description: string;
  price_cents: number;
  physical: number;
  reserved: number;
  restock_expected_at: string | null;
  restock_qty: number | null;
};

/** Mindestlänge eines Produktnamens-Wortbestandteils für die dritte Suchstufe (siehe unten). */
const STOCK_SEARCH_WORD_MIN_LENGTH = 4;

/**
 * Auftrag E13-01 §2: ein Produktname-Wortbestandteil (ab `STOCK_SEARCH_WORD_MIN_LENGTH` Zeichen,
 * an Leerzeichen/Bindestrichen getrennt) trifft, wenn er im Suchbegriff enthalten ist - deckt
 * Komposita ab, bei denen der Produktname kein Teilstring des Suchbegriffs ist, sondern
 * umgekehrt ("Büroregal" enthält "Regal", trifft aber nicht per ILIKE auf "Regal Stipa").
 */
function productNameMatchesByWord(name: string, query: string): boolean {
  const lowerQuery = query.toLowerCase();
  return name
    .split(/[\s-]+/)
    .filter((word) => word.length >= STOCK_SEARCH_WORD_MIN_LENGTH)
    .some((word) => lowerQuery.includes(word.toLowerCase()));
}

/**
 * Bestandssuche für `shop_check_stock` (Auftrag E12-04f: ersetzt den direkten
 * Postgres-Knoten "Read stock" in `workflows/shop-check-stock.json`, der bisher
 * unabhängig von der Umgebung immer gegen `simeas_test` lief). Erst exakter
 * Treffer auf Name oder SKU, sonst ILIKE auf Name, SKU, Beschreibung oder
 * Kategorie (Kategorie-Vermutung bleibt im n8n-Knoten) - Spaltennamen
 * entsprechen 1:1 der bisherigen SQL-Abfrage. Auftrag E13-01 §2: bleiben beide Stufen leer,
 * greift zusätzlich eine dritte Stufe (`productNameMatchesByWord`) für Komposita wie
 * "Büroregal" - verdrängt/sortiert die ersten beiden Stufen nie um, weil sie nur läuft, wenn
 * diese gar nichts gefunden haben.
 */
export async function searchStock(db: DbOrTx, input: { sessionId: string; query: string; category: string | null }): Promise<StockSearchRow[]> {
  const likeQuery = `%${input.query}%`;
  const rows = await db.execute<StockSearchRow>(sql`
    with exact as (
      select ${demoProducts.sku}, ${demoProducts.name}, ${demoProducts.description}, ${demoProducts.priceCents}, ${demoStock.physical}, ${demoStock.reserved},
             ${demoStock.restockExpectedAt}, ${demoStock.restockQty}
      from ${demoStock}
      join ${demoProducts} on ${demoProducts.sku} = ${demoStock.sku}
      where ${demoStock.sessionId} = ${input.sessionId}
        and (lower(${demoProducts.name}) = lower(${input.query}) or lower(${demoProducts.sku}) = lower(${input.query}))
    )
    select * from exact
    union all
    select ${demoProducts.sku}, ${demoProducts.name}, ${demoProducts.description}, ${demoProducts.priceCents}, ${demoStock.physical}, ${demoStock.reserved},
           ${demoStock.restockExpectedAt}, ${demoStock.restockQty}
    from ${demoStock}
    join ${demoProducts} on ${demoProducts.sku} = ${demoStock.sku}
    where ${demoStock.sessionId} = ${input.sessionId}
      and (${demoProducts.name} ilike ${likeQuery} or ${demoProducts.sku} ilike ${likeQuery} or ${demoProducts.description} ilike ${likeQuery} or ${demoProducts.category} = ${input.category})
      and not exists (select 1 from exact)
  `);
  if (rows.length > 0) {
    return [...rows];
  }

  const allRows = await db.execute<StockSearchRow>(sql`
    select ${demoProducts.sku}, ${demoProducts.name}, ${demoProducts.description}, ${demoProducts.priceCents}, ${demoStock.physical}, ${demoStock.reserved},
           ${demoStock.restockExpectedAt}, ${demoStock.restockQty}
    from ${demoStock}
    join ${demoProducts} on ${demoProducts.sku} = ${demoStock.sku}
    where ${demoStock.sessionId} = ${input.sessionId}
  `);
  return [...allRows].filter((row) => productNameMatchesByWord(row.name, input.query));
}

export interface CustomerLookupRow {
  id: string;
  name: string;
  segment: string;
}

/**
 * Rohe Kundenzeile für `shop_customer_context` (Auftrag E12-04f: ersetzt den
 * direkten Postgres-Knoten "Read customer"). Anders als
 * `selectCustomerForSession` wird `segment` hier NICHT übersetzt - das war
 * schon in der bisherigen SQL-Abfrage so, die n8n-Antwortform bleibt
 * unverändert.
 */
export async function findCustomerById(db: DbOrTx, customerId: string): Promise<CustomerLookupRow | null> {
  const [row] = await db.select({ id: demoCustomers.id, name: demoCustomers.name, segment: demoCustomers.segment }).from(demoCustomers).where(eq(demoCustomers.id, customerId)).limit(1);
  return row ?? null;
}

export interface CustomerOrderRow {
  order_ref: string;
  order_date: string;
  items: Array<{ sku: string; name: string; quantity: number }>;
}

/** Bestellhistorie für `shop_customer_context` (Auftrag E12-04f: ersetzt den direkten Postgres-Knoten "Read orders"). */
export async function listCustomerOrders(db: DbOrTx, customerId: string): Promise<CustomerOrderRow[]> {
  return db
    .select({ order_ref: demoCustomerOrders.orderRef, order_date: demoCustomerOrders.orderDate, items: demoCustomerOrders.items })
    .from(demoCustomerOrders)
    .where(eq(demoCustomerOrders.customerId, customerId))
    .orderBy(desc(demoCustomerOrders.orderDate));
}

export type SelectCustomerResult =
  | { ok: true; customer: { id: string; name: string; segment: string } }
  | { ok: false; error: "unknown_customer" | "order_locked" };

/**
 * Wählt die Dummy-Kundenrolle einer Sitzung (Konzept §15.1: "jederzeit vor
 * Auftragsbestätigung"). Nach Auftragserstellung (`demo_carts.status` nicht
 * mehr `open`/`reserved`) ist ein Wechsel gesperrt, damit ein bereits
 * angelegter Auftrag nicht nachträglich einem anderen Kunden zugeordnet wird.
 */
export async function selectCustomerForSession(db: Db, sessionId: string, customerId: string, lang: Language = "de"): Promise<SelectCustomerResult> {
  return db.transaction(async (tx) => {
    const [customer] = await tx.select().from(demoCustomers).where(eq(demoCustomers.id, customerId)).limit(1);
    if (!customer) {
      return { ok: false, error: "unknown_customer" };
    }
    await ensureCartRow(tx, sessionId);
    await lockCartRow(tx, sessionId);
    const [cartRow] = await tx.select().from(demoCarts).where(eq(demoCarts.sessionId, sessionId)).limit(1);
    if (cartRow && !OPEN_CART_STATUSES.has(cartRow.status)) {
      return { ok: false, error: "order_locked" };
    }
    await tx.update(sessions).set({ selectedCustomerId: customerId }).where(eq(sessions.id, sessionId));
    await tx.update(demoCarts).set({ customerId, updatedAt: new Date() }).where(eq(demoCarts.sessionId, sessionId));
    return { ok: true, customer: { id: customer.id, name: customer.name, segment: customerSegmentText(customer.segment, lang) } };
  });
}

export interface ReserveInput {
  operationId: string;
  sessionId: string;
  sku: string;
  action: "add" | "set";
  quantity: number;
}

/**
 * Setzt die Reservierung für (Sitzung, SKU) auf einen neuen Zielwert
 * (`add`: relativ, `set`: absolut). Sperrt Warenkorb- und Bestandszeile
 * (`FOR UPDATE`, wie `recordEvent` in `lib/events.ts`) und prüft Kapazität,
 * bevor irgendetwas geschrieben wird — keine Teilreservierung bei zu wenig
 * Bestand (Konzept §18).
 */
export async function reserveCartItem(db: Db, input: ReserveInput, lang: Language = "de"): Promise<ShopReserveResult> {
  return withIdempotency(db, input.operationId, input.sessionId, "reserve", async (tx) => {
    await ensureCartRow(tx, input.sessionId);
    await lockCartRow(tx, input.sessionId);
    const [cartRow] = await tx.select().from(demoCarts).where(eq(demoCarts.sessionId, input.sessionId)).limit(1);
    if (!cartRow) {
      throw new Error("Warenkorbzeile fehlt nach ensureCartRow");
    }
    if (!OPEN_CART_STATUSES.has(cartRow.status)) {
      return { ok: false, error: "order_locked", cart: await cartSnapshot(tx, input.sessionId, cartRow, lang), recommendations: [] };
    }

    await lockStockRow(tx, input.sessionId, input.sku);
    const [stockRow] = await tx
      .select({ physical: demoStock.physical, reserved: demoStock.reserved, priceCents: demoProducts.priceCents, name: demoProducts.name })
      .from(demoStock)
      .innerJoin(demoProducts, eq(demoProducts.sku, demoStock.sku))
      .where(and(eq(demoStock.sessionId, input.sessionId), eq(demoStock.sku, input.sku)))
      .limit(1);
    if (!stockRow) {
      return { ok: false, error: "unknown_sku", cart: await cartSnapshot(tx, input.sessionId, cartRow, lang), recommendations: [] };
    }

    const [existingReservation] = await tx
      .select()
      .from(demoReservations)
      .where(and(eq(demoReservations.sessionId, input.sessionId), eq(demoReservations.sku, input.sku)))
      .limit(1);
    const currentQty = existingReservation?.quantity ?? 0;
    const targetQty = input.action === "set" ? input.quantity : currentQty + input.quantity;
    const delta = targetQty - currentQty;
    const available = stockRow.physical - stockRow.reserved;

    if (delta > 0 && delta > available) {
      return { ok: false, error: "insufficient_stock", available, cart: await cartSnapshot(tx, input.sessionId, cartRow, lang), recommendations: [] };
    }

    if (delta !== 0) {
      await tx
        .update(demoStock)
        .set({ reserved: stockRow.reserved + delta })
        .where(and(eq(demoStock.sessionId, input.sessionId), eq(demoStock.sku, input.sku)));
    }

    const expiresAt = new Date(Date.now() + RESERVATION_TTL_MS);
    if (existingReservation) {
      await tx.update(demoReservations).set({ quantity: targetQty }).where(eq(demoReservations.id, existingReservation.id));
    } else {
      await tx.insert(demoReservations).values({ sessionId: input.sessionId, sku: input.sku, quantity: targetQty, expiresAt });
    }
    // Warenkorbänderung verlängert die gesamte Sitzungsreservierung (Konzept §15.1).
    await tx.update(demoReservations).set({ expiresAt }).where(eq(demoReservations.sessionId, input.sessionId));

    await tx
      .insert(demoCartItems)
      .values({ sessionId: input.sessionId, sku: input.sku, quantity: targetQty, unitPriceCents: stockRow.priceCents })
      .onConflictDoUpdate({
        target: [demoCartItems.sessionId, demoCartItems.sku],
        set: { quantity: targetQty, unitPriceCents: stockRow.priceCents },
      });

    const nextVersion = cartRow.version + 1;
    await tx.update(demoCarts).set({ version: nextVersion, status: "reserved", updatedAt: new Date() }).where(eq(demoCarts.sessionId, input.sessionId));

    const cart = await cartSnapshot(tx, input.sessionId, { status: "reserved", version: nextVersion }, lang);
    const recommendations = await computeCartRecommendations(
      tx,
      input.sessionId,
      input.sku,
      new Set(cart.items.map((item) => item.sku)),
      lang,
    );
    return { ok: true, cart, recommendations };
  });
}

export interface ReleaseInput {
  operationId: string;
  sessionId: string;
  sku: string;
}

/** Entfernt eine Position vollständig und gibt ihre Reservierung frei (Konzept §18). */
export async function releaseCartItem(db: Db, input: ReleaseInput, lang: Language = "de"): Promise<ShopReserveResult> {
  return withIdempotency(db, input.operationId, input.sessionId, "release", async (tx) => {
    await ensureCartRow(tx, input.sessionId);
    await lockCartRow(tx, input.sessionId);
    const [cartRow] = await tx.select().from(demoCarts).where(eq(demoCarts.sessionId, input.sessionId)).limit(1);
    if (!cartRow) {
      throw new Error("Warenkorbzeile fehlt nach ensureCartRow");
    }
    if (!OPEN_CART_STATUSES.has(cartRow.status)) {
      return { ok: false, error: "order_locked", cart: await cartSnapshot(tx, input.sessionId, cartRow, lang), recommendations: [] };
    }

    await lockStockRow(tx, input.sessionId, input.sku);
    const [existingReservation] = await tx
      .select()
      .from(demoReservations)
      .where(and(eq(demoReservations.sessionId, input.sessionId), eq(demoReservations.sku, input.sku)))
      .limit(1);

    if (existingReservation) {
      await tx.execute(
        sql`update ${demoStock} set reserved = greatest(0, reserved - ${existingReservation.quantity}) where ${demoStock.sessionId} = ${input.sessionId} and ${demoStock.sku} = ${input.sku}`,
      );
      await tx.delete(demoReservations).where(eq(demoReservations.id, existingReservation.id));
    }
    await tx.delete(demoCartItems).where(and(eq(demoCartItems.sessionId, input.sessionId), eq(demoCartItems.sku, input.sku)));

    const remaining = await tx.select({ sku: demoCartItems.sku }).from(demoCartItems).where(eq(demoCartItems.sessionId, input.sessionId));
    const nextVersion = cartRow.version + 1;
    const nextStatus = remaining.length > 0 ? "reserved" : "open";
    await tx.update(demoCarts).set({ version: nextVersion, status: nextStatus, updatedAt: new Date() }).where(eq(demoCarts.sessionId, input.sessionId));

    return { ok: true, cart: await cartSnapshot(tx, input.sessionId, { status: nextStatus, version: nextVersion }, lang), recommendations: [] };
  });
}

// Dasselbe verwechslungsarme Alphabet wie Ticketcodes (kein 0/O/1/I, siehe lib/tickets.ts
// CODE_ALPHABET) - Auftrag E6-03 §4 (E5-04-Prüfbericht §5 Restpunkt: Kollisionsrisiko
// härten). 32 Zeichen, durch 256 teilbar (kein Modulo-Bias).
const ORDER_ID_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const ORDER_ID_LENGTH = 6;

function generateOrderId(): string {
  const bytes = randomBytes(ORDER_ID_LENGTH);
  let code = "";
  for (let i = 0; i < ORDER_ID_LENGTH; i++) {
    code += ORDER_ID_ALPHABET[bytes[i] % ORDER_ID_ALPHABET.length];
  }
  return `DEMO-${code}`;
}

/** 1 erster Versuch + bis zu 5 Neuversuche bei Unique-Verletzung (Auftrag E6-03 §4). */
const ORDER_ID_MAX_ATTEMPTS = 6;

/**
 * Legt einen neuen Auftrag mit einer noch nicht vergebenen `DEMO-`-Kennung an.
 * Jeder Versuch läuft in einem eigenen Savepoint (`tx.transaction`, von
 * postgres-js/drizzle als `SAVEPOINT` umgesetzt): eine Unique-Verletzung rollt
 * nur diesen einen Insert zurück, nicht die umschließende Transaktion aus
 * `withIdempotency`, damit der nächste Versuch dieselbe Transaktion fortsetzen
 * kann (32^6 ≈ 1,07 Mrd. mögliche Werte - Kollisionen sind bei den paar
 * hundert Demo-Aufträgen praktisch ausgeschlossen, dies ist reine Absicherung).
 */
async function insertOrderWithRetry(
  tx: DbOrTx,
  values: Omit<typeof demoOrders.$inferInsert, "id">,
): Promise<string> {
  let lastError: unknown;
  for (let attempt = 0; attempt < ORDER_ID_MAX_ATTEMPTS; attempt++) {
    const candidate = generateOrderId();
    try {
      await tx.transaction(async (tx2) => {
        await tx2.insert(demoOrders).values({ id: candidate, ...values });
      });
      return candidate;
    } catch (error) {
      if (!isUniqueViolation(error)) {
        throw error;
      }
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error("Auftragsnummer konnte nicht erzeugt werden (Kollisionen erschöpft).");
}

export interface OrderCreateInput {
  operationId: string;
  sessionId: string;
}

/**
 * Legt aus dem aktuellen Warenkorb einen Auftrag "Zahlung ausstehend" an
 * (Konzept §15.2 Schritt 8) oder aktualisiert — falls für die Sitzung bereits
 * einer offen ist (Auftrag `/order/modify` hat den Warenkorb zuvor entsperrt)
 * — denselben Auftrag mit neuer Version, statt einen zweiten Auftrag
 * anzulegen. Die Suche läuft bewusst über `demo_orders.status` und nicht über
 * `cartRow.status` (Befund 1, E5-04-Pruefbericht.md §4): `modifyOrder` setzt
 * den Warenkorb auf "reserved" zurück, während der Auftrag selbst weiterhin
 * "payment_pending" bleibt — ein erneutes `confirm:true` muss genau diesen
 * wiederfinden statt einen zweiten `demo_orders`-Datensatz anzulegen.
 */
export async function createOrderFromCart(db: Db, input: OrderCreateInput): Promise<ShopOrderCreateResult> {
  return withIdempotency(db, input.operationId, input.sessionId, "order_create", async (tx) => {
    await lockCartRow(tx, input.sessionId);
    const [cartRow] = await tx.select().from(demoCarts).where(eq(demoCarts.sessionId, input.sessionId)).limit(1);
    if (!cartRow || cartRow.status === "open") {
      return { ok: false, error: "empty_cart" };
    }

    const items = await tx
      .select({ sku: demoCartItems.sku, quantity: demoCartItems.quantity, unitPriceCents: demoCartItems.unitPriceCents, name: demoProducts.name })
      .from(demoCartItems)
      .innerJoin(demoProducts, eq(demoProducts.sku, demoCartItems.sku))
      .where(eq(demoCartItems.sessionId, input.sessionId));
    if (items.length === 0) {
      return { ok: false, error: "empty_cart" };
    }
    const totalCents = items.reduce((sum, item) => sum + item.quantity * item.unitPriceCents, 0);

    const [existingOrder] = await tx
      .select()
      .from(demoOrders)
      .where(and(eq(demoOrders.sessionId, input.sessionId), eq(demoOrders.status, "payment_pending")))
      .limit(1);

    let orderId: string;
    let version: number;
    if (existingOrder) {
      orderId = existingOrder.id;
      version = existingOrder.version + 1;
      await tx.update(demoOrders).set({ version, totalCents, items, customerId: cartRow.customerId }).where(eq(demoOrders.id, orderId));
    } else {
      version = 1;
      orderId = await insertOrderWithRetry(tx, {
        sessionId: input.sessionId,
        customerId: cartRow.customerId,
        version,
        status: "payment_pending",
        totalCents,
        currency: "EUR",
        items,
        deleteAfter: await computeShopDeleteAfter(tx, input.sessionId),
      });
    }

    await tx.update(demoCarts).set({ status: "order_pending", version: cartRow.version + 1, updatedAt: new Date() }).where(eq(demoCarts.sessionId, input.sessionId));

    return { ok: true, order: { id: orderId, version, totalCents, currency: "EUR", items } };
  });
}

export interface SettleInput {
  operationId: string;
  sessionId: string;
  orderId: string;
  orderVersion: number;
  amountCents: number;
  currency: "EUR";
}

/**
 * Verbucht die Demo-Zahlung: Bestand endgültig abbuchen (`physical`/`reserved`
 * beide −), Reservierungen und Warenkorbpositionen dieser Sitzung auflösen,
 * Auftrag `completed`. `operationId` ist vom Aufrufer deterministisch aus
 * (`orderId`,`orderVersion`) gebildet (`pay:<id>:v<version>`), damit zwei
 * unabhängige Zahlungsklicks für dieselbe Auftragsversion dasselbe Ergebnis
 * liefern (Konzept §15.4/§18: doppeltes Zahlungsereignis). Der Unique-Index
 * auf `demo_payment_events(order_id, order_version)` sichert dies zusätzlich ab.
 * Prüft zuerst (`FOR UPDATE`) den Sitzungsstatus: läuft die Sitzung ab, während
 * ein Zahlungswebhook bereits unterwegs ist, wird der Auftrag nicht mehr blind
 * abgeschlossen (Befund 2, E5-04-Pruefbericht.md §4, Konzept §15.4) — die
 * Sitzung selbst storniert den dann noch offenen Auftrag beim Ablauf
 * (`releaseAllReservationsTx`).
 */
export async function settleOrder(db: Db, input: SettleInput): Promise<ShopOrderSettleResult> {
  return withIdempotency(db, input.operationId, input.sessionId, "order_settle", async (tx) => {
    await lockSessionRow(tx, input.sessionId);
    const [session] = await tx.select({ state: sessions.state }).from(sessions).where(eq(sessions.id, input.sessionId)).limit(1);
    if (!session || session.state !== "active") {
      return { ok: false, error: "session_expired" };
    }

    await lockOrderRow(tx, input.orderId);
    const [order] = await tx.select().from(demoOrders).where(eq(demoOrders.id, input.orderId)).limit(1);
    if (!order || order.sessionId !== input.sessionId) {
      return { ok: false, error: "order_not_found" };
    }
    if (order.version !== input.orderVersion) {
      return { ok: false, error: "version_mismatch" };
    }
    if (order.status !== "payment_pending") {
      return { ok: false, error: "not_pending" };
    }
    if (order.totalCents !== input.amountCents || order.currency !== input.currency) {
      return { ok: false, error: "amount_mismatch" };
    }

    // Zwei getrennte Statusschritte, wie im Routenvertrag festgelegt ("Auftrag
    // paid→completed"): "paid" markiert das akzeptierte Zahlungsereignis
    // (Demo-Zahlung eingegangen/Auftrag geprüft), bevor der Bestand endgültig
    // verbucht wird (Bestand verbucht/Auftrag abgeschlossen).
    const paidAt = new Date();
    await tx.update(demoOrders).set({ status: "paid", paidAt }).where(eq(demoOrders.id, input.orderId));
    await tx.update(demoCarts).set({ status: "paid", version: sql`${demoCarts.version} + 1`, updatedAt: paidAt }).where(eq(demoCarts.sessionId, input.sessionId));
    await tx
      .insert(demoPaymentEvents)
      .values({ sessionId: input.sessionId, orderId: input.orderId, orderVersion: input.orderVersion, amountCents: input.amountCents, currency: input.currency, status: "accepted" })
      .onConflictDoNothing({ target: [demoPaymentEvents.orderId, demoPaymentEvents.orderVersion] });

    const items = order.items as Array<{ sku: string; quantity: number }>;
    for (const item of items) {
      await lockStockRow(tx, input.sessionId, item.sku);
      await tx.execute(
        sql`update ${demoStock} set physical = greatest(0, physical - ${item.quantity}), reserved = greatest(0, reserved - ${item.quantity}) where ${demoStock.sessionId} = ${input.sessionId} and ${demoStock.sku} = ${item.sku}`,
      );
    }
    await tx.delete(demoReservations).where(eq(demoReservations.sessionId, input.sessionId));
    await tx.delete(demoCartItems).where(eq(demoCartItems.sessionId, input.sessionId));

    await tx.update(demoOrders).set({ status: "completed" }).where(eq(demoOrders.id, input.orderId));
    await tx.update(demoCarts).set({ status: "completed", version: sql`${demoCarts.version} + 1`, updatedAt: new Date() }).where(eq(demoCarts.sessionId, input.sessionId));

    return {
      ok: true,
      order: { id: order.id, version: order.version, status: "completed", totalCents: order.totalCents, currency: order.currency as "EUR", paidAt: paidAt.toISOString() },
    };
  });
}

/** Deterministische Idempotenz-ID für `settleOrder`, siehe Kommentar dort. */
export function paySettleOperationId(orderId: string, orderVersion: number): string {
  return `pay:${orderId}:v${orderVersion}`;
}

export type ModifyOrderResult = { ok: true; cart: ShopReserveResult["cart"] } | { ok: false; error: "not_modifiable" };

/** Entsperrt den Warenkorb eines noch nicht bezahlten Auftrags zur erneuten Bearbeitung (Konzept §15.4). */
export async function modifyOrder(db: Db, sessionId: string, lang: Language = "de"): Promise<ModifyOrderResult> {
  return db.transaction(async (tx) => {
    await lockCartRow(tx, sessionId);
    const [cartRow] = await tx.select().from(demoCarts).where(eq(demoCarts.sessionId, sessionId)).limit(1);
    if (!cartRow || cartRow.status !== "order_pending") {
      return { ok: false, error: "not_modifiable" };
    }
    const [order] = await tx
      .select({ id: demoOrders.id })
      .from(demoOrders)
      .where(and(eq(demoOrders.sessionId, sessionId), eq(demoOrders.status, "payment_pending")))
      .limit(1);
    if (!order) {
      return { ok: false, error: "not_modifiable" };
    }
    const nextVersion = cartRow.version + 1;
    await tx.update(demoCarts).set({ status: "reserved", version: nextVersion, updatedAt: new Date() }).where(eq(demoCarts.sessionId, sessionId));
    return { ok: true, cart: await cartSnapshot(tx, sessionId, { status: "reserved", version: nextVersion }, lang) };
  });
}

export type CancelOrderResult = { ok: true; order: { id: string; version: number; status: "cancelled" } } | { ok: false; error: "not_cancellable" };

/** Storniert einen noch nicht bezahlten Auftrag und gibt seine Reservierungen frei (Konzept §15.4). */
export async function cancelOrder(db: Db, sessionId: string): Promise<CancelOrderResult> {
  return db.transaction(async (tx) => {
    const [order] = await tx
      .select()
      .from(demoOrders)
      .where(and(eq(demoOrders.sessionId, sessionId), eq(demoOrders.status, "payment_pending")))
      .limit(1);
    if (!order) {
      return { ok: false, error: "not_cancellable" };
    }
    await lockOrderRow(tx, order.id);
    await tx.update(demoOrders).set({ status: "cancelled" }).where(eq(demoOrders.id, order.id));
    await releaseAllReservationsTx(tx, sessionId);
    await tx.delete(demoCartItems).where(eq(demoCartItems.sessionId, sessionId));
    await lockCartRow(tx, sessionId);
    const [cartRow] = await tx.select().from(demoCarts).where(eq(demoCarts.sessionId, sessionId)).limit(1);
    await tx
      .update(demoCarts)
      .set({ status: "cancelled", version: (cartRow?.version ?? 0) + 1, updatedAt: new Date() })
      .where(eq(demoCarts.sessionId, sessionId));
    return { ok: true, order: { id: order.id, version: order.version, status: "cancelled" } };
  });
}

async function releaseAllReservationsTx(tx: DbOrTx, sessionId: string): Promise<void> {
  const reservations = await tx.select().from(demoReservations).where(eq(demoReservations.sessionId, sessionId));
  for (const reservation of reservations) {
    await tx.execute(
      sql`update ${demoStock} set reserved = greatest(0, reserved - ${reservation.quantity}) where ${demoStock.sessionId} = ${sessionId} and ${demoStock.sku} = ${reservation.sku}`,
    );
  }
  await tx.delete(demoReservations).where(eq(demoReservations.sessionId, sessionId));

  // Befund 2 (E5-04-Pruefbericht.md §4, Konzept §15.4): eine Sitzung, die mit noch offenem
  // Auftrag endet/abläuft, darf diesen nicht auf ewig "payment_pending" stehen lassen — er
  // wechselt in den eigenen Endzustand "abgebrochen" (Grund: Sitzungsablauf). Läuft parallel
  // zum expliziten Storno in `cancelOrder` (dort bereits "cancelled", dieser Filter greift
  // dann nicht mehr erneut) und zu jedem Sitzungsende (`checkAndExpireIfNeeded`,
  // `expireStaleSessions`, `abortOrphanedSessions`), die alle über diese Funktion laufen.
  await tx
    .update(demoOrders)
    .set({ status: "cancelled" })
    .where(and(eq(demoOrders.sessionId, sessionId), eq(demoOrders.status, "payment_pending")));
}

/**
 * Gibt alle offenen Reservierungen einer Sitzung frei (Konzept §15.4:
 * Sitzungsende/-ablauf, Szenariowechsel). Wird direkt aus dem Backend
 * aufgerufen (Reaper, `/session/:id/end`), nicht über HTTP — dieselbe
 * vertrauenswürdige Prozessgrenze wie die übrige Reaper-Logik in `lib/events.ts`.
 */
export async function releaseAllReservationsForSession(db: Db, sessionId: string): Promise<void> {
  await db.transaction((tx) => releaseAllReservationsTx(tx, sessionId));
}

/**
 * Periodischer Reaper (Auftrag E5-01, analog `expireStaleSessions` in
 * `lib/events.ts`): gibt abgelaufene Reservierungen frei, entfernt die
 * zugehörigen Warenkorbpositionen und stuft den Warenkorbstatus bei Bedarf
 * zurück auf `open`. Läuft unabhängig vom Sitzungsstatus periodisch in
 * `server.ts`.
 */
export async function releaseExpiredReservations(db: Db): Promise<number> {
  const now = new Date();
  const expired = await db.select({ sessionId: demoReservations.sessionId }).from(demoReservations).where(lte(demoReservations.expiresAt, now));
  const sessionIds = [...new Set(expired.map((row) => row.sessionId))];

  let releasedCount = 0;
  for (const sessionId of sessionIds) {
    await db.transaction(async (tx) => {
      await lockCartRow(tx, sessionId);
      const [cartRow] = await tx.select().from(demoCarts).where(eq(demoCarts.sessionId, sessionId)).limit(1);
      if (cartRow && !OPEN_CART_STATUSES.has(cartRow.status)) {
        // Befund 3 (E5-04-Pruefbericht.md §4): der Warenkorb ist durch einen offenen Auftrag
        // gesperrt (z. B. payment_pending) - dessen Reservierungen laufen erst mit der Sitzung
        // selbst ab (releaseAllReservationsTx bei Sitzungsende/-ablauf), nicht durch diesen
        // periodischen 20-Minuten-Reaper. Sonst würde /shop/state Bestand fälschlich wieder als
        // verfügbar melden, obwohl ihn ein zahlbarer Auftrag weiterhin beansprucht.
        return;
      }

      const rows = await tx.select().from(demoReservations).where(and(eq(demoReservations.sessionId, sessionId), lte(demoReservations.expiresAt, now)));
      for (const row of rows) {
        await tx.execute(
          sql`update ${demoStock} set reserved = greatest(0, reserved - ${row.quantity}) where ${demoStock.sessionId} = ${sessionId} and ${demoStock.sku} = ${row.sku}`,
        );
        await tx.delete(demoReservations).where(eq(demoReservations.id, row.id));
        await tx.delete(demoCartItems).where(and(eq(demoCartItems.sessionId, sessionId), eq(demoCartItems.sku, row.sku)));
        releasedCount++;
      }
      if (cartRow && cartRow.status === "reserved") {
        const remaining = await tx.select({ sku: demoCartItems.sku }).from(demoCartItems).where(eq(demoCartItems.sessionId, sessionId));
        await tx
          .update(demoCarts)
          .set({ status: remaining.length > 0 ? "reserved" : "open", version: cartRow.version + 1, updatedAt: now })
          .where(eq(demoCarts.sessionId, sessionId));
      }
    });
  }
  return releasedCount;
}

// =================================================================================================
// Bereinigung (Auftrag E8-12 §8, Restpunkt E8-10 §3): demo_stock/demo_carts/demo_orders/
// demo_operations sind sitzungsbezogen (FK session_id), liefen bisher aber ohne eigene Löschfrist -
// nur `demo_reservations`/`demo_cart_items` liefen bereits über den bestehenden 20-Minuten-
// Reservierungsreaper bzw. cascaden automatisch mit `demo_carts` (Auftrag: Katalog/Bestand OHNE
// Sitzungsbezug, also `demo_products`, bleibt bewusst unberührt). `demo_payment_events` referenziert
// `demo_orders.id` ohne ON DELETE CASCADE - wird deshalb hier vor dem jeweiligen Auftrag mitgelöscht
// (mechanische FK-Notwendigkeit, keine eigene Löschfrist/Reaper-Teilnahme).
// =================================================================================================

const SHOP_DATA_RETENTION_MS = 24 * 60 * 60 * 1000;

export async function computeShopDeleteAfter(db: DbOrTx, sessionId: string): Promise<Date> {
  const [row] = await db.select({ reservedUntil: sessions.reservedUntil }).from(sessions).where(eq(sessions.id, sessionId)).limit(1);
  const budgetEnd = row?.reservedUntil ?? new Date(Date.now() + SHOP_DATA_RETENTION_MS);
  return new Date(budgetEnd.getTime() + SHOP_DATA_RETENTION_MS);
}

/** Verkürzt `deleteAfter` auf Sitzungsende + 24h, aufgerufen an denselben Stellen wie `tightenServiceDataRetention`/`tightenHotelDataRetention`. */
export async function tightenShopDataRetention(db: DbOrTx, sessionId: string, endedAt: Date): Promise<void> {
  const deleteAfter = new Date(endedAt.getTime() + SHOP_DATA_RETENTION_MS);
  await db.update(demoStock).set({ deleteAfter }).where(and(eq(demoStock.sessionId, sessionId), gt(demoStock.deleteAfter, deleteAfter)));
  await db.update(demoCarts).set({ deleteAfter }).where(and(eq(demoCarts.sessionId, sessionId), gt(demoCarts.deleteAfter, deleteAfter)));
  await db.update(demoOrders).set({ deleteAfter }).where(and(eq(demoOrders.sessionId, sessionId), gt(demoOrders.deleteAfter, deleteAfter)));
  await db.update(demoOperations).set({ deleteAfter }).where(and(eq(demoOperations.sessionId, sessionId), gt(demoOperations.deleteAfter, deleteAfter)));
  await db.update(demoShopComplaints).set({ deleteAfter }).where(and(eq(demoShopComplaints.sessionId, sessionId), gt(demoShopComplaints.deleteAfter, deleteAfter)));
  await db
    .update(demoShopRestockNotifications)
    .set({ deleteAfter })
    .where(and(eq(demoShopRestockNotifications.sessionId, sessionId), gt(demoShopRestockNotifications.deleteAfter, deleteAfter)));
}

/** Fristenlauf (Auftrag E8-12 §8): löscht abgelaufene Shop-Fachdaten, analog `expireHotelData`/`expireServiceData`. */
export async function expireShopSessionData(db: Db): Promise<number> {
  const now = new Date();
  const stock = await db.delete(demoStock).where(lte(demoStock.deleteAfter, now)).returning({ sku: demoStock.sku });
  const carts = await db.delete(demoCarts).where(lte(demoCarts.deleteAfter, now)).returning({ sessionId: demoCarts.sessionId });

  const expiredOrders = await db.select({ id: demoOrders.id }).from(demoOrders).where(lte(demoOrders.deleteAfter, now));
  let ordersDeleted = 0;
  if (expiredOrders.length > 0) {
    const orderIds = expiredOrders.map((row) => row.id);
    await db.delete(demoPaymentEvents).where(inArray(demoPaymentEvents.orderId, orderIds));
    ordersDeleted = (await db.delete(demoOrders).where(inArray(demoOrders.id, orderIds)).returning({ id: demoOrders.id })).length;
  }

  const operations = await db.delete(demoOperations).where(lte(demoOperations.deleteAfter, now)).returning({ operationId: demoOperations.operationId });
  const complaints = await db.delete(demoShopComplaints).where(lte(demoShopComplaints.deleteAfter, now)).returning({ id: demoShopComplaints.id });
  const restockNotifications = await db
    .delete(demoShopRestockNotifications)
    .where(lte(demoShopRestockNotifications.deleteAfter, now))
    .returning({ id: demoShopRestockNotifications.id });
  return stock.length + carts.length + ordersDeleted + operations.length + complaints.length + restockNotifications.length;
}

/**
 * Sofortige Löschung bei Einwilligungswiderruf/manuellem Admin-Löschauftrag (Auftrag E8-12 §8),
 * aufgerufen aus `lib/retention.ts` `purgeSessionData` - unabhängig vom Sitzungsszenario (eine
 * Sitzung hat immer genau ein Szenario, `demo_operations` wird hier trotzdem generisch mitgeräumt,
 * weil Service-/Hotel-Schreibpfade dieselbe Tabelle über `withIdempotency` mitnutzen).
 */
export async function purgeShopSessionDataForSession(db: DbOrTx, sessionId: string): Promise<number> {
  const stock = await db.delete(demoStock).where(eq(demoStock.sessionId, sessionId)).returning({ sku: demoStock.sku });

  const orderRows = await db.select({ id: demoOrders.id }).from(demoOrders).where(eq(demoOrders.sessionId, sessionId));
  if (orderRows.length > 0) {
    await db.delete(demoPaymentEvents).where(
      inArray(
        demoPaymentEvents.orderId,
        orderRows.map((row) => row.id),
      ),
    );
  }
  const orders = await db.delete(demoOrders).where(eq(demoOrders.sessionId, sessionId)).returning({ id: demoOrders.id });
  const carts = await db.delete(demoCarts).where(eq(demoCarts.sessionId, sessionId)).returning({ sessionId: demoCarts.sessionId });
  const operations = await db.delete(demoOperations).where(eq(demoOperations.sessionId, sessionId)).returning({ operationId: demoOperations.operationId });
  const complaints = await db.delete(demoShopComplaints).where(eq(demoShopComplaints.sessionId, sessionId)).returning({ id: demoShopComplaints.id });
  const restockNotifications = await db
    .delete(demoShopRestockNotifications)
    .where(eq(demoShopRestockNotifications.sessionId, sessionId))
    .returning({ id: demoShopRestockNotifications.id });
  return stock.length + orders.length + carts.length + operations.length + complaints.length + restockNotifications.length;
}

// =================================================================================================
// Nachbestand (Auftrag E8-12 §3, B-02) - fester Demo-Plan je SKU, relativ zu T0 (Briefing §0.4-Stil
// wie `demo_hotel_room_blocks`/`demo_calendar_blocks`), angewandt beim Kopieren des Sitzungsbestands
// (`lib/events.ts` `copyDemoStockForSession`). Deckt die in der Transkriptanalyse (E8-11 §3, B-02)
// benannten Kategorien mit erwartbarer Unterdeckung ab (Leuchten, Stühle, Hocker) - mindestens ein
// Artikel (`stripe-led`) bewusst ohne Termin ("kein Liefertermin bekannt" muss ehrlich sagbar
// bleiben).
// =================================================================================================

interface ShopRestockPlanEntry {
  /** Tage relativ zu T0, `null` = kein Liefertermin bekannt (dann bleibt auch `qty` `null`). */
  dayOffset: number | null;
  qty: number | null;
}

export const SHOP_RESTOCK_PLAN: Record<string, ShopRestockPlanEntry> = {
  "bosco-hocker": { dayOffset: 5, qty: 25 },
  "luna-stuhl": { dayOffset: 7, qty: 40 },
  "nova-stuhl": { dayOffset: 10, qty: 30 },
  "luma-leuchte": { dayOffset: 14, qty: 50 },
  "vio-tischleuchte": { dayOffset: 21, qty: 60 },
  "stripe-led": { dayOffset: null, qty: null },
};

/** Reine Funktion (Auftrag E8-07 §2-Stil), von `lib/events.ts` `copyDemoStockForSession` je SKU aufgerufen. */
export function computeShopRestockFields(sku: string, t0Date: string | null): { restockExpectedAt: string | null; restockQty: number | null } {
  const plan = SHOP_RESTOCK_PLAN[sku];
  if (!plan || plan.dayOffset === null || !t0Date) {
    return { restockExpectedAt: null, restockQty: null };
  }
  const t0 = parseCivilDate(t0Date);
  return { restockExpectedAt: formatCivilDate(t0Offset(t0, plan.dayOffset)), restockQty: plan.qty };
}

// =================================================================================================
// shop_open_complaint (Auftrag E8-12 §2, B-01 - blockierender Befund aus E8-11 §3)
// =================================================================================================

/** Geschäftszeiten der Reklamationshotline (Auftrag E8-12 §2): Mo-Sa 8-18 Uhr Europe/Budapest - bewusst abweichend von den Mo-Fr-Servicezeiten in `lib/scenario-rules.ts`, deshalb hier eigenständig geführt statt `isBusinessDay` aus `lib/demo-dates.ts` wiederzuverwenden. */
function isShopComplaintBusinessDay(weekday: number): boolean {
  return weekday >= 1 && weekday <= 6;
}

function nextShopComplaintBusinessDate(from: CivilDate): CivilDate {
  let candidate = addCalendarDays(from, 1);
  while (!isShopComplaintBusinessDay(weekdayOf(candidate))) {
    candidate = addCalendarDays(candidate, 1);
  }
  return candidate;
}

export interface ShopComplaintCallbackDue {
  date: CivilDate;
  hour: number;
}

/**
 * "Nächste volle Stunde + 2 Stunden innerhalb der Geschäftszeiten, sonst nächster Geschäftstag
 * 10:00" (Auftrag E8-12 §2). `hour` ist immer eine volle Stunde (0 Minuten) - der Zwei-Stunden-
 * Puffer und die volle-Stunde-Rundung ergeben rechnerisch nie eine andere Minute.
 */
export function computeComplaintCallbackDue(now: Date): ShopComplaintCallbackDue {
  const { date, hour, minute } = civilTimeInBudapest(now);
  const minutesToNextFullHour = minute === 0 ? 60 : 60 - minute;
  const candidateMinuteOfDay = hour * 60 + minute + minutesToNextFullHour + 120;
  const dayShift = Math.floor(candidateMinuteOfDay / 1440);
  const candidateDate = addCalendarDays(date, dayShift);
  const candidateHour = Math.floor(((candidateMinuteOfDay % 1440) + 1440) % 1440 / 60);

  const withinBusinessHours = isShopComplaintBusinessDay(weekdayOf(candidateDate)) && candidateHour >= 8 && candidateHour < 18;
  if (withinBusinessHours) {
    return { date: candidateDate, hour: candidateHour };
  }
  const tooLateToday = isShopComplaintBusinessDay(weekdayOf(candidateDate)) && candidateHour >= 18;
  const isClosedDay = !isShopComplaintBusinessDay(weekdayOf(candidateDate));
  const dueDate = tooLateToday || isClosedDay ? nextShopComplaintBusinessDate(candidateDate) : candidateDate;
  return { date: dueDate, hour: 10 };
}

function formatComplaintCallbackPromise(due: ShopComplaintCallbackDue, lang: Language): string {
  return shopCallbackPromise(weekdayLabel(due.date, lang), due.hour, lang);
}

async function wasOperationAlreadyRecorded(db: Db, operationId: string): Promise<boolean> {
  const [existing] = await db.select({ operationId: demoOperations.operationId }).from(demoOperations).where(eq(demoOperations.operationId, operationId)).limit(1);
  return Boolean(existing);
}

/**
 * Prüft, ob `orderRef` zur aktuellen Sitzung gehört (Auftrag E8-12 §2: "fremder/unbekannter
 * order_ref -> 404-Muster wie foreignOrderIdRejected") - entweder ein in dieser Sitzung selbst
 * angelegter Auftrag (`demo_orders`) oder eine Historienbestellung der gewählten Kundenrolle
 * (`demo_customer_orders`, wie `shop_customer_context` sie zeigt). Ohne gewählte Kundenrolle zählt
 * nur der erste Fall.
 */
async function orderRefBelongsToSession(tx: DbOrTx, sessionId: string, selectedCustomerId: string | null, orderRef: string): Promise<boolean> {
  const [ownOrder] = await tx.select({ id: demoOrders.id }).from(demoOrders).where(and(eq(demoOrders.sessionId, sessionId), eq(demoOrders.id, orderRef))).limit(1);
  if (ownOrder) {
    return true;
  }
  if (!selectedCustomerId) {
    return false;
  }
  const [historyOrder] = await tx
    .select({ orderRef: demoCustomerOrders.orderRef })
    .from(demoCustomerOrders)
    .where(and(eq(demoCustomerOrders.customerId, selectedCustomerId), eq(demoCustomerOrders.orderRef, orderRef)))
    .limit(1);
  return Boolean(historyOrder);
}

/**
 * Serverseitige, deterministische Prioritätsregel (Auftrag E8-12 §2): `high`, wenn
 * `customerMood:"sehr_veraergert"`, ODER `category:"defekt"`, ODER bereits eine Reklamation
 * derselben Sitzung existiert (schließt "desselben order_ref" als Sonderfall ein).
 */
async function deriveComplaintPriority(tx: DbOrTx, sessionId: string, category: ShopComplaintCategory, customerMood: ShopComplaintMood): Promise<ShopComplaintPriority> {
  if (customerMood === "sehr_veraergert" || category === "defekt") {
    return "high";
  }
  const [existing] = await tx.select({ id: demoShopComplaints.id }).from(demoShopComplaints).where(eq(demoShopComplaints.sessionId, sessionId)).limit(1);
  return existing ? "high" : "normal";
}

const COMPLAINT_REF_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
function randomComplaintRefSuffix(length: number): string {
  const bytes = randomBytes(length);
  let out = "";
  for (let i = 0; i < length; i++) {
    out += COMPLAINT_REF_ALPHABET[bytes[i] % COMPLAINT_REF_ALPHABET.length];
  }
  return out;
}

export interface OpenShopComplaintInput {
  operationId: string;
  sessionId: string;
  category: ShopComplaintCategory;
  description: string;
  customerWish: ShopComplaintWish;
  customerMood: ShopComplaintMood;
  orderRef?: string;
  sku?: string;
  requestCallback?: boolean;
  /** Nur für Tests: fester Zeitpunkt für die Rückrufzusage-Berechnung (Standard: echte Uhrzeit). */
  now?: Date;
}

export type OpenShopComplaintResult =
  | {
      ok: true;
      complaintRef: string;
      category: ShopComplaintCategory;
      customerWish: ShopComplaintWish;
      priority: ShopComplaintPriority;
      status: ShopComplaintStatus;
      callbackPromise: string | null;
      alreadyCommitted: boolean;
    }
  | { ok: false; error: "unknown_order" };

/**
 * Nimmt eine Reklamation auf - ausdrücklich auch ohne gewählte Kundenrolle (Gast, dann ohne
 * Bestellzuordnung, Auftrag E8-12 §2). Das Backend gibt nie selbst eine Erstattung/einen Ersatz
 * frei (`nextStepText`/`callbackPromise` benennen nur den Prozess, "die Teamleitung entscheidet").
 */
export async function openShopComplaint(db: Db, input: OpenShopComplaintInput, lang: Language = "de"): Promise<OpenShopComplaintResult> {
  const alreadyCommitted = await wasOperationAlreadyRecorded(db, input.operationId);
  const result = await withIdempotency(db, input.operationId, input.sessionId, "shop_complaint_open", async (tx) => {
    if (input.orderRef) {
      const [session] = await tx.select({ selectedCustomerId: sessions.selectedCustomerId }).from(sessions).where(eq(sessions.id, input.sessionId)).limit(1);
      const belongs = await orderRefBelongsToSession(tx, input.sessionId, session?.selectedCustomerId ?? null, input.orderRef);
      if (!belongs) {
        return { ok: false as const, error: "unknown_order" as const };
      }
    }

    const priority = await deriveComplaintPriority(tx, input.sessionId, input.category, input.customerMood);
    const escalate = Boolean(input.requestCallback) || priority === "high";
    const status: ShopComplaintStatus = escalate ? "escalated" : "open";
    const due = escalate ? computeComplaintCallbackDue(input.now ?? new Date()) : null;
    const callbackDueAt = due ? civilDateTimeToUtc(due.date, due.hour, 0) : null;
    const complaintRef = `RK-${randomComplaintRefSuffix(5)}`;

    await tx.insert(demoShopComplaints).values({
      sessionId: input.sessionId,
      complaintRef,
      orderRef: input.orderRef ?? null,
      sku: input.sku ?? null,
      category: input.category,
      customerWish: input.customerWish,
      description: input.description,
      customerMood: input.customerMood,
      priority,
      status,
      callbackDueAt,
      idempotencyKey: input.operationId,
      deleteAfter: await computeShopDeleteAfter(tx, input.sessionId),
    });
    await markSessionWriteAction(tx, input.sessionId);

    return {
      ok: true as const,
      complaintRef,
      category: input.category,
      customerWish: input.customerWish,
      priority,
      status,
      callbackPromise: due ? formatComplaintCallbackPromise(due, lang) : null,
      alreadyCommitted: false,
    };
  });
  if (!result.ok) {
    return result;
  }
  return { ...result, alreadyCommitted };
}

// =================================================================================================
// shop_notify_restock (Auftrag E8-12 §3, B-02)
// =================================================================================================

const RESTOCK_REF_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
function randomRestockRefSuffix(length: number): string {
  const bytes = randomBytes(length);
  let out = "";
  for (let i = 0; i < length; i++) {
    out += RESTOCK_REF_ALPHABET[bytes[i] % RESTOCK_REF_ALPHABET.length];
  }
  return out;
}

export interface NotifyRestockInput {
  operationId: string;
  sessionId: string;
  sku: string;
  quantity: number;
  channel: ShopNotifyRestockChannel;
}

export type NotifyRestockResult =
  | {
      ok: true;
      notificationRef: string;
      sku: string;
      quantity: number;
      expectedAt: string | null;
      channel: ShopNotifyRestockChannel;
      confirmationText: string;
      alreadyCommitted: boolean;
    }
  | { ok: false; error: "unknown_sku" | "no_restock_planned" };

/** Demo: keine echten Kontaktdaten - die Benachrichtigung wird dem Demo-Kundenkonto bzw. "Gast" zugeordnet (Auftrag E8-12 §3). */
export async function notifyRestock(db: Db, input: NotifyRestockInput, lang: Language = "de"): Promise<NotifyRestockResult> {
  const alreadyCommitted = await wasOperationAlreadyRecorded(db, input.operationId);
  const result = await withIdempotency(db, input.operationId, input.sessionId, "shop_restock_notify", async (tx) => {
    const [stockRow] = await tx
      .select({ restockExpectedAt: demoStock.restockExpectedAt, name: demoProducts.name })
      .from(demoStock)
      .innerJoin(demoProducts, eq(demoProducts.sku, demoStock.sku))
      .where(and(eq(demoStock.sessionId, input.sessionId), eq(demoStock.sku, input.sku)))
      .limit(1);
    if (!stockRow) {
      return { ok: false as const, error: "unknown_sku" as const };
    }
    if (!stockRow.restockExpectedAt) {
      return { ok: false as const, error: "no_restock_planned" as const };
    }

    const [session] = await tx.select({ selectedCustomerId: sessions.selectedCustomerId }).from(sessions).where(eq(sessions.id, input.sessionId)).limit(1);
    const recipientLabel = shopRestockRecipientLabel(Boolean(session?.selectedCustomerId), lang);
    const channelLabel = shopRestockChannelLabel(input.channel === "email" ? "email" : "callback", recipientLabel, lang);
    const notificationRef = `NB-${randomRestockRefSuffix(5)}`;
    const confirmationText = shopRestockConfirmationText(input.quantity, productNameText(input.sku, stockRow.name, lang), stockRow.restockExpectedAt, channelLabel, lang);

    await tx.insert(demoShopRestockNotifications).values({
      sessionId: input.sessionId,
      notificationRef,
      sku: input.sku,
      quantity: input.quantity,
      channel: input.channel,
      expectedAt: stockRow.restockExpectedAt,
      idempotencyKey: input.operationId,
      deleteAfter: await computeShopDeleteAfter(tx, input.sessionId),
    });

    return {
      ok: true as const,
      notificationRef,
      sku: input.sku,
      quantity: input.quantity,
      expectedAt: stockRow.restockExpectedAt,
      channel: input.channel,
      confirmationText,
      alreadyCommitted: false,
    };
  });
  if (!result.ok) {
    return result;
  }
  return { ...result, alreadyCommitted };
}
