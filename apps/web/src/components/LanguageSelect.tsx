import type { ChangeEvent } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { RELEASED_WEB_LANGUAGES, type ReleasedWebLanguage } from "@simeas/shared";
import { useLocale } from "../i18n/LocaleContext";
import { matchRoute, routePath } from "../i18n/routes";
import { VisuallyHidden } from "./VisuallyHidden";
import styles from "./LanguageSelect.module.css";

const LANGUAGE_LABELS: Record<ReleasedWebLanguage, string> = { de: "Deutsch", en: "English", hu: "Magyar" };

interface LanguageSelectProps {
  id?: string;
  label: string;
}

/**
 * Echtes <select>-Element für die Websitesprache (Auftrag E10-01 §A2, Auftrag E11-01a: drei
 * Sprachen): zeigt die freigegebenen Websprachen aus `RELEASED_WEB_LANGUAGES` (Konzept §6) und
 * führt beim Wechsel auf die ENTSPRECHENDE Seite der anderen Sprache - über `matchRoute()`/
 * `routePath()` aus derselben zentralen Pfadtabelle wie der Sprachumschalter-Hinweis, inklusive
 * eines erhaltenen `#code=`-Fragments (Auftrag E9-04 §A4 Bewerbercode-Link).
 */
export function LanguageSelect({ id = "language-select", label }: LanguageSelectProps) {
  const locale = useLocale();
  const location = useLocation();
  const navigate = useNavigate();

  function handleChange(event: ChangeEvent<HTMLSelectElement>) {
    const target = event.target.value as ReleasedWebLanguage;
    if (target === locale) return;
    const match = matchRoute(location.pathname);
    const targetPath = match ? routePath(match.key, target, match.params) : routePath("home", target);
    navigate(`${targetPath}${location.hash}`);
  }

  return (
    <div className={styles.wrapper}>
      <label htmlFor={id}>
        <VisuallyHidden>{label}</VisuallyHidden>
      </label>
      <select id={id} className={styles.select} value={locale} onChange={handleChange} aria-label={label}>
        {RELEASED_WEB_LANGUAGES.map((language) => (
          <option key={language} value={language}>
            {LANGUAGE_LABELS[language]}
          </option>
        ))}
      </select>
    </div>
  );
}
