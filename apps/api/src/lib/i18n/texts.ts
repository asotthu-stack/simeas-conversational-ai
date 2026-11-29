/**
 * Serverseitiger Textkatalog (Auftrag E10-02b §1.2, Ungarisch ergänzt in E11-02a §1) für alle
 * menschenlesbaren Texte in Werkzeugantworten (`routes/internal.ts`, `lib/hotel.ts`,
 * `lib/service.ts`, `lib/shop.ts`, `lib/tech-simulator.ts`, `routes/*-session.ts`) - Wochentage/
 * Datumsangaben bleiben in `lib/i18n/dates.ts`. Deutsche/englische Werte sind überall
 * byte-identisch zum vorherigen Text (Abnahmekriterium: bestehende Tests unverändert grün).
 * Technische Werte (IDs, SKUs, Referenzen, Enum-Codes, Feldnamen) werden hier NICHT behandelt -
 * die bleiben in allen Sprachen gleich und werden außerhalb dieses Katalogs direkt durchgereicht.
 */

import type { HotelCategory, HotelGuestRequestType, Language, TechTestType } from "@simeas/shared";
import { EMOTIVE_ROLES } from "../../seed-data/emotive.js";
import type { EmotiveAppointmentKind } from "../scenario-rules.js";

type Lang = Language;
type ByLang<T> = Record<Lang, T>;

// =================================================================================================
// Geteilt über mehrere Szenarien
// =================================================================================================

export const PLEASE_SELECT_GUEST_ROLE: ByLang<string> = {
  de: "Bitte zuerst eine Gästerolle wählen.",
  en: "Please select a guest role first.",
  hu: "Kérjük, először válasszon vendégszerepet.",
};

export const PLEASE_SELECT_CUSTOMER_ROLE: ByLang<string> = {
  de: "Bitte zuerst eine Kundenrolle wählen.",
  en: "Please select a customer role first.",
  hu: "Kérjük, először válasszon ügyfélszerepet.",
};

export const DEMO_CONFIRMATION_LABEL: ByLang<string> = {
  de: "Demo-Bestätigung – nicht versendet",
  en: "Demo confirmation – not sent",
  hu: "Demóvisszaigazolás – nem került elküldésre",
};

export const UNKNOWN_ORDER_ID: ByLang<string> = {
  de: "Unbekannte Auftrags-ID.",
  en: "Unknown order ID.",
  hu: "Ismeretlen megrendelés-azonosító.",
};

export const UNKNOWN_DEVICE_ID: ByLang<string> = {
  de: "Unbekannte Geräte-ID.",
  en: "Unknown device ID.",
  hu: "Ismeretlen eszközazonosító.",
};

// =================================================================================================
// Hotel (lib/hotel.ts, routes/internal.ts hotel/*)
// =================================================================================================

export const HOTEL_REASON_MESSAGES: ByLang<Record<string, string>> = {
  de: {
    invalid_dates: "Anreise- und Abreisedatum passen nicht zusammen oder liegen in der Vergangenheit.",
    too_many_nights: "Ein Aufenthalt darf höchstens sieben Nächte umfassen.",
    too_many_persons: "Eine Buchung umfasst höchstens vier Personen.",
    occupancy_exceeded: "Diese Personenzahl passt nicht in die gewählte Kategorie.",
    no_availability: "Für diesen Zeitraum ist kein passendes Zimmer verfügbar.",
    parking_unavailable: "Das Zimmer wäre frei, aber es ist kein Parkplatz mehr verfügbar.",
    unknown_booking: "Unbekannte Buchung.",
    quote_expired: "Das Angebot ist abgelaufen, bitte neu anfragen.",
    quote_not_found: "Unbekanntes Angebot.",
    quote_mismatch: "Das Angebot passt nicht zu dieser Anfrage.",
    stale_version: "Die Buchung hat sich zwischenzeitlich geändert.",
    too_late_to_change: "Änderungen sind nur bis 18:00 Uhr am Vortag der Anreise kostenfrei möglich.",
    too_late_to_cancel: "Stornierungen sind nur bis 18:00 Uhr am Vortag der Anreise kostenfrei möglich - bitte an die Rezeption wenden.",
    booking_checked_in: "Ein eingecheckter Aufenthalt kann nicht mehr automatisch geändert werden.",
    not_confirmed: "Ohne Zustimmung wird keine Buchung vorgenommen.",
  },
  en: {
    invalid_dates: "Arrival and departure date don't match up, or lie in the past.",
    too_many_nights: "A stay may cover at most seven nights.",
    too_many_persons: "A booking covers at most four people.",
    occupancy_exceeded: "This number of people doesn't fit the selected category.",
    no_availability: "No matching room is available for this period.",
    parking_unavailable: "The room would be free, but no parking space is available anymore.",
    unknown_booking: "Unknown booking.",
    quote_expired: "The quote has expired, please request a new one.",
    quote_not_found: "Unknown quote.",
    quote_mismatch: "The quote doesn't match this request.",
    stale_version: "The booking has changed in the meantime.",
    too_late_to_change: "Changes are only free of charge until 18:00 on the day before arrival.",
    too_late_to_cancel: "Cancellations are only free of charge until 18:00 on the day before arrival - please contact reception.",
    booking_checked_in: "A checked-in stay can no longer be changed automatically.",
    not_confirmed: "Without consent, no booking is made.",
  },
  hu: {
    invalid_dates: "Az érkezés és az elutazás dátuma nem egyeztethető össze, vagy a múltban van.",
    too_many_nights: "Egy tartózkodás legfeljebb hét éjszakára szólhat.",
    too_many_persons: "Egy foglalás legfeljebb négy főre vonatkozhat.",
    occupancy_exceeded: "Ez a létszám nem fér el a kiválasztott kategóriában.",
    no_availability: "Erre az időszakra nincs elérhető megfelelő szoba.",
    parking_unavailable: "A szoba szabad lenne, de parkolóhely már nem áll rendelkezésre.",
    unknown_booking: "Ismeretlen foglalás.",
    quote_expired: "Az ajánlat lejárt, kérjük, kérjen újat.",
    quote_not_found: "Ismeretlen ajánlat.",
    quote_mismatch: "Az ajánlat nem egyezik ezzel a kéréssel.",
    stale_version: "A foglalás a közben megváltozott.",
    too_late_to_change: "Módosítás díjmentesen csak az érkezés előtti napon 18:00 óráig lehetséges.",
    too_late_to_cancel: "Lemondás díjmentesen csak az érkezés előtti napon 18:00 óráig lehetséges - kérjük, forduljon a recepcióhoz.",
    booking_checked_in: "Egy már bejelentkezett tartózkodás automatikusan többé nem módosítható.",
    not_confirmed: "Jóváhagyás nélkül nem történik foglalás.",
  },
};

export const HOTEL_NO_MATCHING_CATEGORY: ByLang<string> = {
  de: "Für diesen Zeitraum ist keine passende Kategorie verfügbar.",
  en: "No matching category is available for this period.",
  hu: "Erre az időszakra nem áll rendelkezésre megfelelő kategória.",
};

export const HOTEL_CATEGORY_LABEL: ByLang<Record<HotelCategory, string>> = {
  de: {
    single: "Einzelzimmer",
    comfort_double: "Komfort-Doppelzimmer",
    superior_double: "Superior-Doppelzimmer",
    family: "Familienzimmer",
  },
  en: {
    single: "Single room",
    comfort_double: "Comfort double room",
    superior_double: "Superior double room",
    family: "Family room",
  },
  hu: {
    single: "egyágyas szoba",
    comfort_double: "Komfort kétágyas szoba",
    superior_double: "Superior kétágyas szoba",
    family: "családi szoba",
  },
};

export const HOTEL_NIGHTS_WORD: ByLang<string> = { de: "Nacht/Nächte", en: "night(s)", hu: "éjszaka" };
export const HOTEL_BREAKFAST_WORD: ByLang<string> = { de: "Frühstück", en: "Breakfast", hu: "Reggeli" };
export const HOTEL_PARKING_WORD: ByLang<string> = { de: "Parkplatz", en: "Parking", hu: "Parkolás" };

export const HOTEL_ACCESSIBLE_NOTE: ByLang<string> = {
  de: "2 von 12 Zimmern sind stufenlos zugänglich, ebenerdig begehbares Bad.",
  en: "2 of 12 rooms are step-free accessible, with a walk-in bathroom.",
  hu: "A 12 szobából 2 lépcsőmentesen akadálymentes, küszöb nélküli fürdővel.",
};

export const HOTEL_GUEST_REQUEST_LABEL: ByLang<Record<HotelGuestRequestType, string>> = {
  de: { late_arrival: "Anreisehinweis", late_checkout: "Late-Checkout-Anfrage", reception_callback: "Rezeptionsanfrage" },
  en: { late_arrival: "Arrival notice", late_checkout: "Late check-out request", reception_callback: "Reception request" },
  hu: { late_arrival: "Érkezési értesítés", late_checkout: "Késői kijelentkezés kérése", reception_callback: "Recepciós megkeresés" },
};

export const HOTEL_GUEST_REQUEST_STATUS_WORD: ByLang<{ noted: string; forwarded: string }> = {
  de: { noted: "vermerkt", forwarded: "an Rezeption weitergeleitet" },
  en: { noted: "noted", forwarded: "forwarded to reception" },
  hu: { noted: "rögzítve", forwarded: "a recepcióhoz továbbítva" },
};

export function hotelContextMessage(bookingsCount: number, requestsCount: number, lang: Lang): string {
  if (lang === "en") return `${bookingsCount} booking(s), ${requestsCount} open guest request(s).`;
  if (lang === "hu") return `${bookingsCount} foglalás, ${requestsCount} nyitott vendégkérés.`;
  return `${bookingsCount} Buchung(en), ${requestsCount} offene Gästewunsch/-wünsche.`;
}

export function hotelAvailabilityMessage(availableCount: number, totalCount: number, lang: Lang): string {
  if (lang === "en") return `${availableCount} of ${totalCount} checked categories available.`;
  if (lang === "hu") return `${availableCount} elérhető a ${totalCount} ellenőrzött kategóriából.`;
  return `${availableCount} von ${totalCount} geprüften Kategorien verfügbar.`;
}

export function hotelQuoteMessage(quoteId: string, totalEur: number, expiresAt: string, lang: Lang): string {
  if (lang === "en") return `Quote ${quoteId}: ${totalEur} €, valid until ${expiresAt}.`;
  if (lang === "hu") return `Ajánlat ${quoteId}: ${totalEur} €, érvényes ${expiresAt}-ig.`;
  return `Angebot ${quoteId}: ${totalEur} €, gültig bis ${expiresAt}.`;
}

export function hotelCommitMessage(bookingId: string, alreadyCommitted: boolean, lang: Lang): string {
  if (lang === "en") {
    return alreadyCommitted ? `Booking ${bookingId} was already confirmed.` : `Demo reservation ${bookingId} confirmed.`;
  }
  if (lang === "hu") {
    return alreadyCommitted ? `A ${bookingId} foglalás már megerősítve volt.` : `A ${bookingId} demófoglalás megerősítve.`;
  }
  return alreadyCommitted ? `Buchung ${bookingId} war bereits bestätigt.` : `Demo-Reservierung ${bookingId} bestätigt.`;
}

export function hotelCancelMessage(bookingId: string, lang: Lang): string {
  if (lang === "en") return `Booking ${bookingId} cancelled.`;
  if (lang === "hu") return `A ${bookingId} foglalás lemondva.`;
  return `Buchung ${bookingId} storniert.`;
}

export function hotelGuestRequestMessage(noted: boolean, lang: Lang): string {
  if (lang === "en") {
    return noted ? "Arrival notice noted." : "Request forwarded to reception.";
  }
  if (lang === "hu") {
    return noted ? "Érkezési értesítés rögzítve." : "A kérés továbbítva a recepcióhoz.";
  }
  return noted ? "Anreisehinweis vermerkt." : "Anfrage an die Rezeption weitergeleitet.";
}

export function hotelOutboxBookingDetail(bookingId: string, totalEur: number, lang: Lang): string {
  if (lang === "en") return `${bookingId}: Demo reservation confirmed (${totalEur} €).`;
  if (lang === "hu") return `${bookingId}: demófoglalás megerősítve (${totalEur} €).`;
  return `${bookingId}: Demo-Reservierung bestätigt (${totalEur} €).`;
}

export function hotelOutboxGuestRequestDetail(requestId: string, type: HotelGuestRequestType, noted: boolean, lang: Lang): string {
  const typeLabel = HOTEL_GUEST_REQUEST_LABEL[lang][type];
  const statusWord = noted ? HOTEL_GUEST_REQUEST_STATUS_WORD[lang].noted : HOTEL_GUEST_REQUEST_STATUS_WORD[lang].forwarded;
  return `${requestId}: ${typeLabel} ${statusWord}.`;
}

// =================================================================================================
// Service-Hotline (lib/service.ts, routes/internal.ts service/*, routes/service-session.ts)
// =================================================================================================

export const SERVICE_REASON_MESSAGES: ByLang<Record<string, string>> = {
  de: {
    order_not_completed: "Dieser Auftrag ist noch nicht als erledigt gespeichert.",
    no_service_record: "Zu diesem Auftrag liegt kein abgeschlossener Einsatz vor.",
    window_expired: "Die Nachbesserungsfrist von 7 Kalendertagen ist abgelaufen.",
    already_remediated: "Für diesen Auftrag wurde bereits eine kostenlose Nachbesserung vereinbart.",
    within_remediation_window: "Nachbesserung ist innerhalb der Frist möglich.",
    callback_requested: "Rückrufanfrage aufgenommen.",
  },
  en: {
    order_not_completed: "This order is not yet recorded as completed.",
    no_service_record: "There is no completed service record for this order.",
    window_expired: "The 7-calendar-day follow-up window has expired.",
    already_remediated: "A free follow-up service has already been arranged for this order.",
    within_remediation_window: "A follow-up service is possible within the deadline.",
    callback_requested: "Callback request recorded.",
  },
  hu: {
    order_not_completed: "Ez a megrendelés még nincs elkészültként rögzítve.",
    no_service_record: "Ehhez a megrendeléshez nincs lezárt szolgáltatási bejegyzés.",
    window_expired: "A 7 naptári napos utótakarítási határidő lejárt.",
    already_remediated: "Ehhez a megrendeléshez már megállapodtak egy díjmentes utótakarításban.",
    within_remediation_window: "Utótakarítás a határidőn belül lehetséges.",
    callback_requested: "Visszahívási kérés rögzítve.",
  },
};

export const SERVICE_NO_SLOTS: ByLang<string> = {
  de: "Keine freien Termine im gesuchten Zeitraum.",
  en: "No available appointments in the requested period.",
  hu: "Nincs szabad időpont a keresett időszakban.",
};

export const SERVICE_COMMIT_FAILED: ByLang<string> = {
  de: "Termin konnte nicht gebucht werden.",
  en: "The appointment could not be booked.",
  hu: "Az időpontot nem sikerült lefoglalni.",
};

export const SERVICE_CASE_COMMIT_CONFIRMED: ByLang<string> = {
  de: "Kostenloser Nachbesserungstermin bestätigt.",
  en: "Free follow-up appointment confirmed.",
  hu: "Díjmentes utótakarítási időpont megerősítve.",
};

export const SERVICE_FREE_FOLLOW_UP_FOR: ByLang<string> = {
  de: "kostenlose Nachbesserung zu",
  en: "free follow-up service for",
  hu: "díjmentes utótakarítás ehhez:",
};

export const DEMO_OBJECT_LABEL: ByLang<string> = {
  de: "Demo-Objekt",
  en: "Demo object",
  hu: "Demóobjektum",
};

export function serviceContextMessage(orderCount: number, lang: Lang): string {
  if (lang === "en") {
    return orderCount > 0 ? `${orderCount} case(s) found` : "No previous cases for this role";
  }
  if (lang === "hu") {
    return orderCount > 0 ? `${orderCount} ügy található` : "Nincs korábbi ügy ehhez a szerephez";
  }
  return orderCount > 0 ? `${orderCount} Vorgang/Vorgänge gefunden` : "Keine bisherigen Vorgänge für diese Rolle";
}

export function serviceSlotsMessage(count: number, lang: Lang): string {
  if (lang === "en") return `${count} available appointment(s) found`;
  if (lang === "hu") return `${count} szabad időpont található`;
  return `${count} freie Termine gefunden`;
}

export function serviceCommitOrderMessage(orderRef: string, priceEur: number, lang: Lang): string {
  if (lang === "en") return `Appointment confirmed: ${orderRef}, ${priceEur} EUR.`;
  if (lang === "hu") return `Időpont megerősítve: ${orderRef}, ${priceEur} EUR.`;
  return `Termin bestätigt: ${orderRef}, ${priceEur} EUR.`;
}

// =================================================================================================
// Shop (lib/shop.ts, routes/internal.ts shop/*)
// =================================================================================================

export const SHOP_COMPLAINT_REASON_MESSAGES: ByLang<Record<string, string>> = {
  de: { unknown_order: "Diese Bestellnummer ist in dieser Sitzung nicht bekannt." },
  en: { unknown_order: "This order number isn't known in this session." },
  hu: { unknown_order: "Ez a rendelésszám nem ismert ebben a beszélgetésben." },
};

export const SHOP_RESTOCK_REASON_MESSAGES: ByLang<Record<string, string>> = {
  de: {
    unknown_sku: "Unbekannte Artikelnummer.",
    no_restock_planned: "Für diesen Artikel liegt in dieser Demo kein Liefertermin vor.",
  },
  en: {
    unknown_sku: "Unknown item number.",
    no_restock_planned: "No delivery date is available for this item in this demo.",
  },
  hu: {
    unknown_sku: "Ismeretlen cikkszám.",
    no_restock_planned: "Ehhez a cikkhez ebben a demóban nincs megadott szállítási határidő.",
  },
};

export function shopNextStepText(escalated: boolean, lang: Lang): string {
  if (lang === "en") {
    return escalated ? "The case was escalated to the team lead." : "The case is being reviewed by the team lead; you'll hear back once it's processed.";
  }
  if (lang === "hu") {
    return escalated ? "Az ügyet továbbították a csoportvezetőhöz." : "Az ügyet a csoportvezető vizsgálja, a feldolgozás után visszajelzést kap.";
  }
  return escalated ? "Der Vorgang wurde an die Teamleitung eskaliert." : "Der Vorgang wird von der Teamleitung geprüft, eine Rückmeldung erfolgt nach Bearbeitung.";
}

export function shopComplaintMessage(complaintRef: string, priority: string, lang: Lang): string {
  if (lang === "en") return `Complaint ${complaintRef} registered (priority ${priority}).`;
  if (lang === "hu") return `A ${complaintRef} reklamáció rögzítve (prioritás: ${priority}).`;
  return `Reklamation ${complaintRef} aufgenommen (Priorität ${priority}).`;
}

export function shopCallbackPromise(weekday: string, hour: number, lang: Lang): string {
  const hourLabel = String(hour).padStart(2, "0");
  if (lang === "en") return `Callback from the team lead by ${weekday}, ${hourLabel}:00`;
  if (lang === "hu") return `Visszahívás a csoportvezetőtől ${weekday}, ${hourLabel}:00 óráig`;
  return `Rückruf durch die Teamleitung bis ${weekday}, ${hourLabel}:00 Uhr`;
}

export function shopCartRecommendationReason(usesFallback: boolean, itemName: string, sourceName: string, lang: Lang): string {
  if (lang === "en") {
    return usesFallback ? `Matching accessory for ${sourceName}` : `${itemName} goes well with ${sourceName}`;
  }
  if (lang === "hu") {
    return usesFallback ? `Illő kiegészítő ehhez: ${sourceName}` : `${itemName} jól illik ehhez: ${sourceName}`;
  }
  return usesFallback ? `Passendes Zubehör zu ${sourceName}` : `${itemName} passend zu ${sourceName}`;
}

export function shopRestockRecipientLabel(hasCustomer: boolean, lang: Lang): string {
  if (lang === "en") {
    return hasCustomer ? "the demo customer account" : "guest";
  }
  if (lang === "hu") {
    return hasCustomer ? "a demó ügyfélfiók" : "vendég";
  }
  return hasCustomer ? "das Demo-Kundenkonto" : "Gast";
}

export function shopRestockChannelLabel(channel: "email" | "callback", recipientLabel: string, lang: Lang): string {
  if (lang === "en") {
    return channel === "email" ? `by email to ${recipientLabel}` : `by callback to ${recipientLabel}`;
  }
  if (lang === "hu") {
    return channel === "email" ? `e-mailben a ${recipientLabel} részére` : `visszahívással a ${recipientLabel} részére`;
  }
  return channel === "email" ? `per E-Mail an ${recipientLabel}` : `per Rückruf an ${recipientLabel}`;
}

export function shopRestockConfirmationText(quantity: number, name: string, expectedAt: string, channelLabel: string, lang: Lang): string {
  if (lang === "en") return `Notification noted: ${quantity} × ${name}, expected from ${expectedAt}, ${channelLabel}.`;
  if (lang === "hu") return `Értesítés rögzítve: ${quantity} × ${name}, várhatóan ${expectedAt}-tól, ${channelLabel}.`;
  return `Benachrichtigung vorgemerkt: ${quantity} × ${name}, voraussichtlich ab ${expectedAt}, ${channelLabel}.`;
}

// --- shop_check_stock-Antwortrekonstruktion für `en`/`hu`-Sitzungen (Auftrag E10-02b §2.2,
// Ungarisch E11-02a §2) -----------------------------------------------------------------------
// n8n liefert `message`/`products[].name` fest deutsch (workflows/shop-check-stock.json, nicht
// änderbar); diese Funktionen bauen Zähltext und Nachbestandshinweis in der Sitzungssprache neu
// auf. Für `de` bleibt die n8n-Antwort unverändert durchgereicht (byte-identisch).

export function shopCheckStockCountMessage(count: number, query: string, lang: Lang): string {
  if (lang === "en") {
    return count > 0 ? `${count} match(es) for "${query}"` : `No match for "${query}"`;
  }
  if (lang === "hu") {
    return count > 0 ? `${count} találat a "${query}" keresésre` : `Nincs találat a "${query}" keresésre`;
  }
  return count > 0 ? `${count} Treffer für "${query}"` : `Kein Treffer für "${query}"`;
}

export function shopCheckStockRestockBundleText(productName: string, restockExpectedAt: string | null, restockQty: number | null, lang: Lang): string {
  if (lang === "en") {
    return restockExpectedAt
      ? ` Restock for ${productName} expected on ${restockExpectedAt}: ${restockQty ?? "?"} pcs.`
      : ` No delivery date is available for ${productName} in this demo.`;
  }
  if (lang === "hu") {
    return restockExpectedAt
      ? ` A ${productName} utánpótlása várhatóan ${restockExpectedAt}: ${restockQty ?? "?"} db.`
      : ` A ${productName} cikkhez ebben a demóban nincs megadott szállítási határidő.`;
  }
  return restockExpectedAt
    ? ` Nachbestand für ${productName} erwartet am ${restockExpectedAt}: ${restockQty ?? "?"} Stück.`
    : ` Für ${productName} liegt in dieser Demo kein Liefertermin vor.`;
}

// --- shop_order-Antwortrekonstruktion für `en`/`hu`-Sitzungen (Auftrag E12-03 §1, gleiches
// Muster wie shop_check_stock oben): n8n liefert die Bestätigungsmeldung und `items[].name`
// fest deutsch (workflows/shop-order-create.json, nicht änderbar); diese Funktionen bauen
// Bestätigungstext und die Meldung für einen leeren Warenkorb in der Sitzungssprache neu auf.
// Für `de` bleibt die n8n-Antwort unverändert durchgereicht (byte-identisch).

export function shopOrderCreatedMessage(orderId: string, lang: Lang): string {
  if (lang === "en") return `Order ${orderId} created, payment pending.`;
  if (lang === "hu") return `A ${orderId} megrendelés létrehozva, fizetés függőben.`;
  return `Auftrag ${orderId} angelegt, Zahlung ausstehend`;
}

export const SHOP_ORDER_EMPTY_CART: ByLang<string> = {
  de: "Warenkorb ist leer, kein Auftrag möglich",
  en: "Cart is empty, no order possible.",
  hu: "A kosár üres, nem hozható létre megrendelés.",
};

// --- shop_cart-Bestätigungsmeldung für `en`/`hu`-Sitzungen (Auftrag E12-03b, gleiches Muster wie
// shop_order oben): n8n liefert die eigene Bestätigungs-/Fehlermeldung des Werkzeugs fest deutsch
// (workflows/shop-cart-update.json:365, nicht änderbar; Positionsnamen in `cart.items[]`/
// `recommendations[]` kommen bereits sprachrichtig über die interne Reservierungsroute an, s.
// `routes/tools.ts`). Diese Funktionen bauen nur `message` in der Sitzungssprache neu auf. Für
// `de` bleibt die n8n-Antwort unverändert durchgereicht (byte-identisch).

export function shopCartUpdatedMessage(action: "add" | "set" | "remove", lang: Lang): string {
  if (action === "remove") {
    if (lang === "en") return "Item removed.";
    if (lang === "hu") return "Tétel eltávolítva.";
    return "Position entfernt";
  }
  if (action === "set") {
    if (lang === "en") return "Quantity updated.";
    if (lang === "hu") return "Mennyiség frissítve.";
    return "Menge aktualisiert";
  }
  if (lang === "en") return "Item added.";
  if (lang === "hu") return "Tétel hozzáadva.";
  return "Position hinzugefügt";
}

export function shopCartInsufficientStockMessage(available: number, lang: Lang): string {
  if (lang === "en") return `Only ${available} available.`;
  if (lang === "hu") return `Már csak ${available} elérhető.`;
  return `Nur noch ${available} verfügbar`;
}

export const SHOP_CART_UNKNOWN_SKU: ByLang<string> = {
  de: "Unbekannter Artikel",
  en: "Unknown item.",
  hu: "Ismeretlen termék.",
};

export const SHOP_CART_ORDER_LOCKED: ByLang<string> = {
  de: "Auftrag bereits angelegt, Warenkorb gesperrt",
  en: "Order already created, cart locked.",
  hu: "A megrendelés már létrejött, a kosár zárolva.",
};

export const SHOP_CART_UPDATE_FAILED: ByLang<string> = {
  de: "Warenkorb konnte nicht aktualisiert werden",
  en: "Cart could not be updated.",
  hu: "A kosár nem volt frissíthető.",
};

// --- routes/tools.ts (ältere E5-01-Shop-Werkzeugrouten, eigener Fehlerpfad bei n8n-Ausfall) ------

export const SHOP_STOCK_UNAVAILABLE: ByLang<string> = {
  de: "Bestand derzeit nicht abrufbar",
  en: "Stock currently unavailable",
  hu: "A készlet jelenleg nem elérhető",
};

export const SHOP_CUSTOMER_DATA_UNAVAILABLE: ByLang<string> = {
  de: "Kundendaten derzeit nicht abrufbar",
  en: "Customer data currently unavailable",
  hu: "Az ügyféladatok jelenleg nem elérhetők",
};

export const SHOP_CART_NOT_CHANGEABLE: ByLang<string> = {
  de: "Warenkorb derzeit nicht änderbar",
  en: "Cart currently cannot be changed",
  hu: "A kosár jelenleg nem módosítható",
};

export const SHOP_CART_EMPTY: ByLang<string> = {
  de: "Warenkorb ist leer",
  en: "Cart is empty",
  hu: "A kosár üres",
};

export const SHOP_ORDER_UNAVAILABLE: ByLang<string> = {
  de: "Auftrag derzeit nicht anlegbar",
  en: "Order currently cannot be created",
  hu: "A megrendelés jelenleg nem hozható létre",
};

export function shopCartItemCountMessage(count: number, lang: Lang): string {
  if (lang === "en") return `${count} item(s) in cart`;
  if (lang === "hu") return `${count} tétel a kosárban`;
  return `${count} Position(en) im Warenkorb`;
}

// --- Fallback-Antworten der *-tools.ts-Werkzeugrouten bei technischem Fehler (n8n nicht erreichbar) ---

export const HOTEL_CONTEXT_UNAVAILABLE: ByLang<string> = { de: "Gästekontext derzeit nicht abrufbar.", en: "Guest context currently unavailable.", hu: "A vendégkontextus jelenleg nem elérhető." };
export const HOTEL_KNOWLEDGE_UNAVAILABLE: ByLang<string> = { de: "Wissenssuche derzeit nicht verfügbar.", en: "Knowledge search currently unavailable.", hu: "A tudásbázis-keresés jelenleg nem elérhető." };
export const HOTEL_AVAILABILITY_UNAVAILABLE: ByLang<string> = { de: "Verfügbarkeit derzeit nicht abrufbar.", en: "Availability currently unavailable.", hu: "Az elérhetőség jelenleg nem lekérhető." };
export const HOTEL_QUOTE_UNAVAILABLE: ByLang<string> = { de: "Angebot derzeit nicht möglich.", en: "Quote currently unavailable.", hu: "Ajánlat jelenleg nem lehetséges." };
export const HOTEL_COMMIT_UNAVAILABLE: ByLang<string> = { de: "Buchung derzeit nicht möglich.", en: "Booking currently unavailable.", hu: "Foglalás jelenleg nem lehetséges." };
export const HOTEL_CANCEL_UNAVAILABLE: ByLang<string> = { de: "Stornierung derzeit nicht möglich.", en: "Cancellation currently unavailable.", hu: "Lemondás jelenleg nem lehetséges." };
export const HOTEL_GUEST_REQUEST_UNAVAILABLE: ByLang<string> = { de: "Anfrage derzeit nicht anlegbar.", en: "Request currently cannot be created.", hu: "A kérés jelenleg nem rögzíthető." };

export const SERVICE_CONTEXT_UNAVAILABLE: ByLang<string> = { de: "Kundenkontext derzeit nicht abrufbar.", en: "Customer context currently unavailable.", hu: "Az ügyfélkontextus jelenleg nem elérhető." };
export const SERVICE_KNOWLEDGE_UNAVAILABLE: ByLang<string> = { de: "Wissenssuche derzeit nicht verfügbar.", en: "Knowledge search currently unavailable.", hu: "A tudásbázis-keresés jelenleg nem elérhető." };
export const SERVICE_SLOTS_UNAVAILABLE: ByLang<string> = { de: "Termine derzeit nicht abrufbar.", en: "Appointments currently unavailable.", hu: "Az időpontok jelenleg nem elérhetők." };
export const SERVICE_COMMIT_UNAVAILABLE: ByLang<string> = { de: "Terminbuchung derzeit nicht möglich.", en: "Appointment booking currently unavailable.", hu: "Az időpontfoglalás jelenleg nem lehetséges." };
export const SERVICE_CASE_UNAVAILABLE: ByLang<string> = { de: "Vorgang derzeit nicht anlegbar.", en: "Case currently cannot be created.", hu: "Az ügy jelenleg nem rögzíthető." };

export const SHOP_OPEN_COMPLAINT_UNAVAILABLE: ByLang<string> = { de: "Vorgang derzeit nicht anlegbar.", en: "Case currently cannot be created.", hu: "Az ügy jelenleg nem rögzíthető." };
export const SHOP_NOTIFY_RESTOCK_UNAVAILABLE: ByLang<string> = { de: "Benachrichtigung derzeit nicht anlegbar.", en: "Notification currently cannot be created.", hu: "Az értesítés jelenleg nem rögzíthető." };

export const TECH_CONTEXT_UNAVAILABLE: ByLang<string> = { de: "Gerätekontext derzeit nicht abrufbar.", en: "Device context currently unavailable.", hu: "Az eszközkontextus jelenleg nem elérhető." };
export const TECH_KNOWLEDGE_UNAVAILABLE: ByLang<string> = { de: "Wissenssuche derzeit nicht verfügbar.", en: "Knowledge search currently unavailable.", hu: "A tudásbázis-keresés jelenleg nem elérhető." };
export const TECH_DIAGNOSTICS_UNAVAILABLE: ByLang<string> = { de: "Diagnose derzeit nicht möglich.", en: "Diagnostics currently unavailable.", hu: "A diagnosztika jelenleg nem lehetséges." };
export const TECH_RESTART_UNAVAILABLE: ByLang<string> = { de: "Neustart derzeit nicht möglich.", en: "Restart currently unavailable.", hu: "Az újraindítás jelenleg nem lehetséges." };
export const TECH_TICKET_UNAVAILABLE: ByLang<string> = { de: "Ticket derzeit nicht anlegbar.", en: "Ticket currently cannot be created.", hu: "A jegy jelenleg nem hozható létre." };
export const TECH_SLOTS_UNAVAILABLE: ByLang<string> = { de: "Rückruftermine derzeit nicht abrufbar.", en: "Callback appointments currently unavailable.", hu: "A visszahívási időpontok jelenleg nem elérhetők." };
export const TECH_CALLBACK_UNAVAILABLE: ByLang<string> = { de: "Rückruf derzeit nicht buchbar.", en: "Callback currently cannot be booked.", hu: "A visszahívás jelenleg nem foglalható." };

// --- Wissenssuche (hotel_search_knowledge/service_search_knowledge/tech_search_knowledge) ---

export function knowledgeHitsMessage(count: number, lang: Lang): string {
  if (lang === "en") return `${count} match(es)`;
  if (lang === "hu") return `${count} találat`;
  return `${count} Treffer`;
}

export const HOTEL_KNOWLEDGE_NOT_FOUND: ByLang<string> = {
  de: "Keine passende Information gefunden - bitte Rückfrage stellen oder Rezeption anbieten.",
  en: "No matching information found - please ask a follow-up question or offer to connect to reception.",
  hu: "Nem található megfelelő információ - kérjük, tegyen fel kérdést, vagy ajánlja fel a recepciót.",
};

export const SERVICE_KNOWLEDGE_NOT_FOUND: ByLang<string> = {
  de: "Keine passende Regel gefunden - bitte Rückfrage oder Rückruf anbieten.",
  en: "No matching rule found - please ask a follow-up question or offer a callback.",
  hu: "Nem található megfelelő szabály - kérjük, tegyen fel kérdést, vagy ajánljon visszahívást.",
};

export const TECH_KNOWLEDGE_NOT_FOUND: ByLang<string> = {
  de: "Keine passende Anleitung gefunden - bitte Rückfrage stellen oder Ticket anlegen.",
  en: "No matching guidance found - please ask a follow-up question or create a ticket.",
  hu: "Nem található megfelelő útmutató - kérjük, tegyen fel kérdést, vagy hozzon létre jegyet.",
};

export const TECH_NO_CALLBACK_SLOTS: ByLang<string> = {
  de: "Keine freien Rückruftermine im gesuchten Zeitraum.",
  en: "No available callback appointments in the requested period.",
  hu: "Nincs szabad visszahívási időpont a keresett időszakban.",
};

export function techCallbackSlotsFoundMessage(count: number, lang: Lang): string {
  if (lang === "en") return `${count} available callback appointment(s) found`;
  if (lang === "hu") return `${count} szabad visszahívási időpont található`;
  return `${count} freie Rückruftermine gefunden`;
}

// =================================================================================================
// Technischer Support (lib/tech-simulator.ts, routes/internal.ts techsupport/*, routes/techsupport-session.ts)
// =================================================================================================

export const TECH_RESTART_REASON_MESSAGES: ByLang<Record<string, string>> = {
  de: {
    unknown_device: "Unbekannte Geräte-ID.",
    not_confirmed: "Ohne Bestätigung wird kein Neustart ausgeführt.",
    action_in_progress: "Für dieses Gerät läuft bereits eine Aktion.",
    stale_version: "Der Gerätestatus hat sich zwischenzeitlich geändert.",
  },
  en: {
    unknown_device: "Unknown device ID.",
    not_confirmed: "Without confirmation, no restart is performed.",
    action_in_progress: "An action is already running for this device.",
    stale_version: "The device status has changed in the meantime.",
  },
  hu: {
    unknown_device: "Ismeretlen eszközazonosító.",
    not_confirmed: "Megerősítés nélkül nem történik újraindítás.",
    action_in_progress: "Ehhez az eszközhöz már fut egy művelet.",
    stale_version: "Az eszköz állapota a közben megváltozott.",
  },
};

export const TECH_UNKNOWN_DIAGNOSTIC_ID: ByLang<string> = {
  de: "Mindestens eine Diagnose-ID ist unbekannt.",
  en: "At least one diagnosis ID is unknown.",
  hu: "Legalább egy diagnózisazonosító ismeretlen.",
};

export const TECH_CALLBACK_FAILED: ByLang<string> = {
  de: "Rückruf konnte nicht gebucht werden.",
  en: "The callback could not be booked.",
  hu: "A visszahívást nem sikerült lefoglalni.",
};

export const TECH_SIGNAL_LABEL_WORDS: ByLang<{ weak: string; medium: string; strong: string }> = {
  de: { weak: "schwach", medium: "mittel", strong: "stark" },
  en: { weak: "weak", medium: "medium", strong: "strong" },
  hu: { weak: "gyenge", medium: "közepes", strong: "erős" },
};

export const TECH_CONNECTIVITY_WORDS: ByLang<{ reachable: string; notReachable: string; down: string }> = {
  de: { reachable: "erreichbar", notReachable: "nicht erreichbar", down: "ausgefallen" },
  en: { reachable: "reachable", notReachable: "not reachable", down: "down" },
  hu: { reachable: "elérhető", notReachable: "nem elérhető", down: "üzemképtelen" },
};

export const TECH_UNKNOWN_LOCATION: ByLang<string> = { de: "unbekannt", en: "unknown", hu: "ismeretlen" };

export const TECH_TEST_TYPE_LABEL: ByLang<Record<TechTestType, string>> = {
  de: { connection: "Verbindung", signal: "Signal", speed: "Geschwindigkeit", status: "Status" },
  en: { connection: "Connection", signal: "Signal", speed: "Speed", status: "Status" },
  hu: { connection: "Kapcsolat", signal: "Jel", speed: "Sebesség", status: "Állapot" },
};

export const TECH_RELOCATE_LOCATION: ByLang<string> = {
  de: "Wohnzimmer, näher am Hub",
  en: "Living room, closer to the hub",
  hu: "Nappali, közelebb a hubhoz",
};

export const TECH_PRIORITY_WORD: ByLang<{ high: string; normal: string }> = {
  de: { high: "hoch", normal: "normal" },
  en: { high: "high", normal: "normal" },
  hu: { high: "magas", normal: "normál" },
};

export function techContextMessage(deviceCount: number, diagnosisState: string, lang: Lang): string {
  if (lang === "en") return `${deviceCount} device(s), diagnosis state: ${diagnosisState}.`;
  if (lang === "hu") return `${deviceCount} eszköz, diagnózisállapot: ${diagnosisState}.`;
  return `${deviceCount} Gerät(e), Diagnosezustand: ${diagnosisState}.`;
}

export function techDiagnosticsMessage(code: string | null, lang: Lang): string {
  if (lang === "en") {
    return code ? `Check completed: ${code} detected.` : "Check completed: no problem detected.";
  }
  if (lang === "hu") {
    return code ? `Ellenőrzés elvégezve: ${code} észlelve.` : "Ellenőrzés elvégezve: nem észlelhető probléma.";
  }
  return code ? `Prüfung ausgeführt: ${code} festgestellt.` : "Prüfung ausgeführt: kein Problem festgestellt.";
}

export function techRestartMessage(status: string, lang: Lang): string {
  if (lang === "en") return `Restart completed, device is now ${status}.`;
  if (lang === "hu") return `Újraindítás befejezve, az eszköz most ${status}.`;
  return `Neustart abgeschlossen, Gerät ist jetzt ${status}.`;
}

export function techTicketCreatedMessage(ticketId: string, lang: Lang): string {
  if (lang === "en") return `Ticket ${ticketId} created.`;
  if (lang === "hu") return `${ticketId} jegy létrehozva.`;
  return `Ticket ${ticketId} angelegt.`;
}

export function techCallbackConfirmedMessage(weekday: string, lang: Lang): string {
  if (lang === "en") return `Callback confirmed: ${weekday}.`;
  if (lang === "hu") return `Visszahívás megerősítve: ${weekday}.`;
  return `Rückruf bestätigt: ${weekday}.`;
}

export function techTicketOutboxDetail(ticketId: string, priority: "normal" | "high", lang: Lang): string {
  const priorityWord = TECH_PRIORITY_WORD[lang][priority];
  if (lang === "en") return `${ticketId}: Support ticket created (priority ${priorityWord}).`;
  if (lang === "hu") return `${ticketId}: support jegy létrehozva (prioritás: ${priorityWord}).`;
  return `${ticketId}: Supportticket angelegt (Priorität ${priorityWord}).`;
}

export function techCallbackOutboxDetail(ticketId: string, weekday: string, date: string, lang: Lang): string {
  if (lang === "en") return `${ticketId}: Callback confirmed, ${weekday} ${date}.`;
  if (lang === "hu") return `${ticketId}: visszahívás megerősítve, ${weekday} ${date}.`;
  return `${ticketId}: Rückruf bestätigt, ${weekday} ${date}.`;
}

export function techDiagnosisStepText(testTypeLabel: string, deviceId: string, code: string | null, lang: Lang): string {
  if (lang === "en") {
    return `Diagnosis (${testTypeLabel}) on device ${deviceId}: ${code ? `${code} detected` : "no problem detected"}.`;
  }
  if (lang === "hu") {
    return `Diagnózis (${testTypeLabel}) a ${deviceId} eszközön: ${code ? `${code} észlelve` : "nem észlelhető probléma"}.`;
  }
  return `Diagnose (${testTypeLabel}) an Gerät ${deviceId}: ${code ? `${code} festgestellt` : "kein Problem festgestellt"}.`;
}

export function techRestartStepText(deviceId: string, done: boolean, lang: Lang): string {
  if (lang === "en") {
    return `Restart on device ${deviceId} ${done ? "completed" : "initiated"}.`;
  }
  if (lang === "hu") {
    return `Újraindítás a ${deviceId} eszközön ${done ? "végrehajtva" : "elindítva"}.`;
  }
  return `Neustart an Gerät ${deviceId} ${done ? "durchgeführt" : "eingeleitet"}.`;
}

// =================================================================================================
// Patientenservice "SIMEAS DemoCare" (Szenario `emotive`, Auftrag E15-01 §4)
//
// Deutsch, Englisch (Auftrag E15-09b) und Ungarisch (Auftrag E15-09c) sind vollständig. Die
// fremdsprachigen Fassungen sind UNERREICHBAR, solange kein `_EMOTIVE_EN`/`_EMOTIVE_HU`-Agent
// existiert (`agents.ts` `resolveAgentId` kennt für `emotive` keinen Rückfall). Der
// Vollständigkeitstest des Katalogs verlangt nur gleiche Form und nichtleere Texte;
// `emotive-i18n.test.ts` prüft, dass `en` und `hu` übersetzt sind.
// Fachgrenze: kein Text nennt oder erfragt Beschwerden, Diagnosen, Medikamente oder Befunde.
// =================================================================================================

function byLang<T>(de: T, en: T, hu: T): ByLang<T> {
  return { de, en, hu };
}

export const PLEASE_SELECT_EMOTIVE_ROLE: ByLang<string> = byLang(
  "Bitte zuerst eine Startkarte wählen.",
  "Please select a role card first.",
  "Kérjük, először válasszon szerepkártyát.",
);

export const EMOTIVE_CONTEXT_UNAVAILABLE: ByLang<string> = byLang("Patientenkontext derzeit nicht abrufbar.", "Patient context currently unavailable.", "A betegkontextus jelenleg nem elérhető.");
export const EMOTIVE_FIND_UNAVAILABLE: ByLang<string> = byLang("Terminsuche derzeit nicht möglich.", "Appointment search currently unavailable.", "Az időpontkeresés jelenleg nem lehetséges.");
export const EMOTIVE_BOOK_UNAVAILABLE: ByLang<string> = byLang("Terminbuchung derzeit nicht möglich.", "Appointment currently cannot be booked.", "Az időpontfoglalás jelenleg nem lehetséges.");
export const EMOTIVE_CASE_UNAVAILABLE: ByLang<string> = byLang("Vorgang derzeit nicht anlegbar.", "Case currently cannot be created.", "Az ügy jelenleg nem rögzíthető.");
export const EMOTIVE_HANDOFF_UNAVAILABLE: ByLang<string> = byLang("Vormerkung derzeit nicht möglich.", "Handover currently cannot be noted.", "Az előjegyzés jelenleg nem lehetséges.");

/** Fachliche Ablehnungen (`lib/emotive.ts` `EmotiveRejection`), je Sprache nach Fehlercode. */
export const EMOTIVE_REASON_MESSAGES: ByLang<Record<string, string>> = byLang(
  {
    no_role_selected: "Es wurde noch keine Startkarte gewählt.",
    offer_expired: "Das Terminangebot ist abgelaufen. Bitte neue Termine suchen.",
    slot_taken: "Dieser Termin ist leider nicht mehr frei. Bitte einen anderen Termin wählen.",
    stale_version: "Die Daten haben sich geändert. Bitte den aktuellen Stand abrufen und erneut versuchen.",
    already_booked: "Es ist bereits ein neuer Termin gebucht. Ein weiterer Termin ist in dieser Demo nicht vorgesehen.",
    invalid_kind: "Diese Art von Vorgang gibt es nicht. Möglich sind Warteliste, Rückruf oder Sonstiges.",
    summary_too_long: "Die Zusammenfassung ist zu lang. Bitte kürzer und sachlich fassen.",
    not_found: "Das Angebot oder der Termin ist unbekannt.",
  },
  {
    no_role_selected: "No role card has been selected yet.",
    offer_expired: "The appointment offer has expired. Please search for new appointments.",
    slot_taken: "Unfortunately, this appointment is no longer available. Please choose a different appointment.",
    stale_version: "The data has changed. Please retrieve the current status and try again.",
    already_booked: "A new appointment has already been booked. A further appointment is not provided for in this demo.",
    invalid_kind: "This type of case does not exist. Possible types are waiting list, callback or other.",
    summary_too_long: "The summary is too long. Please keep it shorter and factual.",
    not_found: "The offer or appointment is unknown.",
  },
  {
    no_role_selected: "Még nincs kiválasztott szerepkártya.",
    offer_expired: "Az időpontajánlat lejárt. Kérjük, keressen új időpontokat.",
    slot_taken: "Ez az időpont sajnos már nem szabad. Kérjük, válasszon másik időpontot.",
    stale_version: "Az adatok megváltoztak. Kérjük, kérje le az aktuális állapotot, és próbálja újra.",
    already_booked: "Már le van foglalva egy új időpont. Ebben a demóban további időpont nem foglalható.",
    invalid_kind: "Ilyen ügytípus nem létezik. Lehetséges: várólista, visszahívás vagy egyéb.",
    summary_too_long: "Az összefoglaló túl hosszú. Kérjük, fogalmazza meg röviden és tárgyilagosan.",
    not_found: "Az ajánlat vagy az időpont ismeretlen.",
  },
);

export const EMOTIVE_CASE_KIND_LABEL: ByLang<Record<string, string>> = byLang(
  { waitlist: "Warteliste", callback: "Rückruf", other: "Sonstiges" },
  { waitlist: "Waiting list", callback: "Callback", other: "Other" },
  { waitlist: "Várólista", callback: "Visszahívás", other: "Egyéb" },
);

export const EMOTIVE_NEXT_STEPS: ByLang<Record<string, string>> = byLang(
  {
    waitlist: "Sie stehen auf der Warteliste. Sobald ein früherer Termin frei wird, meldet sich das Team bei Ihnen.",
    callback: "Das Team ruft Sie zurück, werktags zwischen 09:00 und 16:00 Uhr.",
    other: "Ihr Anliegen ist notiert. Das Team kümmert sich darum und meldet sich bei Ihnen.",
  },
  {
    waitlist: "You are on the waiting list. As soon as an earlier appointment becomes available, the team will contact you.",
    callback: "The team will call you back on a weekday between 09:00 and 16:00.",
    other: "Your request has been noted. The team will take care of it and get back to you.",
  },
  {
    waitlist: "Ön felkerült a várólistára. Amint felszabadul egy korábbi időpont, a csapat jelentkezik Önnél.",
    callback: "A csapat visszahívja Önt munkanapokon 09:00 és 16:00 óra között.",
    other: "Kérését rögzítettük. A csapat foglalkozik vele, és jelentkezik Önnél.",
  },
);

export const EMOTIVE_HANDOFF_MESSAGE: ByLang<string> = byLang(
  "Ihr Wunsch nach einem persönlichen Gespräch ist vorgemerkt. Es wird jetzt niemand verbunden - das Team meldet sich später bei Ihnen.",
  "Your request for a personal conversation has been noted. No one will be connected now - the team will get back to you later.",
  "Személyes beszélgetésre vonatkozó kérését előjegyeztük. Most senkit nem kapcsolunk - a csapat később jelentkezik Önnél.",
);

/**
 * Satzbausteine der Werkzeug-/Outbox-Meldungen (Auftrag E15-09a §1): die Texte stehen als Daten je
 * Sprache, die Funktionen unten setzen nur noch Platzhalter (`{count}`, `{id}`, `{kind}`) ein.
 * Ungarisch steht nach Zahlwörtern ohnehin im Singular (`{count} szabad időpont`).
 */
export const EMOTIVE_TOOL_PHRASES: ByLang<Record<string, string>> = byLang(
  {
    contextBooked: "Ein neuer Termin ist gebucht.",
    contextNotBooked: "Der Originaltermin wurde abgesagt, ein neuer Termin ist noch nicht gebucht.",
    contextOpenCases: "Offene Vorgänge: {count}.",
    findSome: "{count} freie Termine gefunden. Das Angebot gilt wenige Minuten.",
    findNone: "Im gewünschten Zeitraum ist kein freier Termin verfügbar.",
    bookAlready: "Dieser Termin war bereits gebucht.",
    bookDone: "Der Termin ist gebucht.",
    outboxAppointment: "{id}: Demo-Termin bestätigt.",
    outboxCase: "{id}: {kind} vorgemerkt.",
  },
  {
    contextBooked: "A new appointment has been booked.",
    contextNotBooked: "The original appointment was cancelled; a new appointment has not been booked yet.",
    contextOpenCases: "Open cases: {count}.",
    findSome: "Available appointments found: {count}. The offer is valid for a few minutes.",
    findNone: "No appointment is available in the requested period.",
    bookAlready: "This appointment was already booked.",
    bookDone: "The appointment has been booked.",
    outboxAppointment: "{id}: demo appointment confirmed.",
    outboxCase: "{id}: {kind} noted.",
  },
  {
    contextBooked: "Egy új időpont le van foglalva.",
    contextNotBooked: "Az eredeti időpontot a rendelő lemondta, új időpont még nincs lefoglalva.",
    contextOpenCases: "Nyitott ügyek: {count}.",
    findSome: "{count} szabad időpont található. Az ajánlat néhány percig érvényes.",
    findNone: "A kért időszakban nincs szabad időpont.",
    bookAlready: "Ez az időpont már le volt foglalva.",
    bookDone: "Az időpont lefoglalva.",
    outboxAppointment: "{id}: demóidőpont megerősítve.",
    outboxCase: "{id}: {kind} előjegyezve.",
  },
);

function fillPhrase(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) => (name in values ? String(values[name]) : match));
}

export function emotiveContextMessage(hasBooked: boolean, openCases: number, lang: Lang): string {
  const phrases = EMOTIVE_TOOL_PHRASES[lang];
  return `${hasBooked ? phrases.contextBooked : phrases.contextNotBooked} ${fillPhrase(phrases.contextOpenCases, { count: openCases })}`;
}

export function emotiveFindMessage(count: number, lang: Lang): string {
  const phrases = EMOTIVE_TOOL_PHRASES[lang];
  return count > 0 ? fillPhrase(phrases.findSome, { count }) : phrases.findNone;
}

export function emotiveBookMessage(alreadyBooked: boolean, lang: Lang): string {
  return alreadyBooked ? EMOTIVE_TOOL_PHRASES[lang].bookAlready : EMOTIVE_TOOL_PHRASES[lang].bookDone;
}

export function emotiveOutboxAppointmentDetail(appointmentId: string, lang: Lang): string {
  return fillPhrase(EMOTIVE_TOOL_PHRASES[lang].outboxAppointment, { id: appointmentId });
}

export function emotiveOutboxCaseDetail(caseNo: string, kind: string, lang: Lang): string {
  return fillPhrase(EMOTIVE_TOOL_PHRASES[lang].outboxCase, { id: caseNo, kind: EMOTIVE_CASE_KIND_LABEL[lang][kind] ?? kind });
}

export const EMOTIVE_OUTBOX_HANDOFF_DETAIL: ByLang<string> = byLang(
  "Gespräch vorgemerkt - es wurde niemand verbunden.",
  "Personal conversation noted - no one was connected.",
  "Személyes beszélgetés előjegyezve - senkit nem kapcsoltunk.",
);

/**
 * Terminart-Bezeichnungen (Auftrag E15-09a §2): In der Datenbank steht nur der Schlüssel
 * (`EMOTIVE_APPOINTMENT_KINDS` in `lib/scenario-rules.ts`); diese Tabelle liefert beim Lesen den
 * Text in der Sitzungssprache - für die Werkzeugantwort (der Agent nennt die Bezeichnung nur so,
 * wie sie dort steht) und für den Sitzungszustand der Oberfläche.
 */
export const EMOTIVE_APPOINTMENT_LABEL: ByLang<Record<EmotiveAppointmentKind, string>> = byLang(
  { checkup: "Kontrolltermin", routine: "Routinetermin", screening: "Vorsorgetermin" },
  { checkup: "Check-up appointment", routine: "Routine appointment", screening: "Screening appointment" },
  { checkup: "Kontrollidőpont", routine: "Rutinidőpont", screening: "Szűrési időpont" },
);

/**
 * Zeilen, die vor E15-09a materialisiert wurden, tragen noch den deutschen Anzeigetext statt des
 * Schlüssels. Die Demo-Zeilen entstehen je Sitzung neu (`lib/emotive.ts`
 * `ensureEmotiveMaterialized`) und verfallen nach Sitzungsende + 24 h - diese Zuordnung deckt nur
 * die Übergangszeit ab, eine Datenwanderung ist nicht nötig.
 */
const LEGACY_EMOTIVE_APPOINTMENT_LABEL: Record<string, EmotiveAppointmentKind> = {
  Kontrolltermin: "checkup",
  Routinetermin: "routine",
  Vorsorgetermin: "screening",
};

/** Gespeicherter Schlüssel (oder Alttext) -> Bezeichnung in `lang`; Unbekanntes wird unverändert durchgereicht. */
export function emotiveAppointmentLabel(stored: string, lang: Lang): string {
  const kind = (stored in EMOTIVE_APPOINTMENT_LABEL.de ? stored : LEGACY_EMOTIVE_APPOINTMENT_LABEL[stored]) as EmotiveAppointmentKind | undefined;
  return kind ? EMOTIVE_APPOINTMENT_LABEL[lang][kind] : stored;
}

/**
 * Startkarten je Sprache (Auftrag E15-09a §3): `displayName`/`summary` für die Testperson,
 * `rolePlayHint` für den Agenten (`emotive_get_context`). Deutsch ist die abgenommene Fassung aus
 * `seed-data/emotive.ts` (Befund B-01 aus E15-03: die Praxis hat abgesagt, nicht die Patientin).
 * `en` (E15-09b) und `hu` (E15-09c) sind übersetzt; B-01 gilt dort ebenso. Ungarisch kennt kein
 * grammatisches Geschlecht: „die Anruferin“ wird zu „a hívó“.
 */
type EmotiveRoleText = { displayName: string; summary: string; rolePlayHint?: string };
const EMOTIVE_ROLE_TEXT_DE: Record<string, EmotiveRoleText> = Object.fromEntries(
  EMOTIVE_ROLES.map((role) => [role.id, { displayName: role.displayName, summary: role.summary, ...(role.seed.rolePlayHint ? { rolePlayHint: role.seed.rolePlayHint } : {}) }]),
);
export const EMOTIVE_ROLE_TEXT: ByLang<Record<string, EmotiveRoleText>> = {
  de: EMOTIVE_ROLE_TEXT_DE,
  en: {
    "EM-R01": {
      displayName: "Upset and self-critical",
      summary: "You are upset because your appointment was cancelled, and you blame yourself for not having asked sooner. You would like a new appointment.",
      rolePlayHint: "The caller is upset and blames herself.",
    },
    "EM-R02": {
      displayName: "Annoyed and impatient",
      summary: "You are annoyed that the appointment was cancelled, and you are in a hurry. You would like a new appointment.",
      rolePlayHint: "The caller is annoyed and impatient.",
    },
    "EM-R03": {
      displayName: "Unsure, with many follow-up questions",
      summary: "You are unsure and ask several follow-up questions before deciding on a new appointment.",
      rolePlayHint: "The caller is unsure and asks a lot of follow-up questions.",
    },
    "EM-R04": {
      displayName: "Neutral – no role-play",
      summary: "You speak quite normally and would like a new appointment. No role-play.",
    },
  },
  hu: {
    "EM-R01": {
      displayName: "Zaklatott és önmagát hibáztató",
      summary: "Ön zaklatott, mert a rendelő lemondta az időpontját, és szemrehányást tesz magának, amiért nem érdeklődött korábban. Új időpontot szeretne.",
      rolePlayHint: "A hívó zaklatott, és magát hibáztatja.",
    },
    "EM-R02": {
      displayName: "Bosszús és türelmetlen",
      summary: "Ön bosszús, amiért a rendelő lemondta az időpontot, és siet. Új időpontot szeretne.",
      rolePlayHint: "A hívó bosszús és türelmetlen.",
    },
    "EM-R03": {
      displayName: "Bizonytalan, sok visszakérdezéssel",
      summary: "Ön bizonytalan, és többször visszakérdez, mielőtt új időpont mellett döntene.",
      rolePlayHint: "A hívó bizonytalan, és gyakran visszakérdez.",
    },
    "EM-R04": {
      displayName: "Semleges – szerepjáték nélkül",
      summary: "Ön teljesen természetesen beszél, és új időpontot szeretne. Nincs szerepjáték.",
    },
  },
};
