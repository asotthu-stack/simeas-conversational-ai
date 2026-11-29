import type { KeyboardEvent, ReactNode } from "react";
import { Card } from "./Card";
import styles from "./ScenarioCard.module.css";

interface ScenarioCardBaseProps {
  icon: ReactNode;
  title: string;
  task: string;
  /** Fehlt bei Karten mit Untertitel und Beschreibung (Auftrag E15-04a, `emotive`). */
  result?: string;
  /** Untertitel unter dem Titel (Auftrag E15-04a). */
  subtitle?: string;
  className?: string;
  /** Auftrag E6-02 §2: Szenarien außer der Bestell-Hotline zeigen „folgt“ statt auswählbar zu sein. */
  badge?: ReactNode;
  /** Szenario-Card-Bild (Auftrag E8-13 §2/§3), unmittelbar vor dem H3. */
  image?: ReactNode;
  /** Auftrag E8-13 §3: nicht startbare Szenarien im Bereich /demo zeigen das Bild leicht abgedunkelt. */
  imageDimmed?: boolean;
}

interface StaticScenarioCardProps extends ScenarioCardBaseProps {
  selectable?: false;
}

interface SelectableScenarioCardProps extends ScenarioCardBaseProps {
  selectable: true;
  selected: boolean;
  onSelect: () => void;
}

type ScenarioCardProps = StaticScenarioCardProps | SelectableScenarioCardProps;

/**
 * Szenariokarte: auf der Startseite eine statische Infokarte (Gesprächsaufgabe
 * + sichtbares Ergebnis), im Demo-Bereich ein per Tastatur bedienbares
 * role="radio"-Element innerhalb eines role="radiogroup" (siehe Demo.tsx für
 * die Pfeiltastenlogik der Gruppe).
 */
export function ScenarioCard(props: ScenarioCardProps) {
  const { icon, title, subtitle, task, result, className, badge, image, imageDimmed } = props;
  const content = (
    <>
      <span className={styles.icon} aria-hidden="true">
        {icon}
      </span>
      {/* Auftrag E15-04a: ohne Motiv ein ruhiger, statischer CI-Verlauf (keine Platzhalterdatei). */}
      <div className={[styles.imageWrap, image ? "" : styles.imageFallback, image && imageDimmed ? styles.imageDimmed : ""].filter(Boolean).join(" ")} aria-hidden={image ? undefined : true}>
        {image}
      </div>
      <h3 className={styles.title}>{title}</h3>
      {subtitle ? <p className={styles.subtitle}>{subtitle}</p> : null}
      <p className={styles.task}>{task}</p>
      {result ? <p className={styles.result}>{result}</p> : null}
      {badge}
    </>
  );

  const classes = [styles.card, className].filter(Boolean).join(" ");

  if (!props.selectable) {
    return (
      <Card as="article" className={classes}>
        {content}
      </Card>
    );
  }

  const { selected, onSelect } = props;

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onSelect();
    }
  }

  return (
    <Card
      role="radio"
      aria-checked={selected}
      tabIndex={selected ? 0 : -1}
      onClick={onSelect}
      onKeyDown={handleKeyDown}
      className={[classes, styles.selectable, selected ? styles.selected : ""].filter(Boolean).join(" ")}
    >
      {content}
    </Card>
  );
}
