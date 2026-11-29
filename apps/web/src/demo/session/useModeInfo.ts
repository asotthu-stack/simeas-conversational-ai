import { useEffect, useState } from "react";
import type { SessionModeResponse } from "@simeas/shared";
import { fetchSessionMode } from "./api";

/** Stand der laufenden `GET /api/session/mode`-Abfrage dieses Aufrufers. */
export type ModeInfoStatus = "loading" | "loaded" | "error";

export interface ModeInfoResult {
  /** Frischer Stand, sonst der zuletzt geladene (Cache), sonst `null`. */
  modeInfo: SessionModeResponse | null;
  /** Bezieht sich auf die eigene Abfrage - `modeInfo` kann während `loading` aus dem Cache stammen. */
  status: ModeInfoStatus;
}

/**
 * Auftrag E15-07d: zuletzt geladener `GET /api/session/mode`-Stand, damit ein erneuter Besuch
 * (SPA-Navigation) sofort mit der richtigen Kartenzahl rendert statt erst mit vier.
 */
let cachedModeInfo: SessionModeResponse | null = null;

/**
 * Auftrag E15-07d/E15-09g: Freischaltstand der Szenarien. Gemeinsame Quelle für die Karten der
 * Startseite (`routes/Home.tsx`) und die Sprachprüfung der Szenarioroute (`routes/DemoScenario.tsx`).
 */
export function useModeInfo(): ModeInfoResult {
  const [result, setResult] = useState<ModeInfoResult>({ modeInfo: cachedModeInfo, status: "loading" });
  useEffect(() => {
    let active = true;
    fetchSessionMode()
      .then((info) => {
        cachedModeInfo = info;
        if (active) setResult({ modeInfo: info, status: "loaded" });
      })
      .catch(() => {
        if (active) setResult((previous) => ({ ...previous, status: "error" }));
      });
    return () => {
      active = false;
    };
  }, []);
  return result;
}
