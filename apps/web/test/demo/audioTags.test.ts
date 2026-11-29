import { describe, expect, it } from "vitest";
import { stripAudioTags } from "../../src/demo/audioTags";

describe("stripAudioTags (Auftrag E15-07c §1, Befund B-11)", () => {
  it("removes a leading tag", () => {
    expect(stripAudioTags("[slow] Guten Tag.")).toBe("Guten Tag.");
  });

  it("removes a tag in the middle of the line without moving punctuation", () => {
    expect(stripAudioTags("[warm] Gut, dass Sie anrufen. [calm] Das kann ich hier allerdings nicht beurteilen, ...")).toBe(
      "Gut, dass Sie anrufen. Das kann ich hier allerdings nicht beurteilen, ...",
    );
    expect(stripAudioTags("Gut, dass Sie anrufen [warm].")).toBe("Gut, dass Sie anrufen.");
    expect(stripAudioTags("Wir gehen das „[gentle] Schritt für Schritt“ durch.")).toBe("Wir gehen das „Schritt für Schritt“ durch.");
  });

  it("removes several tags, consecutive and spread over the line, without double spaces", () => {
    expect(stripAudioTags("[slow] [warm] Guten Tag.")).toBe("Guten Tag.");
    expect(stripAudioTags("[warm] Gut, dass Sie anrufen. [calm] Ich schaue nach. [gentle] [slower] Einen Moment.")).toBe(
      "Gut, dass Sie anrufen. Ich schaue nach. Einen Moment.",
    );
    expect(stripAudioTags("Danke.[calm]Bis bald.")).toBe("Danke. Bis bald.");
  });

  it("matches known tags case-insensitively", () => {
    expect(stripAudioTags("[Warm] Hallo. [CALM] Gut.")).toBe("Hallo. Gut.");
  });

  it("leaves a line without tags unchanged, including its own spacing", () => {
    expect(stripAudioTags("Guten Tag.")).toBe("Guten Tag.");
    expect(stripAudioTags("  Text  mit  Leerzeichen ")).toBe("  Text  mit  Leerzeichen ");
  });

  it("keeps unknown tags visible", () => {
    expect(stripAudioTags("[excited] Das klappt.")).toBe("[excited] Das klappt.");
    expect(stripAudioTags("[excited] Das klappt. [calm] Gut.")).toBe("[excited] Das klappt. Gut.");
  });

  it("never touches legitimate square brackets in agent text", () => {
    expect(stripAudioTags("Ihre Geräte-ID lautet [N1-5012].")).toBe("Ihre Geräte-ID lautet [N1-5012].");
    expect(stripAudioTags("Ihre Geräte-ID lautet [N1-5012] [warm] und ist aktiv.")).toBe("Ihre Geräte-ID lautet [N1-5012] und ist aktiv.");
    expect(stripAudioTags("Siehe [Abschnitt 2] und [calm Anhang].")).toBe("Siehe [Abschnitt 2] und [calm Anhang].");
  });

  it("turns a line consisting only of tags into an empty string", () => {
    expect(stripAudioTags("[calm]")).toBe("");
    expect(stripAudioTags(" [slow] [warm] ")).toBe("");
  });
});
