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
  plantilla_guia      TEXT,
  datos_pago          TEXT,
  contactos_copia     JSONB       NOT NULL DEFAULT '[]'::jsonb,
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Plantilla de la Guía de Envío en blanco (bases creadas antes de esta columna).
ALTER TABLE configuracion ADD COLUMN IF NOT EXISTS plantilla_guia TEXT;
ALTER TABLE configuracion ADD COLUMN IF NOT EXISTS url_formulario TEXT;
ALTER TABLE configuracion ADD COLUMN IF NOT EXISTS plantilla_formulario TEXT;

-- Pre-despachos: formulario que llena el cliente antes de despachar.
CREATE TABLE IF NOT EXISTS predespachos (
  id              TEXT PRIMARY KEY,
  nombre          TEXT        NOT NULL DEFAULT '',
  cedula          TEXT        NOT NULL DEFAULT '',
  telefono        TEXT        NOT NULL DEFAULT '',
  agencia         TEXT        NOT NULL DEFAULT '',
  oficina         TEXT        NOT NULL DEFAULT '',
  codigo_agencia  TEXT        NOT NULL DEFAULT '',
  direccion       TEXT        NOT NULL DEFAULT '',
  pedido          TEXT        NOT NULL DEFAULT '',
  texto_original  TEXT        NOT NULL DEFAULT '',
  convertido      BOOLEAN     NOT NULL DEFAULT FALSE,
  envio_id        TEXT,
  eliminado       BOOLEAN     NOT NULL DEFAULT FALSE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- Usuarios del login (se crean con `npm run create-user`; no hay registro público).
CREATE TABLE IF NOT EXISTS usuarios (
  id            SERIAL PRIMARY KEY,
  username      TEXT        NOT NULL UNIQUE CHECK (username = lower(username)),
  nombre        TEXT        NOT NULL DEFAULT '',
  password_hash TEXT        NOT NULL,
  rol           TEXT        NOT NULL DEFAULT 'operador' CHECK (rol IN ('admin', 'operador')),
  activo        BOOLEAN     NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS predespachos_created_idx ON predespachos (created_at DESC);

-- Duplicados de pre-despachos: NO hay índice UNIQUE sobre (nombre, cedula, agencia).
-- La app compara con una clave normalizada (minúsculas, sin tildes ni puntuación; cédula
-- como prefijo + dígitos; estatus pendiente/convertido) que SQL no replica fielmente, y los
-- registros históricos pueden tener cedula o agencia vacías (`sin_cedula` / `sin_agencia`):
-- un índice único las rechazaría o mezclaría personas distintas. Ante dos ids con la misma
-- clave, la app conserva el más antiguo y marca el otro `eliminado = TRUE` (sync normal);
-- `updated_at` lo fija el servidor en cada upsert de POST /api/predespachos/sync.
-- Observaciones libres del pre-despacho (bases creadas antes de esta columna).
ALTER TABLE predespachos ADD COLUMN IF NOT EXISTS observaciones TEXT NOT NULL DEFAULT '';

-- Pre-despachos creados a propósito como registro aparte (botón «Crear como nuevo» del aviso de
-- duplicado): la app no los fusiona con otro parecido al sincronizar.
ALTER TABLE predespachos ADD COLUMN IF NOT EXISTS independiente BOOLEAN NOT NULL DEFAULT FALSE;

-- Formulario público de clientes (POST /api/public/pre-despachos): entrega, pago, Baúl y origen.
ALTER TABLE predespachos ADD COLUMN IF NOT EXISTS metodo_entrega TEXT NOT NULL DEFAULT '';
ALTER TABLE predespachos ADD COLUMN IF NOT EXISTS es_baul BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE predespachos ADD COLUMN IF NOT EXISTS medio_pago TEXT NOT NULL DEFAULT '';
ALTER TABLE predespachos ADD COLUMN IF NOT EXISTS monto_cancelar TEXT NOT NULL DEFAULT '';
ALTER TABLE predespachos ADD COLUMN IF NOT EXISTS referencia_pago TEXT NOT NULL DEFAULT '';
ALTER TABLE predespachos ADD COLUMN IF NOT EXISTS comprobante_url TEXT NOT NULL DEFAULT '';
ALTER TABLE predespachos ADD COLUMN IF NOT EXISTS origen TEXT NOT NULL DEFAULT 'interno';

-- Límite de envíos del formulario público: huella (hash) de la IP y fecha de cada intento.
-- Vive en la base y no en memoria porque en Vercel cada instancia serverless es efímera.
CREATE TABLE IF NOT EXISTS public_intentos (
  ip_hash    TEXT        NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS public_intentos_idx ON public_intentos (ip_hash, created_at DESC);

-- Bandeja «Pedidos por aprobar»: los pedidos del formulario público entran como `por_aprobar` y
-- solo al aprobarse pasan a Pre-despachos (GET /api/predespachos únicamente entrega `aprobado`).
-- Los registros anteriores y los internos quedan `aprobado`.
ALTER TABLE predespachos ADD COLUMN IF NOT EXISTS estatus_aprobacion TEXT NOT NULL DEFAULT 'aprobado';
ALTER TABLE predespachos ADD COLUMN IF NOT EXISTS aprobado_at TIMESTAMPTZ;
ALTER TABLE predespachos ADD COLUMN IF NOT EXISTS aprobado_por TEXT NOT NULL DEFAULT '';
ALTER TABLE predespachos ADD COLUMN IF NOT EXISTS fusionado_en TEXT NOT NULL DEFAULT '';
ALTER TABLE predespachos ADD COLUMN IF NOT EXISTS rechazado_at TIMESTAMPTZ;
ALTER TABLE predespachos ADD COLUMN IF NOT EXISTS rechazado_por TEXT NOT NULL DEFAULT '';
ALTER TABLE predespachos ADD COLUMN IF NOT EXISTS motivo_rechazo TEXT NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS predespachos_aprobacion_idx ON predespachos (estatus_aprobacion, created_at DESC);
