import styles from "./SoundRibbon.module.css";

interface SoundRibbonProps {
  className?: string;
}

/**
 * Dekorative Sound-Welle (Voice-Stage-Identität, Konzept §11). Rein
 * schmückend, daher aria-hidden. Die Bewegung ist sparsam (langsame,
 * gleichmäßige Verschiebung) und wird über die globale
 * prefers-reduced-motion-Regel in global.css automatisch eingefroren, sodass
 * ein statisches Bild übrig bleibt.
 */
export function SoundRibbon({ className }: SoundRibbonProps) {
  const classes = [styles.ribbon, className].filter(Boolean).join(" ");
  return (
    <svg
      className={classes}
      viewBox="0 0 800 160"
      preserveAspectRatio="none"
      aria-hidden="true"
      focusable="false"
    >
      <path
        className={styles.waveBack}
        d="M0 90 C 100 30, 200 150, 300 90 S 500 30, 600 90 S 800 30, 800 90"
        fill="none"
        stroke="var(--color-accent-2)"
        strokeOpacity="0.35"
        strokeWidth="2"
      />
      <path
        className={styles.waveFront}
        d="M0 100 C 120 40, 220 160, 340 100 S 560 40, 680 100 S 800 60, 800 100"
        fill="none"
        stroke="var(--color-accent)"
        strokeOpacity="0.75"
        strokeWidth="3"
      />
    </svg>
  );
}
