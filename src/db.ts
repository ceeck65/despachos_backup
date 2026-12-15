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

export function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: unknown[] = [],
): Promise<QueryResult<T>> {
  return getPool().query<T>(text, params as never[]);
}

export async function closePool(): Promise<void> {
  if (g.__despachosPool) {
    await g.__despachosPool.end();
    g.__despachosPool = undefined;
  }
}
