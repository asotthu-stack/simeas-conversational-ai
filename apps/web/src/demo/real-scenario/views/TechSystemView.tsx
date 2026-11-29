import type { TechDeviceStatus, TechDeviceView } from "@simeas/shared";
import { useState } from "react";
import { Badge, type BadgeStatus } from "../../../components/Badge";
import { Button } from "../../../components/Button";
import { Card } from "../../../components/Card";
import { t, tf } from "../../../i18n";
import * as sessionApi from "../../session/api";
import stepStyles from "../../real/components/StartFlowSteps.module.css";
import { useRealScenarioSession } from "../RealScenarioSessionContext";
import { asTechData, CONNECTION_COLOR_LABEL_KEYS, computeConnectionColor, latestDiagnosticForDevice, TECH_DEVICE_KIND_LABEL_KEYS, TECH_DEVICE_STATUS_LABEL_KEYS } from "../techsupport/data";
import styles from "../components/ScenarioFlow.module.css";

const DEVICE_STATUS_BADGE: Record<TechDeviceStatus, BadgeStatus> = {
  online: "ok",
  offline: "err",
  hung: "warn",
};

const CONNECTION_COLOR_CLASS: Record<string, string> = {
  gray: styles.connectionGray,
  yellow: styles.connectionYellow,
  green: styles.connectionGreen,
  red: styles.connectionRed,
};

function SimulationTag() {
  return <Badge status="neutral">{t("realScenario.techsupport.simulationBadge")}</Badge>;
}

function DeviceCard({ device, kindLabel }: { device: TechDeviceView; kindLabel: string }) {
  return (
    <Card as="section" className={styles.deviceCard}>
      <div className={styles.deviceCardHeading}>
        <span>
          {kindLabel} · {device.deviceId}
        </span>
        <Badge status={DEVICE_STATUS_BADGE[device.status]}>{t(TECH_DEVICE_STATUS_LABEL_KEYS[device.status])}</Badge>
      </div>
      {device.location ? <p className={styles.deviceCardDetail}>{tf("realScenario.techsupport.system.location", { location: device.location })}</p> : null}
      {device.signalLevel !== null ? (
        <p className={styles.deviceCardDetail}>
          {tf("realScenario.techsupport.system.signalLevel", { value: device.signalLevel })} <SimulationTag />
        </p>
      ) : null}
    </Card>
  );
}

/**
 * "System" (Auftrag E8-06 §2, erster Fachreiter): Topologie Hub H1 <-> Knoten N1 (nur Hub bei
 * Rollen ohne N1 - die Leitung zeigt dann den Verbindungsstatus Hub->Internet, siehe Bericht
 * §Verbindungsfarbregel für die Begründung) mit Besucheraktion "Standort im Simulator ändern".
 */
export function TechSystemView() {
  const { state } = useRealScenarioSession();
  const data = asTechData(state.scenarioData);
  const tech = data.tech;
  const [relocating, setRelocating] = useState(false);
  const [relocateNotice, setRelocateNotice] = useState<{ ok: boolean; text: string } | null>(null);

  if (!tech) {
    return (
      <Card as="section" className={stepStyles.step}>
        <p className={stepStyles.statusText}>{t("realScenario.techsupport.system.empty")}</p>
      </Card>
    );
  }

  const hub = tech.devices.find((device) => device.kind === "hub_h1") ?? null;
  const node = tech.devices.find((device) => device.kind === "node_n1") ?? null;
  const farDevice = node ?? hub;
  const latestFarDiagnostic = farDevice ? latestDiagnosticForDevice(data, farDevice.deviceId) : null;
  const connectionColor = farDevice ? computeConnectionColor(tech.diagnosisState, farDevice.status, latestFarDiagnostic) : "gray";
  const relocateEligible = state.phase === "active" && node !== null && latestDiagnosticForDevice(data, node.deviceId)?.code === "SIM-W01";

  async function handleRelocate() {
    const session = state.session;
    if (relocating || !session) return;
    setRelocating(true);
    setRelocateNotice(null);
    const result = await sessionApi.relocateTechNode(session.sessionId, session.sessionToken);
    setRelocating(false);
    setRelocateNotice(result.ok ? { ok: true, text: t("realScenario.techsupport.system.relocateHint") } : { ok: false, text: result.message });
  }

  return (
    <>
      <Card as="section" className={stepStyles.step}>
        <h2>{t("realScenario.tabs.techsupport.system")}</h2>
        <div className={styles.topology}>
          {hub ? <DeviceCard device={hub} kindLabel={t(TECH_DEVICE_KIND_LABEL_KEYS.hub_h1)} /> : null}
          {farDevice ? (
            <div className={styles.connectionGroup}>
              <span className={[styles.connectionLine, CONNECTION_COLOR_CLASS[connectionColor]].join(" ")} aria-hidden="true" />
              <span className={styles.connectionLabel}>{t(CONNECTION_COLOR_LABEL_KEYS[connectionColor])}</span>
            </div>
          ) : null}
          {node ? <DeviceCard device={node} kindLabel={t(TECH_DEVICE_KIND_LABEL_KEYS.node_n1)} /> : <div className={styles.internetNode}>{t("realScenario.techsupport.system.internetLabel")}</div>}
        </div>
      </Card>

      {node ? (
        <Card as="section" className={stepStyles.step}>
          <h2>{t("realScenario.techsupport.system.relocateHeading")}</h2>
          <Button type="button" onClick={handleRelocate} loading={relocating} disabled={!relocateEligible}>
            {t("realScenario.techsupport.system.relocateButton")}
          </Button>
          {!relocateEligible && !relocating ? <p className={stepStyles.statusText}>{t("realScenario.techsupport.system.relocateDisabledHint")}</p> : null}
          {relocateNotice ? <p className={stepStyles.statusText}>{relocateNotice.text}</p> : null}
        </Card>
      ) : null}
    </>
  );
}
