import { Router } from 'express';
import { usuarioDe } from '../auth';
import { query } from '../db';
import { limiteFecha } from '../fechas';
import { METODOS_ENTREGA, coherenciaBaul, parseEdicionPedido } from '../public';
import { PreDespachoRow } from '../types';
import { extractData } from '../validation';

/**
 * Bandeja «Pedidos por aprobar»: lo que llega del formulario público. Solo al aprobarse pasa
 * a Pre-despachos (`GET /api/predespachos` entrega únicamente los `aprobado`).
 */
export const pedidosRouter = Router();

const quien = (res: Parameters<typeof usuarioDe>[0]): string => usuarioDe(res)?.username ?? 'token';

const validacion = (message: string) => ({ error: 'validacion', message });

/**
 * GET /api/pedidos-pendientes?estado=por_aprobar|rechazados|todos&q=&metodo_entrega=&baul=1|0
 *   &desde=&hasta=&orden=asc|desc&limit=&offset=
 */
pedidosRouter.get('/', async (req, res, next) => {
  try {
    const q = req.query;
    const s = (k: string): string => (typeof q[k] === 'string' ? (q[k] as string).trim() : '');
    const where: string[] = ["origen = 'publico'"];
    const params: unknown[] = [];
    const add = (v: unknown): string => {
      params.push(v);
      return `$${params.length}`;
    };

    const estado = (s('estado') || 'por_aprobar').toLowerCase();
    if (!['por_aprobar', 'rechazados', 'todos'].includes(estado)) {
      return void res.status(400).json(validacion('estado debe ser por_aprobar, rechazados o todos'));
    }
    if (estado === 'por_aprobar') where.push("estatus_aprobacion = 'por_aprobar'");
    else if (estado === 'rechazados') where.push("estatus_aprobacion = 'rechazado'");
    else where.push("estatus_aprobacion IN ('por_aprobar', 'rechazado')");

    if (s('q')) {
      const like = add(`%${s('q').replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
      where.push(
        `(nombre ILIKE ${like} OR cedula ILIKE ${like} OR telefono ILIKE ${like} OR pedido ILIKE ${like}
          OR agencia ILIKE ${like} OR oficina ILIKE ${like} OR direccion ILIKE ${like}
          OR ('WEB-' || right(id, 6)) ILIKE ${like})`,
      );
    }
    if (s('metodo_entrega')) {
      const m = s('metodo_entrega').toLowerCase();
      if (!(METODOS_ENTREGA as readonly string[]).includes(m)) {
        return void res.status(400).json(validacion('metodo_entrega no válido'));
      }
      where.push(`metodo_entrega = ${add(m)}`);
    }
    if (s('baul')) {
      if (!['0', '1'].includes(s('baul'))) return void res.status(400).json(validacion('baul debe ser 0 o 1'));
      where.push(`es_baul = ${s('baul') === '1' ? 'TRUE' : 'FALSE'}`);
    }
    if (s('desde')) {
      const d = limiteFecha(s('desde'), false);
      if (!d) return void res.status(400).json(validacion('desde inválido (ISO 8601)'));
      where.push(`created_at >= ${add(d)}`);
    }
    if (s('hasta')) {
      const d = limiteFecha(s('hasta'), true);
      if (!d) return void res.status(400).json(validacion('hasta inválido (ISO 8601)'));
      where.push(`created_at ${/^\d{4}-\d{2}-\d{2}$/.test(s('hasta')) ? '<' : '<='} ${add(d)}`);
    }
    const orden = (s('orden') || 'desc').toLowerCase();
    if (orden !== 'asc' && orden !== 'desc') return void res.status(400).json(validacion('orden debe ser asc o desc'));
    const limit = Math.min(200, Math.max(1, Number.parseInt(s('limit') || '50', 10) || 50));
    const offset = Math.max(0, Number.parseInt(s('offset') || '0', 10) || 0);

    const cond = `WHERE ${where.join(' AND ')}`;
    const total = await query<{ n: string }>(`SELECT COUNT(*) AS n FROM predespachos ${cond}`, params);
    const items = await query<PreDespachoRow>(
      `SELECT * FROM predespachos ${cond}
       ORDER BY created_at ${orden.toUpperCase()}, id ${orden.toUpperCase()}
       LIMIT ${limit} OFFSET ${offset}`,
      params,
    );
    res.json({ total: Number(total.rows[0]?.n ?? 0), limit, offset, items: items.rows });
  } catch (err) {
    next(err);
  }
});

/** PATCH /api/pedidos-pendientes/:id: corrige datos de un pedido que sigue por aprobar. */
pedidosRouter.patch('/:id', async (req, res, next) => {
  try {
    const data = extractData(req.body);
    if (!data.ok) return void res.status(400).json(validacion(data.error));
    const p = parseEdicionPedido(data.value);
    if (!p.ok) return void res.status(400).json(validacion(p.error));
    const cambios = p.value;

    const actual = await query<PreDespachoRow>(
      "SELECT * FROM predespachos WHERE id = $1 AND estatus_aprobacion = 'por_aprobar'",
      [req.params.id],
    );
    const fila = actual.rows[0];
    if (!fila) return void res.status(404).json({ error: 'no_encontrado', message: 'Pedido no encontrado o ya procesado' });

    const baul = coherenciaBaul(fila, cambios);
    const nuevo = { ...fila, ...cambios, ...baul };
    const r = await query<PreDespachoRow>(
      `UPDATE predespachos SET nombre=$2, cedula=$3, telefono=$4, agencia=$5, oficina=$6,
         codigo_agencia=$7, direccion=$8, pedido=$9, observaciones=$10, metodo_entrega=$11,
         es_baul=$12, medio_pago=$13, monto_cancelar=$14, referencia_pago=$15, updated_at = NOW()
       WHERE id = $1 AND estatus_aprobacion = 'por_aprobar' RETURNING *`,
      [
        fila.id, nuevo.nombre, nuevo.cedula, nuevo.telefono, nuevo.agencia, nuevo.oficina,
        nuevo.codigo_agencia, nuevo.direccion, nuevo.pedido, nuevo.observaciones, nuevo.metodo_entrega,
        nuevo.es_baul, nuevo.medio_pago, nuevo.monto_cancelar, nuevo.referencia_pago,
      ],
    );
    if (!r.rows[0]) return void res.status(409).json({ error: 'conflicto', message: 'El pedido ya fue procesado' });
    res.json({ ok: true, pedido: r.rows[0] });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/pedidos-pendientes/:id/aprobar — pasa a Pre-despachos (`pendiente`).
 * Cuerpo opcional: `{ independiente: true }` (aprobar como registro aparte aunque exista uno
 * parecido) o `{ fusionado_en: "<id>" }` (sus datos se unieron a ese pre-despacho: no queda otro).
 */
pedidosRouter.post('/:id/aprobar', async (req, res, next) => {
  try {
    const b = (typeof req.body === 'object' && req.body !== null ? req.body : {}) as Record<string, unknown>;
    const fusionado = typeof b.fusionado_en === 'string' ? b.fusionado_en.trim().slice(0, 100) : '';
    if (fusionado) {
      const e = await query(
        "SELECT 1 FROM predespachos WHERE id = $1 AND estatus_aprobacion = 'aprobado' AND eliminado = FALSE",
        [fusionado],
      );
      if (!e.rowCount) return void res.status(400).json(validacion('fusionado_en no es un pre-despacho vigente'));
    }
    const r = await query<PreDespachoRow>(
      `UPDATE predespachos SET estatus_aprobacion = 'aprobado', aprobado_at = NOW(), aprobado_por = $2,
         independiente = $3, eliminado = $4, fusionado_en = $5, updated_at = NOW()
       WHERE id = $1 AND estatus_aprobacion = 'por_aprobar' RETURNING *`,
      [req.params.id, quien(res), b.independiente === true, fusionado !== '', fusionado],
    );
    if (!r.rows[0]) {
      const f = await noProcesable(req.params.id);
      return void res.status(f.status).json(f.body);
    }
    res.json({ ok: true, predespacho: r.rows[0] });
  } catch (err) {
    next(err);
  }
});

/** POST /api/pedidos-pendientes/:id/rechazar — cuerpo opcional `{ motivo }` (solo registro interno). */
pedidosRouter.post('/:id/rechazar', async (req, res, next) => {
  try {
    const b = (typeof req.body === 'object' && req.body !== null ? req.body : {}) as Record<string, unknown>;
    const motivo = typeof b.motivo === 'string' ? b.motivo.trim().slice(0, 500) : '';
    const r = await query<PreDespachoRow>(
      `UPDATE predespachos SET estatus_aprobacion = 'rechazado', rechazado_at = NOW(), rechazado_por = $2,
         motivo_rechazo = $3, updated_at = NOW()
       WHERE id = $1 AND estatus_aprobacion = 'por_aprobar' RETURNING *`,
      [req.params.id, quien(res), motivo],
    );
    if (!r.rows[0]) {
      const f = await noProcesable(req.params.id);
      return void res.status(f.status).json(f.body);
    }
    res.json({ ok: true, pedido: r.rows[0] });
  } catch (err) {
    next(err);
  }
});

/** 404 si el pedido no existe; 409 si ya fue aprobado o rechazado. */
async function noProcesable(
  id: string | undefined,
): Promise<{ status: number; body: { error: string; message: string } }> {
  const e = await query<{ estatus_aprobacion: string }>('SELECT estatus_aprobacion FROM predespachos WHERE id = $1', [id]);
  if (!e.rows[0]) return { status: 404, body: { error: 'no_encontrado', message: 'Pedido no encontrado' } };
  return {
    status: 409,
    body: { error: 'conflicto', message: `El pedido ya fue procesado (${e.rows[0].estatus_aprobacion})` },
  };
}
