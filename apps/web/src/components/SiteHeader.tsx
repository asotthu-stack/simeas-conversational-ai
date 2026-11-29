import { useId, useState } from "react";
import { NavLink } from "react-router-dom";
import { t, type TranslationKey } from "../i18n";
import { useLocalizedPath } from "../i18n/LocaleContext";
import type { RouteKey } from "../i18n/routes";
import { Logo } from "./Logo";
import { LanguageSelect } from "./LanguageSelect";
import styles from "./SiteHeader.module.css";

const navItems: Array<{ routeKey: RouteKey; labelKey: TranslationKey; end?: boolean }> = [
  { routeKey: "demo", labelKey: "nav.demo" },
  { routeKey: "howItWorks", labelKey: "nav.howItWorks" },
  { routeKey: "practice", labelKey: "nav.practice" },
  { routeKey: "responsibility", labelKey: "nav.responsibility" },
  { routeKey: "about", labelKey: "nav.about" },
];

export function SiteHeader() {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuId = useId();
  const path = useLocalizedPath();

  function closeMenu() {
    setMenuOpen(false);
  }

  return (
    <header className={styles.header}>
      <div className={styles.bar}>
        <NavLink to={path("home")} className={styles.logoLink} onClick={closeMenu} aria-label={t("header.homeLink")}>
          <Logo />
        </NavLink>

        <button
          type="button"
          className={styles.menuButton}
          aria-expanded={menuOpen}
          aria-controls={menuId}
          onClick={() => setMenuOpen((open) => !open)}
        >
          <span aria-hidden="true" className={styles.menuIcon} data-open={menuOpen} />
          {menuOpen ? t("header.menuClose") : t("header.menuOpen")}
        </button>

        <div id={menuId} className={styles.navArea} data-open={menuOpen}>
          <nav aria-label={t("header.navLabel")}>
            <ul className={styles.navList}>
              {navItems.map((item) => (
                <li key={item.routeKey}>
                  <NavLink to={path(item.routeKey)} end={item.end} onClick={closeMenu}>
                    {t(item.labelKey)}
                  </NavLink>
                </li>
              ))}
            </ul>
          </nav>
          <LanguageSelect label={t("header.languageLabel")} />
        </div>
      </div>
    </header>
  );
}
