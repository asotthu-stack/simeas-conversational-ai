/**
 * Audio-Tags der ElevenLabs-v3-Agenten (`[warm]`, `[slow]` …) - nur für die Anzeige entfernt, die
 * Rohdaten (`state.transcript`, Admin-`content`) bleiben unverändert. Auftrag E8-06 §4 entfernte nur
 * führende Tags; seit E15-07c §1 (Befund B-11) an jeder Stelle der Zeile, weil Nora laut Prompt
 * höchstens einen Hinweis je Satz setzt und damit regelmäßig mitten in der Nachricht.
 *
 * Bewusst eine Positivliste statt eines offenen `\[[^\]]+\]`: legitime eckige Klammern im
 * Agententext (z. B. eine Geräte-ID `[N1-5012]`) bleiben stehen. Ein unbekanntes Tag bleibt
 * ebenfalls sichtbar - lieber ein sichtbares Tag als ein verschluckter Satzteil.
 */
export const KNOWN_AUDIO_TAGS: ReadonlySet<string> = new Set([
  // Patientenservice Nora, erlaubt (agents/emotive/prompt.md "Sprechweise und Audio-Hinweise")
  "calm",
  "warm",
  "gentle",
  "slower",
  // Patientenservice Nora, verboten - erscheinen sie trotzdem, gehören sie nicht in die Anzeige
  "crying",
  "sobbing",
  "sighs",
  "gasps",
  "whispers",
  // Technik-Support Alex (E8-06 §4, E8-11 B-06, E8-12 §7)
  "slow",
  "sad",
  "happy",
]);

const TAG_PATTERN = /\s*\[([^[\]\n]{1,40})\]\s*/g;
const MARK = "\u0000";
const PUNCTUATION_AFTER = /^[.,;:!?…)\]»“”"]/;
const OPENING_BEFORE = /[([„«"]$/;

/** Entfernt bekannte Audio-Tags an jeder Stelle einer Agentenzeile; doppelte Leerzeichen entstehen dabei nicht, Satzzeichen bleiben, wo sie sind. */
export function stripAudioTags(text: string): string {
  // Jedes bekannte Tag samt umgebender Leerzeichen wird zunächst zu einer Marke, damit die
  // Ersetzung danach den Kontext (Zeilenanfang/-ende, Satzzeichen) sieht.
  const marked = text.replace(TAG_PATTERN, (match, inner: string) => (KNOWN_AUDIO_TAGS.has(inner.trim().toLowerCase()) ? MARK : match));
  if (!marked.includes(MARK)) return text;
  const parts = marked.split(new RegExp(`${MARK}+`));
  return parts
    .reduce((acc, raw, index) => {
      if (index === 0) return raw;
      // Leerzeichen direkt an der Marke stammen aus der Umgebung des Tags (ein unbekanntes Tag davor gibt sein Folgeleerzeichen nicht ab).
      const result = acc.replace(/\s+$/, "");
      const part = raw.replace(/^\s+/, "");
      // Kein Leerzeichen am Zeilenanfang, vor einem Satzzeichen oder nach einer öffnenden Klammer/einem Anführungszeichen.
      const joiner = result === "" || part === "" || PUNCTUATION_AFTER.test(part) || OPENING_BEFORE.test(result) ? "" : " ";
      return result + joiner + part;
    }, "")
    .trim();
}
