import { describe, expect, it } from "vitest";
import {
  addCalendarDays,
  civilDateInBudapest,
  civilDateTimeToUtc,
  formatCivilDate,
  isBusinessDay,
  nightsBetween,
  nthUpcomingBusinessDay,
  parseCivilDate,
  slotToUtcRange,
  t0Offset,
  weekdayOf,
} from "../src/lib/demo-dates.js";

// Auftrag E8-01 §3 (Briefing §0.4): T0/relative Demodaten. EU-Zeitumstellung 2026:
// Sonntag 29.03.2026 (CET->CEST, vor: UTC 00:59, "geht vor"), Sonntag 25.10.2026
// (CEST->CET, "geht zurück"), jeweils 01:00 UTC.

describe("formatCivilDate / parseCivilDate", () => {
  it("round-trips", () => {
    const date = { year: 2026, month: 3, day: 5 };
    expect(parseCivilDate(formatCivilDate(date))).toEqual(date);
    expect(formatCivilDate(date)).toBe("2026-03-05");
  });
});

describe("civilDateInBudapest", () => {
  it("reads the correct civil date around midnight UTC (Budapest is ahead of UTC)", () => {
    // 2026-06-01 23:30 UTC ist bereits 2026-06-02 01:30 CEST (UTC+2).
    expect(civilDateInBudapest(new Date("2026-06-01T23:30:00Z"))).toEqual({ year: 2026, month: 6, day: 2 });
  });
});

describe("addCalendarDays / t0Offset", () => {
  it("adds calendar days across a month boundary", () => {
    expect(addCalendarDays({ year: 2026, month: 1, day: 30 }, 3)).toEqual({ year: 2026, month: 2, day: 2 });
  });

  it("stays correct across the March DST transition (2026-03-29)", () => {
    const t0 = { year: 2026, month: 3, day: 28 };
    expect(t0Offset(t0, 2)).toEqual({ year: 2026, month: 3, day: 30 });
  });

  it("stays correct across the October DST transition (2026-10-25)", () => {
    const t0 = { year: 2026, month: 10, day: 24 };
    expect(t0Offset(t0, 2)).toEqual({ year: 2026, month: 10, day: 26 });
  });
});

describe("weekdayOf / isBusinessDay", () => {
  it("2026-03-29 is a Sunday, not a business day", () => {
    const date = { year: 2026, month: 3, day: 29 };
    expect(weekdayOf(date)).toBe(0);
    expect(isBusinessDay(date)).toBe(false);
  });

  it("2026-03-30 is a Monday, a business day", () => {
    const date = { year: 2026, month: 3, day: 30 };
    expect(weekdayOf(date)).toBe(1);
    expect(isBusinessDay(date)).toBe(true);
  });
});

describe("nthUpcomingBusinessDay", () => {
  it("skips the weekend: from Friday, the 1st upcoming business day is Monday, the 2nd is Tuesday", () => {
    const friday = { year: 2026, month: 1, day: 2 }; // Freitag
    expect(nthUpcomingBusinessDay(friday, 1)).toEqual({ year: 2026, month: 1, day: 5 }); // Montag
    expect(nthUpcomingBusinessDay(friday, 2)).toEqual({ year: 2026, month: 1, day: 6 }); // Dienstag
  });

  it("never returns the input date itself, even if it is already a business day", () => {
    const monday = { year: 2026, month: 1, day: 5 };
    expect(nthUpcomingBusinessDay(monday, 1)).toEqual({ year: 2026, month: 1, day: 6 });
  });

  it("rejects n < 1", () => {
    expect(() => nthUpcomingBusinessDay({ year: 2026, month: 1, day: 5 }, 0)).toThrow();
  });
});

describe("civilDateTimeToUtc – Zeitumstellung ändert den UTC-Offset korrekt", () => {
  // Die Umstellung selbst liegt am 2026-03-29 bereits um 01:00 UTC (02:00 CET -> 03:00 CEST) -
  // Uhrzeiten ab dem Vormittag dieses Tages sind deshalb bereits CEST, nicht erst der Folgetag.
  it("2026-03-28 09:00 (vor der Umstellung, CET, UTC+1) -> 08:00 UTC", () => {
    expect(civilDateTimeToUtc({ year: 2026, month: 3, day: 28 }, 9, 0).toISOString()).toBe("2026-03-28T08:00:00.000Z");
  });

  it("2026-03-30 09:00 (nach der Umstellung, CEST, UTC+2) -> 07:00 UTC", () => {
    expect(civilDateTimeToUtc({ year: 2026, month: 3, day: 30 }, 9, 0).toISOString()).toBe("2026-03-30T07:00:00.000Z");
  });

  it("2026-10-24 09:00 (noch CEST, UTC+2) -> 07:00 UTC", () => {
    expect(civilDateTimeToUtc({ year: 2026, month: 10, day: 24 }, 9, 0).toISOString()).toBe("2026-10-24T07:00:00.000Z");
  });

  it("2026-10-25 09:00 (bereits CET, UTC+1, Umstellungstag selbst) -> 08:00 UTC", () => {
    expect(civilDateTimeToUtc({ year: 2026, month: 10, day: 25 }, 9, 0).toISOString()).toBe("2026-10-25T08:00:00.000Z");
  });
});

describe("slotToUtcRange – Slotdauer bleibt am Umstellungstag unverändert", () => {
  it("90-Minuten-Slot am 2026-03-29 (Umstellungstag, bereits CEST) bleibt in bürgerlicher Zeit 09:00-10:30", () => {
    const { start, end } = slotToUtcRange({ year: 2026, month: 3, day: 29 }, 9 * 60, 90);
    expect(start.toISOString()).toBe("2026-03-29T07:00:00.000Z");
    expect(end.toISOString()).toBe("2026-03-29T08:30:00.000Z");
    expect((end.getTime() - start.getTime()) / 60_000).toBe(90);
  });

  it("90-Minuten-Slot am 2026-10-25 (Umstellungstag) bleibt in bürgerlicher Zeit 09:00-10:30", () => {
    const { start, end } = slotToUtcRange({ year: 2026, month: 10, day: 25 }, 9 * 60, 90);
    expect(start.toISOString()).toBe("2026-10-25T08:00:00.000Z");
    expect(end.toISOString()).toBe("2026-10-25T09:30:00.000Z");
    expect((end.getTime() - start.getTime()) / 60_000).toBe(90);
  });
});

describe("nightsBetween – Nächtezahl bleibt über eine Zeitumstellung hinweg gleich", () => {
  it("2 Nächte über die März-Umstellung (28. -> 30.03.2026), obwohl der 29. nur 23h hat", () => {
    expect(nightsBetween({ year: 2026, month: 3, day: 28 }, { year: 2026, month: 3, day: 30 })).toBe(2);
  });

  it("2 Nächte über die Oktober-Umstellung (24. -> 26.10.2026), obwohl der 25. 25h hat", () => {
    expect(nightsBetween({ year: 2026, month: 10, day: 24 }, { year: 2026, month: 10, day: 26 })).toBe(2);
  });

  it("0 Nächte für Anreise == Abreise", () => {
    expect(nightsBetween({ year: 2026, month: 6, day: 1 }, { year: 2026, month: 6, day: 1 })).toBe(0);
  });
});
