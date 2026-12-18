/** Lógica pura del formulario público de pedidos (sin base de datos): fácil de probar. */
import { randomInt } from 'node:crypto';

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };
type Obj = Record<string, unknown>;

export const METODOS_ENTREGA = [
  'envio_agencia',
  'delivery',
  'retiro_oficina',
  'retiro_tienda',
  'entrega_personal',
  'baul',
] as const;
export const MEDIOS_PAGO = ['pago_movil', 'transferencia', 'zelle', 'efectivo', 'binance', 'otro'] as const;
export const ORIGENES = ['interno', 'publico'] as const;

export const MAX_COMPROBANTE = 4 * 1024 * 1024;

/** Valor de `metodo_entrega` / `medio_pago` o `''` si viene vacío; `null` si no es válido. */
export function enumOVacio(v: unknown, validos: readonly string[]): string | null {
  const s = String(v ?? '').trim().toLowerCase();
  if (!s) return '';
  return validos.includes(s) ? s : null;
}

/** Deja solo dígitos en formato internacional (`584121234567`); `null` si no parece un teléfono. */
export function normalizarTelefonoPublico(raw: string): string | null {
  const explicito = /^\s*(\+|00)/.test(raw);
  let d = raw.replace(/\D/g, '');
  if (!d) return null;
  if (d.startsWith('00')) d = d.slice(2);
  if (!explicito) {
    // Números venezolanos locales: 04121234567, 4121234567 y 580412…
    if (d.startsWith('580') && d.length === 13) d = `58${d.slice(3)}`;
    else if (d.startsWith('0') && d.length === 11) d = `58${d.slice(1)}`;
    else if (d.length === 10 && /^[24]/.test(d)) d = `58${d}`;
  } else if (d.startsWith('580') && d.length === 13) {
    d = `58${d.slice(3)}`; // +58 0412… escrito con el 0 sobrante
  } else if (d.startsWith('0') && d.length === 11) {
    d = `58${d.slice(1)}`; // +0412…: el + sobra, es un número venezolano
  }
  return d.length >= 8 && d.length <= 15 ? d : null;
}

export interface PedidoPublico {
  nombre: string;
  cedula: string;
  telefono: string;
  agencia: string;
  oficina: string;
  codigo_agencia: string;
  direccion: string;
  pedido: string;
  metodo_entrega: string;
  es_baul: boolean;
  medio_pago: string;
  monto_cancelar: string;
  referencia_pago: string;
  /** Honeypot: un cliente real nunca lo llena. */
  trampa: string;
}

const t = (o: Obj, k: string, max: number): string => String(o[k] ?? '').slice(0, max).trim();

export function parsePedidoPublico(o: Obj): Result<PedidoPublico> {
  const nombre = t(o, 'nombre', 200);
  if (nombre.length < 3) return { ok: false, error: 'Escribe tu nombre y apellido' };
  const telefono = normalizarTelefonoPublico(String(o.telefono ?? ''));
  if (!telefono) return { ok: false, error: 'Escribe un teléfono válido' };
  const cedula = t(o, 'cedula', 50);
  if (!cedula) return { ok: false, error: 'Escribe tu cédula o RIF' };
  const metodo = enumOVacio(o.metodo_entrega, METODOS_ENTREGA);
  if (metodo === null) return { ok: false, error: 'Método de entrega no válido' };
  if (!metodo && !(o.es_baul === true || o.es_baul === 'true' || o.es_baul === 1 || o.es_baul === '1')) {
    return { ok: false, error: 'Elige el método de entrega' };
  }
  const agencia = t(o, 'agencia', 100).replace(/\s+/g, ' ');
  if (!agencia) return { ok: false, error: 'Elige la agencia de envío' };
  const direccion = t(o, 'direccion', 1000);
  if (!direccion) return { ok: false, error: 'Escribe tu dirección y estado' };
  const pedido = t(o, 'pedido', 2000);
  if (!pedido) return { ok: false, error: 'Indica qué pedido hiciste' };
  const medio = enumOVacio(o.medio_pago, MEDIOS_PAGO);
  if (medio === null) return { ok: false, error: 'Medio de pago no válido' };
  if (!medio) return { ok: false, error: 'Elige el medio de pago' };
  const baul = metodo === 'baul' || o.es_baul === true || o.es_baul === 'true' || o.es_baul === 1 || o.es_baul === '1';

  return {
    ok: true,
    value: {
      nombre,
      cedula,
      telefono,
      agencia,
      oficina: t(o, 'oficina', 200),
      codigo_agencia: t(o, 'codigo_agencia', 50),
      direccion,
      pedido,
      metodo_entrega: baul ? 'baul' : metodo,
      es_baul: baul,
      medio_pago: medio,
      monto_cancelar: t(o, 'monto_cancelar', 50),
      referencia_pago: t(o, 'referencia_pago', 100),
      trampa: t(o, 'website', 200),
    },
  };
}

export interface TipoArchivo {
  mime: string;
  ext: string;
}

/** Reconoce el archivo por su firma (no confía en el tipo que declara el navegador). */
export function detectarTipoComprobante(b: Buffer): TipoArchivo | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { mime: 'image/jpeg', ext: '.jpg' };
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { mime: 'image/png', ext: '.png' };
  }
  if (b.length >= 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') {
    return { mime: 'image/webp', ext: '.webp' };
  }
  if (b.length >= 5 && b.subarray(0, 5).toString('latin1') === '%PDF-') return { mime: 'application/pdf', ext: '.pdf' };
  return null;
}

/** Id con el mismo formato que las apps (microsegundos como texto). */
export function nuevoIdPublico(ahora = Date.now()): string {
  return `${ahora}${String(randomInt(0, 1000)).padStart(3, '0')}`;
}

/** Folio corto que se le muestra al cliente. */
export const folioDe = (id: string): string => `WEB-${id.slice(-6)}`;

/** Campos que el equipo puede corregir en un pedido antes de aprobarlo. */
export interface EdicionPedido {
  nombre?: string;
  cedula?: string;
  telefono?: string;
  agencia?: string;
  oficina?: string;
  codigo_agencia?: string;
  direccion?: string;
  pedido?: string;
  observaciones?: string;
  metodo_entrega?: string;
  es_baul?: boolean;
  medio_pago?: string;
  monto_cancelar?: string;
  referencia_pago?: string;
}

const MAX: Record<string, number> = {
  nombre: 200,
  cedula: 50,
  agencia: 100,
  oficina: 200,
  codigo_agencia: 50,
  direccion: 1000,
  pedido: 2000,
  observaciones: 2000,
  monto_cancelar: 50,
  referencia_pago: 100,
};

/** Valida el cuerpo de `PATCH /api/pedidos-pendientes/:id` (solo los campos enviados). */
export function parseEdicionPedido(o: Obj): Result<EdicionPedido> {
  const r: EdicionPedido = {};
  for (const k of Object.keys(MAX)) {
    if (o[k] === undefined || o[k] === null) continue;
    (r as Record<string, string>)[k] = String(o[k]).slice(0, MAX[k]).trim();
  }
  if (r.nombre !== undefined && r.nombre.length < 3) return { ok: false, error: 'El nombre es muy corto' };
  if (r.pedido !== undefined && !r.pedido) return { ok: false, error: 'El pedido no puede quedar vacío' };
  if (r.agencia !== undefined) r.agencia = r.agencia.replace(/\s+/g, ' ') || 'Otra';
  if (o.telefono !== undefined && o.telefono !== null) {
    const t = normalizarTelefonoPublico(String(o.telefono));
    if (!t) return { ok: false, error: 'Teléfono no válido' };
    r.telefono = t;
  }
  if (o.metodo_entrega !== undefined && o.metodo_entrega !== null) {
    const m = enumOVacio(o.metodo_entrega, METODOS_ENTREGA);
    if (m === null) return { ok: false, error: 'Método de entrega no válido' };
    r.metodo_entrega = m;
  }
  if (o.medio_pago !== undefined && o.medio_pago !== null) {
    const m = enumOVacio(o.medio_pago, MEDIOS_PAGO);
    if (m === null) return { ok: false, error: 'Medio de pago no válido' };
    r.medio_pago = m;
  }
  if (o.es_baul !== undefined && o.es_baul !== null) {
    r.es_baul = o.es_baul === true || o.es_baul === 'true' || o.es_baul === 1 || o.es_baul === '1';
  }
  return { ok: true, value: r };
}

/**
 * Mantiene coherentes el método de entrega y la marca de Baúl tras una edición:
 * Baúl por método o por marca; quitar la marca libera el método `baul`.
 */
export function coherenciaBaul(
  actual: { metodo_entrega: string; es_baul: boolean },
  cambios: Pick<EdicionPedido, 'metodo_entrega' | 'es_baul'>,
): { metodo_entrega: string; es_baul: boolean } {
  let metodo = cambios.metodo_entrega ?? actual.metodo_entrega;
  let baul = cambios.es_baul ?? actual.es_baul;
  if (cambios.metodo_entrega !== undefined && cambios.es_baul === undefined) baul = metodo === 'baul';
  else if (baul) metodo = 'baul';
  else if (metodo === 'baul') metodo = '';
  return { metodo_entrega: metodo, es_baul: baul };
}
