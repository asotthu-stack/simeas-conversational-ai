import { Badge } from "../../../components/Badge";
import { Card } from "../../../components/Card";
import { t, type TranslationKey } from "../../../i18n";
import type { RealComplaintResult } from "../types";
import stepStyles from "./StartFlowSteps.module.css";
import styles from "./RealComplaintCard.module.css";

const CATEGORY_LABEL_KEYS: Record<string, TranslationKey> = {
  defekt: "realShop.complaint.category.defekt",
  falschlieferung: "realShop.complaint.category.falschlieferung",
  lieferverzug: "realShop.complaint.category.lieferverzug",
  unvollstaendig: "realShop.complaint.category.unvollstaendig",
  sonstiges: "realShop.complaint.category.sonstiges",
};

const WISH_LABEL_KEYS: Record<string, TranslationKey> = {
  ersatz: "realShop.complaint.wish.ersatz",
  erstattung: "realShop.complaint.wish.erstattung",
  reparatur: "realShop.complaint.wish.reparatur",
  rueckruf: "realShop.complaint.wish.rueckruf",
  offen: "realShop.complaint.wish.offen",
};

function categoryLabel(category: string): string {
  const key = CATEGORY_LABEL_KEYS[category];
  return key ? t(key) : category;
}

function wishLabel(wish: string): string {
  const key = WISH_LABEL_KEYS[wish];
  return key ? t(key) : wish;
}

/**
 * Reklamationskarte (Auftrag E8-12 §4, B-01): Vorgangsnummer, Kategorie, Wunsch, Priorität und
 * eine kleine Zeitleiste (aufgenommen -> eskaliert -> Rückruf bis ...). Das Backend selbst
 * verspricht nie eine Erstattung/einen Ersatz (`lib/shop.ts` `openShopComplaint`) - diese Karte
 * zeigt deshalb nur den Prozessstand, nie eine Zusage über den Ausgang.
 */
export function RealComplaintCard({ complaint }: { complaint: RealComplaintResult }) {
  const escalated = complaint.status === "escalated";
  return (
    <Card as="section" className={stepStyles.step} aria-labelledby="real-shop-complaint-heading">
      <h2 id="real-shop-complaint-heading">{t("realShop.complaint.heading")}</h2>
      <p>{`${t("realShop.complaint.refLabel")} ${complaint.complaintRef}`}</p>
      <p>
        {categoryLabel(complaint.category)} · {wishLabel(complaint.customerWish)}
      </p>
      <p>
        <Badge status={escalated ? "warn" : "neutral"}>{t(escalated ? "realShop.complaint.status.escalated" : "realShop.complaint.status.open")}</Badge>
        {complaint.priority === "high" ? <Badge status="warn">{t("realShop.complaint.priority.high")}</Badge> : null}
      </p>
      <ol className={styles.timeline} aria-label={t("realShop.complaint.timelineLabel")}>
        <li>{t("realShop.complaint.timeline.recorded")}</li>
        {escalated ? <li>{t("realShop.complaint.timeline.escalated")}</li> : null}
        {complaint.callbackPromise ? <li>{complaint.callbackPromise}</li> : null}
      </ol>
    </Card>
  );
}
