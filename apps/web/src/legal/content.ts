/**
 * Auftrag E9-01 Teil A/B: Rechtstexte B1-B3 aus `Docs/Recht/SIMEAS-Rechtstexte-Entwurf-v1.md`
 * wörtlich übernommen (Teil B "wird wörtlich übernommen" - siehe Auftragstext). Auftrag E9-02
 * Teil A: die Anbieter-Platzhalter sind ausgefüllt (Anbieterangaben, Stand-Datum).
 * Auftrag E9-02 Teil B5: drei Stellen der Datenschutzerklärung (§2 letzter Überblickspunkt, §6,
 * §9 Empfänger) hängen vom Qualitätsanalyse-Modus ab (`QUALITY_ANALYSIS_MODE`,
 * `GET /api/session/mode` `qualityAnalysis`) - `getLegalSections` wählt die passende Fassung,
 * bei unbekanntem/fehlendem Modus die "off"-Fassung (siehe Aufruf in `routes/Legal.tsx`).
 * Inline-Auszeichnung in Fließtext/Listen: `**fett**`. Keine Markdown-Bibliothek - nur dieser
 * kleine, selbst geschriebene Satz an Blocktypen (Überschrift/Absatz/Zeilenblock/Liste).
 */
import type { QualityAnalysisMode, ReleasedWebLanguage } from "@simeas/shared";
import { provider, providerAddressInline, providerAddressLines } from "./provider";

export type LegalInlineText = string;

export type LegalBlock =
  | { kind: "heading"; level: 3 | 4; text: LegalInlineText }
  | { kind: "paragraph"; text: LegalInlineText }
  /** Mehrzeiliger Block (z. B. Anschrift), Zeilen mit Zeilenumbruch statt eigenem Absatzabstand. */
  | { kind: "lines"; lines: LegalInlineText[] }
  | { kind: "list"; ordered?: boolean; items: LegalInlineText[] };

export type LegalSectionId = "anbieter" | "datenschutz" | "nutzung";

export interface LegalSection {
  id: LegalSectionId;
  /** Sichtbare Überschrift ohne die Entwurfs-Kennung ("B1"/"B2"/"B3" - Auftrag E9-01 Teil A). */
  heading: string;
  blocks: LegalBlock[];
}

/** §2 letzter Überblickspunkt - Auftrag E9-02 Teil B5. */
function overviewConsentItem(mode: QualityAnalysisMode): LegalInlineText {
  return mode === "claude_api"
    ? "Gesprächsinhalte werden nur dann für die Qualitätsverbesserung aufbewahrt, wenn Sie das ausdrücklich erlauben (Abschnitt 6)."
    : "Gesprächsinhalte werden bei uns nicht gespeichert. ElevenLabs bewahrt den Gesprächstext höchstens 30 Tage auf (Abschnitt 5).";
}

/** §6 (Überschrift + Inhalt) - Auftrag E9-02 Teil B5. */
function qualityAnalysisBlocks(mode: QualityAnalysisMode): LegalBlock[] {
  if (mode === "claude_api") {
    return [
      { kind: "heading", level: 3, text: "6. Freiwillige Qualitätsanalyse (nur mit Ihrer Einwilligung)" },
      {
        kind: "paragraph",
        text: "Vor jedem Gespräch können Sie freiwillig ankreuzen, dass Ihr Gespräch zur Qualitätsverbesserung ausgewertet werden darf. Das Kästchen ist nicht vorausgewählt; ohne Häkchen funktioniert die Demo genauso.",
      },
      {
        kind: "list",
        items: [
          "**Was gespeichert wird:** der Gesprächstext (Transkript) und das Protokoll der vom Assistenten ausgeführten Aktionen. Keine Audioaufnahme.",
          "**Zweck:** Der Anbieter wertet die Gespräche aus, um Fehler der Assistenten zu finden und Anweisungen, Wissen und Abläufe zu verbessern. Dabei wird er von einem KI-Werkzeug unterstützt: Claude von Anthropic (Anthropic PBC, USA) verarbeitet die Transkripte als Auftragsverarbeiter auf Grundlage eines Auftragsverarbeitungsvertrags mit Standardvertragsklauseln (Art. 46 Abs. 2 lit. c DSGVO).",
          "**Rechtsgrundlage:** Ihre Einwilligung, Art. 6 Abs. 1 lit. a DSGVO.",
          "**Speicherdauer:** höchstens 30 Tage nach Gesprächsende; danach werden Transkript, Aktionsprotokoll und alle daraus abgeleiteten Auswertungen bei uns gelöscht und das Gespräch auch bei ElevenLabs gelöscht.",
          "**Widerruf:** Sie können Ihre Einwilligung jederzeit mit Wirkung für die Zukunft widerrufen – direkt in der Demo über „Einwilligung widerrufen“ oder per E-Mail an info@simeas.org. Die gespeicherten Daten werden dann sofort gelöscht. Die Rechtmäßigkeit der bis zum Widerruf erfolgten Verarbeitung bleibt unberührt.",
        ],
      },
    ];
  }
  return [
    { kind: "heading", level: 3, text: "6. Qualitätsanalyse" },
    {
      kind: "paragraph",
      text: "Derzeit werden Gespräche nicht zur Qualitätsverbesserung ausgewertet, und Gesprächstexte werden bei uns nicht gespeichert. Sollte diese freiwillige Funktion künftig angeboten werden, fragen wir vor dem Gespräch ausdrücklich nach Ihrer Einwilligung und passen diese Erklärung vorher an.",
    },
  ];
}

/** §9 Empfänger - Auftrag E9-02 Teil B5. */
function receiversText(mode: QualityAnalysisMode): LegalInlineText {
  return mode === "claude_api"
    ? "Ihre Daten erhalten nur die in dieser Erklärung genannten Dienstleister (mailbox.org, ElevenLabs mit seinen Unterauftragsverarbeitern, WIIT AG sowie – nur mit Ihrer Einwilligung – Anthropic). Eine Weitergabe an sonstige Dritte, ein Verkauf oder eine Nutzung für Werbung findet nicht statt."
    : "Ihre Daten erhalten nur die in dieser Erklärung genannten Dienstleister (mailbox.org, ElevenLabs mit seinen Unterauftragsverarbeitern sowie die WIIT AG). Eine Weitergabe an sonstige Dritte, ein Verkauf oder eine Nutzung für Werbung findet nicht statt.";
}

/** Auftrag E10-01c Teil C: deutsche Fassung, bisheriger Inhalt unverändert. */
function getLegalSectionsDe(qualityAnalysis: QualityAnalysisMode): LegalSection[] {
  const mode: QualityAnalysisMode = qualityAnalysis === "claude_api" ? "claude_api" : "off";
  return [
  {
    id: "anbieter",
    heading: "Anbieterkennzeichnung",
    blocks: [
      { kind: "paragraph", text: "Anbieter dieser Website (Diensteanbieter nach 2001. évi CVIII. törvény 4. §):" },
      { kind: "lines", lines: providerAddressLines("de") },
      { kind: "paragraph", text: `E-Mail: ${provider.email}` },
      {
        kind: "paragraph",
        text: "SIMEAS ist ein privates, nicht kommerzielles Vorführprojekt. Es werden keine Waren oder Dienstleistungen verkauft. Alle in den Demos gezeigten Unternehmen, Personen, Produkte, Preise, Buchungen, Aufträge und Zahlungen sind frei erfunden.",
      },
      { kind: "paragraph", text: "Hosting: WIIT AG (Servdiscount), Joachim-Erwin-Platz 3, 40212 Düsseldorf, Deutschland." },
      {
        kind: "paragraph",
        text: "**Haftung für Inhalte und Links:** Die Inhalte dieser Website werden mit Sorgfalt erstellt. Die Aussagen der KI-Sprachassistenten entstehen automatisch und können fehlerhaft sein; sie sind keine Auskunft, Beratung oder Zusage. Für Inhalte externer Websites, auf die verlinkt wird, sind ausschließlich deren Betreiber verantwortlich.",
      },
    ],
  },
  {
    id: "datenschutz",
    heading: "Datenschutzerklärung",
    blocks: [
      { kind: "paragraph", text: "Stand: 29.11.2026 · Version 2" },
      {
        kind: "paragraph",
        text: "Diese Erklärung informiert Sie nach Art. 13 der Datenschutz-Grundverordnung (DSGVO) darüber, welche personenbezogenen Daten beim Besuch von SIMEAS und bei der Nutzung der Sprach-Demos verarbeitet werden.",
      },

      { kind: "heading", level: 3, text: "1. Verantwortlicher" },
      { kind: "lines", lines: [providerAddressInline("de"), `E-Mail: ${provider.email}`] },
      {
        kind: "paragraph",
        text: "Ein Datenschutzbeauftragter ist nicht bestellt, weil dafür keine gesetzliche Pflicht besteht. Anfragen zum Datenschutz richten Sie bitte an die oben genannte E-Mail-Adresse.",
      },

      { kind: "heading", level: 3, text: "2. Überblick" },
      {
        kind: "paragraph",
        text: "SIMEAS zeigt, wie KI-Sprachassistenten Geschäftsprozesse erledigen. Sie können sich einen Zugangscode per E-Mail schicken lassen und damit bis zu 15 Minuten mit den fiktiven Assistenten dieser Demo sprechen. Dabei gilt:",
      },
      {
        kind: "list",
        items: [
          "Es gibt keine Werbung, kein Tracking und keine Analyse- oder Werbe-Cookies.",
          "Ihre Stimme wird für das Gespräch in Echtzeit verarbeitet, aber **nicht aufgezeichnet**.",
          "Alle Geschäftsdaten in den Demos sind fiktiv. Bitte nennen Sie im Gespräch **keine echten persönlichen Daten** wie Adressen, Kontonummern oder Gesundheitsangaben – die Demo braucht sie nicht.",
          overviewConsentItem(mode),
        ],
      },

      { kind: "heading", level: 3, text: "3. Aufruf der Website" },
      {
        kind: "paragraph",
        text: "Beim Aufruf jeder Seite überträgt Ihr Browser technisch bedingt Daten an unseren Server: IP-Adresse, Datum und Uhrzeit, aufgerufene Adresse, übertragene Datenmenge, Statuscode, die zuvor besuchte Seite (Referrer) sowie Browser- und Betriebssystemangaben. Diese Daten werden in Server-Protokolldateien gespeichert.",
      },
      {
        kind: "list",
        items: [
          "**Zweck:** Auslieferung der Website, Sicherheit und Fehlersuche, Abwehr von Missbrauch.",
          "**Rechtsgrundlage:** Art. 6 Abs. 1 lit. f DSGVO (berechtigtes Interesse an einem sicheren und stabilen Betrieb).",
          "**Speicherdauer:** Die Protokolldateien werden nach 14 Tagen automatisch gelöscht.",
        ],
      },
      { kind: "paragraph", text: "Die Website verwendet keine extern geladenen Schriftarten, Skripte oder Inhalte Dritter." },

      { kind: "heading", level: 3, text: "4. Zugangscode per E-Mail" },
      {
        kind: "paragraph",
        text: "Wenn Sie einen Zugangscode anfordern, verarbeiten wir Ihre E-Mail-Adresse, den Zeitpunkt der Anforderung und eine verschlüsselte Prüfsumme (Hash) Ihrer IP-Adresse. Der Code selbst wird nur als Prüfsumme gespeichert.",
      },
      {
        kind: "list",
        items: [
          "**Zweck:** Ausstellung und Zustellung des Codes, Einhaltung der Nutzungsgrenzen (in der Regel ein Code je E-Mail-Adresse und Tag), Schutz vor Missbrauch (zum Beispiel Wegwerf-Adressen oder massenhafte Anforderungen).",
          "**Rechtsgrundlage:** Art. 6 Abs. 1 lit. b DSGVO (Bereitstellung der von Ihnen angeforderten Demo-Nutzung) und Art. 6 Abs. 1 lit. f DSGVO (Schutz vor Missbrauch und Kostenbegrenzung).",
          "**E-Mail-Versand:** Die E-Mail wird über mailbox.org versendet (Heinlein Hosting GmbH, Schwedter Straße 8/9A, 10119 Berlin, Deutschland) – als Auftragsverarbeiter nach Art. 28 DSGVO.",
          "**Keine Werbung:** Ihre E-Mail-Adresse wird ausschließlich für den Zugangscode verwendet – kein Newsletter, keine Werbung, keine Weitergabe.",
          "**Speicherdauer:** Der Code ist 24 Stunden gültig. E-Mail-Adresse und IP-Prüfsumme werden **spätestens 30 Tage nach Ausstellung des Codes gelöscht**.",
        ],
      },
      {
        kind: "paragraph",
        text: "**Persönliche Zugangscodes für Bewerbungen:** Der Anbieter verschickt persönliche Zugangscodes an Unternehmen, bei denen er sich bewirbt. Wird ein solcher Code genutzt, speichern wir, wann er eingelöst wurde, wie viele Minuten und welche Szenarien genutzt wurden, damit der Anbieter erkennt, ob die Demo angesehen wurde. Weitere Angaben zur nutzenden Person erheben wir dabei nicht. Rechtsgrundlage ist Art. 6 Abs. 1 lit. f DSGVO (berechtigtes Interesse an der Nachverfolgung der eigenen Bewerbung). Diese Angaben werden 90 Tage nach Ablauf des Codes gelöscht. Gültigkeitsdauer und Gesprächszeit solcher Codes können von den Angaben für Codes per E-Mail abweichen.",
      },
      {
        kind: "paragraph",
        text: "**Schutz vor dem Ausprobieren von Codes:** Wird ein Zugangscode ohne E-Mail-Adresse eingegeben und passt er zu keinem gültigen Code, speichern wir eine verschlüsselte Prüfsumme (Hash) Ihrer IP-Adresse und den Zeitpunkt des Versuchs, um wiederholtes Ausprobieren von Codes zu begrenzen. Rechtsgrundlage ist Art. 6 Abs. 1 lit. f DSGVO (berechtigtes Interesse am Schutz vor Missbrauch). Diese Angaben werden nach 24 Stunden gelöscht.",
      },

      { kind: "heading", level: 3, text: "5. Das Sprachgespräch" },
      {
        kind: "paragraph",
        text: "Nach Eingabe des Codes wählen Sie ein Szenario. Vor dem Gespräch fragt Ihr Browser nach dem Zugriff auf Ihr Mikrofon. Das Mikrofon wird nur während eines laufenden Gesprächs verwendet.",
      },
      {
        kind: "paragraph",
        text: "**a) Verarbeitung bei ElevenLabs.** Für den Sprachdialog nutzen wir die Plattform von ElevenLabs (Eleven Labs Inc., 169 Madison Ave #2484, New York, NY 10016, USA) als Auftragsverarbeiter. Ihre Sprache wird in Echtzeit über eine verschlüsselte Verbindung an ElevenLabs übertragen, dort in Text umgewandelt, von einem Sprachmodell beantwortet und als künstliche Stimme zurückgespielt. Dabei werden Ihre Sprachsignale, der daraus entstehende Gesprächstext, technische Verbindungsdaten (darunter Ihre IP-Adresse) und Gesprächsmetadaten (Beginn, Dauer) verarbeitet. Das Sprachmodell wird von ElevenLabs über einen eigenen Unterauftragsverarbeiter bereitgestellt (derzeit Google).",
      },
      {
        kind: "list",
        items: [
          "**Keine Audioaufzeichnung:** Die Assistenten sind so eingestellt, dass keine Audioaufnahme gespeichert wird.",
          "**Gesprächstext bei ElevenLabs:** ElevenLabs bewahrt Gesprächstext und Metadaten höchstens 30 Tage auf und löscht sie danach.",
          "**Drittlandübermittlung:** ElevenLabs verarbeitet die Daten in den USA. Die Übermittlung stützt sich auf den Angemessenheitsbeschluss der EU-Kommission zum EU-US Data Privacy Framework sowie auf Standardvertragsklauseln der EU-Kommission (Art. 45, Art. 46 Abs. 2 lit. c DSGVO).",
          "**Rechtsgrundlage:** Art. 6 Abs. 1 lit. b DSGVO (Durchführung der von Ihnen gestarteten Demo).",
        ],
      },
      {
        kind: "paragraph",
        text: "**b) Verarbeitung bei uns.** Unser Server speichert zu jedem Gespräch technische Sitzungsdaten: gewähltes Szenario und Testrolle, Beginn, Ende und abgerechnete Gesprächszeit, technische Verbindungsereignisse (zum Beispiel „Verbindung aufgebaut“, „Verbindung neu aufgebaut“, gekürzte Fehlermeldungen) sowie die Aktionen, die der Assistent in der Demo ausgelöst hat (zum Beispiel „Termin gesucht“, „Warenkorb geändert“). Diese Aktionen betreffen ausschließlich fiktive Demodaten; sie werden über eine auf unserem Server betriebene Automatisierungssoftware (n8n) ausgeführt, nicht bei Dritten.",
      },
      {
        kind: "list",
        items: [
          "**Zweck:** Durchführung der Demo, Anzeige des Ablaufs, Abrechnung der Gesprächszeit, Fehlersuche, Schutz vor Missbrauch und Kostenkontrolle.",
          "**Rechtsgrundlage:** Art. 6 Abs. 1 lit. b DSGVO und Art. 6 Abs. 1 lit. f DSGVO (stabiler, missbrauchsfreier Betrieb).",
          "**Speicherdauer:** spätestens 30 Tage nach Gesprächsende gelöscht oder so zusammengefasst, dass kein Bezug zu Ihnen mehr besteht (zum Beispiel reine Minutenstatistik je Szenario).",
        ],
      },
      {
        kind: "paragraph",
        text: "**c) Hinweis auf KI.** Sie sprechen in allen Demos mit KI-Sprachassistenten und künstlichen Stimmen, nicht mit Menschen. Deren Aussagen entstehen automatisch und können fehlerhaft sein. Es findet keine automatisierte Entscheidung im Sinne von Art. 22 DSGVO statt, die Ihnen gegenüber rechtliche Wirkung entfaltet.",
      },

      { kind: "heading", level: 4, text: "d) Patientenservice (fünftes Szenario)" },
      {
        kind: "paragraph",
        text: "**Zweck:** Das fünfte Szenario führt einen einfühlsamen Sprachagenten in einer **fiktiven** Terminhotline einer Demo-Praxis vor. Praxis, Patientin und Termine sind erfunden.",
      },
      {
        kind: "list",
        items: [
          "**Keine Gesundheitsdaten:** Der Agent fragt nicht nach Beschwerden, Diagnosen, Medikamenten oder Befunden. Termine tragen neutrale Bezeichnungen. Geschilderte Beschwerden werden nicht gespeichert.",
          "**Keine Emotionserkennung:** Es findet keine Stimmanalyse und keine Ableitung von Gefühlen statt, und es wird keine gemessene Gefühlslage angezeigt.",
          "**Keine Audioaufzeichnung:** wie in allen Demos wird kein Ton gespeichert.",
          "**Verarbeitete Daten:** die Demo-Termindaten der Sitzung, die ausgeführten Schritte und – nur falls Sie sie freiwillig abgeben – die drei Antworten der Nachbefragung samt optionalem Freitext (höchstens 300 Zeichen). Bitte nennen Sie im Freitext keine persönlichen Daten.",
          "**Rechtsgrundlage der Nachbefragung:** Ihre Einwilligung durch freiwilliges Absenden, Art. 6 Abs. 1 lit. a DSGVO. Sie können die Fragen überspringen; ein Widerruf ist jederzeit per E-Mail möglich, die Antworten werden dann gelöscht.",
          "**Löschung:** nach den oben beschriebenen Fristen, bei Widerruf einer Einwilligung sofort.",
          "**Rollenspielkarte:** Die gewählte Karte ist eine Angabe der Testperson (eine Spielanweisung) und keine Messung.",
        ],
      },

      ...qualityAnalysisBlocks(mode),

      { kind: "heading", level: 3, text: "7. Speicherung im Browser" },
      {
        kind: "paragraph",
        text: "Nach Eingabe des Zugangscodes legt die Website einen Zugangsnachweis im Sitzungsspeicher Ihres Browsers (sessionStorage) ab, damit Sie zwischen den Szenarien wechseln können, ohne den Code erneut einzugeben. Der Eintrag wird beim Schließen des Tabs automatisch entfernt. Dort liegen außerdem technische Angaben zur laufenden Sitzung, etwa die Sitzungskennung und ob Sie die Nachbefragung übersprungen haben; auch sie werden beim Schließen des Tabs entfernt. Diese Speicherung ist für die von Ihnen gewünschte Nutzung unbedingt erforderlich; es werden keine Cookies zu Analyse- oder Werbezwecken gesetzt.",
      },
      {
        kind: "paragraph",
        text: "Schließen Sie den Hinweis auf eine andere Sprachfassung oder folgen Sie ihm, merkt sich Ihr Browser das in seinem lokalen Speicher (localStorage), damit der Hinweis nicht erneut erscheint. Der Eintrag enthält keine Angaben zu Ihrer Person und wird nicht an uns übertragen.",
      },

      { kind: "heading", level: 3, text: "8. Hosting" },
      {
        kind: "paragraph",
        text: "Die Website, unsere Datenbank und die Automatisierungssoftware laufen auf einem Server der WIIT AG (Servdiscount), Joachim-Erwin-Platz 3, 40212 Düsseldorf, Deutschland, in einem Rechenzentrum in Deutschland. Die WIIT AG ist Auftragsverarbeiter nach Art. 28 DSGVO.",
      },

      { kind: "heading", level: 3, text: "9. Empfänger" },
      {
        kind: "paragraph",
        text: receiversText(mode),
      },

      { kind: "heading", level: 3, text: "10. Ihre Rechte" },
      {
        kind: "paragraph",
        text: "Sie haben das Recht auf Auskunft (Art. 15 DSGVO), Berichtigung (Art. 16), Löschung (Art. 17), Einschränkung der Verarbeitung (Art. 18), Datenübertragbarkeit (Art. 20) sowie das Recht, eine erteilte Einwilligung jederzeit zu widerrufen (Art. 7 Abs. 3).",
      },
      {
        kind: "paragraph",
        text: "**Widerspruchsrecht (Art. 21 DSGVO):** Soweit wir Daten auf Grundlage berechtigter Interessen (Art. 6 Abs. 1 lit. f DSGVO) verarbeiten, können Sie aus Gründen, die sich aus Ihrer besonderen Situation ergeben, jederzeit widersprechen.",
      },
      {
        kind: "paragraph",
        text: "Für all das genügt eine formlose E-Mail an info@simeas.org. Bitte nennen Sie dabei die E-Mail-Adresse, mit der Sie den Zugangscode angefordert haben, damit wir Ihre Daten zuordnen können.",
      },
      {
        kind: "paragraph",
        text: "**Beschwerderecht:** Sie können sich bei einer Datenschutz-Aufsichtsbehörde beschweren, insbesondere in dem EU-Staat Ihres Aufenthalts, Ihres Arbeitsplatzes oder des mutmaßlichen Verstoßes. Zuständig für den Anbieter ist die ungarische Behörde: Nemzeti Adatvédelmi és Információszabadság Hatóság (NAIH), Falk Miksa utca 9–11, 1055 Budapest, Ungarn, www.naih.hu.",
      },

      { kind: "heading", level: 3, text: "11. Pflicht zur Bereitstellung, Mindestalter" },
      {
        kind: "paragraph",
        text: "Sie sind nicht verpflichtet, Daten bereitzustellen. Ohne E-Mail-Adresse kann jedoch kein Zugangscode ausgestellt werden, und ohne Mikrofonzugriff ist kein Sprachgespräch möglich. Die Demo richtet sich an Personen ab 16 Jahren.",
      },

      { kind: "heading", level: 3, text: "12. Änderungen" },
      { kind: "paragraph", text: "Wir passen diese Erklärung an, wenn sich die Website oder die eingesetzten Dienste ändern. Es gilt die jeweils hier veröffentlichte Fassung." },
    ],
  },
  {
    id: "nutzung",
    heading: "Hinweise zur Demo-Nutzung",
    blocks: [
      {
        kind: "list",
        ordered: true,
        items: [
          "**Was SIMEAS ist:** Eine Vorführung von KI-Sprachassistenten für Kundenservice, Hotelrezeption, technischen Support, Bestellannahme und Patientenservice. Die Nutzung ist kostenlos.",
          "**Alles ist fiktiv:** Unternehmen, Personen, Produkte, Preise, Verfügbarkeiten, Buchungen, Aufträge, Tickets und Zahlungen in den Demos sind erfunden. Es entstehen keine Verträge, keine Zahlungspflichten und keine Ansprüche – auch dann nicht, wenn ein Assistent etwas „bucht“, „bestellt“ oder „zusagt“.",
          "**KI-Assistenten:** Sie sprechen mit KI-Sprachassistenten und künstlichen Stimmen. Die Antworten entstehen automatisch und können falsch, unvollständig oder unpassend sein. Sie sind keine Beratung.",
          "**Zugang:** Ein Zugangscode ist 24 Stunden gültig und umfasst insgesamt bis zu 15 Minuten Gesprächszeit, verteilt auf beliebig viele Szenarien. Es läuft immer nur ein Gespräch gleichzeitig. Die Anzahl der Codes je E-Mail-Adresse und Tag ist begrenzt. Der Code ist persönlich und darf nicht weitergegeben werden. Für persönliche Zugangscodes, die der Anbieter selbst vergibt, können eine andere Gültigkeit und Gesprächszeit gelten.",
          "**Faire Nutzung:** Bitte versuchen Sie nicht, die Assistenten zu schädlichen, rechtswidrigen oder beleidigenden Äußerungen zu bringen, die Zeitbegrenzung zu umgehen oder den Dienst technisch zu stören. Nennen Sie im Gespräch keine echten persönlichen Daten.",
          "**Verfügbarkeit:** Die Demo kann jederzeit ohne Ankündigung eingeschränkt, gewartet oder beendet werden. Es besteht kein Anspruch auf Nutzung oder auf eine bestimmte Gesprächszeit. Codes können bei Missbrauch gesperrt werden.",
          "**Haftung:** Der Anbieter haftet unbeschränkt bei Vorsatz und grober Fahrlässigkeit sowie bei Verletzung von Leben, Körper oder Gesundheit; im Übrigen ist die Haftung für diese kostenlose Vorführung ausgeschlossen, soweit gesetzlich zulässig.",
          "**Datenschutz:** Wie Ihre Daten verarbeitet werden, steht in der Datenschutzerklärung.",
        ],
      },
    ],
  },
  ];
}

/** Englisches Gegenstück zu `overviewConsentItem` - Auftrag E10-01c Teil C. */
function overviewConsentItemEn(mode: QualityAnalysisMode): LegalInlineText {
  return mode === "claude_api"
    ? "Conversation content is only retained for quality improvement if you expressly allow it (Section 6)."
    : "We do not store conversation content. ElevenLabs retains the conversation transcript for at most 30 days (Section 5).";
}

/** Englisches Gegenstück zu `qualityAnalysisBlocks` - Auftrag E10-01c Teil C. */
function qualityAnalysisBlocksEn(mode: QualityAnalysisMode): LegalBlock[] {
  if (mode === "claude_api") {
    return [
      { kind: "heading", level: 3, text: "6. Voluntary quality analysis (only with your consent)" },
      {
        kind: "paragraph",
        text: "Before each conversation, you can voluntarily tick a box allowing your conversation to be evaluated for quality improvement. The box is not pre-ticked; the demo works the same way without it.",
      },
      {
        kind: "list",
        items: [
          "**What is stored:** the conversation text (transcript) and the log of the actions carried out by the assistant. No audio recording.",
          "**Purpose:** The provider evaluates the conversations to find errors made by the assistants and to improve instructions, knowledge and processes. In doing so, he is supported by an AI tool: Claude by Anthropic (Anthropic PBC, USA) processes the transcripts as a processor on the basis of a data processing agreement with Standard Contractual Clauses (Art. 46(2)(c) GDPR).",
          "**Legal basis:** your consent, Art. 6(1)(a) GDPR.",
          "**Retention period:** at most 30 days after the end of the conversation; after that, the transcript, the action log and any analyses derived from them are deleted on our side, and the conversation is also deleted at ElevenLabs.",
          "**Withdrawal:** you can withdraw your consent at any time with effect for the future – directly in the demo via “Withdraw consent” or by e-mail to info@simeas.org. The stored data will then be deleted immediately. The lawfulness of processing carried out before the withdrawal remains unaffected.",
        ],
      },
    ];
  }
  return [
    { kind: "heading", level: 3, text: "6. Quality analysis" },
    {
      kind: "paragraph",
      text: "Conversations are currently not evaluated for quality improvement, and we do not store conversation text. Should this voluntary feature be offered in future, we will expressly ask for your consent before the conversation and amend this notice beforehand.",
    },
  ];
}

/** Englisches Gegenstück zu `receiversText` - Auftrag E10-01c Teil C. */
function receiversTextEn(mode: QualityAnalysisMode): LegalInlineText {
  return mode === "claude_api"
    ? "Your data is only received by the service providers named in this notice (mailbox.org, ElevenLabs together with its sub-processors, WIIT AG and – only with your consent – Anthropic). Your data is not shared with other third parties, sold, or used for advertising."
    : "Your data is only received by the service providers named in this notice (mailbox.org, ElevenLabs together with its sub-processors, and WIIT AG). Your data is not shared with other third parties, sold, or used for advertising.";
}

/**
 * Englische Fassung - Auftrag E10-01c Teil C: sorgfältige, inhaltsgleiche Übersetzung derselben
 * Struktur/Fristen/Rechtsgrundlagen ("Art. 6(1)(f) GDPR"-Schreibweise). Eigennamen (Andreas Sott,
 * WIIT AG, mailbox.org, ElevenLabs, NAIH, Straßennamen) bleiben; Ländernamen ("Ungarn"/"Deutschland")
 * werden wie im Englischen üblich übersetzt ("Hungary"/"Germany"). Datum im en-GB-Stil (Tag Monat Jahr).
 */
function getLegalSectionsEn(qualityAnalysis: QualityAnalysisMode): LegalSection[] {
  const mode: QualityAnalysisMode = qualityAnalysis === "claude_api" ? "claude_api" : "off";
  return [
    {
      id: "anbieter",
      heading: "Provider Identification",
      blocks: [
        { kind: "paragraph", text: "Provider of this website (service provider under Section 4 of Hungarian Act CVIII of 2001):" },
        { kind: "lines", lines: providerAddressLines("en") },
        { kind: "paragraph", text: `E-mail: ${provider.email}` },
        {
          kind: "paragraph",
          text: "SIMEAS is a private, non-commercial demonstration project. No goods or services are sold. All companies, people, products, prices, bookings, orders and payments shown in the demos are fictional.",
        },
        { kind: "paragraph", text: "Hosting: WIIT AG (Servdiscount), Joachim-Erwin-Platz 3, 40212 Düsseldorf, Germany." },
        {
          kind: "paragraph",
          text: "**Liability for content and links:** The content of this website is created with care. The statements made by the AI voice assistants are generated automatically and may be inaccurate; they do not constitute information, advice or a binding commitment. The operators of external websites linked from here are solely responsible for their content.",
        },
      ],
    },
    {
      id: "datenschutz",
      heading: "Privacy Policy",
      blocks: [
        { kind: "paragraph", text: "Last updated: 29 November 2026 · Version 2" },
        {
          kind: "paragraph",
          text: "This notice informs you, in accordance with Article 13 of the General Data Protection Regulation (GDPR), which personal data is processed when you visit SIMEAS and use the voice demos.",
        },

        { kind: "heading", level: 3, text: "1. Controller" },
        { kind: "lines", lines: [providerAddressInline("en"), `E-mail: ${provider.email}`] },
        {
          kind: "paragraph",
          text: "No data protection officer has been appointed, as there is no legal obligation to do so. Please direct any data protection enquiries to the e-mail address above.",
        },

        { kind: "heading", level: 3, text: "2. Overview" },
        {
          kind: "paragraph",
          text: "SIMEAS shows how AI voice assistants handle business processes. You can have an access code sent to you by e-mail and use it to talk to the fictional assistants of this demo for up to 15 minutes. The following applies:",
        },
        {
          kind: "list",
          items: [
            "There is no advertising, no tracking and no analytics or advertising cookies.",
            "Your voice is processed in real time for the conversation but **not recorded**.",
            "All business data in the demos is fictional. Please do not mention any **real personal data** during the conversation, such as addresses, account numbers or health information – the demo does not need it.",
            overviewConsentItemEn(mode),
          ],
        },

        { kind: "heading", level: 3, text: "3. Visiting the website" },
        {
          kind: "paragraph",
          text: "Whenever you access a page, your browser technically transmits data to our server: IP address, date and time, the address accessed, the amount of data transferred, status code, the previously visited page (referrer), and browser and operating system information. This data is stored in server log files.",
        },
        {
          kind: "list",
          items: [
            "**Purpose:** delivery of the website, security and troubleshooting, prevention of misuse.",
            "**Legal basis:** Art. 6(1)(f) GDPR (legitimate interest in secure and stable operation).",
            "**Retention period:** the log files are automatically deleted after 14 days.",
          ],
        },
        { kind: "paragraph", text: "The website does not use any externally loaded fonts, scripts or third-party content." },

        { kind: "heading", level: 3, text: "4. Access code by e-mail" },
        {
          kind: "paragraph",
          text: "When you request an access code, we process your e-mail address, the time of the request and an encrypted checksum (hash) of your IP address. The code itself is stored only as a checksum.",
        },
        {
          kind: "list",
          items: [
            "**Purpose:** issuing and delivering the code, enforcing usage limits (generally one code per e-mail address per day), protection against misuse (for example disposable addresses or mass requests).",
            "**Legal basis:** Art. 6(1)(b) GDPR (providing the demo use you requested) and Art. 6(1)(f) GDPR (protection against misuse and cost control).",
            "**E-mail dispatch:** the e-mail is sent via mailbox.org (Heinlein Hosting GmbH, Schwedter Straße 8/9A, 10119 Berlin, Germany) – as processor under Art. 28 GDPR.",
            "**No advertising:** your e-mail address is used exclusively for the access code – no newsletter, no advertising, no sharing.",
            "**Retention period:** the code is valid for 24 hours. E-mail address and IP checksum are deleted **at the latest 30 days after the code is issued**.",
          ],
        },
        {
          kind: "paragraph",
          text: "**Personal access codes for job applications:** The provider sends personal access codes to companies where he is applying for a position. If such a code is used, we store when it was redeemed and how many minutes and which scenarios were used, so that the provider can tell whether the demo was viewed. We do not collect any further information about the person using it. The legal basis is Art. 6(1)(f) GDPR (legitimate interest in tracking his own job application). This information is deleted 90 days after the code expires. The validity period and conversation time of such codes may differ from those stated for codes sent by e-mail.",
        },
        {
          kind: "paragraph",
          text: "**Protection against code guessing:** If an access code is entered without an e-mail address and it does not match any valid code, we store an encrypted checksum (hash) of your IP address and the time of the attempt, in order to limit repeated code-guessing. The legal basis is Art. 6(1)(f) GDPR (legitimate interest in protection against misuse). This information is deleted after 24 hours.",
        },

        { kind: "heading", level: 3, text: "5. The voice conversation" },
        {
          kind: "paragraph",
          text: "After entering the code, you choose a scenario. Before the conversation, your browser will ask for access to your microphone. The microphone is only used during an active conversation.",
        },
        {
          kind: "paragraph",
          text: "**a) Processing at ElevenLabs.** We use the ElevenLabs platform (Eleven Labs Inc., 169 Madison Ave #2484, New York, NY 10016, USA) as processor for the voice dialogue. Your speech is transmitted to ElevenLabs in real time over an encrypted connection, converted into text there, answered by a language model and played back as a synthetic voice. This involves processing your speech signals, the resulting conversation text, technical connection data (including your IP address) and conversation metadata (start, duration). The language model is provided by ElevenLabs via its own sub-processor (currently Google).",
        },
        {
          kind: "list",
          items: [
            "**No audio recording:** the assistants are configured so that no audio recording is stored.",
            "**Conversation text at ElevenLabs:** ElevenLabs retains the conversation text and metadata for at most 30 days and then deletes it.",
            "**Transfer to a third country:** ElevenLabs processes the data in the USA. The transfer relies on the European Commission's adequacy decision on the EU-US Data Privacy Framework as well as on the European Commission's Standard Contractual Clauses (Art. 45, Art. 46(2)(c) GDPR).",
            "**Legal basis:** Art. 6(1)(b) GDPR (carrying out the demo you started).",
          ],
        },
        {
          kind: "paragraph",
          text: "**b) Processing by us.** Our server stores technical session data for each conversation: the chosen scenario and test role, start, end and billed conversation time, technical connection events (for example “connection established”, “connection re-established”, truncated error messages) and the actions the assistant triggered in the demo (for example “appointment searched”, “cart changed”). These actions relate exclusively to fictional demo data; they are carried out via automation software (n8n) running on our server, not by third parties.",
        },
        {
          kind: "list",
          items: [
            "**Purpose:** running the demo, displaying the process, billing conversation time, troubleshooting, protection against misuse and cost control.",
            "**Legal basis:** Art. 6(1)(b) GDPR and Art. 6(1)(f) GDPR (stable, misuse-free operation).",
            "**Retention period:** deleted at the latest 30 days after the end of the conversation, or aggregated so that it can no longer be linked to you (for example, pure per-minute statistics per scenario).",
          ],
        },
        {
          kind: "paragraph",
          text: "**c) Note on AI.** In all demos you are speaking with AI voice assistants and synthetic voices, not with humans. Their statements are generated automatically and may be inaccurate. There is no automated decision-making within the meaning of Art. 22 GDPR that produces legal effects concerning you.",
        },

        { kind: "heading", level: 4, text: "d) Patient service (fifth scenario)" },
        {
          kind: "paragraph",
          text: "**Purpose:** The fifth scenario demonstrates an empathetic voice agent on a **fictional** appointment hotline of a demo practice. The practice, the patient and the appointments are invented.",
        },
        {
          kind: "list",
          items: [
            "**No health data:** The agent does not ask about complaints, diagnoses, medication or findings. Appointments carry neutral labels. Complaints you describe are not stored.",
            "**No emotion recognition:** There is no voice analysis and no inference of feelings, and no measured emotional state is displayed.",
            "**No audio recording:** as in all demos, no sound is stored.",
            "**Data processed:** the demo appointment data of the session, the steps carried out and – only if you give them voluntarily – the three answers of the follow-up questions including the optional free text (at most 300 characters). Please do not enter personal data in the free text.",
            "**Legal basis for the follow-up questions:** your consent by voluntarily submitting them, Art. 6(1)(a) GDPR. You can skip the questions; you may withdraw your consent at any time by e-mail, and the answers will then be deleted.",
            "**Deletion:** after the periods described above, and immediately if you withdraw consent.",
            "**Role-play card:** The selected card is a statement by the test person (a role-play instruction) and not a measurement.",
          ],
        },

        ...qualityAnalysisBlocksEn(mode),

        { kind: "heading", level: 3, text: "7. Storage in your browser" },
        {
          kind: "paragraph",
          text: "After entering the access code, the website stores a proof of access in your browser's session storage (sessionStorage), so that you can switch between scenarios without entering the code again. The entry is automatically removed when the tab is closed. Technical details of the current session are also kept there, such as the session identifier and whether you skipped the follow-up questions; they too are removed when the tab is closed. This storage is strictly necessary for the use you requested; no cookies are set for analytics or advertising purposes.",
        },
        {
          kind: "paragraph",
          text: "If you close the notice about another language version or follow it, your browser remembers this in its local storage (localStorage) so that the notice does not appear again. The entry contains no information about you and is not transmitted to us.",
        },

        { kind: "heading", level: 3, text: "8. Hosting" },
        {
          kind: "paragraph",
          text: "The website, our database and the automation software run on a server operated by WIIT AG (Servdiscount), Joachim-Erwin-Platz 3, 40212 Düsseldorf, Germany, in a data centre in Germany. WIIT AG is a processor under Art. 28 GDPR.",
        },

        { kind: "heading", level: 3, text: "9. Recipients" },
        {
          kind: "paragraph",
          text: receiversTextEn(mode),
        },

        { kind: "heading", level: 3, text: "10. Your rights" },
        {
          kind: "paragraph",
          text: "You have the right to access (Art. 15 GDPR), rectification (Art. 16), erasure (Art. 17), restriction of processing (Art. 18), data portability (Art. 20), and the right to withdraw any consent given at any time (Art. 7(3)).",
        },
        {
          kind: "paragraph",
          text: "**Right to object (Art. 21 GDPR):** where we process data on the basis of legitimate interests (Art. 6(1)(f) GDPR), you can object at any time for reasons arising from your particular situation.",
        },
        {
          kind: "paragraph",
          text: "For all of this, an informal e-mail to info@simeas.org is sufficient. Please state the e-mail address you used to request the access code, so that we can match it to your data.",
        },
        {
          kind: "paragraph",
          text: "**Right to complain:** you can lodge a complaint with a data protection supervisory authority, in particular in the EU country of your residence, your workplace, or the place of the alleged infringement. The authority responsible for the provider is the Hungarian authority: Nemzeti Adatvédelmi és Információszabadság Hatóság (NAIH), Falk Miksa utca 9–11, 1055 Budapest, Hungary, www.naih.hu.",
        },

        { kind: "heading", level: 3, text: "11. Obligation to provide data, minimum age" },
        {
          kind: "paragraph",
          text: "You are not obliged to provide any data. However, without an e-mail address no access code can be issued, and without microphone access no voice conversation is possible. The demo is intended for people aged 16 and over.",
        },

        { kind: "heading", level: 3, text: "12. Changes" },
        { kind: "paragraph", text: "We adapt this notice whenever the website or the services used change. The version published here at any given time applies." },
      ],
    },
    {
      id: "nutzung",
      heading: "Notes on Using the Demo",
      blocks: [
        {
          kind: "list",
          ordered: true,
          items: [
            "**What SIMEAS is:** a demonstration of AI voice assistants for customer service, hotel reception, technical support, order taking and patient service. Use is free of charge.",
            "**Everything is fictional:** companies, people, products, prices, availability, bookings, orders, tickets and payments in the demos are invented. No contracts, payment obligations or claims arise – even if an assistant “books”, “orders” or “confirms” something.",
            "**AI assistants:** you are speaking with AI voice assistants and synthetic voices. The responses are generated automatically and may be incorrect, incomplete or inappropriate. They do not constitute advice.",
            "**Access:** an access code is valid for 24 hours and covers up to 15 minutes of conversation time in total, spread across any number of scenarios. Only one conversation can run at a time. The number of codes per e-mail address per day is limited. The code is personal and must not be passed on. Personal access codes issued by the provider himself may have a different validity period and conversation time.",
            "**Fair use:** please do not try to make the assistants produce harmful, unlawful or offensive statements, to bypass the time limit, or to technically disrupt the service. Do not mention any real personal data during the conversation.",
            "**Availability:** the demo may be restricted, maintained or ended at any time without notice. There is no entitlement to use it or to any particular amount of conversation time. Codes may be blocked in the event of misuse.",
            "**Liability:** the provider is liable without limitation for intent and gross negligence, and for injury to life, body or health; otherwise, liability for this free demonstration is excluded to the extent permitted by law.",
            "**Data protection:** how your data is processed is set out in the privacy policy.",
          ],
        },
      ],
    },
  ];
}

/** Ungarisches Gegenstück zu `overviewConsentItem` - Auftrag E11-01b §1. */
function overviewConsentItemHu(mode: QualityAnalysisMode): LegalInlineText {
  return mode === "claude_api"
    ? "Beszélgetési tartalmakat csak akkor őrzünk meg a minőségjavítás céljából, ha ehhez Ön kifejezetten hozzájárul (6. szakasz)."
    : "Beszélgetési tartalmakat nálunk nem tárolunk. Az ElevenLabs legfeljebb 30 napig őrzi meg a beszélgetés szövegét (5. szakasz).";
}

/** Ungarisches Gegenstück zu `qualityAnalysisBlocks` - Auftrag E11-01b §1. */
function qualityAnalysisBlocksHu(mode: QualityAnalysisMode): LegalBlock[] {
  if (mode === "claude_api") {
    return [
      { kind: "heading", level: 3, text: "6. Önkéntes minőségi elemzés – csak az Ön hozzájárulásával" },
      {
        kind: "paragraph",
        text: "Minden beszélgetés előtt önkéntesen bejelölheti, hogy a beszélgetése kiértékelhető minőségjavítás céljából. A jelölőnégyzet nincs előre bejelölve; a demó e nélkül is ugyanúgy működik.",
      },
      {
        kind: "list",
        items: [
          "**Mit tárolunk:** a beszélgetés szövegét (átirat) és az asszisztens által végrehajtott műveletek naplóját. Hangfelvétel nélkül.",
          "**Cél:** a szolgáltató kiértékeli a beszélgetéseket, hogy megtalálja az asszisztensek hibáit, és javítsa az utasításokat, a tudást és a folyamatokat. Ehhez egy MI-eszköz segítségét veszi igénybe: a Claude-ot, az Anthropic (Anthropic PBC, USA) termékét, amely adatfeldolgozóként dolgozza fel az átiratokat, általános adatvédelmi kikötéseket tartalmazó adatfeldolgozási szerződés alapján (GDPR 46. cikk (2) bekezdés c) pont).",
          "**Jogalap:** az Ön hozzájárulása, a GDPR 6. cikk (1) bekezdés a) pontja.",
          "**Tárolási idő:** legfeljebb a beszélgetés végét követő 30 nap; ezután az átiratot, a műveletnaplót és az ezekből származó minden elemzést nálunk törlünk, és a beszélgetést az ElevenLabsnél is töröljük.",
          "**Visszavonás:** hozzájárulását bármikor, a jövőre nézve visszavonhatja – közvetlenül a demóban a „Hozzájárulás visszavonása” gombbal, vagy e-mailben az info@simeas.org címen. A tárolt adatokat ezután azonnal töröljük. A visszavonásig végzett adatkezelés jogszerűségét ez nem érinti.",
        ],
      },
    ];
  }
  return [
    { kind: "heading", level: 3, text: "6. Minőségi elemzés" },
    {
      kind: "paragraph",
      text: "Jelenleg nem értékeljük ki a beszélgetéseket minőségjavítás céljából, és a beszélgetések szövegét nálunk nem tároljuk. Amennyiben ezt az önkéntes funkciót a jövőben kínálnánk, a beszélgetés előtt kifejezetten kérjük majd az Ön hozzájárulását, és ezt a tájékoztatót előzetesen módosítjuk.",
    },
  ];
}

/** Ungarisches Gegenstück zu `receiversText` - Auftrag E11-01b §1. */
function receiversTextHu(mode: QualityAnalysisMode): LegalInlineText {
  return mode === "claude_api"
    ? "Az Ön adatait kizárólag az ebben a tájékoztatóban megnevezett szolgáltatók kapják meg (mailbox.org, az ElevenLabs az alvállalkozó adatfeldolgozóival együtt, a WIIT AG, valamint – csak az Ön hozzájárulásával – az Anthropic). Egyéb harmadik félnek nem adjuk tovább, nem értékesítjük, és reklámcélra nem használjuk."
    : "Az Ön adatait kizárólag az ebben a tájékoztatóban megnevezett szolgáltatók kapják meg (mailbox.org, az ElevenLabs az alvállalkozó adatfeldolgozóival együtt, valamint a WIIT AG). Egyéb harmadik félnek nem adjuk tovább, nem értékesítjük, és reklámcélra nem használjuk.";
}

/**
 * Ungarische Fassung - Auftrag E11-01b §1: Übersetzung aus `Docs/Ungarisch-Entwurf/
 * rechtstexte-hu.md` (Auftrag E11-00a), inkl. der PM-Entscheidungen vom 03.10.2026
 * (`Docs/Ungarisch-Entwurf/LISTE.md` §5: "általános adatvédelmi kikötések" statt "általános
 * szerződési feltételek"). Eigennamen bleiben, Ländernamen werden wie im Englischen üblich
 * übersetzt ("Ungarn" -> "Magyarország"). Das "Stand"-Datum folgt der PM-Vorgabe für
 * `hu-HU`-Daten (ausgeschriebener Monatsname) statt der deutschen Punktschreibweise.
 */
function getLegalSectionsHu(qualityAnalysis: QualityAnalysisMode): LegalSection[] {
  const mode: QualityAnalysisMode = qualityAnalysis === "claude_api" ? "claude_api" : "off";
  return [
    {
      id: "anbieter",
      heading: "Impresszum",
      blocks: [
        { kind: "paragraph", text: "A weboldal szolgáltatója (szolgáltató a 2001. évi CVIII. törvény 4. §-a szerint):" },
        { kind: "lines", lines: providerAddressLines("hu") },
        { kind: "paragraph", text: `E-mail: ${provider.email}` },
        {
          kind: "paragraph",
          text: "A SIMEAS egy privát, nem kereskedelmi célú bemutatóprojekt. Nem értékesítünk árukat vagy szolgáltatásokat. A demókban bemutatott valamennyi vállalat, személy, termék, ár, foglalás, megrendelés és fizetés kitalált.",
        },
        { kind: "paragraph", text: "Tárhelyszolgáltató: WIIT AG (Servdiscount), Joachim-Erwin-Platz 3, 40212 Düsseldorf, Németország." },
        {
          kind: "paragraph",
          text: "**Felelősség a tartalomért és a hivatkozásokért:** Ennek a weboldalnak a tartalmát gondosan állítottuk össze. Az MI hangasszisztensek kijelentései automatikusan jönnek létre, és hibásak lehetnek; nem minősülnek tájékoztatásnak, tanácsadásnak vagy kötelező érvényű ígéretnek. A hivatkozott külső weboldalak tartalmáért kizárólag azok üzemeltetői felelősek.",
        },
      ],
    },
    {
      id: "datenschutz",
      heading: "Adatvédelmi tájékoztató",
      blocks: [
        { kind: "paragraph", text: "Állapot: 2026. november 29. · 2. verzió" },
        {
          kind: "paragraph",
          text: "Ez a tájékoztató a GDPR (általános adatvédelmi rendelet) 13. cikke szerint tájékoztatja Önt arról, hogy a SIMEAS felkeresésekor és a hangalapú demók használatakor milyen személyes adatokat kezelünk.",
        },

        { kind: "heading", level: 3, text: "1. Adatkezelő" },
        { kind: "lines", lines: [providerAddressInline("hu"), `E-mail: ${provider.email}`] },
        {
          kind: "paragraph",
          text: "Adatvédelmi tisztviselőt nem neveztünk ki, mivel erre nincs jogszabályi kötelezettség. Adatvédelemmel kapcsolatos megkereséseit kérjük a fent megadott e-mail-címre küldje.",
        },

        { kind: "heading", level: 3, text: "2. Áttekintés" },
        {
          kind: "paragraph",
          text: "A SIMEAS megmutatja, hogyan végeznek el üzleti folyamatokat az MI hangasszisztensek. Ön e-mailben kérhet hozzáférési kódot, amellyel legfeljebb 15 percig beszélgethet a demó kitalált asszisztenseivel. Ennek során a következők érvényesek:",
        },
        {
          kind: "list",
          items: [
            "Nincs reklám, nincs nyomkövetés, és nincsenek elemzési vagy reklámcélú sütik.",
            "Az Ön hangját a beszélgetéshez valós időben dolgozzuk fel, de **nem rögzítjük**.",
            "A demókban szereplő minden üzleti adat kitalált. Kérjük, a beszélgetés során **ne említsen valódi személyes adatot**, például címet, számlaszámot vagy egészségügyi adatot – a demónak nincs rá szüksége.",
            overviewConsentItemHu(mode),
          ],
        },

        { kind: "heading", level: 3, text: "3. A weboldal felkeresése" },
        {
          kind: "paragraph",
          text: "Minden egyes oldal felkeresésekor az Ön böngészője technikai okokból adatokat továbbít a szerverünknek: IP-cím, dátum és időpont, a felkeresett cím, az átvitt adatmennyiség, státuszkód, a korábban felkeresett oldal (hivatkozó/referrer), valamint böngésző- és operációsrendszer-adatok. Ezeket az adatokat szerver-naplófájlokban tároljuk.",
        },
        {
          kind: "list",
          items: [
            "**Cél:** a weboldal kiszolgálása, biztonság és hibakeresés, visszaélések elhárítása.",
            "**Jogalap:** a GDPR 6. cikk (1) bekezdés f) pontja (jogos érdek a biztonságos és stabil üzemeltetéshez).",
            "**Tárolási idő:** a naplófájlokat 14 nap után automatikusan töröljük.",
          ],
        },
        { kind: "paragraph", text: "A weboldal nem használ külsőleg betöltött betűtípusokat, szkripteket vagy harmadik féltől származó tartalmakat." },

        { kind: "heading", level: 3, text: "4. Hozzáférési kód e-mailben" },
        {
          kind: "paragraph",
          text: "Ha hozzáférési kódot kér, kezeljük az Ön e-mail-címét, a kérelem időpontját, valamint az IP-címének egy titkosított ellenőrzőösszegét (hash). Magát a kódot csak ellenőrzőösszegként tároljuk.",
        },
        {
          kind: "list",
          items: [
            "**Cél:** a kód kiállítása és kézbesítése, a használati korlátok betartása (jellemzően egy kód e-mail-címenként és naponta), visszaélés elleni védelem (például egyszer használatos címek vagy tömeges kérelmek).",
            "**Jogalap:** a GDPR 6. cikk (1) bekezdés b) pontja (az Ön által kért demóhasználat biztosítása) és a GDPR 6. cikk (1) bekezdés f) pontja (visszaélés elleni védelem és költségkorlátozás).",
            "**E-mail-küldés:** az e-mailt a mailbox.org-on keresztül küldjük (Heinlein Hosting GmbH, Schwedter Straße 8/9A, 10119 Berlin, Németország) – adatfeldolgozóként a GDPR 28. cikke szerint.",
            "**Nincs reklám:** az Ön e-mail-címét kizárólag a hozzáférési kódhoz használjuk – nincs hírlevél, nincs reklám, nincs továbbadás.",
            "**Tárolási idő:** a kód 24 órán át érvényes. Az e-mail-cím és az IP-ellenőrzőösszeg **legkésőbb a kód kiállítását követő 30 napon belül** törlésre kerül.",
          ],
        },
        {
          kind: "paragraph",
          text: "**Személyes hozzáférési kódok álláspályázatokhoz:** A szolgáltató személyes hozzáférési kódokat küld olyan vállalatoknak, ahol pályázik. Ha egy ilyen kódot felhasználnak, tároljuk, hogy mikor váltották be, hány percet és mely szcenáriókat használtak, hogy a szolgáltató lássa, megtekintették-e a demót. Ezen felül nem gyűjtünk további adatot a felhasználó személyéről. A jogalap a GDPR 6. cikk (1) bekezdés f) pontja (jogos érdek a saját álláspályázat nyomon követéséhez). Ezeket az adatokat a kód lejártát követő 90 nap múlva töröljük. Az ilyen kódok érvényességi ideje és beszélgetési ideje eltérhet az e-mailben küldött kódokra megadottaktól.",
        },
        {
          kind: "paragraph",
          text: "**Védelem a kódok kipróbálgatása ellen:** Ha egy hozzáférési kódot e-mail-cím nélkül adnak meg, és az egyetlen érvényes kódhoz sem illeszkedik, tároljuk az Ön IP-címének titkosított ellenőrzőösszegét (hash) és a kísérlet időpontját, hogy korlátozzuk a kódok ismételt kipróbálgatását. A jogalap a GDPR 6. cikk (1) bekezdés f) pontja (jogos érdek a visszaélés elleni védelemhez). Ezeket az adatokat 24 óra után töröljük.",
        },

        { kind: "heading", level: 3, text: "5. A hangalapú beszélgetés" },
        {
          kind: "paragraph",
          text: "A kód megadása után Ön kiválaszt egy szcenáriót. A beszélgetés előtt a böngészője hozzáférést kér a mikrofonjához. A mikrofont csak egy folyamatban lévő beszélgetés alatt használjuk.",
        },
        {
          kind: "paragraph",
          text: "**a) Adatkezelés az ElevenLabsnél.** A hangalapú párbeszédhez az ElevenLabs platformját használjuk (Eleven Labs Inc., 169 Madison Ave #2484, New York, NY 10016, USA) mint adatfeldolgozót. Az Ön beszédét valós időben, titkosított kapcsolaton keresztül továbbítjuk az ElevenLabsnek, ahol szöveggé alakítják, egy nyelvi modell megválaszolja, és mesterséges hangként visszajátssza. Ennek során kezelik az Ön hangjeleit, az ebből keletkező beszélgetésszöveget, technikai kapcsolati adatokat (köztük az Ön IP-címét) és beszélgetési metaadatokat (kezdés, időtartam). A nyelvi modellt az ElevenLabs egy saját alvállalkozó adatfeldolgozón keresztül biztosítja (jelenleg a Google).",
        },
        {
          kind: "list",
          items: [
            "**Nincs hangfelvétel:** az asszisztensek úgy vannak beállítva, hogy ne történjen hangfelvétel tárolása.",
            "**Beszélgetésszöveg az ElevenLabsnél:** az ElevenLabs legfeljebb 30 napig őrzi meg a beszélgetés szövegét és a metaadatokat, majd törli azokat.",
            "**Harmadik országba történő továbbítás:** az ElevenLabs az adatokat az USA-ban dolgozza fel. A továbbítás az Európai Bizottság EU–USA adatvédelmi keretrendszerre vonatkozó megfelelőségi határozatán, valamint az Európai Bizottság által elfogadott általános adatvédelmi kikötéseken alapul (GDPR 45. cikk, 46. cikk (2) bekezdés c) pont).",
            "**Jogalap:** a GDPR 6. cikk (1) bekezdés b) pontja (az Ön által indított demó lebonyolítása).",
          ],
        },
        {
          kind: "paragraph",
          text: "**b) Adatkezelés nálunk.** A szerverünk minden beszélgetéshez technikai munkamenet-adatokat tárol: a kiválasztott szcenáriót és tesztszerepet, a beszélgetés kezdetét, végét és elszámolt időtartamát, technikai kapcsolati eseményeket (például „kapcsolat létrejött”, „kapcsolat újraépítve”, rövidített hibaüzenetek), valamint azokat a műveleteket, amelyeket az asszisztens a demóban elindított (például „időpont keresve”, „kosár módosítva”). Ezek a műveletek kizárólag kitalált demóadatokra vonatkoznak; a szerverünkön futó automatizálási szoftveren (n8n) keresztül hajtjuk végre őket, nem harmadik félnél.",
        },
        {
          kind: "list",
          items: [
            "**Cél:** a demó lebonyolítása, a folyamat megjelenítése, a beszélgetési idő elszámolása, hibakeresés, visszaélés elleni védelem és költségkontroll.",
            "**Jogalap:** a GDPR 6. cikk (1) bekezdés b) pontja és a GDPR 6. cikk (1) bekezdés f) pontja (stabil, visszaélésmentes üzemeltetés).",
            "**Tárolási idő:** legkésőbb a beszélgetés végét követő 30 napon belül töröljük, vagy olyan módon összesítjük, hogy többé ne legyen Önhöz köthető (például puszta percstatisztika szcenáriónként).",
          ],
        },
        {
          kind: "paragraph",
          text: "**c) Tájékoztatás az MI-ről.** Minden demóban MI hangasszisztensekkel és mesterséges hangokkal beszél, nem emberekkel. Ezek kijelentései automatikusan jönnek létre, és hibásak lehetnek. Nem történik a GDPR 22. cikke szerinti automatizált döntéshozatal, amely Önre nézve jogi hatást váltana ki.",
        },

        { kind: "heading", level: 4, text: "d) Betegszolgálat (az ötödik forgatókönyv)" },
        {
          kind: "paragraph",
          text: "**Cél:** Az ötödik forgatókönyv egy együttérző hangasszisztenst mutat be egy demórendelő **kitalált** időpontfoglaló vonalán. A rendelő, a páciens és az időpontok kitaláltak.",
        },
        {
          kind: "list",
          items: [
            "**Nincsenek egészségügyi adatok:** Az asszisztens nem kérdez panaszokról, diagnózisokról, gyógyszerekről vagy leletekről. Az időpontok semleges megnevezést viselnek. Az Ön által elmondott panaszokat nem tároljuk.",
            "**Nincs érzelemfelismerés:** Nem történik hangelemzés és érzelmek levezetése, és nem jelenítünk meg mért érzelmi állapotot.",
            "**Nincs hangfelvétel:** mint minden demóban, hang nem kerül mentésre.",
            "**Kezelt adatok:** a munkamenet demó-időpontadatai, a végrehajtott lépések, valamint – csak ha önként megadja – az utókérdések három válasza az esetleges szabad szöveggel együtt (legfeljebb 300 karakter). Kérjük, a szabad szövegben ne adjon meg személyes adatokat.",
            "**Az utókérdések jogalapja:** az Ön hozzájárulása az önkéntes beküldéssel, a GDPR 6. cikk (1) bekezdés a) pontja. A kérdéseket kihagyhatja; hozzájárulását bármikor visszavonhatja e-mailben, ekkor a válaszokat töröljük.",
            "**Törlés:** a fent leírt határidők szerint, a hozzájárulás visszavonása esetén azonnal.",
            "**Szerepjáték-kártya:** A kiválasztott kártya a tesztelő megadása (játékutasítás), nem mérés.",
          ],
        },

        ...qualityAnalysisBlocksHu(mode),

        { kind: "heading", level: 3, text: "7. Tárolás a böngészőben" },
        {
          kind: "paragraph",
          text: "A hozzáférési kód megadása után a weboldal egy hozzáférési igazolást tárol el az Ön böngészőjének munkamenet-tárolójában (sessionStorage), hogy a szcenáriók között válthasson anélkül, hogy a kódot újra meg kellene adnia. A bejegyzést a lap bezárásakor automatikusan eltávolítjuk. Ugyanitt tároljuk a folyamatban lévő munkamenet technikai adatait is, például a munkamenet-azonosítót és azt, hogy kihagyta-e az utókérdéseket; ezek is törlődnek a lap bezárásakor. Ez a tárolás feltétlenül szükséges az Ön által kért használathoz; nem állítunk be elemzési vagy reklámcélú sütiket.",
        },
        {
          kind: "paragraph",
          text: "Ha bezárja a másik nyelvi változatra utaló értesítést, vagy követi azt, a böngészője ezt a helyi tárolójában (localStorage) jegyzi meg, hogy az értesítés ne jelenjen meg újra. A bejegyzés nem tartalmaz Önre vonatkozó adatot, és nem kerül hozzánk továbbításra.",
        },

        { kind: "heading", level: 3, text: "8. Tárhelyszolgáltatás" },
        {
          kind: "paragraph",
          text: "A weboldal, az adatbázisunk és az automatizálási szoftver a WIIT AG (Servdiscount) egy szerverén futnak, Joachim-Erwin-Platz 3, 40212 Düsseldorf, Németország, egy németországi adatközpontban. A WIIT AG adatfeldolgozó a GDPR 28. cikke szerint.",
        },

        { kind: "heading", level: 3, text: "9. Címzettek" },
        {
          kind: "paragraph",
          text: receiversTextHu(mode),
        },

        { kind: "heading", level: 3, text: "10. Az Ön jogai" },
        {
          kind: "paragraph",
          text: "Önt megilleti a hozzáférés joga (GDPR 15. cikk), a helyesbítés joga (16. cikk), a törlés joga (17. cikk), az adatkezelés korlátozásának joga (18. cikk), az adathordozhatóság joga (20. cikk), valamint a joga ahhoz, hogy egy megadott hozzájárulást bármikor visszavonjon (7. cikk (3) bekezdés).",
        },
        {
          kind: "paragraph",
          text: "**Tiltakozási jog (GDPR 21. cikk):** Amennyiben jogos érdek alapján (GDPR 6. cikk (1) bekezdés f) pont) kezelünk adatokat, Ön az Ön különleges helyzetéből adódó okokból bármikor tiltakozhat.",
        },
        {
          kind: "paragraph",
          text: "Mindehhez elegendő egy formátumkötöttség nélküli e-mail az info@simeas.org címre. Kérjük, ebben adja meg azt az e-mail-címet, amellyel a hozzáférési kódot kérte, hogy az adatait hozzá tudjuk rendelni.",
        },
        {
          kind: "paragraph",
          text: "**Panasztételi jog:** Önnek joga van panaszt tenni egy adatvédelmi felügyeleti hatóságnál, különösen az Ön tartózkodási helye, munkahelye vagy a feltételezett jogsértés helye szerinti uniós tagállamban. A szolgáltatóért felelős hatóság a magyar hatóság: Nemzeti Adatvédelmi és Információszabadság Hatóság (NAIH), 1055 Budapest, Falk Miksa utca 9–11., www.naih.hu.",
        },

        { kind: "heading", level: 3, text: "11. Adatszolgáltatási kötelezettség, minimális életkor" },
        {
          kind: "paragraph",
          text: "Ön nem köteles adatot megadni. Azonban e-mail-cím nélkül nem állítható ki hozzáférési kód, és mikrofonhozzáférés nélkül nem lehetséges hangalapú beszélgetés. A demó 16 éven felülieknek szól.",
        },

        { kind: "heading", level: 3, text: "12. Módosítások" },
        { kind: "paragraph", text: "Ezt a tájékoztatót módosítjuk, ha a weboldal vagy az alkalmazott szolgáltatások megváltoznak. Mindig az itt közzétett aktuális változat érvényes." },
      ],
    },
    {
      id: "nutzung",
      heading: "Tudnivalók a demó használatáról",
      blocks: [
        {
          kind: "list",
          ordered: true,
          items: [
            "**Mi a SIMEAS:** MI hangasszisztensek bemutatása ügyfélszolgálathoz, szállodai recepcióhoz, műszaki támogatáshoz, rendelésfelvételhez és betegszolgálathoz. A használat ingyenes.",
            "**Minden kitalált:** a demókban szereplő vállalatok, személyek, termékek, árak, elérhetőségek, foglalások, megrendelések, jegyek és fizetések kitaláltak. Nem jön létre szerződés, fizetési kötelezettség vagy igény – még akkor sem, ha egy asszisztens valamit „lefoglal”, „megrendel” vagy „jóváhagy”.",
            "**MI-asszisztensek:** Ön MI hangasszisztensekkel és mesterséges hangokkal beszél. A válaszok automatikusan jönnek létre, és hibásak, hiányosak vagy nem odaillők lehetnek. Nem minősülnek tanácsadásnak.",
            "**Hozzáférés:** egy hozzáférési kód 24 órán át érvényes, és összesen legfeljebb 15 perc beszélgetési időt tartalmaz, tetszőleges számú szcenárióra elosztva. Mindig csak egy beszélgetés fut egyszerre. A kódok száma e-mail-címenként és naponta korlátozott. A kód személyes, és nem adható tovább. A szolgáltató által személyesen kiadott hozzáférési kódokra eltérő érvényességi idő és beszélgetési idő vonatkozhat.",
            "**Tisztességes használat:** kérjük, ne próbálja meg az asszisztenseket káros, jogellenes vagy sértő kijelentésekre bírni, az időkorlátot megkerülni, vagy a szolgáltatást technikailag zavarni. A beszélgetés során ne említsen valódi személyes adatot.",
            "**Elérhetőség:** a demó bármikor, bejelentés nélkül korlátozható, karbantartható vagy leállítható. Nincs igény a használatra vagy egy bizonyos beszélgetési időre. Visszaélés esetén a kódok zárolhatók.",
            "**Felelősség:** a szolgáltató korlátlanul felel szándékosság és súlyos gondatlanság esetén, valamint élet, testi épség vagy egészség megsértése esetén; egyebekben a felelősség ennél az ingyenes bemutatónál a törvény által megengedett mértékben kizárt.",
            "**Adatvédelem:** hogy miként kezeljük az Ön adatait, az adatvédelmi tájékoztatóban olvasható.",
          ],
        },
      ],
    },
  ];
}

/**
 * Auftrag E10-01c Teil C: Rechtstexte je Sprache. `locale` Default `"de"` (bestehende Aufrufer
 * unverändert, siehe `routes/Legal.tsx`, das `useLocale()` übergibt). Auftrag E11-01b §1: eigene
 * ungarische Fassung (`getLegalSectionsHu`) statt der bisherigen Weiterleitung auf Englisch.
 */
export function getLegalSections(qualityAnalysis: QualityAnalysisMode, locale: ReleasedWebLanguage = "de"): LegalSection[] {
  if (locale === "de") return getLegalSectionsDe(qualityAnalysis);
  if (locale === "hu") return getLegalSectionsHu(qualityAnalysis);
  return getLegalSectionsEn(qualityAnalysis);
}
