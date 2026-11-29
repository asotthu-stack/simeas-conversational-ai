import { and, eq, inArray, sql } from "drizzle-orm";
import { ConfigError, loadConfig } from "./config.js";
import { createDbClient } from "./db/client.js";
import { demoCalendarBlocks, demoCalendarResources, demoCustomerOrders, demoCustomers, demoHotelParkingBlocks, demoHotelRoomBlocks, demoHotelRooms, demoProducts, demoRoles } from "./db/schema.js";
import { EMOTIVE_ROLES } from "./seed-data/emotive.js";
import { HOTEL_FAMILY_FULLY_BOOKED_DAY_OFFSET, HOTEL_PARKING_FULLY_BOOKED_DAY_OFFSET, HOTEL_ROLES, HOTEL_ROOMS } from "./seed-data/hotel.js";
import { SUPPORT_BLOCK_DAY_OFFSETS, SUPPORT_CALENDAR_RESOURCES, SUPPORT_ROLES } from "./seed-data/support.js";
import { TECH_CALENDAR_RESOURCES, TECH_CALLBACK_FULLY_BOOKED_DAY_OFFSET, TECH_ROLES } from "./seed-data/techsupport.js";

/**
 * 12 Produkte aus apps/web/src/demo/mock/catalog.ts (gleiche SKUs/Namen/Preise/Bestände,
 * siehe Auftrag E4-01 §1). Preise dort in Euro mit Nachkommastellen, hier als price_cents.
 */
const CATALOG: Array<{
  sku: string;
  name: string;
  description: string;
  category: string;
  priceCents: number;
  physical: number;
  reserved: number;
  compatibleWith: string[];
}> = [
  {
    sku: "luna-stuhl",
    name: "Luna Stuhl",
    description: "shop.product.luna-stuhl.description",
    category: "seating",
    priceCents: 22900,
    physical: 24,
    reserved: 0,
    compatibleWith: ["bodengleiter-set"],
  },
  {
    sku: "nova-stuhl",
    name: "Nova Stuhl",
    description: "shop.product.nova-stuhl.description",
    category: "seating",
    priceCents: 25900,
    physical: 16,
    reserved: 0,
    compatibleWith: ["bodengleiter-set"],
  },
  {
    sku: "bosco-hocker",
    name: "Bosco Hocker",
    description: "shop.product.bosco-hocker.description",
    category: "seating",
    priceCents: 13900,
    physical: 9,
    reserved: 0,
    compatibleWith: ["bodengleiter-set"],
  },
  {
    sku: "arc-tisch",
    name: "Arc Tisch",
    description: "shop.product.arc-tisch.description",
    category: "tables",
    priceCents: 89900,
    physical: 8,
    reserved: 0,
    compatibleWith: [],
  },
  {
    sku: "lino-beistelltisch",
    name: "Lino Beistelltisch",
    description: "shop.product.lino-beistelltisch.description",
    category: "tables",
    priceCents: 21900,
    physical: 14,
    reserved: 0,
    compatibleWith: [],
  },
  {
    sku: "dena-schreibtisch",
    name: "Dena Schreibtisch",
    description: "shop.product.dena-schreibtisch.description",
    category: "tables",
    priceCents: 44900,
    physical: 3,
    reserved: 0,
    compatibleWith: [],
  },
  {
    sku: "luma-leuchte",
    name: "Luma Leuchte",
    description: "shop.product.luma-leuchte.description",
    category: "lighting",
    priceCents: 14900,
    physical: 16,
    reserved: 0,
    compatibleWith: [],
  },
  {
    sku: "vio-tischleuchte",
    name: "Vio Tischleuchte",
    description: "shop.product.vio-tischleuchte.description",
    category: "lighting",
    priceCents: 8900,
    physical: 21,
    reserved: 0,
    compatibleWith: [],
  },
  {
    sku: "stripe-led",
    name: "Stripe LED",
    description: "shop.product.stripe-led.description",
    category: "lighting",
    priceCents: 5900,
    physical: 30,
    reserved: 0,
    compatibleWith: [],
  },
  {
    sku: "regal-stipa",
    name: "Regal Stipa",
    description: "shop.product.regal-stipa.description",
    category: "accessories",
    priceCents: 32900,
    physical: 0,
    reserved: 0,
    compatibleWith: [],
  },
  {
    sku: "bodengleiter-set",
    name: "Bodengleiter-Set",
    description: "shop.product.bodengleiter-set.description",
    category: "accessories",
    priceCents: 1290,
    physical: 40,
    reserved: 0,
    compatibleWith: [],
  },
  {
    sku: "kissenset-leinen",
    name: "Kissenset Leinen",
    description: "shop.product.kissenset-leinen.description",
    category: "accessories",
    priceCents: 3450,
    physical: 18,
    reserved: 0,
    compatibleWith: [],
  },
];

/**
 * 2 fiktive Kundenrollen mit Bestellhistorie (Konzept §15.1/§15.2), Ursprung:
 * apps/web/src/demo/mock/customers.ts. Anders als dort (i18n-Schlüssel) stehen
 * hier lesbare deutsche Texte, weil `shop_customer_context` sie direkt an den
 * sprechenden Agenten zurückgibt (Auftrag E5-01).
 */
const CUSTOMERS: Array<{ id: string; name: string; segment: string; note: string }> = [
  { id: "max-mustermann", name: "Max Mustermann", segment: "Privatkunde", note: "Bevorzugt skandinavisches Design." },
  { id: "erika-beispiel", name: "Erika Beispiel", segment: "Gewerbekunde", note: "Richtet ein kleines Büro ein." },
];

const CUSTOMER_ORDERS: Array<{ orderRef: string; customerId: string; orderDate: string; items: Array<{ sku: string; name: string; quantity: number }> }> = [
  {
    orderRef: "DEMO-1042",
    customerId: "max-mustermann",
    orderDate: "2026-06-12",
    items: [{ sku: "arc-tisch", name: "Arc Tisch", quantity: 1 }],
  },
  {
    orderRef: "DEMO-0877",
    customerId: "erika-beispiel",
    orderDate: "2026-05-03",
    items: [
      { sku: "vio-tischleuchte", name: "Vio Tischleuchte", quantity: 2 },
      { sku: "kissenset-leinen", name: "Kissenset Leinen", quantity: 1 },
    ],
  },
];

async function main(): Promise<void> {
  let config;
  try {
    config = loadConfig();
  } catch (error) {
    if (error instanceof ConfigError) {
      console.error(error.message);
      process.exitCode = 1;
      return;
    }
    throw error;
  }

  const { db, close } = createDbClient(config.DATABASE_URL);
  try {
    for (const product of CATALOG) {
      await db
        .insert(demoProducts)
        .values(product)
        .onConflictDoUpdate({
          target: demoProducts.sku,
          set: {
            name: product.name,
            description: product.description,
            category: product.category,
            priceCents: product.priceCents,
            physical: product.physical,
            reserved: product.reserved,
            compatibleWith: product.compatibleWith,
          },
        });
    }
    const [{ count }] = await db.execute<{ count: string }>(sql`select count(*)::text as count from ${demoProducts}`);
    console.log(`Demo-Katalog geseedet (${config.SIMEAS_ENV}): ${CATALOG.length} Produkte verarbeitet, ${count} insgesamt in demo_products.`);

    for (const customer of CUSTOMERS) {
      await db
        .insert(demoCustomers)
        .values(customer)
        .onConflictDoUpdate({ target: demoCustomers.id, set: { name: customer.name, segment: customer.segment, note: customer.note } });
    }
    await db.delete(demoCustomerOrders).where(
      inArray(
        demoCustomerOrders.customerId,
        CUSTOMERS.map((c) => c.id),
      ),
    );
    if (CUSTOMER_ORDERS.length > 0) {
      await db.insert(demoCustomerOrders).values(CUSTOMER_ORDERS);
    }
    console.log(`Demo-Kunden geseedet (${config.SIMEAS_ENV}): ${CUSTOMERS.length} Kunden, ${CUSTOMER_ORDERS.length} Historien-Aufträge.`);

    for (const role of SUPPORT_ROLES) {
      await db
        .insert(demoRoles)
        .values(role)
        .onConflictDoUpdate({ target: demoRoles.id, set: { scenario: "support", displayName: role.displayName, summary: role.summary, contact: role.contact, seed: role.seed } });
    }
    console.log(`Service-Rollen geseedet (${config.SIMEAS_ENV}): ${SUPPORT_ROLES.length} Rollen (support).`);

    for (const resource of SUPPORT_CALENDAR_RESOURCES) {
      await db
        .insert(demoCalendarResources)
        .values(resource)
        .onConflictDoUpdate({ target: [demoCalendarResources.scenario, demoCalendarResources.resourceKey], set: { displayName: resource.displayName, businessHours: resource.businessHours, slotMinutes: resource.slotMinutes } });
    }
    // Delete-then-insert statt Upsert (Auftrag E8-03 §2): demo_calendar_blocks hat keinen
    // natürlichen Unique-Schlüssel außer der zufälligen id (analog demo_customer_orders oben) -
    // ein erneuter Seed-Lauf ersetzt die geteilten Team-A-Blöcke vollständig statt sie zu duplizieren.
    await db.delete(demoCalendarBlocks).where(and(eq(demoCalendarBlocks.scenario, "support"), eq(demoCalendarBlocks.resourceKey, "team-a")));
    await db.insert(demoCalendarBlocks).values(
      SUPPORT_BLOCK_DAY_OFFSETS.map((dayOffset) => ({
        scenario: "support",
        resourceKey: "team-a",
        dayOffset,
        startMinute: 15 * 60 + 30,
        endMinute: 17 * 60,
        label: "Bestehender Kundentermin (Muster GmbH)",
      })),
    );
    console.log(`Service-Kalender geseedet (${config.SIMEAS_ENV}): ${SUPPORT_CALENDAR_RESOURCES.length} Ressourcen, ${SUPPORT_BLOCK_DAY_OFFSETS.length} Team-A-Blöcke.`);

    for (const role of TECH_ROLES) {
      await db
        .insert(demoRoles)
        .values(role)
        .onConflictDoUpdate({ target: demoRoles.id, set: { scenario: "techsupport", displayName: role.displayName, summary: role.summary, contact: role.contact, seed: role.seed } });
    }
    console.log(`Technik-Rollen geseedet (${config.SIMEAS_ENV}): ${TECH_ROLES.length} Rollen (techsupport).`);

    for (const resource of TECH_CALENDAR_RESOURCES) {
      await db
        .insert(demoCalendarResources)
        .values(resource)
        .onConflictDoUpdate({ target: [demoCalendarResources.scenario, demoCalendarResources.resourceKey], set: { displayName: resource.displayName, businessHours: resource.businessHours, slotMinutes: resource.slotMinutes } });
    }
    // Delete-then-insert wie beim Service-Kalender (Auftrag E8-03 §2-Muster): demo_calendar_blocks
    // hat keinen natürlichen Unique-Schlüssel außer der zufälligen id.
    await db.delete(demoCalendarBlocks).where(and(eq(demoCalendarBlocks.scenario, "techsupport"), eq(demoCalendarBlocks.resourceKey, "support-agent")));
    await db.insert(demoCalendarBlocks).values([
      {
        scenario: "techsupport",
        resourceKey: "support-agent",
        dayOffset: TECH_CALLBACK_FULLY_BOOKED_DAY_OFFSET,
        startMinute: 9 * 60,
        endMinute: 17 * 60,
        label: "Vollständig ausgebuchter Demo-Tag",
      },
    ]);
    console.log(`Technik-Kalender geseedet (${config.SIMEAS_ENV}): ${TECH_CALENDAR_RESOURCES.length} Ressource, 1 vollständig belegter Demo-Tag.`);

    for (const room of HOTEL_ROOMS) {
      await db.insert(demoHotelRooms).values(room).onConflictDoUpdate({ target: demoHotelRooms.roomId, set: { category: room.category, accessible: room.accessible } });
    }
    console.log(`Hotel-Zimmerbestand geseedet (${config.SIMEAS_ENV}): ${HOTEL_ROOMS.length} Zimmer.`);

    for (const role of HOTEL_ROLES) {
      await db
        .insert(demoRoles)
        .values(role)
        .onConflictDoUpdate({ target: demoRoles.id, set: { scenario: "hotel", displayName: role.displayName, summary: role.summary, contact: role.contact, seed: role.seed } });
    }
    console.log(`Hotel-Rollen geseedet (${config.SIMEAS_ENV}): ${HOTEL_ROLES.length} Rollen (hotel).`);

    // Delete-then-insert (Auftrag E8-07 §1-Muster wie demo_calendar_blocks): kein natürlicher
    // Unique-Schlüssel außer der zufälligen id - ein erneuter Seed-Lauf ersetzt den
    // Belegungsplan vollständig statt ihn zu duplizieren.
    const familyRoomIds = HOTEL_ROOMS.filter((r) => r.category === "family").map((r) => r.roomId);
    await db.delete(demoHotelRoomBlocks).where(inArray(demoHotelRoomBlocks.roomId, familyRoomIds));
    await db.insert(demoHotelRoomBlocks).values(familyRoomIds.map((roomId) => ({ roomId, dayOffset: HOTEL_FAMILY_FULLY_BOOKED_DAY_OFFSET })));

    await db.delete(demoHotelParkingBlocks).where(eq(demoHotelParkingBlocks.dayOffset, HOTEL_PARKING_FULLY_BOOKED_DAY_OFFSET));
    await db.insert(demoHotelParkingBlocks).values({ dayOffset: HOTEL_PARKING_FULLY_BOOKED_DAY_OFFSET, occupiedCount: 12 });
    console.log(
      `Hotel-Belegungsplan geseedet (${config.SIMEAS_ENV}): ${familyRoomIds.length} Familienzimmer voll an T0+${HOTEL_FAMILY_FULLY_BOOKED_DAY_OFFSET}, Parkplatz voll an T0+${HOTEL_PARKING_FULLY_BOOKED_DAY_OFFSET}.`,
    );

    for (const role of EMOTIVE_ROLES) {
      await db
        .insert(demoRoles)
        .values(role)
        .onConflictDoUpdate({ target: demoRoles.id, set: { scenario: "emotive", displayName: role.displayName, summary: role.summary, contact: role.contact, seed: role.seed } });
    }
    console.log(`Emotive-Rollen geseedet (${config.SIMEAS_ENV}): ${EMOTIVE_ROLES.length} Startkarten (emotive).`);
  } finally {
    await close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
