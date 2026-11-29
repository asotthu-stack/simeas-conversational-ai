import { ResponsiveImage } from "../../../components/ResponsiveImage";
import { findProduct } from "../../mock/catalog";
import { PRODUCT_IMAGES } from "../../mock/productImages";
import { productImageName, productImageWidths } from "../productImages";

interface ProductImageProps {
  sku: string;
  className?: string;
}

const WIDTHS = productImageWidths();
const LARGEST_WIDTH = WIDTHS[WIDTHS.length - 1];

/**
 * Kleines quadratisches Produktbild für die Bestell-Hotline-Oberfläche (Auftrag E8-13 §4):
 * Warenbestand, Warenkorb, Zusatzangebote, Bestellbestätigung. Fällt für eine SKU ohne
 * fertiges Foto (siehe `productImages.ts`) auf die bisherige generische Kategorie-Illustration
 * zurück, statt kein Bild zu zeigen.
 */
export function ProductImage({ sku, className }: ProductImageProps) {
  const name = productImageName(sku);
  if (name) {
    return (
      <ResponsiveImage
        group="products"
        name={name}
        widths={WIDTHS}
        sizes="64px"
        width={LARGEST_WIDTH}
        height={LARGEST_WIDTH}
        alt=""
        className={className}
      />
    );
  }
  const fallbackKey = findProduct(sku)?.image ?? "accessory";
  return <img className={className} src={PRODUCT_IMAGES[fallbackKey]} alt="" width="120" height="120" loading="lazy" decoding="async" />;
}
