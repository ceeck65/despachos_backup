import { Router } from 'express';
import { query } from '../db';
import { getStorage } from '../storage/storage';
import { EnvioRow } from '../types';
import { extensionDe, idParaRuta, upload } from '../upload';
import { extractData, normAgencia, parseEnvio } from '../validation';

export const enviosRouter = Router();

const CLAVE_UNICA_SQL = `lower(agencia) = lower($1)
  AND lower(regexp_replace(tracking, '\\s', '', 'g')) = lower($2)
  AND id <> $3`;

async function buscarConflicto(agencia: string, tracking: string, id: string): Promise<EnvioRow | null> {
  const r = await query<EnvioRow>(`SELECT * FROM envios WHERE ${CLAVE_UNICA_SQL} LIMIT 1`, [
    agencia,
    tracking,
    id,
  ]);
  return r.rows[0] ?? null;
}

function respuestaConflicto(existente: EnvioRow) {
  return {
    error: 'tracking_duplicado',
    message: `El tracking ${existente.tracking} ya está registrado para ${existente.agencia}`,
    existente,
  };
}

/**
 * POST /api/envios/sync  (multipart: `data` = JSON, `foto` = imagen opcional; o JSON puro)
 * - Mismo id: upsert (y sube la foto si viene).
 * - Otro id con la misma (agencia, tracking): 409 con el detalle del existente.
 */
enviosRouter.post('/sync', upload.single('foto'), async (req, res, next) => {
  try {
    const data = extractData(req.body);
    if (!data.ok) return void res.status(400).json({ error: 'validacion', message: data.error });
    const parsed = parseEnvio(data.value);
    if (!parsed.ok) return void res.status(400).json({ error: 'validacion', message: parsed.error });
    const e = parsed.value;

    const conflicto = await buscarConflicto(e.agencia, e.tracking, e.id);
    if (conflicto) return void res.status(409).json(respuestaConflicto(conflicto));

    const storage = getStorage();
    const previo = await query<{ foto_url: string | null }>('SELECT foto_url FROM envios WHERE id = $1', [e.id]);
    const fotoPrevia = previo.rows[0]?.foto_url ?? null;

    let nuevaKey: string | null = null;
    let fotoUrl: string | null = null;
    if (req.file) {
      nuevaKey = `envios/${idParaRuta(e.agencia.toLowerCase())}/${idParaRuta(e.tracking.replace(/\s/g, ''))}-${Date.now()}${extensionDe(req.file.mimetype)}`;
      await storage.put(nuevaKey, req.file.buffer, req.file.mimetype);
      fotoUrl = storage.urlFor(nuevaKey);
    }

    let fila: EnvioRow | undefined;
    try {
      const r = await query<EnvioRow>(
        `INSERT INTO envios
           (id, negocio, agencia, tracking, destinatario, cedula, telefono, fecha_despacho,
            fecha_despacho_dt, archivado, enviado_cliente, enviado_copias, foto_url, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,NOW())
         ON CONFLICT (id) DO UPDATE SET
           negocio = EXCLUDED.negocio,
           agencia = EXCLUDED.agencia,
           tracking = EXCLUDED.tracking,
           destinatario = EXCLUDED.destinatario,
           cedula = EXCLUDED.cedula,
           telefono = EXCLUDED.telefono,
           fecha_despacho = EXCLUDED.fecha_despacho,
           fecha_despacho_dt = EXCLUDED.fecha_despacho_dt,
           archivado = EXCLUDED.archivado,
           enviado_cliente = EXCLUDED.enviado_cliente,
           enviado_copias = EXCLUDED.enviado_copias,
           foto_url = COALESCE(EXCLUDED.foto_url, envios.foto_url),
           updated_at = NOW()
         RETURNING *`,
        [
          e.id, e.negocio, e.agencia, e.tracking, e.destinatario, e.cedula, e.telefono,
          e.fecha_despacho, e.fecha_despacho_dt, e.archivado, e.enviado_cliente, e.enviado_copias,
          fotoUrl,
        ],
      );
      fila = r.rows[0];
    } catch (err) {
      // Carrera: otro dispositivo registró el mismo (agencia, tracking) entre la
      // verificación y el INSERT. Se descarta la foto recién subida.
      if (nuevaKey) await storage.delete(nuevaKey);
      if ((err as { code?: string }).code === '23505') {
        const c = await buscarConflicto(e.agencia, e.tracking, e.id);
        if (c) return void res.status(409).json(respuestaConflicto(c));
      }
      throw err;
    }

    // La foto anterior ya no se usa: se elimina (mejor esfuerzo).
    if (nuevaKey && fotoPrevia) {
      const k = storage.keyFromUrl(fotoPrevia);
      if (k && k !== nuevaKey) await storage.delete(k);
    }
    res.json({ ok: true, envio: fila });
  } catch (err) {
    next(err);
  }
});

/** Escapa % y _ para búsquedas ILIKE literales. */
const likeLiteral = (s: string): string => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/** `YYYY-MM-DD` => límites del día en UTC; con hora/offset se respeta tal cual. */
function limiteFecha(v: string, fin: boolean): Date | null {
  const soloDia = /^\d{4}-\d{2}-\d{2}$/.test(v);
  const d = new Date(soloDia ? `${v}T00:00:00Z` : v);
  if (Number.isNaN(d.getTime())) return null;
  if (soloDia && fin) d.setUTCDate(d.getUTCDate() + 1); // exclusivo: día siguiente 00:00Z
  return d;
}

/**
 * GET /api/envios?q=&agencia=&estado=activos|archivados|todos&desde=&hasta=&orden=asc|desc&limit=&offset=
 */
enviosRouter.get('/', async (req, res, next) => {
  try {
    const q = req.query;
    const s = (k: string): string => (typeof q[k] === 'string' ? (q[k] as string).trim() : '');
    const where: string[] = [];
    const params: unknown[] = [];
    const add = (v: unknown): string => {
      params.push(v);
      return `$${params.length}`;
    };

    if (s('q')) {
      const p = add(`%${likeLiteral(s('q'))}%`);
      where.push(
        `(tracking ILIKE ${p} OR destinatario ILIKE ${p} OR cedula ILIKE ${p} OR telefono ILIKE ${p} OR agencia ILIKE ${p})`,
      );
    }
    if (s('agencia')) where.push(`lower(agencia) = lower(${add(normAgencia(s('agencia')))})`);

    const estado = (s('estado') || 'todos').toLowerCase();
    if (!['activos', 'archivados', 'todos'].includes(estado)) {
      return void res.status(400).json({ error: 'validacion', message: 'estado debe ser activos, archivados o todos' });
    }
    if (estado === 'activos') where.push('archivado = FALSE');
    if (estado === 'archivados') where.push('archivado = TRUE');

    if (s('desde')) {
      const d = limiteFecha(s('desde'), false);
      if (!d) return void res.status(400).json({ error: 'validacion', message: 'desde inválido (ISO 8601)' });
      where.push(`fecha_despacho_dt >= ${add(d)}`);
    }
    if (s('hasta')) {
      const d = limiteFecha(s('hasta'), true);
      if (!d) return void res.status(400).json({ error: 'validacion', message: 'hasta inválido (ISO 8601)' });
      const soloDia = /^\d{4}-\d{2}-\d{2}$/.test(s('hasta'));
      where.push(`fecha_despacho_dt ${soloDia ? '<' : '<='} ${add(d)}`);
    }

    const orden = (s('orden') || 'desc').toLowerCase();
    if (orden !== 'asc' && orden !== 'desc') {
      return void res.status(400).json({ error: 'validacion', message: 'orden debe ser asc o desc' });
    }
    const limit = Math.min(200, Math.max(1, Number.parseInt(s('limit') || '50', 10) || 50));
    const offset = Math.max(0, Number.parseInt(s('offset') || '0', 10) || 0);

    const cond = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = await query<{ n: string }>(`SELECT COUNT(*) AS n FROM envios ${cond}`, params);
    const items = await query<EnvioRow>(
      `SELECT * FROM envios ${cond}
       ORDER BY fecha_despacho_dt ${orden.toUpperCase()}, id ${orden.toUpperCase()}
       LIMIT ${limit} OFFSET ${offset}`,
      params,
    );
    res.json({ total: Number(total.rows[0]?.n ?? 0), limit, offset, items: items.rows });
  } catch (err) {
    next(err);
  }
});

