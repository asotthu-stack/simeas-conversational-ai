interface ResponsiveImageProps {
  /** Unterordner unter `public/media/`, siehe `apps/web/scripts/build-images.mjs`. */
  group: string;
  /** Dateiname ohne Breite/Endung, z. B. "luna-stuhl". */
  name: string;
  /** Erzeugte Breiten dieser Gruppe (aufsteigend), z. B. [320, 640, 960]. */
  widths: number[];
  sizes: string;
  /** Intrinsische Maße (verhindern Layoutverschiebungen beim Laden). */
  width: number;
  height: number;
  /** Leerer String bei rein dekorativen Bildern (Vorgabe der Asset-READMEs). */
  alt: string;
  className?: string;
  loading?: "lazy" | "eager";
}

function srcSetFor(group: string, name: string, widths: number[], ext: "avif" | "webp"): string {
  return widths.map((width) => `/media/${group}/${name}-${width}.${ext} ${width}w`).join(", ");
}

/**
 * Gemeinsames Bild-Bauteil für die von `build-images.mjs` erzeugten AVIF/WebP-Varianten
 * (Auftrag E8-13 §1): `<picture>` mit AVIF zuerst, WebP als Fallback-Quelle und -`<img>`-Attribut.
 */
export function ResponsiveImage({ group, name, widths, sizes, width, height, alt, className, loading = "lazy" }: ResponsiveImageProps) {
  const largestWidth = widths[widths.length - 1];
  return (
    <picture>
      <source type="image/avif" srcSet={srcSetFor(group, name, widths, "avif")} sizes={sizes} />
      <source type="image/webp" srcSet={srcSetFor(group, name, widths, "webp")} sizes={sizes} />
      <img
        src={`/media/${group}/${name}-${largestWidth}.webp`}
        width={width}
        height={height}
        alt={alt}
        loading={loading}
        decoding="async"
        className={className}
      />
    </picture>
  );
}
