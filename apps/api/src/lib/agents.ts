import type { Language, ScenarioId, ScenarioModeStatus } from "@simeas/shared";
import type { Config } from "../config.js";

/**
 * Auftrag E8-01 §1: löst den ElevenLabs-Agenten einer Sitzung anhand ihres Szenarios auf.
 * `shop` fällt mangels gesetztem `ELEVENLABS_AGENT_ID_SHOP` auf den bisherigen
 * `ELEVENLABS_AGENT_ID_SHOP_TEST` zurück (Rückfalloption, Andreas muss heute nichts
 * umstellen) - die drei übrigen Szenarien haben keinen Rückfall, da sie vor Etappe 8 keinen
 * eigenen Agenten hatten. `undefined`, wenn kein Agent konfiguriert ist; Aufrufer (Sitzungsstart,
 * `GET /api/session/mode`) antworten dann mit `503 scenario_unavailable` statt eine Sitzung mit
 * dem falschen (z. B. Shop-)Agenten zu eröffnen.
 *
 * Auftrag E10-02a (PM-Entscheidung): `language` wählt zwischen den deutschen Konfigurationswerten
 * oben (unverändert, Standard "de") und den neuen `ELEVENLABS_AGENT_ID_<SZENARIO>_EN`-Werten -
 * KEIN Rückfall von Englisch auf den deutschen Agenten (auch nicht für `shop`): fehlt der
 * passende `_EN`-Wert, liefert diese Funktion `undefined`, genau wie bei einem unkonfigurierten
 * deutschen Szenario. Auftrag E11-02a §3: dieselbe Regel für `language="hu"` und die
 * `ELEVENLABS_AGENT_ID_<SZENARIO>_HU`-Werte.
 *
 * Auftrag E12-04b §1 (E12-04a A.2): bei `config.SIMEAS_ENV === "prod"` werden ausschließlich die
 * `_PROD`-Schlüssel gelesen (je Szenario, zusätzlich `_EN_PROD`/`_HU_PROD`) - KEIN Rückfall auf
 * die obigen test-/de-Werte, auch nicht für `shop`/die `_TEST`-Variante. Das hält prod und test
 * strukturell getrennt: ein in prod fehlender `_PROD`-Wert liefert `undefined` (Aufrufer
 * antworten dann mit 503 "scenario_unavailable"), statt eine Sitzung mit dem falschen (Test-)
 * Agenten/Werkzeugstand zu starten. In `test`/`dev` bleibt das Verhalten unterhalb unverändert.
 *
 * Auftrag E15-01 §4: `emotive` liest ausschließlich `ELEVENLABS_AGENT_ID_EMOTIVE[_EN|_HU][_PROD]`
 * und hat - wie jedes Szenario außer `shop` - keinen Rückfall (weder auf einen anderen Agenten
 * noch von `_EN`/`_HU` auf Deutsch). Die Schlüssel sind bewusst nirgends gesetzt: das Szenario
 * bleibt `agentConfigured:false`, bis E15-05 den Agenten anlegt.
 */
export function resolveAgentId(config: Config, scenario: ScenarioId, language: Language = "de"): string | undefined {
  if (config.SIMEAS_ENV === "prod") {
    if (language === "en") {
      switch (scenario) {
        case "shop":
          return config.ELEVENLABS_AGENT_ID_SHOP_EN_PROD;
        case "support":
          return config.ELEVENLABS_AGENT_ID_SUPPORT_EN_PROD;
        case "techsupport":
          return config.ELEVENLABS_AGENT_ID_TECHSUPPORT_EN_PROD;
        case "hotel":
          return config.ELEVENLABS_AGENT_ID_HOTEL_EN_PROD;
        case "emotive":
          return config.ELEVENLABS_AGENT_ID_EMOTIVE_EN_PROD;
      }
    }
    if (language === "hu") {
      switch (scenario) {
        case "shop":
          return config.ELEVENLABS_AGENT_ID_SHOP_HU_PROD;
        case "support":
          return config.ELEVENLABS_AGENT_ID_SUPPORT_HU_PROD;
        case "techsupport":
          return config.ELEVENLABS_AGENT_ID_TECHSUPPORT_HU_PROD;
        case "hotel":
          return config.ELEVENLABS_AGENT_ID_HOTEL_HU_PROD;
        case "emotive":
          return config.ELEVENLABS_AGENT_ID_EMOTIVE_HU_PROD;
      }
    }
    switch (scenario) {
      case "shop":
        return config.ELEVENLABS_AGENT_ID_SHOP_PROD;
      case "support":
        return config.ELEVENLABS_AGENT_ID_SUPPORT_PROD;
      case "techsupport":
        return config.ELEVENLABS_AGENT_ID_TECHSUPPORT_PROD;
      case "hotel":
        return config.ELEVENLABS_AGENT_ID_HOTEL_PROD;
      case "emotive":
        return config.ELEVENLABS_AGENT_ID_EMOTIVE_PROD;
    }
  }
  if (language === "en") {
    switch (scenario) {
      case "shop":
        return config.ELEVENLABS_AGENT_ID_SHOP_EN;
      case "support":
        return config.ELEVENLABS_AGENT_ID_SUPPORT_EN;
      case "techsupport":
        return config.ELEVENLABS_AGENT_ID_TECHSUPPORT_EN;
      case "hotel":
        return config.ELEVENLABS_AGENT_ID_HOTEL_EN;
      case "emotive":
        return config.ELEVENLABS_AGENT_ID_EMOTIVE_EN;
    }
  }
  if (language === "hu") {
    switch (scenario) {
      case "shop":
        return config.ELEVENLABS_AGENT_ID_SHOP_HU;
      case "support":
        return config.ELEVENLABS_AGENT_ID_SUPPORT_HU;
      case "techsupport":
        return config.ELEVENLABS_AGENT_ID_TECHSUPPORT_HU;
      case "hotel":
        return config.ELEVENLABS_AGENT_ID_HOTEL_HU;
      case "emotive":
        return config.ELEVENLABS_AGENT_ID_EMOTIVE_HU;
    }
  }
  switch (scenario) {
    case "shop":
      return config.ELEVENLABS_AGENT_ID_SHOP ?? config.ELEVENLABS_AGENT_ID_SHOP_TEST;
    case "support":
      return config.ELEVENLABS_AGENT_ID_SUPPORT;
    case "techsupport":
      return config.ELEVENLABS_AGENT_ID_TECHSUPPORT;
    case "hotel":
      return config.ELEVENLABS_AGENT_ID_HOTEL;
    case "emotive":
      return config.ELEVENLABS_AGENT_ID_EMOTIVE;
  }
}

export function isAgentConfigured(config: Config, scenario: ScenarioId, language: Language = "de"): boolean {
  return resolveAgentId(config, scenario, language) !== undefined;
}

/**
 * Auftrag E10-02a: gemeinsame Zusammenfassung für `GET /api/session/mode` und
 * `GET /api/admin/overview` (beide bauten zuvor dieselbe `{enabled, agentConfigured}`-Form
 * unabhängig voneinander) - `languages` ist rein additiv, `enabled`/`agentConfigured` bleiben
 * wie zuvor Deutsch-bezogen (Rückwärtskompatibilität, Tests).
 */
export function scenarioModeStatus(config: Config, scenario: ScenarioId, enabled: boolean): ScenarioModeStatus {
  return {
    enabled,
    agentConfigured: isAgentConfigured(config, scenario),
    languages: {
      de: enabled && isAgentConfigured(config, scenario, "de"),
      en: enabled && isAgentConfigured(config, scenario, "en"),
      hu: enabled && isAgentConfigured(config, scenario, "hu"),
    },
  };
}
