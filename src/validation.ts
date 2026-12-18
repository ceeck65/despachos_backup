import { MEDIOS_PAGO, METODOS_ENTREGA, enumOVacio } from './public';
import { Contacto } from './types';

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

/** Agencia: sin espacios sobrantes. */
export const normAgencia = (s: string): string => s.trim().replace(/\s+/g, ' ');

/** Tracking: sin ningún espacio en blanco. */
export const normTracking = (s: string): string => s.replace(/\s+/g, '');

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

function str(o: Obj, k: string, max = 2000): string {
  const v = o[k];
  if (v === undefined || v === null) return '';
  return String(v).slice(0, max);
}

function bool(o: Obj, k: string): boolean {
  const v = o[k];
  return v === true || v === 'true' || v === 1 || v === '1';
}

/** Extrae el objeto de datos: campo multipart `data` (JSON) o el cuerpo JSON. */
export function extractData(body: unknown): Result<Obj> {
  let raw: unknown = body;
  if (isObj(body) && typeof body.data === 'string') {
    try {
      raw = JSON.parse(body.data);
    } catch {
      return { ok: false, error: 'El campo "data" no es JSON válido' };
    }
  }
  if (!isObj(raw)) return { ok: false, error: 'Cuerpo inválido' };
  return { ok: true, value: raw };
}

function safeId(o: Obj): Result<string> {
  const id = str(o, 'id', 100).trim();
  if (!id) return { ok: false, error: 'id es obligatorio' };
  return { ok: true, value: id };
}

export interface EnvioInput {
  id: string;
  negocio: string;
  agencia: string;
  tracking: string;
  destinatario: string;
  cedula: string;
  telefono: string;
  fecha_despacho: string;
  fecha_despacho_dt: Date;
  archivado: boolean;
  enviado_cliente: boolean;
  enviado_copias: boolean;
}

export function parseEnvio(o: Obj): Result<EnvioInput> {
  const id = safeId(o);
  if (!id.ok) return id;
  const agencia = normAgencia(str(o, 'agencia', 100));
  const tracking = normTracking(str(o, 'tracking', 100));
  if (!agencia) return { ok: false, error: 'agencia es obligatoria' };
  if (!tracking) return { ok: false, error: 'tracking es obligatorio' };
  let dt = new Date();
  const rawDt = o.fecha_despacho_dt;
  if (rawDt !== undefined && rawDt !== null && rawDt !== '') {
    dt = new Date(String(rawDt));
    if (Number.isNaN(dt.getTime())) {
      return { ok: false, error: 'fecha_despacho_dt no es una fecha válida (ISO 8601)' };
    }
  }
  return {
    ok: true,
    value: {
      id: id.value,
      negocio: str(o, 'negocio', 200),
      agencia,
      tracking,
      destinatario: str(o, 'destinatario', 200).trim(),
      cedula: str(o, 'cedula', 50).trim(),
      telefono: str(o, 'telefono', 50).trim(),
      fecha_despacho: str(o, 'fecha_despacho', 50),
      fecha_despacho_dt: dt,
      archivado: bool(o, 'archivado'),
      enviado_cliente: bool(o, 'enviado_cliente'),
      enviado_copias: bool(o, 'enviado_copias'),
    },
  };
}

export interface IncidenteInput {
  id: string;
  negocio: string;
  cliente: string;
  cedula: string;
  telefono: string;
  agencia: string;
  ciudad: string;
  motivo: string;
  monto: string;
  mensaje: string;
  created_at: Date | null;
}

export function parseIncidente(o: Obj): Result<IncidenteInput> {
  const id = safeId(o);
  if (!id.ok) return id;
  const cliente = str(o, 'cliente', 200).trim();
  if (!cliente) return { ok: false, error: 'cliente es obligatorio' };
  let created: Date | null = null;
  if (o.created_at !== undefined && o.created_at !== null && o.created_at !== '') {
    created = new Date(String(o.created_at));
    if (Number.isNaN(created.getTime())) {
      return { ok: false, error: 'created_at no es una fecha válida (ISO 8601)' };
    }
  }
  return {
    ok: true,
    value: {
      id: id.value,
      negocio: str(o, 'negocio', 200),
      cliente,
      cedula: str(o, 'cedula', 50).trim(),
      telefono: str(o, 'telefono', 50).trim(),
      agencia: normAgencia(str(o, 'agencia', 100)),
      ciudad: str(o, 'ciudad', 200).trim(),
      motivo: str(o, 'motivo', 500),
      monto: str(o, 'monto', 100),
      mensaje: str(o, 'mensaje', 8000),
      created_at: created,
    },
  };
}

export interface PreDespachoInput {
  id: string;
  nombre: string;
  cedula: string;
  telefono: string;
  agencia: string;
  oficina: string;
  codigo_agencia: string;
  direccion: string;
  pedido: string;
  texto_original: string;
  /** `null` = la app no envió el campo (app antigua): se conserva el guardado. */
  observaciones: string | null;
  convertido: boolean;
  envio_id: string | null;
  eliminado: boolean;
  /** `null` = la app no envió el campo (app antigua): se conserva el guardado. */
  independiente: boolean | null;
  /** `null` en los campos de pago/entrega = la app no los envió (se conserva lo guardado). */
  metodo_entrega: string | null;
  es_baul: boolean | null;
  medio_pago: string | null;
  monto_cancelar: string | null;
  referencia_pago: string | null;
  comprobante_url: string | null;
  origen: string;
  created_at: Date | null;
}

export function parsePreDespacho(o: Obj): Result<PreDespachoInput> {
  const id = safeId(o);
  if (!id.ok) return id;
  let created: Date | null = null;
  if (o.created_at !== undefined && o.created_at !== null && o.created_at !== '') {
    created = new Date(String(o.created_at));
    if (Number.isNaN(created.getTime())) {
      return { ok: false, error: 'created_at no es una fecha válida (ISO 8601)' };
    }
  }
  const envioId = str(o, 'envio_id', 100).trim();
  return {
    ok: true,
    value: {
      id: id.value,
      nombre: str(o, 'nombre', 200).trim(),
      cedula: str(o, 'cedula', 50).trim(),
      telefono: str(o, 'telefono', 50).trim(),
      agencia: normAgencia(str(o, 'agencia', 100)),
      oficina: str(o, 'oficina', 200).trim(),
      codigo_agencia: str(o, 'codigo_agencia', 50).trim(),
      direccion: str(o, 'direccion', 1000).trim(),
      pedido: str(o, 'pedido', 2000).trim(),
      texto_original: str(o, 'texto_original', 8000),
      observaciones: o.observaciones === undefined || o.observaciones === null ? null : String(o.observaciones).slice(0, 2000).trim(),
      convertido: bool(o, 'convertido'),
      envio_id: envioId || null,
      eliminado: bool(o, 'eliminado'),
      independiente: o.independiente === undefined || o.independiente === null ? null : bool(o, 'independiente'),
      metodo_entrega: o.metodo_entrega === undefined || o.metodo_entrega === null ? null : (enumOVacio(o.metodo_entrega, METODOS_ENTREGA) ?? ''),
      es_baul: o.es_baul === undefined || o.es_baul === null ? null : bool(o, 'es_baul'),
      medio_pago: o.medio_pago === undefined || o.medio_pago === null ? null : (enumOVacio(o.medio_pago, MEDIOS_PAGO) ?? ''),
      monto_cancelar: o.monto_cancelar === undefined || o.monto_cancelar === null ? null : str(o, 'monto_cancelar', 50).trim(),
      referencia_pago: o.referencia_pago === undefined || o.referencia_pago === null ? null : str(o, 'referencia_pago', 100).trim(),
      comprobante_url: o.comprobante_url === undefined || o.comprobante_url === null ? null : str(o, 'comprobante_url', 1000).trim(),
      origen: o.origen === 'publico' ? 'publico' : 'interno',
      created_at: created,
    },
  };
}

export interface ConfigInput {
  negocio: string | null;
  plantilla_despacho: string | null;
  plantilla_incidente: string | null;
  plantilla_guia: string | null;
  url_formulario: string | null;
  plantilla_formulario: string | null;
  datos_pago: string | null;
  contactos_copia: Contacto[];
}

export function parseConfig(o: Obj): Result<ConfigInput> {
  const opt = (k: string, max: number): string | null =>
    o[k] === undefined || o[k] === null ? null : String(o[k]).slice(0, max);
  const contactosRaw = o.contactos_copia ?? [];
  if (!Array.isArray(contactosRaw)) {
    return { ok: false, error: 'contactos_copia debe ser una lista' };
  }
  const contactos: Contacto[] = [];
  for (const c of contactosRaw) {
    if (!isObj(c)) return { ok: false, error: 'contactos_copia contiene un elemento inválido' };
    contactos.push({
      rol: str(c, 'rol', 100).trim(),
      nombre: str(c, 'nombre', 200).trim(),
      telefono: str(c, 'telefono', 50).trim(),
    });
  }
  const url = opt('url_formulario', 500);
  if (url !== null && url.trim() !== '' && !/^https?:\/\/\S+$/i.test(url.trim())) {
    return { ok: false, error: 'url_formulario debe ser un enlace http(s) válido' };
  }
  return {
    ok: true,
    value: {
      negocio: opt('negocio', 200),
      plantilla_despacho: opt('plantilla_despacho', 8000),
      plantilla_incidente: opt('plantilla_incidente', 8000),
      plantilla_guia: opt('plantilla_guia', 8000),
      url_formulario: url === null ? null : url.trim(),
      plantilla_formulario: opt('plantilla_formulario', 8000),
      datos_pago: opt('datos_pago', 2000),
      contactos_copia: contactos,
    },
  };
}
