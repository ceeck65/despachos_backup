import { Router } from 'express';
import { query } from '../db';
import { getStorage } from '../storage/storage';
import { IncidenteRow } from '../types';
import { extensionDe, idParaRuta, upload } from '../upload';
import { extractData, parseIncidente } from '../validation';

export const incidentesRouter = Router();

/**
 * POST /api/incidentes/sync  (multipart: `data` = JSON, `fotos` = 0..10 imágenes)
 * Si llegan fotos, reemplazan a las anteriores; si no, se conservan las ya guardadas.
 */
incidentesRouter.post('/sync', upload.array('fotos', 10), async (req, res, next) => {
  try {
    const data = extractData(req.body);
    if (!data.ok) return void res.status(400).json({ error: 'validacion', message: data.error });
    const parsed = parseIncidente(data.value);
    if (!parsed.ok) return void res.status(400).json({ error: 'validacion', message: parsed.error });
    const i = parsed.value;

    const storage = getStorage();
    const archivos = (req.files as Express.Multer.File[] | undefined) ?? [];
    const previo = await query<{ fotos_urls: string[] }>('SELECT fotos_urls FROM incidentes WHERE id = $1', [i.id]);
    const urlsPrevias = previo.rows[0]?.fotos_urls ?? [];

    const keysNuevas: string[] = [];
    const urlsNuevas: string[] = [];
    try {
      const base = `incidentes/${idParaRuta(i.id)}/${Date.now()}`;
      for (const [n, f] of archivos.entries()) {
        const key = `${base}-${n}${extensionDe(f.mimetype)}`;
        await storage.put(key, f.buffer, f.mimetype);
        keysNuevas.push(key);
        urlsNuevas.push(storage.urlFor(key));
      }

      const r = await query<IncidenteRow>(
        `INSERT INTO incidentes
           (id, negocio, cliente, cedula, telefono, agencia, ciudad, motivo, monto, mensaje, fotos_urls, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb, COALESCE($12, NOW()))
         ON CONFLICT (id) DO UPDATE SET
           negocio = EXCLUDED.negocio,
           cliente = EXCLUDED.cliente,
           cedula = EXCLUDED.cedula,
           telefono = EXCLUDED.telefono,
           agencia = EXCLUDED.agencia,
           ciudad = EXCLUDED.ciudad,
           motivo = EXCLUDED.motivo,
           monto = EXCLUDED.monto,
           mensaje = EXCLUDED.mensaje,
           fotos_urls = CASE WHEN $13 THEN EXCLUDED.fotos_urls ELSE incidentes.fotos_urls END
         RETURNING *`,
        [
          i.id, i.negocio, i.cliente, i.cedula, i.telefono, i.agencia, i.ciudad, i.motivo,
          i.monto, i.mensaje, JSON.stringify(urlsNuevas), i.created_at, archivos.length > 0,
        ],
      );

      // Con fotos nuevas, las anteriores se eliminan (mejor esfuerzo).
      if (archivos.length > 0) {
        for (const u of urlsPrevias) {
          const k = storage.keyFromUrl(u);
          if (k && !keysNuevas.includes(k)) await storage.delete(k);
        }
      }
      const incidente = r.rows[0];
      res.json({ ok: true, incidente, fotos_urls: incidente?.fotos_urls ?? [] });
    } catch (err) {
      for (const k of keysNuevas) await storage.delete(k);
      throw err;
    }
  } catch (err) {
    next(err);
  }
});

/** GET /api/incidentes?limit=&offset= (más recientes primero). */
incidentesRouter.get('/', async (req, res, next) => {
  try {
    const n = (k: string, def: number): number => {
      const v = Number.parseInt(String(req.query[k] ?? ''), 10);
      return Number.isFinite(v) ? v : def;
    };
    const limit = Math.min(200, Math.max(1, n('limit', 50)));
    const offset = Math.max(0, n('offset', 0));
    const total = await query<{ n: string }>('SELECT COUNT(*) AS n FROM incidentes');
    const items = await query<IncidenteRow>(
      `SELECT * FROM incidentes ORDER BY created_at DESC, id DESC LIMIT ${limit} OFFSET ${offset}`,
    );
    res.json({ total: Number(total.rows[0]?.n ?? 0), limit, offset, items: items.rows });
  } catch (err) {
    next(err);
  }
});
