export interface Contacto {
  rol: string;
  nombre: string;
  telefono: string;
}

export interface EnvioRow {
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
  foto_url: string | null;
  updated_at: Date;
}

export interface IncidenteRow {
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
  fotos_urls: string[];
  created_at: Date;
}

export interface ConfigRow {
  clave: string;
  negocio: string | null;
  plantilla_despacho: string | null;
  plantilla_incidente: string | null;
  plantilla_guia: string | null;
  url_formulario: string | null;
  plantilla_formulario: string | null;
  datos_pago: string | null;
  contactos_copia: Contacto[];
  updated_at: Date;
}

export interface PreDespachoRow {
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
  observaciones: string;
  convertido: boolean;
  envio_id: string | null;
  eliminado: boolean;
  independiente: boolean;
  metodo_entrega: string;
  es_baul: boolean;
  medio_pago: string;
  monto_cancelar: string;
  referencia_pago: string;
  comprobante_url: string;
  origen: string;
  estatus_aprobacion: string;
  aprobado_at: Date | null;
  aprobado_por: string;
  fusionado_en: string;
  rechazado_at: Date | null;
  rechazado_por: string;
  motivo_rechazo: string;
  created_at: Date;
  updated_at: Date;
}
