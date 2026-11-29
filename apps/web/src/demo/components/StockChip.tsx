import { Badge, type BadgeStatus } from "../../components/Badge";
import { tf } from "../../i18n";
import type { ProductStock } from "../mock/types";

interface StockChipProps {
  stock: ProductStock;
}

/** Bestandsanzeige physisch/reserviert/verfügbar, Konzept §15.1. */
export function StockChip({ stock }: StockChipProps) {
  const available = stock.physical - stock.reserved;
  const status: BadgeStatus = available <= 0 ? "err" : available <= 3 ? "warn" : "ok";
  return (
    <Badge status={status}>
      {tf("shop.stockChip", { physical: stock.physical, reserved: stock.reserved, available })}
    </Badge>
  );
}
