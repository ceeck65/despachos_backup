# DespachosExpress Backup

Servicio de respaldo centralizado (Node.js + TypeScript + Neon Postgres + Neon Object Storage S3) para la app Flutter **DespachosExpress**.
Guarda envíos, incidentes, fotos y configuración. La app sigue siendo *offline-first*: este servicio es solo un respaldo.

## Endpoints

Todos exigen `Authorization: Bearer <token>` excepto `GET /api/health`, `POST /api/auth/login` y `POST /api/public/pre-despachos`. El token es el **JWT** de una sesión (login) o, por compatibilidad con instalaciones anteriores, el `API_TOKEN` estático.

| Método y ruta | Descripción |
| --- | --- |
| `GET /api/health` | Estado del servicio (sin token). Con `?db=1` comprueba Postgres (`503` si falla). |
| `POST /api/auth/login` | Público. Cuerpo `{ username, password }` → `{ token, expires_in, user: { id, username, nombre, rol } }`. `401` si las credenciales son incorrectas (mismo mensaje para usuario inexistente, contraseña errónea o usuario inactivo); `429` tras 8 intentos fallidos en 15 min. |
| `GET /api/auth/me` · `POST /api/auth/logout` | Con JWT: devuelve el usuario de la sesión / confirma el cierre (el token es sin estado: la app lo descarta). |
| `POST /api/envios/sync` | `multipart/form-data`: `data` (JSON) + `foto` (opcional). También acepta JSON puro. Mismo `id` → upsert. Otro `id` con la misma `(agencia, tracking)` → `409` con el registro existente. |
| `GET /api/envios` | Filtros: `q`, `agencia`, `estado` (`activos`\|`archivados`\|`todos`), `desde`, `hasta`, `orden` (`asc`\|`desc`), `limit` (máx. 200), `offset`. Responde `{ total, limit, offset, items }`. |
| `POST /api/incidentes/sync` | `multipart/form-data`: `data` (JSON) + `fotos` (0 a 10). Con fotos nuevas reemplaza las anteriores. Devuelve `fotos_urls`. |
| `GET /api/incidentes` | Lista paginada (`limit`, `offset`). |
| `POST /api/predespachos/sync` · `GET /api/predespachos` | Pre-despachos (formulario del cliente: nombre, cédula, teléfono, agencia, oficina, código de agencia, dirección y pedido). `POST` hace upsert por `id` (JSON); `GET` filtra por `estado` (`pendientes`\|`convertidos`\|`todos`) y con `incluir_eliminados=1` entrega también los borrados lógicos. |
| `POST /api/public/pre-despachos` | **Público** (formulario `/guia` o `/pedido` de la web). `multipart/form-data`: `data` (JSON: `nombre`, `telefono` y `pedido` obligatorios; `cedula`, `agencia`, `oficina`, `codigo_agencia`, `direccion`, `metodo_entrega`, `medio_pago`, `monto_cancelar`, `referencia_pago`, `es_baul`) + `comprobante` opcional (JPG, PNG, WebP o PDF, máx. 4 MB, validado por su firma). Crea un pre-despacho pendiente con `origen = publico`. Responde `201 { folio, baul, comprobante }`. `Baúl` = `metodo_entrega: "baul"`. Límite por IP (`PUBLIC_RATE_MAX` cada `PUBLIC_RATE_WINDOW_MIN` min → `429`) y por hora; el campo trampa `website` descarta bots sin avisar. El comprobante se sirve solo con sesión por `GET /api/files/comprobantes/<id>.<ext>`. |
| `GET /api/config` · `PUT /api/config` (alias `PUT /api/config/sync`) | Negocio, plantillas, datos de pago y contactos de copia. |
| `GET /api/files/<key>` | Respaldo: sirve una foto con token (lo normal es usar la URL pública). |

**Unicidad:** `(agencia, tracking)` es único *sin distinguir mayúsculas ni espacios* (`UNIQUE (agencia, tracking)` más un índice sobre `lower(agencia)` y el tracking sin espacios). La cédula **no** interviene.

**Fechas:** en `desde`/`hasta`, `YYYY-MM-DD` se interpreta como día completo en **UTC**; para días en hora local envía ISO 8601 con zona horaria (`2026-12-09T00:00:00-04:00`).

### Cuerpo de `data` para un envío

```json
{
  "id": "1733790000000000",
  "negocio": "Bazares Maxi Nuñez (juguetería)",
  "agencia": "MRW",
  "tracking": "130311901001277",
  "destinatario": "Ana Perez",
  "cedula": "V-1234567",
  "telefono": "584121234567",
  "fecha_despacho": "09/12/2026 16:22",
  "fecha_despacho_dt": "2026-12-09T20:22:00.000Z",
  "archivado": false,
  "enviado_cliente": true,
  "enviado_copias": false
}
```

Respuesta `409` (tracking duplicado en la misma agencia):

```json
{ "error": "tracking_duplicado", "message": "...", "existente": { "id": "...", "destinatario": "...", "fecha_despacho": "...", "archivado": false } }
```

## Variables de entorno

Copia `.env.example` a `.env` y completa. Obligatorias: `API_TOKEN`, `DATABASE_URL`.
Para las fotos elige `STORAGE_DRIVER=local` (servidor propio) o `s3` (Vercel).

## Usuarios y login

No hay registro público: los usuarios se crean en Postgres con un script (crea la tabla `usuarios` si falta). Las contraseñas se guardan con `scrypt` + sal; la sesión es un JWT HS256 firmado con `JWT_SECRET`. Un usuario desactivado (`activo = false`) pierde el acceso aunque su token no haya vencido.

```bash
# DATABASE_URL apuntando a Neon (en .env o exportada)
npm run create-user -- ana.perez 'una-clave-larga' "Ana Pérez"            # operador
npm run create-user -- maria 'otra-clave-larga' "María López" --rol=admin  # administrador
```

Repetir el comando con el mismo usuario cambia su contraseña, nombre y rol (y lo reactiva). Para desactivar: `UPDATE usuarios SET activo = FALSE WHERE username = 'ana.perez';`.

Variables: `JWT_SECRET` (obligatoria para el login; 32+ caracteres aleatorios) y `JWT_EXPIRES_IN` (`30d` por defecto; `12h`, `45m` o segundos). Cambiar `JWT_SECRET` cierra todas las sesiones. `API_TOKEN` puede mantenerse mientras haya apps antiguas.

## Despliegue en servidor propio

```bash
npm ci
cp .env.example .env        # edita API_TOKEN, DATABASE_URL, PUBLIC_BASE_URL...
npm run migrate             # crea las tablas (idempotente)
npm run build
npm start                   # escucha en PORT (3000 por defecto)
```

- Usa `STORAGE_DRIVER=local`; las fotos quedan en `LOCAL_STORAGE_DIR` (respalda esa carpeta junto con la base de datos).
- Ponlo detrás de HTTPS (Nginx/Caddy) y fija `PUBLIC_BASE_URL=https://tu-dominio`.
- Con `systemd` o `pm2` (`pm2 start dist/src/server.js --name despachos-backup`) se mantiene en ejecución.

## Despliegue en Vercel (Neon Postgres + bucket público `envios-bazares`)

Las fotos se guardan en el bucket **público** `envios-bazares` como `envios/<agencia>/<tracking>-<timestamp>.jpg` e `incidentes/<id>/<n>-<timestamp>.jpg`. La API guarda y devuelve la **URL pública directa** (`S3_PUBLIC_BASE_URL`, o `<S3_ENDPOINT>/envios-bazares/<key>` si está vacía), así que leer imágenes no pasa por Vercel. `GET /api/files/*` (con token) queda como respaldo.

### 1. Aplicar el esquema en Neon
El backend aplica `schema.sql` solo en la primera consulta (idempotente, con lock); se desactiva con `AUTO_MIGRATE=false`. También puedes hacerlo a mano:
```bash
cd /home/ceeck65/Projects/html/despachos_backup
npm ci
cp .env.example .env     # completa DATABASE_URL, S3_*, API_TOKEN
npm run migrate          # aplica schema.sql (idempotente): envios, incidentes, configuracion + índice único
```
Alternativa sin Node: `psql "$DATABASE_URL" -f schema.sql`.

### 2. Probar Neon y el bucket antes de subir
```bash
npm run check            # Postgres, tablas, índice único, subir/leer/borrar un objeto en envios-bazares
npm run dev              # en otra terminal:
curl 'http://localhost:3000/api/health?db=1'
curl -H "Authorization: Bearer $API_TOKEN" 'http://localhost:3000/api/envios'
```

### 3. Variables en Vercel (Settings → Environment Variables, *Production*)
`API_TOKEN`, `DATABASE_URL`, `STORAGE_DRIVER=s3`, `S3_BUCKET=envios-bazares`, `S3_ENDPOINT`, `S3_REGION=auto`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_FORCE_PATH_STYLE=true`, `CORS_ORIGIN=*` y, opcionalmente, `S3_PUBLIC_BASE_URL` y `PUBLIC_BASE_URL`. En Vercel `STORAGE_DRIVER=local` está prohibido.

### 4. Desplegar
```bash
npm i -g vercel
vercel link
vercel --prod
curl 'https://TU-PROYECTO.vercel.app/api/health?db=1'
```
En la app: URL base `https://TU-PROYECTO.vercel.app` (sin `/api`) y el `API_TOKEN`.

**CORS:** habilitado para `Authorization` y `Content-Type` con `GET, POST, PUT, DELETE, OPTIONS` (necesario para Flutter Web). Restríngelo con `CORS_ORIGIN=https://tu-app.com`.

**Límite:** Vercel acepta ~4,5 MB por petición; multer recibe en memoria (máx. 4 MB por foto, hasta 10) y sube directo al bucket. Si una sincronización de incidente con muchas fotos lo supera, Vercel responde `413`.

## Pruebas

```bash
TEST_DATABASE_URL=postgres://usuario:clave@localhost:5432/despachos_test npm test
```

Usa una base **de pruebas**: las pruebas vacían las tablas.

## Configurar la app

En **Configuración → Respaldo en servidor** escribe la URL base (sin `/api`), el token y activa el respaldo. «Probar conexión» valida URL y token.
