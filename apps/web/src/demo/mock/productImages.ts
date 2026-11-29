import accessory from "../../assets/products/accessory.svg";
import chair from "../../assets/products/chair.svg";
import lamp from "../../assets/products/lamp.svg";
import shelf from "../../assets/products/shelf.svg";
import table from "../../assets/products/table.svg";
import type { ProductImageKey } from "./types";

/** Lokale, generische Produktillustrationen (kein echtes Herstellerbild), Konzept-Rahmen E2-02. */
export const PRODUCT_IMAGES: Record<ProductImageKey, string> = {
  chair,
  table,
  lamp,
  shelf,
  accessory,
};
