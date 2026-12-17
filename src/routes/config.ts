import { RequestHandler, Router } from 'express';
import { query } from '../db';
import { ConfigRow } from '../types';
import { extractData, parseConfig } from '../validation';

export const configRouter = Router();
const CLAVE = 'default';

/** GET /api/config: devuelve la configuración respaldada (o valores vacíos si aún no existe). */
configRouter.get('/', async (_req, res, next) => {
  try {
    const r = await query<ConfigRow>('SELECT * FROM configuracion WHERE clave = $1', [CLAVE]);
    res.json(
      r.rows[0] ?? {
        clave: CLAVE,
        negocio: null,
        plantilla_despacho: null,
        plantilla_incidente: null,
        plantilla_guia: null,
        datos_pago: null,
        contactos_copia: [],
        updated_at: null,
      },
    );
  } catch (err) {
    next(err);
  }
});

/** PUT /api/config (o /sync): guarda negocio, plantillas, datos de pago y contactos de copia. */
const guardarConfig: RequestHandler = async (req, res, next) => {
  try {
    const data = extractData(req.body);
    if (!data.ok) return void res.status(400).json({ error: 'validacion', message: data.error });
    const parsed = parseConfig(data.value);
    if (!parsed.ok) return void res.status(400).json({ error: 'validacion', message: parsed.error });
    const c = parsed.value;
    const r = await query<ConfigRow>(
      `INSERT INTO configuracion
         (clave, negocio, plantilla_despacho, plantilla_incidente, plantilla_guia, datos_pago, contactos_copia, updated_at)
       VALUES ($1,$2,$3,$4,$7,$5,$6::jsonb,NOW())
       ON CONFLICT (clave) DO UPDATE SET
         negocio = EXCLUDED.negocio,
         plantilla_despacho = EXCLUDED.plantilla_despacho,
         plantilla_incidente = EXCLUDED.plantilla_incidente,
         -- Una app antigua no envía la guía: se conserva la guardada.
         plantilla_guia = COALESCE(EXCLUDED.plantilla_guia, configuracion.plantilla_guia),
         datos_pago = EXCLUDED.datos_pago,
         contactos_copia = EXCLUDED.contactos_copia,
         updated_at = NOW()
       RETURNING *`,
      [CLAVE, c.negocio, c.plantilla_despacho, c.plantilla_incidente, c.datos_pago, JSON.stringify(c.contactos_copia), c.plantilla_guia],
    );
    res.json({ ok: true, config: r.rows[0] });
  } catch (err) {
    next(err);
  }
};

// `PUT /api/config` (principal) y `PUT /api/config/sync` (compatibilidad con la app).
configRouter.put('/', guardarConfig);
configRouter.put('/sync', guardarConfig);
