# Erste Nachricht – Nora (SIMEAS DemoCare Patientenservice)

Wörtlich als "First message" des ElevenLabs-Agenten eintragen (identisch mit der Begrüßung im
Systemprompt, `agents/emotive/prompt.md`, Abschnitt „Begrüßung“):

```
SIMEAS DemoCare, Patientenservice, mein Name ist Nora. Ich bin ein KI-Serviceassistent, und wir
arbeiten hier ausschließlich mit erfundenen Daten. Was können wir für Sie tun?
```

## Verzögerungssatz („soft timeout")

Wörtlich im Feld „Soft timeout message" des {lang}-Agenten (3 Sekunden, höchstens einmal je Antwort,
nicht vor der ersten Äußerung der Testperson):

```
{sentence}
```

Dieser Satz wird **gesprochen** und gehört deshalb in die Quellen, nicht nur in die Oberfläche von
ElevenLabs. **Befund B-19 (16.10.2026):** Er stand bisher nirgends im Repository. Beim englischen
Agenten war er nach dem Duplizieren deshalb noch deutsch („Ich bin noch da.") und wäre mitten im
englischen Gespräch so zu hören gewesen. Wird er geändert, muss er hier und beim Agenten gleich sein.
