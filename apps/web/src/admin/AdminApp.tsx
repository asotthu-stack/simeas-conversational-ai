import { Route, Routes } from "react-router-dom";
import { Card } from "../components/Card";
import { t } from "../i18n";
import { AdminShell } from "./AdminShell";
import styles from "./AdminApp.module.css";
import { LoginForm } from "./LoginForm";
import { AnalysisJobDetailPage } from "./routes/AnalysisJobDetailPage";
import { AnalysisPage } from "./routes/AnalysisPage";
import { AuditPage } from "./routes/AuditPage";
import { DashboardPage } from "./routes/DashboardPage";
import { FindingDetailPage } from "./routes/FindingDetailPage";
import { FindingsPage } from "./routes/FindingsPage";
import { OpsPage } from "./routes/OpsPage";
import { SessionDetailPage } from "./routes/SessionDetailPage";
import { SessionsPage } from "./routes/SessionsPage";
import { TicketDetailPage } from "./routes/TicketDetailPage";
import { TicketsPage } from "./routes/TicketsPage";
import { TranscriptsPage } from "./routes/TranscriptsPage";
import { VersionsPage } from "./routes/VersionsPage";
import { AdminSessionProvider, useAdminSession } from "./session/AdminSessionContext";
import { useNoIndex } from "../useDocumentMeta";

function AdminAppInner() {
  useNoIndex();
  const { state } = useAdminSession();

  if (state.status === "checking") {
    return (
      <div className={styles.centeredScreen}>
        <p>{t("admin.loading")}</p>
      </div>
    );
  }

  if (state.status === "notConfigured") {
    return (
      <div className={styles.centeredScreen}>
        <Card className={styles.notConfigured}>
          <h1>{t("admin.notConfigured.title")}</h1>
          <p>{t("admin.notConfigured.body")}</p>
        </Card>
      </div>
    );
  }

  if (state.status === "loggedOut") {
    return (
      <div className={styles.centeredScreen}>
        <LoginForm variant="page" />
      </div>
    );
  }

  // authenticated oder sessionExpired: die Fachoberfläche bleibt gemountet, ein
  // Anmelde-Overlay legt sich bei abgelaufener Sitzung darüber (AdminShell, Auftrag §3).
  return (
    <AdminShell>
      <Routes>
        <Route index element={<DashboardPage />} />
        <Route path="betrieb" element={<OpsPage />} />
        <Route path="tickets" element={<TicketsPage />} />
        <Route path="tickets/:id" element={<TicketDetailPage />} />
        <Route path="sitzungen" element={<SessionsPage />} />
        <Route path="sitzungen/:id" element={<SessionDetailPage />} />
        <Route path="gespraeche" element={<TranscriptsPage />} />
        <Route path="qualitaet" element={<AnalysisPage />} />
        <Route path="qualitaet/:id" element={<AnalysisJobDetailPage />} />
        <Route path="befunde" element={<FindingsPage />} />
        <Route path="befunde/:id" element={<FindingDetailPage />} />
        <Route path="versionen" element={<VersionsPage />} />
        <Route path="protokoll" element={<AuditPage />} />
      </Routes>
    </AdminShell>
  );
}

/**
 * Eigener Einstiegspunkt der Admin-Oberfläche (Auftrag §1): kein gemeinsames Layout mit der
 * Voice Stage/dem Demo-Bereich - `App.tsx` lädt diese Komponente per `lazy()` unter `/admin/*`
 * und rendert sie außerhalb von `SiteHeader`/`SiteFooter`.
 */
export function AdminApp() {
  return (
    <AdminSessionProvider>
      <AdminAppInner />
    </AdminSessionProvider>
  );
}
