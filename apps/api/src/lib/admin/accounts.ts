import { createHash } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import type { Config } from "../../config.js";
import type { Db } from "../../db/client.js";
import { adminRecoveryCodes, adminUsers, type AdminRole } from "../../db/schema.js";
import { encryptTotpSecret } from "./crypto.js";
import { ADMIN_PASSWORD_MIN_LENGTH, hashPassword } from "./passwords.js";
import { generateAdminToken, hashAdminToken } from "./session.js";
import { generateRecoveryCodes, generateTotpSecret, totpKeyUri } from "./totp.js";

export type AdminUserRow = typeof adminUsers.$inferSelect;

export function requireAdminTotpKey(config: Config): string {
  if (!config.ADMIN_TOTP_KEY) {
    throw new Error("ADMIN_TOTP_KEY ist nicht konfiguriert.");
  }
  return config.ADMIN_TOTP_KEY;
}

/** SHA-256 ohne Pepper (Wiederherstellungscodes haben genug Entropie, analog `session-token.ts`). */
function hashRecoveryCode(code: string): string {
  return createHash("sha256").update(code.trim().toUpperCase(), "utf8").digest("hex");
}

/** Der Inhaber (Auftrag E7-01e): `admin:reset-totp`/`admin:unlock` wirken ausschließlich auf diese Rolle. */
export async function getOwnerAccount(db: Db): Promise<AdminUserRow | undefined> {
  const [row] = await db.select().from(adminUsers).where(eq(adminUsers.role, "owner")).limit(1);
  return row;
}

export async function countAdminUsersByRole(db: Db, role: AdminRole): Promise<number> {
  const [row] = await db.select({ count: sql<number>`count(*)` }).from(adminUsers).where(eq(adminUsers.role, role));
  return Number(row?.count ?? 0);
}

export interface CreateAdminAccountInput {
  username: string;
  password: string;
}

export interface PreparedAdminSetup {
  totpSecret: string;
  otpauthUri: string;
  recoveryCodes: string[];
}

export interface AdminSetupResult extends PreparedAdminSetup {
  adminUserId: string;
}

/**
 * Erzeugt Geheimnis/QR-Daten/Wiederherstellungscodes ohne jede Datenbankschreibung
 * (Auftrag E7-01 §1: "verlangt zur Bestätigung einen gültigen TOTP-Code, BEVOR
 * gespeichert wird"). Der Aufrufer (CLI) zeigt QR-Code/Codes, lässt den Admin einen
 * aktuellen TOTP-Code eingeben, prüft ihn gegen `totpSecret` (`verifyTotpCode`) und
 * ruft erst bei Erfolg `persistAdminAccount`/`persistAdminTotpReset` auf - bei einer
 * Fehleingabe entsteht dadurch nie ein unbenutzbares Konto.
 */
export function prepareAdminSetup(username: string): PreparedAdminSetup {
  const totpSecret = generateTotpSecret();
  const recoveryCodes = generateRecoveryCodes();
  return { totpSecret, otpauthUri: totpKeyUri(username, totpSecret), recoveryCodes };
}

/**
 * Legt den Inhaberzugang an (Auftrag E7-01 §1/ADR-002, Rolle "owner" seit
 * Auftrag E7-01e/ADR-009), NACH bestätigtem TOTP-Code (siehe
 * `prepareAdminSetup`). Nur über die CLI (`pnpm --filter api admin:setup`)
 * aufgerufen - nie über eine HTTP-Route. Prüft ausschließlich die Anzahl
 * vorhandener `owner`-Zeilen (Auftrag E7-01e §2: "ein vorhandener
 * Agentenzugang darf das Anlegen des Inhaberzugangs nicht blockieren") - die
 * eigentliche Durchsetzung "höchstens ein owner" bleibt der partielle
 * Unique-Index `admin_users_single_owner_idx` (`db/schema.ts`), diese Prüfung
 * liefert nur die verständliche Fehlermeldung vorab.
 */
export async function persistAdminAccount(db: Db, config: Config, input: CreateAdminAccountInput, prepared: PreparedAdminSetup): Promise<AdminSetupResult> {
  const totpKey = requireAdminTotpKey(config);
  if (input.password.length < ADMIN_PASSWORD_MIN_LENGTH) {
    throw new Error(`Passwort muss mindestens ${ADMIN_PASSWORD_MIN_LENGTH} Zeichen lang sein.`);
  }
  const existing = await countAdminUsersByRole(db, "owner");
  if (existing > 0) {
    throw new Error("Es existiert bereits ein Inhaberzugang (Konzept §7/ADR-009: genau ein owner). Benutze admin:reset-totp/admin:unlock.");
  }

  const passwordHash = await hashPassword(input.password);

  const adminUserId = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(adminUsers)
      .values({
        username: input.username,
        role: "owner",
        authKind: "password_totp",
        passwordHash,
        totpSecretEncrypted: encryptTotpSecret(prepared.totpSecret, totpKey),
      })
      .returning({ id: adminUsers.id });
    await tx.insert(adminRecoveryCodes).values(prepared.recoveryCodes.map((code) => ({ adminUserId: row.id, codeHash: hashRecoveryCode(code) })));
    return row.id;
  });

  return { adminUserId, ...prepared };
}

/**
 * Ersetzt das TOTP-Geheimnis eines bestehenden Kontos (`admin:reset-totp`), NACH
 * bestätigtem TOTP-Code (siehe `prepareAdminSetup`). Ersetzt zugleich die
 * Wiederherstellungscodes (an das alte Geheimnis gebunden gedachtes
 * Vertrauensmodell, siehe Bericht) und setzt `totp_last_step` zurück.
 */
export async function persistAdminTotpReset(db: Db, config: Config, adminUserId: string, prepared: PreparedAdminSetup): Promise<AdminSetupResult> {
  const totpKey = requireAdminTotpKey(config);
  const [user] = await db.select().from(adminUsers).where(eq(adminUsers.id, adminUserId)).limit(1);
  if (!user) {
    throw new Error("Admin-Konto nicht gefunden.");
  }

  await db.transaction(async (tx) => {
    await tx
      .update(adminUsers)
      .set({ totpSecretEncrypted: encryptTotpSecret(prepared.totpSecret, totpKey), totpLastStep: null })
      .where(eq(adminUsers.id, adminUserId));
    await tx.delete(adminRecoveryCodes).where(eq(adminRecoveryCodes.adminUserId, adminUserId));
    await tx.insert(adminRecoveryCodes).values(prepared.recoveryCodes.map((code) => ({ adminUserId, codeHash: hashRecoveryCode(code) })));
  });

  return { adminUserId, ...prepared };
}

/** `admin:unlock` (Auftrag E7-01 §1), wirkt nur auf den Inhaber (`adminUserId` kommt aus `getOwnerAccount`). */
export async function unlockAdminAccount(db: Db, adminUserId: string): Promise<void> {
  await db.update(adminUsers).set({ failedAttempts: 0, lockedUntil: null }).where(eq(adminUsers.id, adminUserId));
}

export function matchRecoveryCodeHash(code: string): string {
  return hashRecoveryCode(code);
}

const AGENT_USERNAME = "agent";

export interface AgentTokenResult {
  adminUserId: string;
  username: string;
  /** Klartext-Token - nur dieser Rückgabewert enthält ihn, nie eine Datenbankspalte (nur der Hash). */
  token: string;
  /** true: bestehender Agentenzugang hat ein neues Token bekommen; false: neu angelegt. */
  rotated: boolean;
}

/**
 * `admin:agent-token` (Auftrag E7-01e §6): legt den (einzigen) Agentenzugang an oder
 * erneuert sein Token, falls einer existiert - "erneuert" statt "fehlschlägt", weil der
 * Auftrag ausdrücklich ein wiederholt aufrufbares Kommando verlangt ("legt ... an oder
 * erneuert seinen Token"). Setzt bei einer Rotation zugleich `failedAttempts`/`lockedUntil`
 * zurück (rein vorsorglich - der Agent kennt ohnehin kein Sperrmodell, siehe Tabellenkommentar
 * in `db/schema.ts`). Die Ein-Zeile-Regel selbst kommt vom partiellen Unique-Index
 * `admin_users_single_agent_idx`, nicht von dieser SELECT-dann-INSERT-Logik (die bei einem
 * theoretischen Gleichzeitigkeitsfall mit einem klaren 23505 statt eines stillen Doppelkontos
 * fehlschlagen würde) - für ein von Hand aufgerufenes CLI-Kommando (nie parallel erwartet)
 * ausreichend, ohne zusätzliche Transaktions-/Sperrlogik.
 */
export async function persistOrRotateAgentToken(db: Db): Promise<AgentTokenResult> {
  const token = generateAdminToken();
  const tokenHash = hashAdminToken(token);

  const [existing] = await db.select().from(adminUsers).where(eq(adminUsers.role, "agent")).limit(1);
  if (existing) {
    await db.update(adminUsers).set({ agentTokenHash: tokenHash, failedAttempts: 0, lockedUntil: null }).where(eq(adminUsers.id, existing.id));
    return { adminUserId: existing.id, username: existing.username, token, rotated: true };
  }

  const [row] = await db
    .insert(adminUsers)
    .values({ username: AGENT_USERNAME, role: "agent", authKind: "token", agentTokenHash: tokenHash })
    .returning({ id: adminUsers.id, username: adminUsers.username });
  return { adminUserId: row.id, username: row.username, token, rotated: false };
}

/** Für `requireAdminAuth` (`routes/admin/guards.ts`): sucht den Agenten anhand des Token-Hashes. */
export async function findAgentByTokenHash(db: Db, tokenHash: string): Promise<AdminUserRow | undefined> {
  const [row] = await db
    .select()
    .from(adminUsers)
    .where(and(eq(adminUsers.role, "agent"), eq(adminUsers.agentTokenHash, tokenHash)))
    .limit(1);
  return row;
}
