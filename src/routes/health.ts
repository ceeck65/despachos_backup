import { Router } from 'express';
import { query } from '../db';

export const healthRouter = Router();

/** Sin autenticación: sirve para que la app compruebe que el servicio responde. */
healthRouter.get('/health', async (req, res) => {
  const base = { ok: true, service: 'despachos-backup', time: new Date().toISOString() };
  if (req.query.db !== '1') return void res.json(base);
  // ?db=1 comprueba además la conexión a Postgres.
  try {
    await query('SELECT 1');
    res.json({ ...base, db: 'ok' });
  } catch {
    res.status(503).json({ ...base, ok: false, db: 'error' });
  }
});
