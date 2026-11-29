import type { ScenarioId } from "@simeas/shared";
import type { TranslationKey } from "../../i18n";
import type {
  CartItem,
  CartOrderStatus,
  CompletedOrder,
  DemoWorkflowEvent,
  Product,
  RecommendationOffer,
} from "../mock/types";

export type VoiceState = "idle" | "connecting" | "listening" | "speaking" | "ended";

export type DevState =
  | "none"
  | "loading"
  | "emptyCart"
  | "toolError"
  | "micDenied"
  | "maintenance"
  | "disconnected"
  | "payment-failed"
  | "reservation-expired";

export const DEV_STATES: DevState[] = [
  "none",
  "loading",
  "emptyCart",
  "toolError",
  "micDenied",
  "maintenance",
  "disconnected",
  "payment-failed",
  "reservation-expired",
];

export type DemoTabId = "shop" | "cart" | "flow" | "conversation";

export const DEMO_TABS: DemoTabId[] = ["shop", "cart", "flow", "conversation"];

const DEMO_TAB_LABEL_KEYS: Record<DemoTabId, TranslationKey> = {
  shop: "demoTabs.shop",
  cart: "demoTabs.cart",
  flow: "demoTabs.flow",
  conversation: "demoTabs.conversation",
};

export const DEMO_TAB_DEFS: { id: DemoTabId; labelKey: TranslationKey }[] = DEMO_TABS.map((id) => ({ id, labelKey: DEMO_TAB_LABEL_KEYS[id] }));

export interface TranscriptLine {
  id: string;
  speaker: "agent" | "visitor";
  textKey: TranslationKey;
}

export interface SessionState {
  scenario: ScenarioId;
  devState: DevState;
  voiceState: VoiceState;
  micMuted: boolean;
  remainingSeconds: number;
  endConfirmPending: boolean;
  changeOrderConfirmPending: boolean;
  cancelOrderConfirmPending: boolean;
  sessionEnded: boolean;
  activeTab: DemoTabId;
  unseenChanges: Record<DemoTabId, boolean>;
  catalog: Product[];
  selectedCustomerId: string;
  customerLocked: boolean;
  cart: CartItem[];
  orderStatus: CartOrderStatus;
  orderNumber: string | null;
  recommendation: RecommendationOffer | null;
  events: DemoWorkflowEvent[];
  transcript: TranscriptLine[];
  scriptStepIndex: number;
  scriptRunning: boolean;
  detailLevel: "simple" | "detailed";
  lastCompletedOrder: CompletedOrder | null;
}
