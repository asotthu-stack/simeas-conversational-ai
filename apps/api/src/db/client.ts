import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema.js";

export type Db = ReturnType<typeof drizzle<typeof schema>>;

/** Transaktionsobjekt innerhalb `db.transaction(async (tx) => ...)`: dieselbe Query-API wie `Db`, aber ein eigener Typ (kein `$client`). */
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** Für Hilfsfunktionen, die sowohl direkt als auch innerhalb einer laufenden Transaktion aufgerufen werden (Auftrag E5-01, `lib/shop.ts`). */
export type DbOrTx = Db | Tx;

export interface DbClient {
  db: Db;
  close: () => Promise<void>;
}

export function createDbClient(connectionString: string): DbClient {
  const client = postgres(connectionString, { max: 5 });
  const db = drizzle(client, { schema });
  return { db, close: () => client.end({ timeout: 5 }) };
}

export async function pingDatabase(connectionString: string): Promise<boolean> {
  const client = postgres(connectionString, { max: 1, connect_timeout: 2 });
  try {
    await client`select 1`;
    return true;
  } catch {
    return false;
  } finally {
    await client.end({ timeout: 1 });
  }
}
