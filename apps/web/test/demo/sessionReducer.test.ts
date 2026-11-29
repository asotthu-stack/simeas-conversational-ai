import { describe, expect, it } from "vitest";
import { createInitialSessionState, sessionReducer } from "../../src/demo/state/sessionReducer";

function findStock(catalog: ReturnType<typeof createInitialSessionState>["catalog"], id: string) {
  const product = catalog.find((entry) => entry.id === id);
  if (!product) throw new Error(`Produkt ${id} nicht im Katalog`);
  return product.stock;
}

describe("sessionReducer – Warenkorb und Reservierung", () => {
  it("reserviert Bestand beim Hinzufügen und gibt ihn beim Entfernen wieder frei", () => {
    const initial = createInitialSessionState("shop");

    const afterAdd = sessionReducer(initial, { type: "ADD_TO_CART", productId: "luna-stuhl" });
    expect(afterAdd.cart).toEqual([{ productId: "luna-stuhl", quantity: 1 }]);
    expect(findStock(afterAdd.catalog, "luna-stuhl").reserved).toBe(1);

    const afterRemove = sessionReducer(afterAdd, { type: "REMOVE_FROM_CART", productId: "luna-stuhl" });
    expect(afterRemove.cart).toEqual([]);
    expect(findStock(afterRemove.catalog, "luna-stuhl").reserved).toBe(0);
  });

  it("aktualisiert die Reservierung bei Mengenänderung und gibt bei 0 automatisch frei", () => {
    const initial = createInitialSessionState("shop");
    const withOne = sessionReducer(initial, { type: "ADD_TO_CART", productId: "luna-stuhl" });

    const increased = sessionReducer(withOne, { type: "CHANGE_QUANTITY", productId: "luna-stuhl", delta: 1 });
    expect(increased.cart).toEqual([{ productId: "luna-stuhl", quantity: 2 }]);
    expect(findStock(increased.catalog, "luna-stuhl").reserved).toBe(2);

    const decreasedToZero = sessionReducer(increased, {
      type: "CHANGE_QUANTITY",
      productId: "luna-stuhl",
      delta: -2,
    });
    expect(decreasedToZero.cart).toEqual([]);
    expect(findStock(decreasedToZero.catalog, "luna-stuhl").reserved).toBe(0);
  });

  it("blockiert eine Reservierung über den verfügbaren Bestand hinaus", () => {
    const initial = createInitialSessionState("shop");
    // regal-stipa hat physical: 0 im Katalog (Konzept: nicht verfügbar).
    const attempted = sessionReducer(initial, { type: "ADD_TO_CART", productId: "regal-stipa" });
    expect(attempted.cart).toEqual([]);
    expect(findStock(attempted.catalog, "regal-stipa").reserved).toBe(0);
  });
});

describe("sessionReducer – Bestellung und Demo-Zahlung", () => {
  it("erlaubt Demo-Zahlung erst nach 'Bestellung bestätigen'", () => {
    const initial = createInitialSessionState("shop");
    const withItem = sessionReducer(initial, { type: "ADD_TO_CART", productId: "luna-stuhl" });

    const paymentBeforeConfirm = sessionReducer(withItem, { type: "SIMULATE_PAYMENT" });
    expect(paymentBeforeConfirm.orderStatus).toBe("shopping");

    const confirmed = sessionReducer(withItem, { type: "CONFIRM_ORDER" });
    expect(confirmed.orderStatus).toBe("orderPending");
    expect(confirmed.orderNumber).toMatch(/^DEMO-\d+$/);

    const paymentAfterConfirm = sessionReducer(confirmed, { type: "SIMULATE_PAYMENT" });
    expect(paymentAfterConfirm.orderStatus).toBe("paymentConfirmed");
  });

  it("verbucht den Bestand erst nach COMPLETE_PAYMENT endgültig", () => {
    const initial = createInitialSessionState("shop");
    const withItem = sessionReducer(initial, { type: "ADD_TO_CART", productId: "luna-stuhl" });
    const confirmed = sessionReducer(withItem, { type: "CONFIRM_ORDER" });
    const paid = sessionReducer(confirmed, { type: "SIMULATE_PAYMENT" });
    const completed = sessionReducer(paid, { type: "COMPLETE_PAYMENT" });

    expect(completed.orderStatus).toBe("completed");
    const stock = findStock(completed.catalog, "luna-stuhl");
    expect(stock.physical).toBe(23);
    expect(stock.reserved).toBe(0);
    expect(completed.lastCompletedOrder?.orderNumber).toBe(completed.orderNumber);
  });

  it("verhindert Warenkorbänderungen, sobald eine Bestellung bestätigt ist", () => {
    const initial = createInitialSessionState("shop");
    const withItem = sessionReducer(initial, { type: "ADD_TO_CART", productId: "luna-stuhl" });
    const confirmed = sessionReducer(withItem, { type: "CONFIRM_ORDER" });

    const attemptedChange = sessionReducer(confirmed, { type: "CHANGE_QUANTITY", productId: "luna-stuhl", delta: 1 });
    expect(attemptedChange.cart).toEqual(confirmed.cart);

    const attemptedAdd = sessionReducer(confirmed, { type: "ADD_TO_CART", productId: "nova-stuhl" });
    expect(attemptedAdd.cart).toEqual(confirmed.cart);
  });
});

describe("sessionReducer – Auftrag ändern/stornieren (Konzept §15.4, vor Zahlungsfreigabe)", () => {
  function confirmedOrder() {
    const initial = createInitialSessionState("shop");
    const withItem = sessionReducer(initial, { type: "ADD_TO_CART", productId: "luna-stuhl" });
    return sessionReducer(withItem, { type: "CONFIRM_ORDER" });
  }

  it("ändert den Auftrag erst nach erneuter Bestätigung und macht den Warenkorb wieder bearbeitbar", () => {
    const confirmed = confirmedOrder();

    const requested = sessionReducer(confirmed, { type: "REQUEST_CHANGE_ORDER" });
    expect(requested.changeOrderConfirmPending).toBe(true);
    expect(requested.orderStatus).toBe("orderPending");

    const dismissed = sessionReducer(requested, { type: "DISMISS_CHANGE_ORDER" });
    expect(dismissed.changeOrderConfirmPending).toBe(false);
    expect(dismissed.orderStatus).toBe("orderPending");

    const requestedAgain = sessionReducer(dismissed, { type: "REQUEST_CHANGE_ORDER" });
    const changed = sessionReducer(requestedAgain, { type: "CONFIRM_CHANGE_ORDER" });
    expect(changed.orderStatus).toBe("shopping");
    expect(changed.orderNumber).toBeNull();
    expect(changed.changeOrderConfirmPending).toBe(false);
    expect(changed.cart).toEqual(confirmed.cart);

    const editedQuantity = sessionReducer(changed, { type: "CHANGE_QUANTITY", productId: "luna-stuhl", delta: 1 });
    expect(editedQuantity.cart).toEqual([{ productId: "luna-stuhl", quantity: 2 }]);

    const reconfirmed = sessionReducer(editedQuantity, { type: "CONFIRM_ORDER" });
    expect(reconfirmed.orderStatus).toBe("orderPending");
    expect(reconfirmed.orderNumber).toMatch(/^DEMO-\d+$/);
  });

  it("storniert den Auftrag erst nach erneuter Bestätigung, leert den Warenkorb und gibt Reservierungen frei", () => {
    const confirmed = confirmedOrder();
    expect(findStock(confirmed.catalog, "luna-stuhl").reserved).toBe(1);

    const requested = sessionReducer(confirmed, { type: "REQUEST_CANCEL_ORDER" });
    expect(requested.cancelOrderConfirmPending).toBe(true);

    const dismissed = sessionReducer(requested, { type: "DISMISS_CANCEL_ORDER" });
    expect(dismissed.cancelOrderConfirmPending).toBe(false);
    expect(dismissed.cart).toEqual(confirmed.cart);

    const requestedAgain = sessionReducer(dismissed, { type: "REQUEST_CANCEL_ORDER" });
    const cancelled = sessionReducer(requestedAgain, { type: "CONFIRM_CANCEL_ORDER" });
    expect(cancelled.orderStatus).toBe("cancelled");
    expect(cancelled.cart).toEqual([]);
    expect(cancelled.orderNumber).toBeNull();
    expect(cancelled.cancelOrderConfirmPending).toBe(false);
    expect(findStock(cancelled.catalog, "luna-stuhl").reserved).toBe(0);
  });

  it("lässt Ändern/Stornieren nur im Zustand 'orderPending' zu", () => {
    const initial = createInitialSessionState("shop");
    const withItem = sessionReducer(initial, { type: "ADD_TO_CART", productId: "luna-stuhl" });

    const changeAttempt = sessionReducer(withItem, { type: "REQUEST_CHANGE_ORDER" });
    expect(changeAttempt.changeOrderConfirmPending).toBe(false);

    const cancelAttempt = sessionReducer(withItem, { type: "REQUEST_CANCEL_ORDER" });
    expect(cancelAttempt.cancelOrderConfirmPending).toBe(false);
  });
});

describe("sessionReducer – Demo-Zahlungsfehlschlag und abgelaufene Reservierung (Entwickler-Vorschau)", () => {
  it("?state=payment-failed setzt den Auftrag auf 'Zahlung fehlgeschlagen', ohne ihn zu verlieren; 'Erneut versuchen' erlaubt eine neue Demo-Zahlung", () => {
    const initial = createInitialSessionState("shop");
    const withItem = sessionReducer(initial, { type: "ADD_TO_CART", productId: "luna-stuhl" });
    const confirmed = sessionReducer(withItem, { type: "CONFIRM_ORDER" });

    const failed = sessionReducer(confirmed, { type: "SET_DEV_STATE", devState: "payment-failed" });
    expect(failed.orderStatus).toBe("paymentFailed");
    expect(failed.cart).toEqual(confirmed.cart);
    expect(failed.orderNumber).toBe(confirmed.orderNumber);

    const retried = sessionReducer(failed, { type: "RETRY_PAYMENT" });
    expect(retried.orderStatus).toBe("orderPending");
    const paid = sessionReducer(retried, { type: "SIMULATE_PAYMENT" });
    expect(paid.orderStatus).toBe("paymentConfirmed");
  });

  it("?state=payment-failed füllt einen leeren Warenkorb für eine sinnvolle Vorschau", () => {
    const initial = createInitialSessionState("shop");
    const failed = sessionReducer(initial, { type: "SET_DEV_STATE", devState: "payment-failed" });
    expect(failed.orderStatus).toBe("paymentFailed");
    expect(failed.cart.length).toBeGreaterThan(0);
    expect(failed.orderNumber).toMatch(/^DEMO-\d+$/);
  });

  it("?state=reservation-expired markiert Positionen als abgelaufen und gibt den Bestand frei; 'Erneut reservieren' stellt ihn wieder her", () => {
    const initial = createInitialSessionState("shop");
    const withItem = sessionReducer(initial, { type: "ADD_TO_CART", productId: "luna-stuhl" });

    const expired = sessionReducer(withItem, { type: "SET_DEV_STATE", devState: "reservation-expired" });
    expect(expired.orderStatus).toBe("reservationExpired");
    expect(expired.cart).toEqual([{ productId: "luna-stuhl", quantity: 1, expired: true }]);
    expect(findStock(expired.catalog, "luna-stuhl").reserved).toBe(0);

    const reserved = sessionReducer(expired, { type: "RESERVE_AGAIN" });
    expect(reserved.orderStatus).toBe("shopping");
    expect(reserved.cart).toEqual([{ productId: "luna-stuhl", quantity: 1, expired: false }]);
    expect(findStock(reserved.catalog, "luna-stuhl").reserved).toBe(1);
  });
});
