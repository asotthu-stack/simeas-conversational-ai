import type { WorkflowEvent } from "@simeas/shared";
import type { TranslationKey } from "../../i18n";

/**
 * Mock-Domänenmodell des Bestell-Hotline-Demoshops (Konzept §15). Diese Typen
 * beschreiben ausschließlich lokale Beispieldaten dieser Etappe; sobald ein
 * Backend existiert, ersetzen echte Verträge (vermutlich in packages/shared)
 * dieses Modul unter derselben Schnittstelle (siehe Docs/Etappen/E2-02-...).
 */

export type ProductCategory = "seating" | "tables" | "lighting" | "accessories";
export type ProductImageKey = "chair" | "table" | "lamp" | "shelf" | "accessory";

export interface ProductStock {
  physical: number;
  reserved: number;
}

export interface Product {
  id: string;
  category: ProductCategory;
  nameKey: TranslationKey;
  descriptionKey: TranslationKey;
  price: number;
  stock: ProductStock;
  image: ProductImageKey;
  /** IDs von Produkten, zu denen dieses Produkt als Zubehör passt (Konzept §15.3). */
  compatibleWithIds?: string[];
  recommendationReasonKey?: TranslationKey;
}

export interface OrderLineSummary {
  productId: string;
  quantity: number;
}

export interface CustomerOrder {
  orderNumber: string;
  dateLabelKey: TranslationKey;
  lines: OrderLineSummary[];
}

export interface Customer {
  id: string;
  nameKey: TranslationKey;
  /** Segmentbezeichnung wie im Backend-Seed (Auftrag E5-02 §2: Kundenkarten vor Gesprächsstart). */
  segmentKey: TranslationKey;
  emailKey: TranslationKey;
  phoneKey: TranslationKey;
  addressKey: TranslationKey;
  notesKey: TranslationKey;
  orderHistory: CustomerOrder[];
}

export type CartOrderStatus =
  | "shopping"
  | "orderPending"
  | "paymentConfirmed"
  | "completed"
  | "cancelled"
  | "paymentFailed"
  | "reservationExpired";

export interface CartItem {
  productId: string;
  quantity: number;
  /** Reservierung durch Ablauf ungültig geworden (Konzept §15.4, Entwickler-Vorschau `reservation-expired`). */
  expired?: boolean;
}

export interface RecommendationOffer {
  productId: string;
  offered: boolean;
  accepted: boolean;
  declined: boolean;
}

export interface CompletedOrder {
  orderNumber: string;
  lines: OrderLineSummary[];
  total: number;
}

/** Ereignisvertrag aus packages/shared, hier mit Anzeige-Zusatz für die Zeitleiste. */
export type DemoWorkflowEvent = WorkflowEvent & {
  labelKey: TranslationKey;
};
