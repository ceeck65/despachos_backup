import { Router } from 'express';
import { query } from '../db';
import { PreDespachoRow } from '../types';
import { extractData, parsePreDespacho } from '../validation';

export const predespachosRouter = Router();

/** POST /api/predespachos/sync (JSON): crea o actualiza (upsert por `id`) un pre-despacho. */
predespachosRouter.post('/sync', async (req, res, next) => {
  try {
    const data = extractData(req.body);
    if (!data.ok) return void res.status(400).json({ error: 'validacion', message: data.error });
    const parsed = parsePreDespacho(data.value);
    if (!parsed.ok) return void res.status(400).json({ error: 'validacion', message: parsed.error });
    const p = parsed.value;
    const r = await query<PreDespachoRow>(
      `INSERT INTO predespachos
         (id, nombre, cedula, telefono, agencia, oficina, codigo_agencia, direccion, pedido,
          texto_original, convertido, envio_id, eliminado, created_at, updated_at, observaciones, independiente,
          metodo_entrega, es_baul, medio_pago, monto_cancelar, referencia_pago, comprobante_url, origen)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13, COALESCE($14, NOW()), NOW(), COALESCE($15, ''), COALESCE($16, FALSE),
               COALESCE($17, ''), COALESCE($18, FALSE), COALESCE($19, ''), COALESCE($20, ''), COALESCE($21, ''),
               COALESCE($22, ''), $23)
       ON CONFLICT (id) DO UPDATE SET
         nombre = EXCLUDED.nombre,
         cedula = EXCLUDED.cedula,
         telefono = EXCLUDED.telefono,
         agencia = EXCLUDED.agencia,
         oficina = EXCLUDED.oficina,
         codigo_agencia = EXCLUDED.codigo_agencia,
         direccion = EXCLUDED.direccion,
         pedido = EXCLUDED.pedido,
         texto_original = EXCLUDED.texto_original,
         convertido = EXCLUDED.convertido,
         envio_id = EXCLUDED.envio_id,
         eliminado = EXCLUDED.eliminado,
         -- Una app antigua no envía observaciones: se conservan las guardadas.
         observaciones = COALESCE($15, predespachos.observaciones),
         -- Igual con independiente: una app antigua no lo envía y no debe borrarlo.
         independiente = COALESCE($16, predespachos.independiente),
         -- Pago y entrega: una app antigua no los envía; el comprobante nunca se borra por sync;
         -- el origen no cambia (un pedido del formulario público sigue siendo público).
         metodo_entrega = COALESCE($17, predespachos.metodo_entrega),
         es_baul = COALESCE($18, predespachos.es_baul),
         medio_pago = COALESCE($19, predespachos.medio_pago),
         monto_cancelar = COALESCE($20, predespachos.monto_cancelar),
         referencia_pago = COALESCE($21, predespachos.referencia_pago),
         comprobante_url = COALESCE(NULLIF($22, ''), predespachos.comprobante_url),
         updated_at = NOW()
       -- Un pedido por aprobar / rechazado no se puede tocar desde el sync de las apps.
       WHERE predespachos.estatus_aprobacion = 'aprobado'
       RETURNING *`,
      [
        p.id, p.nombre, p.cedula, p.telefono, p.agencia, p.oficina, p.codigo_agencia, p.direccion,
        p.pedido, p.texto_original, p.convertido, p.envio_id, p.eliminado, p.created_at, p.observaciones, p.independiente,
        p.metodo_entrega, p.es_baul, p.medio_pago, p.monto_cancelar, p.referencia_pago, p.comprobante_url, p.origen,
      ],
    );
    if (!r.rows[0]) {
      return void res.status(409).json({ error: 'conflicto', message: 'Ese pedido aún no está aprobado' });
    }
    res.json({ ok: true, predespacho: r.rows[0] });
  } catch (err) {
    next(err);
  }
});

/** GET /api/predespachos?estado=pendientes|convertidos|todos&limit=&offset= (no incluye eliminados). */
predespachosRouter.get('/', async (req, res, next) => {
  try {
    const n = (k: string, def: number): number => {
      const v = Number.parseInt(String(req.query[k] ?? ''), 10);
      return Number.isFinite(v) ? v : def;
    };
    const limit = Math.min(200, Math.max(1, n('limit', 50)));
    const offset = Math.max(0, n('offset', 0));
    const estado = String(req.query.estado ?? 'todos').toLowerCase();
    if (!['pendientes', 'convertidos', 'todos'].includes(estado)) {
      return void res.status(400).json({ error: 'validacion', message: 'estado debe ser pendientes, convertidos o todos' });
    }
    // Solo pre-despachos aprobados: los pedidos por aprobar viven en /api/pedidos-pendientes.
    const where = ["estatus_aprobacion = 'aprobado'", 'eliminado = FALSE'];
    if (estado === 'pendientes') where.push('convertido = FALSE');
    if (estado === 'convertidos') where.push('convertido = TRUE');
    // El borrado lógico también se entrega (`incluir_eliminados=1`) para que otras apps lo apliquen.
    const cond = req.query.incluir_eliminados === '1' ? where.filter((w) => w !== 'eliminado = FALSE') : where;
    const sql = cond.length ? `WHERE ${cond.join(' AND ')}` : '';
    const total = await query<{ n: string }>(`SELECT COUNT(*) AS n FROM predespachos ${sql}`);
    const items = await query<PreDespachoRow>(
      `SELECT * FROM predespachos ${sql} ORDER BY created_at DESC, id DESC LIMIT ${limit} OFFSET ${offset}`,
    );
    res.json({ total: Number(total.rows[0]?.n ?? 0), limit, offset, items: items.rows });
  } catch (err) {
    next(err);
  }
});
