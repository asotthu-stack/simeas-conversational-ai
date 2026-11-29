import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { t } from "../i18n";
import { matchRoute, routePath } from "../i18n/routes";
import styles from "./EnglishAvailableBanner.module.css";

const DISMISSED_KEY = "simeas.englishBannerDismissed";

/**
 * Auftrag E11-01a: welche Fremdsprache der Hinweis anbietet, abhängig von der Browsersprache -
 * Ungarisch für ungarische Browser, sonst (wie bisher) Englisch als allgemeiner Rückfall. Jeder
 * Zieltext bezeichnet die ZIELSPRACHE in sich selbst (Englisch auf Englisch, Ungarisch auf
 * Ungarisch), analog zum Selbstbezugs-Muster der "coming soon"-Texte in `demo.scenarioPicker.*`.
 */
const BANNER_TEXT: Record<"en" | "hu", string> = {
  en: "English version available",
  hu: "Magyar verzió is elérhető",
};

function targetLanguage(browserLanguage: string): "en" | "hu" | null {
  const lower = browserLanguage.toLowerCase();
  if (lower.startsWith("de")) return null;
  if (lower.startsWith("hu")) return "hu";
  return "en";
}

function readDismissed(): boolean {
  try {
    return localStorage.getItem(DISMISSED_KEY) === "1";
  } catch {
    return false;
  }
}

function writeDismissed(): void {
  try {
    localStorage.setItem(DISMISSED_KEY, "1");
  } catch {
    // localStorage nicht verfügbar (z. B. Privatmodus) - Hinweis erscheint dann bei jedem
    // Aufruf erneut, kein funktionaler Schaden.
  }
}

/**
 * Auftrag E10-01 §A5 (PM-Entscheidung), erweitert um Auftrag E11-01a: keine automatische
 * Umleitung nach Browsersprache. Ist die Browsersprache nicht Deutsch, erscheint auf deutschen
 * Seiten einmalig dieser schlichte, schließbare Hinweis mit Link auf die entsprechende
 * fremdsprachige Seite (Ungarisch für ungarische Browser, sonst Englisch als Rückfall); die Wahl
 * (geschlossen oder dem Link gefolgt) wird in `localStorage` gemerkt, damit er nicht erneut
 * erscheint.
 */
export function EnglishAvailableBanner() {
  const location = useLocation();
  const [dismissed, setDismissed] = useState(readDismissed);

  const target = typeof navigator !== "undefined" ? targetLanguage(navigator.language) : null;
  if (dismissed || !target) return null;

  const match = matchRoute(location.pathname);
  const targetPath = match ? routePath(match.key, target, match.params) : routePath("home", target);
  const targetHref = `${targetPath}${location.hash}`;

  function dismiss() {
    writeDismissed();
    setDismissed(true);
  }

  return (
    <div className={styles.banner} role="note">
      <p>
        <Link to={targetHref} onClick={dismiss}>
          {BANNER_TEXT[target]}
        </Link>
      </p>
      <button type="button" className={styles.close} onClick={dismiss} aria-label={t("header.menuClose")}>
        ×
      </button>
    </div>
  );
}
