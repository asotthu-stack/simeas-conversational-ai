import { useEffect, useRef, type PropsWithChildren } from "react";
import { NavLink } from "react-router-dom";
import { Button } from "../components/Button";
import { t } from "../i18n";
import { LoginForm } from "./LoginForm";
import { useAdminSession } from "./session/AdminSessionContext";
import styles from "./AdminShell.module.css";

const NAV_ITEMS = [
  { to: "/admin", labelKey: "admin.nav.dashboard", end: true },
  { to: "/admin/betrieb", labelKey: "admin.nav.ops", end: false },
  { to: "/admin/tickets", labelKey: "admin.nav.tickets", end: false },
  { to: "/admin/sitzungen", labelKey: "admin.nav.sessions", end: false },
  { to: "/admin/gespraeche", labelKey: "admin.nav.transcripts", end: false },
  { to: "/admin/qualitaet", labelKey: "admin.nav.analysis", end: false },
  { to: "/admin/befunde", labelKey: "admin.nav.findings", end: false },
  { to: "/admin/versionen", labelKey: "admin.nav.versions", end: false },
  { to: "/admin/protokoll", labelKey: "admin.nav.audit", end: false },
] as const;

/**
 * Layout des angemeldeten Bereichs (Auftrag §1: eigener Einstiegspunkt, kein gemeinsames
 * Layout mit der Voice Stage, aber dieselbe Gestaltungssprache). Bleibt auch bei
 * `sessionExpired` gemountet und zeigt dann ein Anmelde-Overlay darüber (Auftrag §3).
 */
export function AdminShell({ children }: PropsWithChildren) {
  const { state, logout } = useAdminSession();
  const sessionExpired = state.status === "sessionExpired";
  const mainRef = useRef<HTMLElement>(null);

  // `inert` statt `aria-hidden` (Auftrag §9, Bildschirmleser-Nutzbarkeit): `aria-hidden` auf
  // einem Vorfahren mit fokussierbaren/fokussierten Nachfahren ist ein bekanntes A11y-Problem
  // (WAI-ARIA "no focusable content"). `inert` nimmt den Bereich korrekt aus Tab-Reihenfolge
  // und Accessibility-Baum heraus und verschiebt einen bereits gesetzten Fokus automatisch
  // heraus - genau das gemounted bleibende Formular hinter dem Overlay braucht das.
  useEffect(() => {
    const node = mainRef.current;
    if (!node) return;
    if (sessionExpired) {
      node.setAttribute("inert", "");
    } else {
      node.removeAttribute("inert");
    }
  }, [sessionExpired]);

  return (
    <div className={styles.shell}>
      <header className={styles.header}>
        <div className={styles.headerBar}>
          <p className={styles.title}>{t("admin.shell.title")}</p>
          <div className={styles.identity}>
            <span>
              {state.username} · {state.role === "agent" ? t("admin.shell.roleAgent") : t("admin.shell.roleOwner")}
            </span>
            <Button type="button" variant="secondary" size="sm" onClick={() => void logout()} disabled={sessionExpired}>
              {t("admin.shell.logout")}
            </Button>
          </div>
        </div>
        <nav className={styles.nav} aria-label={t("admin.shell.navLabel")}>
          <ul className={styles.navList}>
            {NAV_ITEMS.map((item) => (
              <li key={item.to}>
                <NavLink to={item.to} end={item.end}>
                  {t(item.labelKey)}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
      </header>

      <main className={styles.main} ref={mainRef}>
        {children}
      </main>

      {sessionExpired ? (
        <div className={styles.overlayBackdrop}>
          <LoginForm variant="overlay" />
        </div>
      ) : null}
    </div>
  );
}
