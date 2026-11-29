import type { Product } from "./types";

/**
 * 12 fiktive Produkte des Demo-Shops „SIMEAS Living“ (Konzept §15.1: 12–16
 * Produkte aus Beleuchtung, Sitzmöbeln, Tischen und Zubehör). Bestand ist der
 * Ausgangszustand einer frischen Sitzung; `reserved` steigt, sobald ein
 * Besucher das Produkt in den Warenkorb legt (siehe demo/state/sessionReducer.ts).
 */
export const catalog: Product[] = [
  {
    id: "luna-stuhl",
    category: "seating",
    nameKey: "shop.product.luna-stuhl.name",
    descriptionKey: "shop.product.luna-stuhl.description",
    price: 229,
    stock: { physical: 24, reserved: 0 },
    image: "chair",
    compatibleWithIds: ["bodengleiter-set"],
  },
  {
    id: "nova-stuhl",
    category: "seating",
    nameKey: "shop.product.nova-stuhl.name",
    descriptionKey: "shop.product.nova-stuhl.description",
    price: 259,
    stock: { physical: 16, reserved: 0 },
    image: "chair",
    compatibleWithIds: ["bodengleiter-set"],
  },
  {
    id: "bosco-hocker",
    category: "seating",
    nameKey: "shop.product.bosco-hocker.name",
    descriptionKey: "shop.product.bosco-hocker.description",
    price: 139,
    stock: { physical: 9, reserved: 0 },
    image: "chair",
    compatibleWithIds: ["bodengleiter-set"],
  },
  {
    id: "arc-tisch",
    category: "tables",
    nameKey: "shop.product.arc-tisch.name",
    descriptionKey: "shop.product.arc-tisch.description",
    price: 899,
    stock: { physical: 8, reserved: 0 },
    image: "table",
  },
  {
    id: "lino-beistelltisch",
    category: "tables",
    nameKey: "shop.product.lino-beistelltisch.name",
    descriptionKey: "shop.product.lino-beistelltisch.description",
    price: 219,
    stock: { physical: 14, reserved: 0 },
    image: "table",
  },
  {
    id: "dena-schreibtisch",
    category: "tables",
    nameKey: "shop.product.dena-schreibtisch.name",
    descriptionKey: "shop.product.dena-schreibtisch.description",
    price: 449,
    stock: { physical: 3, reserved: 0 },
    image: "table",
  },
  {
    id: "luma-leuchte",
    category: "lighting",
    nameKey: "shop.product.luma-leuchte.name",
    descriptionKey: "shop.product.luma-leuchte.description",
    price: 149,
    stock: { physical: 16, reserved: 0 },
    image: "lamp",
  },
  {
    id: "vio-tischleuchte",
    category: "lighting",
    nameKey: "shop.product.vio-tischleuchte.name",
    descriptionKey: "shop.product.vio-tischleuchte.description",
    price: 89,
    stock: { physical: 21, reserved: 0 },
    image: "lamp",
  },
  {
    id: "stripe-led",
    category: "lighting",
    nameKey: "shop.product.stripe-led.name",
    descriptionKey: "shop.product.stripe-led.description",
    price: 59,
    stock: { physical: 30, reserved: 0 },
    image: "lamp",
  },
  {
    id: "regal-stipa",
    category: "accessories",
    nameKey: "shop.product.regal-stipa.name",
    descriptionKey: "shop.product.regal-stipa.description",
    price: 329,
    stock: { physical: 0, reserved: 0 },
    image: "shelf",
  },
  {
    id: "bodengleiter-set",
    category: "accessories",
    nameKey: "shop.product.bodengleiter-set.name",
    descriptionKey: "shop.product.bodengleiter-set.description",
    price: 12.9,
    stock: { physical: 40, reserved: 0 },
    image: "accessory",
    recommendationReasonKey: "shop.product.bodengleiter-set.recommendationReason",
  },
  {
    id: "kissenset-leinen",
    category: "accessories",
    nameKey: "shop.product.kissenset-leinen.name",
    descriptionKey: "shop.product.kissenset-leinen.description",
    price: 34.5,
    stock: { physical: 18, reserved: 0 },
    image: "accessory",
  },
];

export function findProduct(productId: string): Product | undefined {
  return catalog.find((product) => product.id === productId);
}
