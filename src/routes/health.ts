import { Router } from 'express';

export const healthRouter = Router();

/** Sin autenticación: sirve para que la app compruebe que el servicio responde. */
healthRouter.get('/health', (_req, res) => {
  res.json({ ok: true, service: 'despachos-backup', time: new Date().toISOString() });
});
