import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { Container } from "../components/Container";
import { fetchSessionMode } from "../demo/session/api";
import { getLegalSections, type LegalSectionId } from "../legal/content";
import { LegalSectionView } from "../legal/LegalContent";
import { t } from "../i18n";
import { useLocale } from "../i18n/LocaleContext";
import { routePath, type RouteKey } from "../i18n/routes";
import { useDocumentMeta } from "../useDocumentMeta";
import styles from "../components/StructuredPlaceholder.module.css";

/** Auftrag E10-01c Teil C1: welche deutsche Seite einem Anker entspricht (für den Hinweislink). */
const GERMAN_ROUTE_KEY_BY_ANCHOR: Record<"none" | LegalSectionId, RouteKey> = {
  none: "legal",
  anbieter: "imprint",
  datenschutz: "privacy",
  nutzung: "terms",
};

interface LegalProps {
  /** Gesetzt von den dedizierten Routen `/impressum`, `/datenschutz`, `/nutzungshinweise` (Auftrag E9-01 Teil A). */
  anchor?: LegalSectionId;
}

/**
 * Rechtliche Informationen (Auftrag E9-01 Teil A): drei Abschnitte B1-B3 mit Sprungankern.
 * Auftrag E9-02 Teil B5: die Datenschutzerklärung hat je nach Qualitätsanalyse-Modus abweichende
 * Stellen (§2/§6/§9) - der Modus kommt aus `GET /api/session/mode`, bis zur Antwort (und bei
 * einem Fehler) gilt die "off"-Fassung als sichere Vorgabe.
 */
export function Legal({ anchor }: LegalProps) {
  useDocumentMeta(t("meta.legal.title"), t("meta.legal.description"));
  const location = useLocation();
  const locale = useLocale();
  const target = anchor ?? location.hash.replace("#", "");
  const [qualityAnalysis, setQualityAnalysis] = useState<"off" | "claude_api">("off");
  const germanPath = routePath(GERMAN_ROUTE_KEY_BY_ANCHOR[anchor ?? "none"], "de");

  useEffect(() => {
    let cancelled = false;
    fetchSessionMode()
      .then((mode) => {
        if (!cancelled) setQualityAnalysis(mode.qualityAnalysis);
      })
      .catch(() => {
        // Fehler bleibt bei der sicheren "off"-Vorgabe (siehe Docstring oben).
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!target) return;
    document.getElementById(target)?.scrollIntoView({ block: "start" });
  }, [target]);

  return (
    <Container as="article" narrow className={styles.page}>
      <h1>{t("page.legal.heading")}</h1>
      <p className={styles.intro}>{t("page.legal.intro")}</p>
      {locale === "en" ? (
        <p className={styles.intro}>
          This is a translation for your convenience. Only the <Link to={germanPath}>German version</Link> is legally binding.
        </p>
      ) : null}
      {locale === "hu" ? (
        <p className={styles.intro}>
          Ez a fordítás az Ön kényelmét szolgálja. Kizárólag a <Link to={germanPath}>német nyelvű változat</Link> jogilag kötelező érvényű.
        </p>
      ) : null}
      {getLegalSections(qualityAnalysis, locale).map((section) => (
        <LegalSectionView key={section.id} section={section} />
      ))}
    </Container>
  );
}
