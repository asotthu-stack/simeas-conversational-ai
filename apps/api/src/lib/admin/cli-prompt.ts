import readline from "node:readline";

export interface CliPrompt {
  ask: (question: string) => Promise<string>;
  /** Passworteingabe ohne Echo (Auftrag E7-01 §1: "ohne Echo"). */
  askHidden: (question: string) => Promise<string>;
  close: () => void;
}

/**
 * Eine einzige `readline.Interface` für den gesamten CLI-Lauf (Auftrag E7-01 §1:
 * `admin:setup` fragt Benutzername, Passwort zweimal und einen Bestätigungscode
 * nacheinander ab). Mehrere kurzlebige Interfaces auf demselben `process.stdin`
 * nacheinander zu erzeugen/zu schließen ist ein bekanntes Race-Condition-Risiko
 * (die neue Instanz kann bereits gepufferte Eingabe verpassen, wenn die alte noch
 * nicht vollständig geschlossen ist) - deshalb hier der Standard-Node-Kniff für
 * maskierte Eingabe: dieselbe Interface bleibt offen, `_writeToOutput` wird für
 * die Dauer der Passwortfrage stumm geschaltet statt die Interface zu wechseln.
 */
export function createCliPrompt(): CliPrompt {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY === true });
  let muted = false;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rlInternal = rl as any;
  const originalWriteToOutput = rlInternal._writeToOutput?.bind(rl);
  if (originalWriteToOutput) {
    rlInternal._writeToOutput = (stringToWrite: string) => {
      if (!muted) {
        originalWriteToOutput(stringToWrite);
      }
    };
  }

  function ask(question: string): Promise<string> {
    return new Promise((resolve) => {
      rl.question(question, (answer) => resolve(answer.trim()));
    });
  }

  function askHidden(question: string): Promise<string> {
    return new Promise((resolve) => {
      rl.question(question, (answer) => {
        muted = false;
        process.stdout.write("\n");
        resolve(answer);
      });
      muted = true;
    });
  }

  return { ask, askHidden, close: () => rl.close() };
}
