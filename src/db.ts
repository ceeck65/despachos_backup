import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool, QueryResult, QueryResultRow } from 'pg';
import { getConfig } from './config';

// En Vercel (serverless) el módulo puede reutilizarse entre invocaciones:
// se guarda el pool en globalThis para no abrir conexiones de más.
const g = globalThis as unknown as { __despachosPool?: Pool };

export function getPool(): Pool {
  if (!g.__despachosPool) {
    const cfg = getConfig();
    if (!cfg.databaseUrl) throw new Error('Falta DATABASE_URL');
    g.__despachosPool = new Pool({
      connectionString: cfg.databaseUrl,
      ssl: cfg.databaseSsl ? { rejectUnauthorized: process.env.DATABASE_SSL_INSECURE !== 'true' } : undefined,
      max: Number(process.env.PG_POOL_MAX || (process.env.VERCEL ? 3 : 5)),
      idleTimeoutMillis: 10_000,
    });
  }
  return g.__despachosPool;
}

/** Lee schema.sql (en Vercel se incluye con `includeFiles`). */
function leerEsquema(): string {
  for (const base of [process.cwd(), join(__dirname, '..')]) {
    try {
      return readFileSync(join(base, 'schema.sql'), 'utf8');
    } catch {
      /* prueba la siguiente ruta */
    }
  }
  throw new Error('No se encontró schema.sql');
}

/** Aplica schema.sql (idempotente) una sola vez por instancia; usa un lock para evitar carreras. */
export async function aplicarEsquema(): Promise<void> {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(727401)');
    await client.query(leerEsquema());
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

const gg = globalThis as unknown as { __despachosEsquema?: Promise<void> };

/** Crea las tablas si faltan. Desactivar con AUTO_MIGRATE=false. */
function asegurarEsquema(): Promise<void> {
  if (process.env.AUTO_MIGRATE === 'false') return Promise.resolve();
  if (!gg.__despachosEsquema) {
    gg.__despachosEsquema = aplicarEsquema().catch((err) => {
      gg.__despachosEsquema = undefined; // reintenta en la siguiente petición
      throw err;
    });
  }
  return gg.__despachosEsquema;
}

export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: unknown[] = [],
): Promise<QueryResult<T>> {
  await asegurarEsquema();
  return getPool().query<T>(text, params as never[]);
}

export async function closePool(): Promise<void> {
  if (g.__despachosPool) {
    await g.__despachosPool.end();
    g.__despachosPool = undefined;
  }
}
