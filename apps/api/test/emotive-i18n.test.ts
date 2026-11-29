/**
 * Auftrag E15-09a §2/§3/§6: Terminart-Bezeichnung und Startkarte kommen je Sprache (de/en/hu) in
 * der Sprache der Sitzung bzw. der Oberfläche zurück. Geprüft wird der Weg über die Tabelle
 * (`lib/i18n/texts.ts`). Seit E15-09b ist `en`, seit E15-09c `hu` übersetzt (eigene Blöcke unten:
 * kein deutscher Platzhalter mehr).
 */
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { RoleListResponseSchema, type Language } from "@simeas/shared";
import { createDbClient } from "../src/db/client.js";
import { demoEmotiveAppointments, sessions } from "../src/db/schema.js";
import { findEmotiveAppointments, getEmotiveContext, getEmotiveSessionState } from "../src/lib/emotive.js";
import { emotiveRolePlayHintText, roleDisplayNameText, roleSummaryText } from "../src/lib/i18n/demo-content.js";
import * as texts from "../src/lib/i18n/texts.js";
import { EMOTIVE_APPOINTMENT_LABEL, EMOTIVE_ROLE_TEXT, EMOTIVE_TOOL_PHRASES, emotiveAppointmentLabel } from "../src/lib/i18n/texts.js";
import { EMOTIVE_APPOINTMENT_KINDS } from "../src/lib/scenario-rules.js";
import { EMOTIVE_ROLES } from "../src/seed-data/emotive.js";
import { buildServer } from "../src/server.js";
import { insertEmotiveSession } from "./emotive-helpers.js";
import { testConfig } from "./helpers.js";

const LANGS: Language[] = ["de", "en", "hu"];
const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Emotive-Sprachtests mit Datenbank (Auftrag E15-09a) werden übersprungen.");
}

describe("Emotive Sprachtabellen (Auftrag E15-09a, keine DB)", () => {
  it.each(LANGS)("Terminart-Schlüssel -> Bezeichnung aus der %s-Tabelle", (lang) => {
    for (const kind of EMOTIVE_APPOINTMENT_KINDS) {
      expect(emotiveAppointmentLabel(kind, lang)).toBe(EMOTIVE_APPOINTMENT_LABEL[lang][kind]);
    }
  });

  it("Altzeilen mit deutschem Anzeigetext werden dem Schlüssel zugeordnet; Unbekanntes bleibt unverändert", () => {
    expect(emotiveAppointmentLabel("Vorsorgetermin", "en")).toBe(EMOTIVE_APPOINTMENT_LABEL.en.screening);
    expect(emotiveAppointmentLabel("Kontrolltermin", "de")).toBe("Kontrolltermin");
    expect(emotiveAppointmentLabel("Sondertermin", "hu")).toBe("Sondertermin");
  });

  it.each(LANGS)("Startkarten-Texte für %s kommen aus EMOTIVE_ROLE_TEXT", (lang) => {
    for (const role of EMOTIVE_ROLES) {
      const text = EMOTIVE_ROLE_TEXT[lang][role.id];
      expect(roleDisplayNameText(role.id, role.displayName, lang)).toBe(text.displayName);
      expect(roleSummaryText(role.id, role.summary, lang)).toBe(text.summary);
      expect(emotiveRolePlayHintText(role.id, role.seed.rolePlayHint ?? "", lang)).toBe(text.rolePlayHint ?? role.seed.rolePlayHint ?? "");
    }
  });

  it("Deutsch entspricht der abgenommenen Fassung; hu trägt keinen deutschen Platzhalter mehr (E15-09c)", () => {
    expect(EMOTIVE_APPOINTMENT_LABEL.de).toEqual({ checkup: "Kontrolltermin", routine: "Routinetermin", screening: "Vorsorgetermin" });
    expect(EMOTIVE_ROLE_TEXT.de["EM-R02"]).toEqual({ displayName: "Verärgert und ungeduldig", summary: EMOTIVE_ROLES[1].summary, rolePlayHint: "Die Anruferin ist verärgert und ungeduldig." });
    expect(EMOTIVE_APPOINTMENT_LABEL.hu).toEqual({ checkup: "Kontrollidőpont", routine: "Rutinidőpont", screening: "Szűrési időpont" });
    expect(EMOTIVE_ROLE_TEXT.hu).not.toEqual(EMOTIVE_ROLE_TEXT.de);
  });
});

/** Alle Blätter (Zeichenketten) eines Tabellenwerts mit Pfad, in fester Reihenfolge. */
function leaves(value: unknown, path = ""): Array<[string, string]> {
  if (typeof value === "string") return [[path, value]];
  return Object.entries(value as Record<string, unknown>)
    .sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([key, inner]) => leaves(inner, path ? `${path}.${key}` : key));
}

// Auftrag E15-09b §3: alle Patientenservice-Sprachtabellen aus `texts.ts`, die je Sprache Text tragen.
const EMOTIVE_TABLES = Object.entries(texts).filter(
  ([name, value]) => /EMOTIVE/.test(name) && typeof value === "object" && value !== null && "de" in value && "en" in value && "hu" in value,
) as Array<[string, Record<Language, unknown>]>;

describe("Emotive Englisch (Auftrag E15-09b §3, keine DB)", () => {
  it("erfasst alle 14 Patientenservice-Tabellen mit zusammen 45 Zeichenketten je Sprache", () => {
    expect(EMOTIVE_TABLES.map(([name]) => name).sort()).toEqual([
      "EMOTIVE_APPOINTMENT_LABEL",
      "EMOTIVE_BOOK_UNAVAILABLE",
      "EMOTIVE_CASE_KIND_LABEL",
      "EMOTIVE_CASE_UNAVAILABLE",
      "EMOTIVE_CONTEXT_UNAVAILABLE",
      "EMOTIVE_FIND_UNAVAILABLE",
      "EMOTIVE_HANDOFF_MESSAGE",
      "EMOTIVE_HANDOFF_UNAVAILABLE",
      "EMOTIVE_NEXT_STEPS",
      "EMOTIVE_OUTBOX_HANDOFF_DETAIL",
      "EMOTIVE_REASON_MESSAGES",
      "EMOTIVE_ROLE_TEXT",
      "EMOTIVE_TOOL_PHRASES",
      "PLEASE_SELECT_EMOTIVE_ROLE",
    ]);
    expect(EMOTIVE_TABLES.flatMap(([, table]) => leaves(table.en))).toHaveLength(45);
  });

  it.each(EMOTIVE_TABLES.map(([name]) => name))("%s: en hat dieselbe Form wie de und ist überall übersetzt", (name) => {
    const table = EMOTIVE_TABLES.find(([n]) => n === name)![1];
    const de = leaves(table.de);
    const en = leaves(table.en);
    expect(en.map(([path]) => path)).toEqual(de.map(([path]) => path));
    en.forEach(([path, value], i) => {
      expect(value.trim(), `${name}.${path}`).not.toBe("");
      expect(value, `${name}.${path} trägt noch den deutschen Platzhalter`).not.toBe(de[i][1]);
      expect(value, `${name}.${path} enthält Umlaute/ß`).not.toMatch(/[äöüÄÖÜß]/);
      expect(value, `${name}.${path} enthält ein deutsches Wort`).not.toMatch(/\b(und|der|die|das|nicht|Termin|Vorgang|Sie|Uhr|bitte)\b/);
      expect([...value.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort(), `${name}.${path} Platzhalter`).toEqual([...de[i][1].matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort());
    });
  });

  it("Fachgrenzen im englischen Text: die Praxis hat abgesagt (B-01), keine Gefühlserkennung", () => {
    const all = EMOTIVE_TABLES.flatMap(([, table]) => leaves(table.en)).map(([, value]) => value).join("\n");
    expect(all).not.toMatch(/\b(senses?|detects?|recogni[sz]es?)\b/i);
    expect(all).not.toMatch(/\byou (have )?cancell?ed\b/i);
    expect(EMOTIVE_ROLE_TEXT.en["EM-R01"].summary).toContain("your appointment was cancelled");
  });
});

describe("Emotive Ungarisch (Auftrag E15-09c §3, keine DB)", () => {
  it("hu hat dieselben 45 Zeichenketten in denselben 14 Tabellen", () => {
    expect(EMOTIVE_TABLES).toHaveLength(14);
    expect(EMOTIVE_TABLES.flatMap(([, table]) => leaves(table.hu))).toHaveLength(45);
  });

  it.each(EMOTIVE_TABLES.map(([name]) => name))("%s: hu hat dieselbe Form wie de, ist überall übersetzt und von en verschieden", (name) => {
    const table = EMOTIVE_TABLES.find(([n]) => n === name)![1];
    const de = leaves(table.de);
    const en = leaves(table.en);
    const hu = leaves(table.hu);
    expect(hu.map(([path]) => path)).toEqual(de.map(([path]) => path));
    hu.forEach(([path, value], i) => {
      expect(value.trim(), `${name}.${path}`).not.toBe("");
      expect(value, `${name}.${path} trägt noch den deutschen Platzhalter`).not.toBe(de[i][1]);
      expect(value, `${name}.${path} gleicht dem englischen Text`).not.toBe(en[i][1]);
      // ö/ü sind auch ungarisch - nur ä/ß und deutsche Leitwörter verraten einen deutschen Rest.
      expect(value, `${name}.${path} enthält ä/ß`).not.toMatch(/[äÄß]/);
      expect(value, `${name}.${path} enthält ein deutsches Wort`).not.toMatch(/\b(und|der|die|das|nicht|Termin|Vorgang|Sie|Uhr|bitte)\b/);
      expect([...value.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort(), `${name}.${path} Platzhalter`).toEqual([...de[i][1].matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort());
    });
  });

  it("Fachgrenzen im ungarischen Text: die Praxis hat abgesagt (B-01), keine Gefühlserkennung", () => {
    const all = EMOTIVE_TABLES.flatMap(([, table]) => leaves(table.hu)).map(([, value]) => value).join("\n");
    expect(all).not.toMatch(/felismer|érzékel|észlel|kihall/i);
    // „Sie haben abgesagt“ (Ön lemondta / lemondott) darf nirgends stehen - abgesagt hat die Praxis.
    expect(all).not.toMatch(/Ön lemond/);
    expect([...all.matchAll(/(\p{L}+) lemondta/gu)].map((m) => m[1])).toEqual(["rendelő", "rendelő", "rendelő"]);
    expect(EMOTIVE_ROLE_TEXT.hu["EM-R01"].summary).toContain("a rendelő lemondta az időpontját");
    expect(EMOTIVE_ROLE_TEXT.hu["EM-R02"].summary).toContain("a rendelő lemondta az időpontot");
    expect(EMOTIVE_TOOL_PHRASES.hu.contextNotBooked).toContain("a rendelő lemondta");
  });

  it("Ungarisch setzt Zahl + Singular: findSome und contextOpenCases füllen {count} ein", () => {
    expect(texts.emotiveFindMessage(1, "hu")).toBe("1 szabad időpont található. Az ajánlat néhány percig érvényes.");
    expect(texts.emotiveFindMessage(3, "hu")).toBe("3 szabad időpont található. Az ajánlat néhány percig érvényes.");
    expect(texts.emotiveContextMessage(false, 2, "hu")).toBe("Az eredeti időpontot a rendelő lemondta, új időpont még nincs lefoglalva. Nyitott ügyek: 2.");
    expect(texts.emotiveOutboxCaseDetail("EMO-1234", "callback", "hu")).toBe("EMO-1234: Visszahívás előjegyezve.");
  });
});

describe.skipIf(!realDatabaseUrl)("Emotive je Sitzungssprache (Auftrag E15-09a §6)", () => {
  it("in der Datenbank steht der Schlüssel, nicht der Anzeigetext", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    try {
      const s = await insertEmotiveSession(db, "EM-R01");
      const [row] = await db.select().from(demoEmotiveAppointments).where(eq(demoEmotiveAppointments.sessionId, s.id));
      expect(row.label).toBe("checkup");
    } finally {
      await close();
    }
  });

  it.each(LANGS)("%s: Werkzeugantwort (Kontext/Suche) und Sitzungszustand tragen Terminart und Startkarte der Sitzungssprache", async (lang) => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(testConfig({ SIMEAS_ENV: "test", DATABASE_URL: realDatabaseUrl }));
    try {
      const s = await insertEmotiveSession(db, "EM-R02");
      await db.update(sessions).set({ language: lang }).where(eq(sessions.id, s.id));

      const ctx = await getEmotiveContext(db, s.id, lang);
      if (!ctx.found) throw new Error("kein Kontext");
      expect(ctx.cancelledAppointment.label).toBe(EMOTIVE_APPOINTMENT_LABEL[lang].checkup);
      expect(ctx.rolePlayHint).toBe(EMOTIVE_ROLE_TEXT[lang]["EM-R02"].rolePlayHint);

      const offer = await findEmotiveAppointments(db, { sessionId: s.id }, lang);
      if (!offer.found) throw new Error("kein Angebot");
      expect(offer.slots.length).toBeGreaterThan(0);
      for (const slot of offer.slots) {
        expect(Object.values(EMOTIVE_APPOINTMENT_LABEL[lang])).toContain(slot.label);
      }

      const state = await getEmotiveSessionState(db, s.id, lang);
      expect(state.role).toMatchObject({ id: "EM-R02", displayName: EMOTIVE_ROLE_TEXT[lang]["EM-R02"].displayName, summary: EMOTIVE_ROLE_TEXT[lang]["EM-R02"].summary });
      expect(state.appointments[0].label).toBe(EMOTIVE_APPOINTMENT_LABEL[lang].checkup);

      // Oberflächenweg: die Route liest die Sprache aus der Sitzung.
      const response = await app.inject({ method: "GET", url: `/api/session/${s.id}/emotive/state`, headers: { authorization: `Bearer ${s.token}` } });
      expect(response.statusCode).toBe(200);
      expect(response.json().appointments[0].label).toBe(EMOTIVE_APPOINTMENT_LABEL[lang].checkup);
      expect(response.json().role.displayName).toBe(EMOTIVE_ROLE_TEXT[lang]["EM-R02"].displayName);
    } finally {
      await app.close();
      await close();
    }
  });

  it.each(LANGS)("%s: Startkartenliste und Demo-Identität vor Sitzungsbeginn in der Oberflächensprache", async (lang) => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(testConfig({ SIMEAS_ENV: "test", DATABASE_URL: realDatabaseUrl }));
    try {
      await insertEmotiveSession(db, null);
      const body = RoleListResponseSchema.parse((await app.inject({ method: "GET", url: `/api/session/roles?scenario=emotive&language=${lang}` })).json());
      expect(body.roles.map((r) => r.id)).toEqual(["EM-R01", "EM-R02", "EM-R03", "EM-R04"]);
      for (const role of body.roles) {
        expect(role).toMatchObject({ displayName: EMOTIVE_ROLE_TEXT[lang][role.id].displayName, summary: EMOTIVE_ROLE_TEXT[lang][role.id].summary });
      }
      expect(body.demoIdentity?.cancelledAppointmentLabel).toBe(EMOTIVE_APPOINTMENT_LABEL[lang].checkup);
    } finally {
      await app.close();
      await close();
    }
  });

  it("eine vor E15-09a angelegte Zeile mit deutschem Alttext wird ebenfalls übersetzt", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    try {
      const s = await insertEmotiveSession(db, "EM-R04");
      await db.update(demoEmotiveAppointments).set({ label: "Kontrolltermin" }).where(eq(demoEmotiveAppointments.sessionId, s.id));
      const ctx = await getEmotiveContext(db, s.id, "hu");
      expect(ctx.found && ctx.cancelledAppointment.label).toBe(EMOTIVE_APPOINTMENT_LABEL.hu.checkup);
    } finally {
      await close();
    }
  });
});
