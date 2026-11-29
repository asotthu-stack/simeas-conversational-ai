import styles from "./Logo.module.css";

const LOGO_WIDTH = 131;
const LOGO_HEIGHT = 32;

/** Kopfzeilen-Logo aus `apps/web/brand/simeas-logo.png` (Auftrag E9-03 §A), erzeugt über `build-images.mjs`. */
export function Logo() {
  return (
    <picture className={styles.logo}>
      <source
        type="image/webp"
        srcSet="/brand/simeas-logo-32.webp 1x, /brand/simeas-logo-64.webp 2x, /brand/simeas-logo-96.webp 3x"
      />
      <img
        src="/brand/simeas-logo-32.png"
        srcSet="/brand/simeas-logo-32.png 1x, /brand/simeas-logo-64.png 2x, /brand/simeas-logo-96.png 3x"
        width={LOGO_WIDTH}
        height={LOGO_HEIGHT}
        alt="SIMEAS"
        className={styles.image}
      />
    </picture>
  );
}
