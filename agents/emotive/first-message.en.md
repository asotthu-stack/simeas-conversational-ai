# First message – Nora (SIMEAS DemoCare patient service), English

Enter verbatim as the "First message" of the English ElevenLabs agent (identical to the greeting in
the system prompt, `agents/emotive/prompt.en.md`, section "Greeting"):

```
SIMEAS DemoCare, patient service, my name is Nora. I'm an AI service assistant, and we work
exclusively with fictional data here. What can we do for you?
```

The agent name "Nora" is provisional for English; the project manager decides on it when creating
the agent (Auftrag E15-09b). If it changes, adjust it here, in `prompt.en.md` and in
`knowledge/emotive/EM-0x.en.md`.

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
