-- Esquema de DespachosExpress Backup (idempotente: se puede ejecutar varias veces).

CREATE TABLE IF NOT EXISTS envios (
  id                 TEXT PRIMARY KEY,
  negocio            TEXT        NOT NULL DEFAULT '',
  agencia            TEXT        NOT NULL,
  tracking           TEXT        NOT NULL,
  destinatario       TEXT        NOT NULL DEFAULT '',
  cedula             TEXT        NOT NULL DEFAULT '',
  telefono           TEXT        NOT NULL DEFAULT '',
  fecha_despacho     TEXT        NOT NULL DEFAULT '',
  fecha_despacho_dt  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  archivado          BOOLEAN     NOT NULL DEFAULT FALSE,
  enviado_cliente    BOOLEAN     NOT NULL DEFAULT FALSE,
  enviado_copias     BOOLEAN     NOT NULL DEFAULT FALSE,
  foto_url           TEXT,
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT envios_agencia_tracking_key UNIQUE (agencia, tracking)
);

-- Unicidad insensible a mayúsculas y espacios (la cédula NO interviene).
CREATE UNIQUE INDEX IF NOT EXISTS envios_agencia_tracking_norm_idx
  ON envios (lower(agencia), lower(regexp_replace(tracking, '\s', '', 'g')));

CREATE INDEX IF NOT EXISTS envios_fecha_idx ON envios (fecha_despacho_dt DESC);
CREATE INDEX IF NOT EXISTS envios_archivado_idx ON envios (archivado);

CREATE TABLE IF NOT EXISTS incidentes (
  id          TEXT PRIMARY KEY,
  negocio     TEXT        NOT NULL DEFAULT '',
  cliente     TEXT        NOT NULL DEFAULT '',
  cedula      TEXT        NOT NULL DEFAULT '',
  telefono    TEXT        NOT NULL DEFAULT '',
  agencia     TEXT        NOT NULL DEFAULT '',
  ciudad      TEXT        NOT NULL DEFAULT '',
  motivo      TEXT        NOT NULL DEFAULT '',
  monto       TEXT        NOT NULL DEFAULT '',
  mensaje     TEXT        NOT NULL DEFAULT '',
  fotos_urls  JSONB       NOT NULL DEFAULT '[]'::jsonb,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS incidentes_created_idx ON incidentes (created_at DESC);

CREATE TABLE IF NOT EXISTS configuracion (
  clave               TEXT PRIMARY KEY,
  negocio             TEXT,
  plantilla_despacho  TEXT,
  plantilla_incidente TEXT,
  datos_pago          TEXT,
  contactos_copia     JSONB       NOT NULL DEFAULT '[]'::jsonb,
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
