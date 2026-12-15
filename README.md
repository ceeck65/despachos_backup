# DespachosExpress Backup

Servicio de respaldo centralizado (Node.js + TypeScript + Neon Postgres + Neon Object Storage S3) para la app Flutter **DespachosExpress**.
Guarda envíos, incidentes, fotos y configuración. La app sigue siendo *offline-first*: este servicio es solo un respaldo.

## Endpoints

Todos exigen `Authorization: Bearer <API_TOKEN>` excepto `GET /api/health`.

| Método y ruta | Descripción |
| --- | --- |
| `GET /api/health` | Estado del servicio (sin token). |
| `POST /api/envios/sync` | `multipart/form-data`: `data` (JSON) + `foto` (opcional). También acepta JSON puro. Mismo `id` → upsert. Otro `id` con la misma `(agencia, tracking)` → `409` con el registro existente. |
| `GET /api/envios` | Filtros: `q`, `agencia`, `estado` (`activos`\|`archivados`\|`todos`), `desde`, `hasta`, `orden` (`asc`\|`desc`), `limit` (máx. 200), `offset`. Responde `{ total, limit, offset, items }`. |
| `POST /api/incidentes/sync` | `multipart/form-data`: `data` (JSON) + `fotos` (0 a 10). Con fotos nuevas reemplaza las anteriores. Devuelve `fotos_urls`. |
| `GET /api/incidentes` | Lista paginada (`limit`, `offset`). |
| `GET /api/config` · `PUT /api/config` (alias `PUT /api/config/sync`) | Negocio, plantillas, datos de pago y contactos de copia. |
| `GET /api/files/<key>` | Sirve una foto (con token). |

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

## Despliegue en Vercel (Neon Postgres + Neon Object Storage)

En Vercel el disco es efímero: la base va en **Neon Postgres** y las fotos en **Neon Object Storage (S3)**. Con `VERCEL` activo el servidor rechaza `STORAGE_DRIVER=local`.

1. **Base de datos.** En Neon crea el proyecto y copia la cadena de conexión (`...?sslmode=require`; en Vercel conviene la "pooled"). Aplica el esquema una vez desde tu equipo:
   ```bash
   DATABASE_URL='postgres://...?sslmode=require' npm run migrate
   ```
2. **Bucket.** En Neon Object Storage crea un bucket y unas credenciales de acceso. Anota endpoint, bucket, access key y secret.
3. **Importa el repositorio** en Vercel (o `npx vercel`). `vercel.json` reenvía `/api/*` a `api/index.ts`.
4. **Variables** (Settings → Environment Variables, entorno *Production*):

   | Variable | Valor |
   | --- | --- |
   | `API_TOKEN` | token largo aleatorio (`openssl rand -hex 32`) |
   | `DATABASE_URL` | cadena de Neon con `sslmode=require` |
   | `STORAGE_DRIVER` | `s3` |
   | `S3_ENDPOINT` | endpoint de Neon Object Storage |
   | `S3_REGION` | `auto` |
   | `S3_BUCKET` | nombre del bucket |
   | `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` | credenciales del bucket |
   | `S3_FORCE_PATH_STYLE` | `true` |
   | `PUBLIC_BASE_URL` | `https://tu-proyecto.vercel.app` (opcional en Vercel) |
   | `S3_PUBLIC_BASE_URL` | opcional; si lo omites, las fotos se sirven por `/api/files/*` con token |

5. **Despliega** y prueba:
   ```bash
   curl https://tu-proyecto.vercel.app/api/health
   curl -H "Authorization: Bearer $API_TOKEN" https://tu-proyecto.vercel.app/api/envios
   ```

**Límite de cuerpo:** Vercel acepta ~4,5 MB por petición. Las fotos se reciben en memoria (máx. 4 MB cada una, hasta 10) y se suben directo al bucket; la app las comprime (1600 px). Si una sincronización de incidente con muchas fotos supera el límite, Vercel responde `413`: envía menos fotos por petición o usa servidor propio.

**Fotos:** `GET /api/files/<key>` valida el token y entrega el archivo en streaming desde el bucket, sin tocar disco.

## Pruebas

```bash
TEST_DATABASE_URL=postgres://usuario:clave@localhost:5432/despachos_test npm test
```

Usa una base **de pruebas**: las pruebas vacían las tablas.

## Configurar la app

En **Configuración → Respaldo en servidor** escribe la URL base (sin `/api`), el token y activa el respaldo. «Probar conexión» valida URL y token.
