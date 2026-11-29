import { useCallback, useEffect, useState } from "react";
import { fetchAdminOverview } from "../api";
import { Badge, type BadgeStatus } from "../../components/Badge";
import { Button } from "../../components/Button";
import { Card } from "../../components/Card";
import { Notice } from "../components/Notice";
import { formatDateTime } from "../formatDateTime";
import { t, tf } from "../../i18n";
import { useAdminSession } from "../session/AdminSessionContext";
import { isAdminSessionExpired, type AdminOverviewResponse } from "../types";
import styles from "./DashboardPage.module.css";

const REFRESH_INTERVAL_MS = 30_000;

const STATE_BADGE: Record<AdminOverviewResponse["demoState"], BadgeStatus> = {
  normal: "ok",
  maintenance: "warn",
  emergency_stop: "err",
};

/** Auftrag E12-01 §4: Zustand ok/Warnung/gesperrt/unbekannt der Admin-Karte "ElevenLabs-Guthaben". */
const CREDITS_BADGE: Record<AdminOverviewResponse["credits"]["status"], BadgeStatus> = {
  ok: "ok",
  warn: "warn",
  blocked: "err",
  unknown: "warn",
};

function formatEuro(amount: number): string {
  return amount.toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** Dashboard/Übersicht (Auftrag §4): Betriebszustand, Kennzahlen, Kostenschätzung, Auto-Refresh mit Pause. */
export function DashboardPage() {
  const { reportUnauthorized } = useAdminSession();
  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [lastUpdated, setLastUpdated] = useState<number | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [paused, setPaused] = useState(false);

  const load = useCallback(async () => {
    try {
      const result = await fetchAdminOverview();
      setOverview(result);
      setLastUpdated(Date.now());
      setLoadError(false);
    } catch (error) {
      if (isAdminSessionExpired(error)) {
        reportUnauthorized();
        return;
      }
      setLoadError(true);
    }
  }, [reportUnauthorized]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (paused) {
      return;
    }
    const id = setInterval(() => void load(), REFRESH_INTERVAL_MS);
    return () => clearInterval(id);
  }, [paused, load]);

  return (
    <div className={styles.page}>
      <h1>{t("admin.dashboard.heading")}</h1>

      <div aria-live="polite">{loadError ? <Notice status="err">{t("admin.dashboard.loadError")}</Notice> : null}</div>

      {overview && (overview.credits.status === "warn" || overview.credits.status === "blocked") ? (
        <Notice status={overview.credits.status === "blocked" ? "err" : "warn"}>
          {overview.credits.status === "blocked" ? t("admin.dashboard.credits.bannerBlocked") : t("admin.dashboard.credits.bannerWarn")}
        </Notice>
      ) : null}

      {overview ? (
        <>
          <div className={styles.stateRow}>
            <Badge status={STATE_BADGE[overview.demoState]}>{t(`admin.dashboard.demoState.${overview.demoState}`)}</Badge>
            {overview.emergency ? (
              <>
                <span>{tf("admin.dashboard.emergencyReason", { reason: overview.emergency.reason })}</span>
                <span>{tf("admin.dashboard.emergencySince", { time: formatDateTime(overview.emergency.since) })}</span>
              </>
            ) : null}
          </div>

          <div className={styles.grid}>
            <Card className={styles.tile}>
              <h2>{t("admin.dashboard.activeSessions.heading")}</h2>
              <p className={styles.bigNumber}>{overview.activeSessions}</p>
              {overview.activeSessionsTest > 0 ? <p>{tf("admin.dashboard.activeSessions.testHint", { count: overview.activeSessionsTest })}</p> : null}
            </Card>

            <Card className={styles.tile}>
              <h2>{t("admin.dashboard.ticketsToday.heading")}</h2>
              <p>{tf("admin.dashboard.ticketsToday.requested", { count: overview.ticketsToday.requested })}</p>
              <p>{tf("admin.dashboard.ticketsToday.issued", { count: overview.ticketsToday.issued })}</p>
              <p>{tf("admin.dashboard.ticketsToday.redeemed", { count: overview.ticketsToday.redeemed })}</p>
              <p>{tf("admin.dashboard.ticketsToday.mailFailed", { count: overview.ticketsToday.mailFailed })}</p>
            </Card>

            <Card className={styles.tile}>
              <h2>{t("admin.dashboard.minutes.heading")}</h2>
              <p>{tf("admin.dashboard.minutes.today", { used: overview.minutes.today, limit: overview.minutes.limitPerDay })}</p>
              <p>{tf("admin.dashboard.minutes.month", { used: overview.minutes.month, limit: overview.minutes.limitPerMonth })}</p>
            </Card>

            <Card className={styles.tile}>
              <h2>{t("admin.dashboard.errors.heading")}</h2>
              <p>{tf("admin.dashboard.errors.toolCalls", { count: overview.errorsLast24h.toolCallsFailed })}</p>
              <p>{tf("admin.dashboard.errors.mail", { count: overview.errorsLast24h.mailFailed })}</p>
              <p>{tf("admin.dashboard.errors.total", { count: overview.errorsLast24h.total })}</p>
            </Card>

            <Card className={styles.tile}>
              <h2>{t("admin.dashboard.credits.heading")}</h2>
              <Badge status={CREDITS_BADGE[overview.credits.status]}>{t(`admin.dashboard.credits.status.${overview.credits.status}`)}</Badge>
              {overview.credits.status === "unknown" ? (
                <p>{t("admin.dashboard.credits.unknownHint")}</p>
              ) : (
                <>
                  <p>
                    {tf("admin.dashboard.credits.used", {
                      used: overview.credits.usedCredits ?? 0,
                      total: overview.credits.totalCredits ?? 0,
                    })}
                  </p>
                  <p>{tf("admin.dashboard.credits.remaining", { percent: overview.credits.percentRemaining?.toFixed(1) ?? "?" })}</p>
                  {overview.credits.tier ? <p>{tf("admin.dashboard.credits.tier", { tier: overview.credits.tier })}</p> : null}
                  {overview.credits.nextResetAt ? <p>{tf("admin.dashboard.credits.nextReset", { time: formatDateTime(overview.credits.nextResetAt) })}</p> : null}
                </>
              )}
              <p>{tf("admin.dashboard.credits.fetchedAt", { time: formatDateTime(overview.credits.fetchedAt) })}</p>
            </Card>

            <Card className={styles.tile}>
              <h2>{t("admin.dashboard.cost.heading")}</h2>
              <p>
                {tf("admin.dashboard.cost.today", { credits: overview.costEstimate.creditsToday })}
                {overview.costEstimate.eurEstimateToday !== null ? tf("admin.dashboard.cost.eurSuffix", { amount: formatEuro(overview.costEstimate.eurEstimateToday) }) : ""}
              </p>
              <p>
                {tf("admin.dashboard.cost.month", { credits: overview.costEstimate.creditsMonth })}
                {overview.costEstimate.eurEstimateMonth !== null ? tf("admin.dashboard.cost.eurSuffix", { amount: formatEuro(overview.costEstimate.eurEstimateMonth) }) : ""}
              </p>
              <p>
                <em>{t("admin.dashboard.cost.disclaimer")}</em>
              </p>
            </Card>
          </div>
        </>
      ) : null}

      <div className={styles.footer}>
        <span>{lastUpdated ? tf("admin.dashboard.lastUpdated", { time: formatDateTime(new Date(lastUpdated).toISOString()) }) : ""}</span>
        <Button type="button" variant="secondary" size="sm" onClick={() => setPaused((value) => !value)}>
          {paused ? t("admin.dashboard.resumeRefresh") : t("admin.dashboard.pauseRefresh")}
        </Button>
        <Button type="button" variant="secondary" size="sm" onClick={() => void load()}>
          {t("admin.dashboard.refreshNow")}
        </Button>
      </div>
    </div>
  );
}
