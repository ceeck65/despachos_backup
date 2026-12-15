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
  datos_pago: string | null;
  contactos_copia: Contacto[];
  updated_at: Date;
}
