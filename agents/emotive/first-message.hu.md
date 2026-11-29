# Első üzenet – Nora (SIMEAS DemoCare betegszolgálat), magyar

Szó szerint a magyar ElevenLabs-ügynök „First message” mezőjébe kell beírni (azonos a
rendszerprompt köszöntésével, `agents/emotive/prompt.hu.md`, „Köszöntés” szakasz):

```
SIMEAS DemoCare, betegszolgálat, a nevem Nora. Mesterséges intelligenciával működő szolgáltatási
asszisztens vagyok, és itt kizárólag kitalált adatokkal dolgozunk. Miben segíthetünk?
```

A „Nora” ügynöknév a magyar változatban ideiglenes; a projektmenedzser az ügynök létrehozásakor
dönt róla (E15-09c megbízás). Ha változik, itt, a `prompt.hu.md`-ben és a
`knowledge/emotive/EM-0x.hu.md` fájlokban (EM-01, EM-02, EM-03, EM-05 „Norát”, EM-08) is módosítani kell.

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
