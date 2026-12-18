import { createHash } from 'node:crypto';
import { Request, Router } from 'express';
import multer from 'multer';
import { getConfig } from '../config';
import { query } from '../db';
import {
  MAX_COMPROBANTE,
  detectarTipoComprobante,
  folioDe,
  nuevoIdPublico,
  parsePedidoPublico,
} from '../public';
import { FILES_ROUTE } from '../storage/keys';
import { getStorage } from '../storage/storage';
import { extractData } from '../validation';

export const publicRouter = Router();

const TIPOS = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);

/** Comprobante opcional en memoria (Vercel limita el cuerpo a ~4,5 MB). */
const subida = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_COMPROBANTE, files: 1, fields: 30 },
  fileFilter: (_req, file, cb) => {
    if (TIPOS.has(file.mimetype)) cb(null, true);
    else cb(new Error('El comprobante debe ser una imagen (JPG, PNG, WebP) o un PDF'));
  },
});

const num = (v: string | undefined, def: number): number => {
  const n = Number.parseInt(v ?? '', 10);
  return Number.isFinite(n) && n > 0 ? n : def;
};

/** IP del cliente (Vercel la entrega en `x-vercel-forwarded-for` / `x-forwarded-for`). */
function ipDe(req: Request): string {
  const h = req.headers['x-vercel-forwarded-for'] ?? req.headers['x-forwarded-for'];
  const v = Array.isArray(h) ? h[0] : h;
  return (v?.split(',')[0] ?? req.socket.remoteAddress ?? '').trim() || 'desconocida';
}

/** Huella de la IP: no se guarda la dirección real. */
function huellaIp(ip: string): string {
  const c = getConfig();
  return createHash('sha256').update(`${c.jwtSecret || c.apiToken}|${ip}`).digest('hex').slice(0, 32);
}

/**
 * POST /api/public/pre-despachos (sin sesión): multipart con `data` (JSON) y `comprobante`
 * opcional, o JSON. Crea un pedido `por_aprobar` con origen `publico`.
 */
/** GET /api/public/negocio: solo el nombre del negocio, para el encabezado del formulario. */
publicRouter.get('/negocio', async (_req, res, next) => {
  try {
    const r = await query<{ negocio: string | null }>(
      'SELECT negocio FROM configuracion WHERE clave = $1',
      ['default'],
    );
    res.set('Cache-Control', 'public, max-age=60');
    res.json({ negocio: (r.rows[0]?.negocio ?? '').trim() });
  } catch (err) {
    next(err);
  }
});

publicRouter.post('/pre-despachos', subida.single('comprobante'), async (req, res, next) => {
  try {
    const data = extractData(req.body);
    if (!data.ok) return void res.status(400).json({ error: 'validacion', message: data.error });
    const p = parsePedidoPublico(data.value);
    if (!p.ok) return void res.status(400).json({ error: 'validacion', message: p.error });

    // Honeypot: se responde como si todo hubiera salido bien, sin guardar nada.
    if (p.value.trampa) {
      return void res.status(201).json({ ok: true, folio: folioDe(nuevoIdPublico()) });
    }

    // Límite por IP y global (los intentos viven en la base: sirve entre instancias).
    const ip = huellaIp(ipDe(req));
    const maxIp = num(process.env.PUBLIC_RATE_MAX, 5);
    const ventanaMin = num(process.env.PUBLIC_RATE_WINDOW_MIN, 10);
    const maxHora = num(process.env.PUBLIC_RATE_MAX_HOUR, 300);
    const cuentas = await query<{ ip: string; hora: string }>(
      `SELECT COUNT(*) FILTER (WHERE ip_hash = $1 AND created_at > NOW() - make_interval(mins => $2::int)) AS ip,
              COUNT(*) FILTER (WHERE created_at > NOW() - INTERVAL '1 hour') AS hora
         FROM public_intentos WHERE created_at > NOW() - INTERVAL '1 hour'`,
      [ip, ventanaMin],
    );
    if (Number(cuentas.rows[0]?.ip ?? 0) >= maxIp || Number(cuentas.rows[0]?.hora ?? 0) >= maxHora) {
      res.setHeader('Retry-After', String(ventanaMin * 60));
      return void res
        .status(429)
        .json({ error: 'demasiadas_solicitudes', message: 'Has enviado muchos pedidos seguidos. Intenta de nuevo en unos minutos.' });
    }
    await query('INSERT INTO public_intentos (ip_hash) VALUES ($1)', [ip]);
    await query("DELETE FROM public_intentos WHERE created_at < NOW() - INTERVAL '1 day'");

    const id = nuevoIdPublico();
    let comprobante = '';
    if (req.file) {
      const tipo = detectarTipoComprobante(req.file.buffer);
      if (!tipo) {
        return void res
          .status(400)
          .json({ error: 'archivo', message: 'El comprobante debe ser una imagen (JPG, PNG, WebP) o un PDF válido' });
      }
      const key = `comprobantes/${id}${tipo.ext}`;
      await getStorage().put(key, req.file.buffer, tipo.mime);
      // Siempre por la ruta protegida: un comprobante de pago no debe quedar en una URL pública.
      comprobante = `${getConfig().publicBaseUrl}${FILES_ROUTE}${key}`;
    }

    const v = p.value;
    await query(
      `INSERT INTO predespachos
         (id, nombre, cedula, telefono, agencia, oficina, codigo_agencia, direccion, pedido,
          texto_original, convertido, eliminado, created_at, updated_at, observaciones, independiente,
          metodo_entrega, es_baul, medio_pago, monto_cancelar, referencia_pago, comprobante_url, origen,
          estatus_aprobacion)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'',FALSE,FALSE,NOW(),NOW(),'',FALSE,$10,$11,$12,$13,$14,$15,'publico','por_aprobar')`,
      [
        id, v.nombre, v.cedula, v.telefono, v.agencia, v.oficina, v.codigo_agencia, v.direccion, v.pedido,
        v.metodo_entrega, v.es_baul, v.medio_pago, v.monto_cancelar, v.referencia_pago, comprobante,
      ],
    );
    res.status(201).json({
      ok: true,
      folio: folioDe(id),
      baul: v.es_baul,
      comprobante: comprobante !== '',
    });
  } catch (err) {
    next(err);
  }
});
