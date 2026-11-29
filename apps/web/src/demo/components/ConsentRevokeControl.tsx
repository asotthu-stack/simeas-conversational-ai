import { useState } from "react";
import { Button } from "../../components/Button";
import { t } from "../../i18n";
import { revokeTicketConsent } from "../session/api";

interface ConsentRevokeControlProps {
  ticketToken: string;
}

/**
 * B4.6 (Auftrag E9-01 Teil B): Widerrufsschaltfläche nach Gesprächsende - sichtbar, sobald für
 * diese Sitzung eine Einwilligung zur Qualitätsanalyse gegeben wurde (`state.analysisConsent`,
 * siehe `RealResultSummary`/`ScenarioResultSummary`). Wirkt über `POST /api/ticket/consent/revoke`
 * auf alle Sitzungen dieses Tickets (Auftrag E7-03 §3), nicht nur die zuletzt aktive.
 */
export function ConsentRevokeControl({ ticketToken }: ConsentRevokeControlProps) {
  const [status, setStatus] = useState<"idle" | "pending" | "done" | "error">("idle");

  if (status === "done") {
    return <p role="status">{t("demo.consent.revoked")}</p>;
  }

  function revoke() {
    setStatus("pending");
    revokeTicketConsent(ticketToken)
      .then(() => setStatus("done"))
      .catch(() => setStatus("error"));
  }

  return (
    <div>
      <Button type="button" variant="secondary" onClick={revoke} disabled={status === "pending"}>
        {status === "pending" ? t("demo.consent.revokePending") : t("demo.consent.revokeButton")}
      </Button>
      {status === "error" ? <p role="alert">{t("demo.consent.revokeError")}</p> : null}
    </div>
  );
}
