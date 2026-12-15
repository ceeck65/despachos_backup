import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { closePool, getPool } from './db';

/** Aplica schema.sql (idempotente). Uso: `npm run migrate`. */
async function main(): Promise<void> {
  const sql = readFileSync(join(__dirname, '..', 'schema.sql'), 'utf8');
  await getPool().query(sql);
  console.log('Esquema aplicado correctamente.');
  await closePool();
}

main().catch((e) => {
  console.error('Error aplicando el esquema:', e);
  process.exit(1);
});
