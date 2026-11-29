import { NavLink } from "react-router-dom";
import { t } from "../i18n";
import { useLocalizedPath } from "../i18n/LocaleContext";
import { Container } from "./Container";
import styles from "./SiteFooter.module.css";

/** B4.1 (Auftrag E9-01 Teil A): drei Rechtslinks + Kontakt, auf jeder öffentlichen Seite. */
export function SiteFooter() {
  const path = useLocalizedPath();
  return (
    <footer className={styles.footer}>
      <Container className={styles.inner}>
        <p className={styles.claim}>{t("footer.claim")}</p>
        <nav aria-label={t("footer.navLabel")}>
          <ul className={styles.links}>
            <li>
              <NavLink to={path("imprint")}>{t("footer.legal.provider")}</NavLink>
            </li>
            <li>
              <NavLink to={path("privacy")}>{t("footer.legal.privacy")}</NavLink>
            </li>
            <li>
              <NavLink to={path("terms")}>{t("footer.legal.usage")}</NavLink>
            </li>
          </ul>
        </nav>
        <p className={styles.contact}>{t("footer.contact")}</p>
      </Container>
    </footer>
  );
}
