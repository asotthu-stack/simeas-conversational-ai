import type { ScenarioId } from "@simeas/shared";
import { t } from "../../i18n";
import { catalog as initialCatalog } from "../mock/catalog";
import type { CompletedOrder, DemoWorkflowEvent, Product } from "../mock/types";
import { customers } from "../mock/customers";
import type { DemoTabId, DevState, SessionState, TranscriptLine, VoiceState } from "./types";

export type SessionAction =
  | { type: "SET_DEV_STATE"; devState: DevState }
  | { type: "VOICE_STATE_CHANGED"; voiceState: VoiceState }
  | { type: "TOGGLE_MIC" }
  | { type: "SET_TAB"; tab: DemoTabId }
  | { type: "REQUEST_END_CALL" }
  | { type: "CANCEL_END_CALL" }
  | { type: "CONFIRM_END_CALL" }
  | { type: "RECONNECT" }
  | { type: "TICK" }
  | { type: "ADD_TO_CART"; productId: string }
  | { type: "CHANGE_QUANTITY"; productId: string; delta: number }
  | { type: "REMOVE_FROM_CART"; productId: string }
  | { type: "ACCEPT_RECOMMENDATION" }
  | { type: "DECLINE_RECOMMENDATION" }
  | { type: "CONFIRM_ORDER" }
  | { type: "REQUEST_CHANGE_ORDER" }
  | { type: "DISMISS_CHANGE_ORDER" }
  | { type: "CONFIRM_CHANGE_ORDER" }
  | { type: "REQUEST_CANCEL_ORDER" }
  | { type: "DISMISS_CANCEL_ORDER" }
  | { type: "CONFIRM_CANCEL_ORDER" }
  | { type: "RETRY_PAYMENT" }
  | { type: "RESERVE_AGAIN" }
  | { type: "SIMULATE_PAYMENT" }
  | { type: "COMPLETE_PAYMENT" }
  | { type: "SELECT_CUSTOMER"; customerId: string }
  | { type: "SET_DETAIL_LEVEL"; level: "simple" | "detailed" }
  | { type: "RESET_FOR_SCRIPT" }
  | { type: "SCRIPT_STEP_STARTED"; stepIndex: number; event: DemoWorkflowEvent }
  | {
      type: "SCRIPT_STEP_SUCCEEDED";
      stepId: string;
      eventId: string;
      display: Record<string, string | number | boolean>;
      transcriptLines: TranscriptLine[];
    }
  | { type: "SCRIPT_FINISHED" }
  | { type: "APPEND_TRANSCRIPT"; lines: TranscriptLine[] };

const RECOMMENDATION_PRODUCT_ID = "bodengleiter-set";
const SCRIPT_QUANTITY_PRODUCT_ID = "luna-stuhl";
const SCRIPT_QUANTITY = 2;
const TICKET_BUDGET_SECONDS = 15 * 60;

function cloneCatalog(): Product[] {
  return initialCatalog.map((product) => ({ ...product, stock: { ...product.stock } }));
}

export function createInitialSessionState(scenario: ScenarioId): SessionState {
  return {
    scenario,
    devState: "none",
    voiceState: "connecting",
    micMuted: false,
    remainingSeconds: TICKET_BUDGET_SECONDS,
    endConfirmPending: false,
    changeOrderConfirmPending: false,
    cancelOrderConfirmPending: false,
    sessionEnded: false,
    activeTab: "shop",
    unseenChanges: { shop: false, cart: false, flow: false, conversation: false },
    catalog: cloneCatalog(),
    selectedCustomerId: customers[0].id,
    customerLocked: false,
    cart: [],
    orderStatus: "shopping",
    orderNumber: null,
    recommendation: null,
    events: [],
    transcript: [],
    scriptStepIndex: -1,
    scriptRunning: false,
    detailLevel: "simple",
    lastCompletedOrder: null,
  };
}

function findProduct(catalog: Product[], productId: string): Product | undefined {
  return catalog.find((product) => product.id === productId);
}

function available(product: Product): number {
  return product.stock.physical - product.stock.reserved;
}

function generateOrderNumber(): string {
  const suffix = Math.floor(1000 + Math.random() * 9000);
  return `DEMO-${suffix}`;
}

function computeTotal(state: Pick<SessionState, "cart" | "catalog">): number {
  return state.cart.reduce((sum, item) => {
    const product = findProduct(state.catalog, item.productId);
    return product ? sum + product.price * item.quantity : sum;
  }, 0);
}

function withUnseen(state: SessionState, tab: DemoTabId): SessionState["unseenChanges"] {
  if (state.activeTab === tab) return state.unseenChanges;
  return { ...state.unseenChanges, [tab]: true };
}

function releaseAllReservations(catalog: Product[]): Product[] {
  return catalog.map((product) => ({ ...product, stock: { ...product.stock, reserved: 0 } }));
}

function maybeOfferRecommendation(state: SessionState, addedProductId: string): SessionState["recommendation"] {
  if (state.recommendation) return state.recommendation;
  const addedProduct = findProduct(state.catalog, addedProductId);
  const isCompatibleWithRecommendation = addedProduct?.compatibleWithIds?.includes(RECOMMENDATION_PRODUCT_ID);
  const alreadyInCart = state.cart.some((item) => item.productId === RECOMMENDATION_PRODUCT_ID);
  if (isCompatibleWithRecommendation && !alreadyInCart) {
    return { productId: RECOMMENDATION_PRODUCT_ID, offered: true, accepted: false, declined: false };
  }
  return state.recommendation;
}

function clearRecommendationIfIrrelevant(state: SessionState): SessionState["recommendation"] {
  if (!state.recommendation || state.recommendation.accepted) return state.recommendation;
  const stillHasCompatibleItem = state.cart.some((item) => {
    const product = findProduct(state.catalog, item.productId);
    return product?.compatibleWithIds?.includes(RECOMMENDATION_PRODUCT_ID);
  });
  return stillHasCompatibleItem ? state.recommendation : null;
}

function addToCart(state: SessionState, productId: string, quantity: number): SessionState {
  if (state.orderStatus !== "shopping") return state;
  const product = findProduct(state.catalog, productId);
  if (!product || available(product) < quantity) return state;

  const catalog = state.catalog.map((entry) =>
    entry.id === productId ? { ...entry, stock: { ...entry.stock, reserved: entry.stock.reserved + quantity } } : entry,
  );
  const existing = state.cart.find((item) => item.productId === productId);
  const cart = existing
    ? state.cart.map((item) => (item.productId === productId ? { ...item, quantity: item.quantity + quantity } : item))
    : [...state.cart, { productId, quantity }];

  const next: SessionState = { ...state, catalog, cart, unseenChanges: withUnseen(state, "cart") };
  next.recommendation = maybeOfferRecommendation(next, productId);
  return next;
}

export function sessionReducer(state: SessionState, action: SessionAction): SessionState {
  switch (action.type) {
    case "SET_DEV_STATE": {
      if (action.devState === state.devState) return state;
      let next: SessionState = { ...state, devState: action.devState };
      if (action.devState === "toolError" && !state.events.some((event) => event.eventId === "evt-tool-error")) {
        const failedEvent: DemoWorkflowEvent = {
          eventId: "evt-tool-error",
          sessionId: "demo-session",
          toolCallId: "tool-bestand-gelesen",
          executionId: "demo-exec-error",
          workflowVersion: "v1-demo",
          stepId: "bestand-gelesen",
          attempt: 1,
          sequence: state.events.length,
          timestamp: new Date().toISOString(),
          status: "failed",
          display: { hinweis: t("shop.flow.error.toolFailed") },
          labelKey: "shop.flow.step.stockRead",
        };
        next = { ...next, events: [...next.events, failedEvent], unseenChanges: withUnseen(next, "flow") };
      }
      if (action.devState === "emptyCart") {
        next = {
          ...next,
          cart: [],
          catalog: releaseAllReservations(next.catalog),
          orderStatus: "shopping",
          orderNumber: null,
          recommendation: null,
        };
      }

      if (action.devState === "payment-failed") {
        const seeded = next.cart.length === 0 ? addToCart({ ...next, orderStatus: "shopping" }, SCRIPT_QUANTITY_PRODUCT_ID, 1) : next;
        next = {
          ...seeded,
          orderStatus: "paymentFailed",
          orderNumber: seeded.orderNumber ?? generateOrderNumber(),
          changeOrderConfirmPending: false,
          cancelOrderConfirmPending: false,
        };
      }

      if (action.devState === "reservation-expired") {
        const seeded = next.cart.length === 0 ? addToCart({ ...next, orderStatus: "shopping" }, SCRIPT_QUANTITY_PRODUCT_ID, 1) : next;
        next = {
          ...seeded,
          catalog: releaseAllReservations(seeded.catalog),
          cart: seeded.cart.map((item) => ({ ...item, expired: true })),
          orderNumber: null,
          orderStatus: "reservationExpired",
          changeOrderConfirmPending: false,
          cancelOrderConfirmPending: false,
        };
      }

      return next;
    }

    case "VOICE_STATE_CHANGED":
      return { ...state, voiceState: action.voiceState };

    case "TOGGLE_MIC":
      return { ...state, micMuted: !state.micMuted };

    case "SET_TAB":
      if (action.tab === state.activeTab) return state;
      return { ...state, activeTab: action.tab, unseenChanges: { ...state.unseenChanges, [action.tab]: false } };

    case "REQUEST_END_CALL":
      return { ...state, endConfirmPending: true };

    case "CANCEL_END_CALL":
      return { ...state, endConfirmPending: false };

    case "CONFIRM_END_CALL":
      return { ...state, voiceState: "ended", sessionEnded: true, endConfirmPending: false };

    case "RECONNECT":
      if (state.devState !== "disconnected") return state;
      return { ...state, devState: "none", voiceState: "listening" };

    case "TICK": {
      if (state.devState === "maintenance") return state;
      if (state.voiceState !== "listening" && state.voiceState !== "speaking") return state;
      if (state.remainingSeconds <= 0) return state;
      const remainingSeconds = state.remainingSeconds - 1;
      if (remainingSeconds === 0) {
        return { ...state, remainingSeconds, voiceState: "ended", sessionEnded: true };
      }
      return { ...state, remainingSeconds };
    }

    case "ADD_TO_CART":
      return addToCart(state, action.productId, 1);

    case "CHANGE_QUANTITY": {
      if (state.orderStatus !== "shopping") return state;
      const item = state.cart.find((entry) => entry.productId === action.productId);
      if (!item) return state;
      const nextQuantity = item.quantity + action.delta;
      if (nextQuantity <= 0) {
        return sessionReducer(state, { type: "REMOVE_FROM_CART", productId: action.productId });
      }
      if (action.delta > 0) {
        const product = findProduct(state.catalog, action.productId);
        if (!product || available(product) < action.delta) return state;
      }
      const catalog = state.catalog.map((entry) =>
        entry.id === action.productId
          ? { ...entry, stock: { ...entry.stock, reserved: entry.stock.reserved + action.delta } }
          : entry,
      );
      const cart = state.cart.map((entry) =>
        entry.productId === action.productId ? { ...entry, quantity: nextQuantity } : entry,
      );
      return { ...state, catalog, cart, unseenChanges: withUnseen(state, "cart") };
    }

    case "REMOVE_FROM_CART": {
      if (state.orderStatus !== "shopping") return state;
      const item = state.cart.find((entry) => entry.productId === action.productId);
      if (!item) return state;
      const catalog = state.catalog.map((entry) =>
        entry.id === action.productId
          ? { ...entry, stock: { ...entry.stock, reserved: entry.stock.reserved - item.quantity } }
          : entry,
      );
      const cart = state.cart.filter((entry) => entry.productId !== action.productId);
      const next: SessionState = { ...state, catalog, cart, unseenChanges: withUnseen(state, "cart") };
      next.recommendation = clearRecommendationIfIrrelevant(next);
      return next;
    }

    case "ACCEPT_RECOMMENDATION": {
      if (!state.recommendation || state.recommendation.accepted || state.recommendation.declined) return state;
      if (state.orderStatus !== "shopping") return state;
      const withItem = addToCart(state, state.recommendation.productId, 1);
      return { ...withItem, recommendation: { ...state.recommendation, accepted: true } };
    }

    case "DECLINE_RECOMMENDATION": {
      if (!state.recommendation) return state;
      return { ...state, recommendation: { ...state.recommendation, declined: true } };
    }

    case "CONFIRM_ORDER": {
      if (state.orderStatus !== "shopping" || state.cart.length === 0) return state;
      return {
        ...state,
        orderStatus: "orderPending",
        orderNumber: generateOrderNumber(),
        customerLocked: true,
        unseenChanges: withUnseen(state, "cart"),
      };
    }

    case "REQUEST_CHANGE_ORDER":
      if (state.orderStatus !== "orderPending") return state;
      return { ...state, changeOrderConfirmPending: true };

    case "DISMISS_CHANGE_ORDER":
      return { ...state, changeOrderConfirmPending: false };

    case "CONFIRM_CHANGE_ORDER":
      if (state.orderStatus !== "orderPending") return state;
      return {
        ...state,
        orderStatus: "shopping",
        orderNumber: null,
        changeOrderConfirmPending: false,
        unseenChanges: withUnseen(state, "cart"),
      };

    case "REQUEST_CANCEL_ORDER":
      if (state.orderStatus !== "orderPending") return state;
      return { ...state, cancelOrderConfirmPending: true };

    case "DISMISS_CANCEL_ORDER":
      return { ...state, cancelOrderConfirmPending: false };

    case "CONFIRM_CANCEL_ORDER": {
      if (state.orderStatus !== "orderPending") return state;
      return {
        ...state,
        catalog: releaseAllReservations(state.catalog),
        cart: [],
        orderStatus: "cancelled",
        orderNumber: null,
        recommendation: null,
        cancelOrderConfirmPending: false,
        unseenChanges: withUnseen(state, "cart"),
      };
    }

    case "RETRY_PAYMENT":
      if (state.orderStatus !== "paymentFailed") return state;
      return { ...state, orderStatus: "orderPending" };

    case "RESERVE_AGAIN": {
      if (state.orderStatus !== "reservationExpired") return state;
      const catalog = state.catalog.map((product) => {
        const item = state.cart.find((entry) => entry.productId === product.id);
        if (!item) return product;
        return { ...product, stock: { ...product.stock, reserved: product.stock.reserved + item.quantity } };
      });
      const cart = state.cart.map((item) => ({ ...item, expired: false }));
      return { ...state, catalog, cart, orderStatus: "shopping", unseenChanges: withUnseen(state, "cart") };
    }

    case "SIMULATE_PAYMENT": {
      if (state.orderStatus !== "orderPending") return state;
      return { ...state, orderStatus: "paymentConfirmed" };
    }

    case "COMPLETE_PAYMENT": {
      if (state.orderStatus !== "paymentConfirmed") return state;
      const catalog = state.catalog.map((product) => {
        const item = state.cart.find((entry) => entry.productId === product.id);
        if (!item) return product;
        return {
          ...product,
          stock: {
            physical: product.stock.physical - item.quantity,
            reserved: product.stock.reserved - item.quantity,
          },
        };
      });
      const lastCompletedOrder: CompletedOrder = {
        orderNumber: state.orderNumber ?? generateOrderNumber(),
        lines: state.cart.map((item) => ({ productId: item.productId, quantity: item.quantity })),
        total: computeTotal(state),
      };
      return {
        ...state,
        catalog,
        orderStatus: "completed",
        lastCompletedOrder,
        unseenChanges: withUnseen(state, "cart"),
      };
    }

    case "SELECT_CUSTOMER":
      if (state.customerLocked) return state;
      return { ...state, selectedCustomerId: action.customerId };

    case "SET_DETAIL_LEVEL":
      return { ...state, detailLevel: action.level };

    case "RESET_FOR_SCRIPT":
      return {
        ...state,
        cart: [],
        catalog: releaseAllReservations(state.catalog),
        orderStatus: "shopping",
        orderNumber: null,
        recommendation: null,
        events: [],
        transcript: [],
        scriptStepIndex: -1,
        scriptRunning: true,
      };

    case "SCRIPT_STEP_STARTED":
      return {
        ...state,
        events: [...state.events, action.event],
        scriptStepIndex: action.stepIndex,
        unseenChanges: withUnseen(state, "flow"),
      };

    case "SCRIPT_STEP_SUCCEEDED": {
      const events = state.events.map((event) =>
        event.eventId === action.eventId
          ? { ...event, status: "succeeded" as const, display: { ...event.display, ...action.display } }
          : event,
      );
      let next: SessionState = { ...state, events };

      if (action.stepId === "ware-reserviert") {
        next = addToCart(next, SCRIPT_QUANTITY_PRODUCT_ID, SCRIPT_QUANTITY);
      }

      if (action.transcriptLines.length > 0) {
        next = {
          ...next,
          transcript: [...next.transcript, ...action.transcriptLines],
          unseenChanges: withUnseen(next, "conversation"),
        };
      }

      return next;
    }

    case "SCRIPT_FINISHED":
      return { ...state, scriptRunning: false };

    case "APPEND_TRANSCRIPT":
      if (action.lines.length === 0) return state;
      return {
        ...state,
        transcript: [...state.transcript, ...action.lines],
        unseenChanges: withUnseen(state, "conversation"),
      };

    default:
      return state;
  }
}
