import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';

// Requiere un PostgreSQL de pruebas: TEST_DATABASE_URL=postgres://...
const dbUrl = process.env.TEST_DATABASE_URL;
const TOKEN = 'token-de-prueba';
const storageDir = mkdtempSync(join(tmpdir(), 'despachos-test-'));

process.env.API_TOKEN = TOKEN;
process.env.JWT_SECRET = 'secreto-de-pruebas-con-mas-de-32-caracteres';
process.env.JWT_EXPIRES_IN = '30d';
process.env.DATABASE_URL = dbUrl || '';
process.env.STORAGE_DRIVER = 'local';
process.env.LOCAL_STORAGE_DIR = storageDir;
process.env.PUBLIC_BASE_URL = 'http://test.local';

// JPEG mínimo válido (1x1).
const JPEG = Buffer.from(
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=',
  'base64',
);

describe('API de respaldo', { skip: !dbUrl }, () => {
  let base = '';
  let close: () => Promise<void>;

  const headers = { Authorization: `Bearer ${TOKEN}` };
  const envio = (over: Record<string, unknown> = {}) => ({
    id: 'e1',
    negocio: 'Bazares Maxi Nuñez (juguetería)',
    agencia: 'MRW',
    tracking: '130311901001277',
    destinatario: 'Ana Perez',
    cedula: 'V-1234567',
    telefono: '584121111111',
    fecha_despacho: '09/12/2026 16:22',
    fecha_despacho_dt: '2026-12-09T20:22:00.000Z',
    archivado: false,
    enviado_cliente: true,
    enviado_copias: false,
    ...over,
  });
  const syncEnvio = (data: unknown, foto = false) => {
    const fd = new FormData();
    fd.set('data', JSON.stringify(data));
    if (foto) fd.set('foto', new Blob([JPEG], { type: 'image/jpeg' }), 'g.jpg');
    return fetch(`${base}/api/envios/sync`, { method: 'POST', headers, body: fd });
  };

  before(async () => {
    const { getPool, closePool } = await import('../src/db');
    await getPool().query(readFileSync(join(__dirname, '..', 'schema.sql'), 'utf8'));
    await getPool().query('TRUNCATE envios, incidentes, configuracion, predespachos, usuarios RESTART IDENTITY');
    const { createApp } = await import('../src/app');
    const server = createApp().listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    close = async () => {
      await new Promise((r) => server.close(r));
      await closePool();
    };
  });

  after(async () => {
    await close?.();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('health no exige token; el resto sí', async () => {
    assert.equal((await fetch(`${base}/api/health`)).status, 200);
    assert.equal((await fetch(`${base}/api/envios`)).status, 401);
    assert.equal((await fetch(`${base}/api/envios`, { headers: { Authorization: 'Bearer malo' } })).status, 401);
    assert.equal((await fetch(`${base}/api/envios`, { headers })).status, 200);
  });

  it('sync de envío con foto y descarga controlada', async () => {
    const r = await syncEnvio(envio(), true);
    assert.equal(r.status, 200);
    const j = (await r.json()) as { envio: { foto_url: string; tracking: string } };
    assert.match(j.envio.foto_url, /^http:\/\/test\.local\/api\/files\/envios\/e1\/\d+\.jpg$/);
    const f = await fetch(j.envio.foto_url.replace('http://test.local', base), { headers });
    assert.equal(f.status, 200);
    assert.equal(f.headers.get('content-type'), 'image/jpeg');
    assert.deepEqual(Buffer.from(await f.arrayBuffer()), JPEG);
    // sin token no se sirve la foto
    assert.equal((await fetch(j.envio.foto_url.replace('http://test.local', base))).status, 401);
  });

  it('mismo id: upsert y conserva la foto si no se reenvía', async () => {
    const r = await syncEnvio(envio({ destinatario: 'Ana Perez Gomez', archivado: true }));
    assert.equal(r.status, 200);
    const j = (await r.json()) as { envio: { destinatario: string; archivado: boolean; foto_url: string } };
    assert.equal(j.envio.destinatario, 'Ana Perez Gomez');
    assert.equal(j.envio.archivado, true);
    assert.ok(j.envio.foto_url);
  });

  it('otro id con misma agencia+tracking (sin importar mayúsculas/espacios): 409 con el existente', async () => {
    const r = await syncEnvio(envio({ id: 'e2', agencia: ' mrw ', tracking: '1303 1190 1001277', cedula: 'V-9999999' }));
    assert.equal(r.status, 409);
    const j = (await r.json()) as { error: string; existente: { id: string; destinatario: string } };
    assert.equal(j.error, 'tracking_duplicado');
    assert.equal(j.existente.id, 'e1');
    assert.equal(j.existente.destinatario, 'Ana Perez Gomez');
  });

  it('misma cédula con otro tracking, o mismo tracking en otra agencia: permitido', async () => {
    assert.equal((await syncEnvio(envio({ id: 'e3', tracking: '130311901009999' }))).status, 200);
    assert.equal((await syncEnvio(envio({ id: 'e4', agencia: 'ZOOM' }))).status, 200);
  });

  it('valida campos obligatorios', async () => {
    assert.equal((await syncEnvio(envio({ tracking: '  ' }))).status, 400);
    assert.equal((await syncEnvio(envio({ agencia: '' }))).status, 400);
    assert.equal((await syncEnvio(envio({ fecha_despacho_dt: 'no-es-fecha' }))).status, 400);
    const r = await fetch(`${base}/api/envios/sync`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: '{malo',
    });
    assert.equal(r.status, 400);
  });

  it('listado: búsqueda, agencia, estado, fechas, orden y paginación', async () => {
    await syncEnvio(envio({ id: 'e5', agencia: 'LAE', tracking: '80001010000471', destinatario: 'Luis Gomez', cedula: 'V-7654321', telefono: '584249133387', fecha_despacho_dt: '2026-12-01T10:00:00.000Z', archivado: true }));
    const get = async (qs: string) =>
      (await (await fetch(`${base}/api/envios?${qs}`, { headers })).json()) as { total: number; items: { id: string }[] };

    assert.equal((await get('')).total, 4); // e2 fue rechazado por duplicado
    assert.deepEqual((await get('q=gomez')).items.map((i) => i.id).sort(), ['e1', 'e5']);
    assert.deepEqual((await get('q=80001010')).items.map((i) => i.id), ['e5']);
    assert.deepEqual((await get('q=584249133387')).items.map((i) => i.id), ['e5']);
    assert.deepEqual((await get('agencia=lae')).items.map((i) => i.id), ['e5']);
    assert.deepEqual((await get('estado=archivados')).items.map((i) => i.id).sort(), ['e1', 'e5']);
    assert.equal((await get('estado=activos')).total, 2);
    assert.deepEqual((await get('desde=2026-12-09&hasta=2026-12-09')).items.map((i) => i.id).sort(), ['e1', 'e3', 'e4']);
    assert.deepEqual((await get('hasta=2026-12-01')).items.map((i) => i.id), ['e5']);
    const asc = await get('orden=asc&limit=2&offset=0');
    assert.equal(asc.items[0]?.id, 'e5');
    assert.equal(asc.items.length, 2);
    assert.equal(asc.total, 4);
    assert.equal((await get('limit=2&offset=3')).items.length, 1);
    assert.equal((await fetch(`${base}/api/envios?estado=raro`, { headers })).status, 400);
    // % y _ se buscan literalmente
    assert.equal((await get('q=%25')).total, 0);
  });

  it('incidentes: varias fotos, upsert que conserva fotos y reemplazo', async () => {
    const data = { id: 'i1', negocio: 'Mi negocio', cliente: 'Luis Gomez', cedula: 'V-1', telefono: '584121234567', agencia: 'MRW', ciudad: 'Cúa', motivo: 'Oficina bloqueada', monto: '10 USD', mensaje: 'Hola' };
    const fd = new FormData();
    fd.set('data', JSON.stringify(data));
    fd.append('fotos', new Blob([JPEG], { type: 'image/jpeg' }), 'a.jpg');
    fd.append('fotos', new Blob([JPEG], { type: 'image/jpeg' }), 'b.jpg');
    const r = await fetch(`${base}/api/incidentes/sync`, { method: 'POST', headers, body: fd });
    assert.equal(r.status, 200);
    const j = (await r.json()) as { fotos_urls: string[] };
    assert.equal(j.fotos_urls.length, 2);

    const fd2 = new FormData();
    fd2.set('data', JSON.stringify({ ...data, monto: '12 USD' }));
    const r2 = await fetch(`${base}/api/incidentes/sync`, { method: 'POST', headers, body: fd2 });
    const j2 = (await r2.json()) as { incidente: { monto: string }; fotos_urls: string[] };
    assert.equal(j2.incidente.monto, '12 USD');
    assert.deepEqual(j2.fotos_urls, j.fotos_urls);

    const fd3 = new FormData();
    fd3.set('data', JSON.stringify(data));
    fd3.append('fotos', new Blob([JPEG], { type: 'image/jpeg' }), 'c.jpg');
    const j3 = (await (await fetch(`${base}/api/incidentes/sync`, { method: 'POST', headers, body: fd3 })).json()) as { fotos_urls: string[] };
    assert.equal(j3.fotos_urls.length, 1);
    // la foto reemplazada ya no existe
    const vieja = j.fotos_urls[0]!.replace('http://test.local', base);
    assert.equal((await fetch(vieja, { headers })).status, 404);

    const lista = (await (await fetch(`${base}/api/incidentes`, { headers })).json()) as { total: number };
    assert.equal(lista.total, 1);

    const noImg = new FormData();
    noImg.set('data', JSON.stringify(data));
    noImg.append('fotos', new Blob(['x'], { type: 'text/plain' }), 'x.txt');
    assert.equal((await fetch(`${base}/api/incidentes/sync`, { method: 'POST', headers, body: noImg })).status, 400);
  });

  it('pre-despachos: upsert, listado, conversión y borrado lógico', async () => {
    const h = { ...headers, 'Content-Type': 'application/json' };
    const base0 = { id: 'p1', nombre: 'Maira Guillen', cedula: 'V-29522066', telefono: '584147024305', agencia: 'MRW', oficina: 'SOCOPO', codigo_agencia: '0601000', direccion: 'Calle 1', pedido: '1 monopatin' };
    const put = await fetch(`${base}/api/predespachos/sync`, { method: 'POST', headers: h, body: JSON.stringify(base0) });
    assert.equal(put.status, 200);
    let lista = (await (await fetch(`${base}/api/predespachos?estado=pendientes`, { headers })).json()) as { total: number; items: { codigo_agencia: string }[] };
    assert.equal(lista.total, 1);
    assert.equal(lista.items[0]?.codigo_agencia, '0601000');
    await fetch(`${base}/api/predespachos/sync`, { method: 'POST', headers: h, body: JSON.stringify({ ...base0, convertido: true, envio_id: 'e1' }) });
    lista = (await (await fetch(`${base}/api/predespachos?estado=pendientes`, { headers })).json()) as typeof lista;
    assert.equal(lista.total, 0);
    await fetch(`${base}/api/predespachos/sync`, { method: 'POST', headers: h, body: JSON.stringify({ ...base0, eliminado: true }) });
    lista = (await (await fetch(`${base}/api/predespachos`, { headers })).json()) as typeof lista;
    assert.equal(lista.total, 0);
    lista = (await (await fetch(`${base}/api/predespachos?incluir_eliminados=1`, { headers })).json()) as typeof lista;
    assert.equal(lista.total, 1);
    const mala = await fetch(`${base}/api/predespachos/sync`, { method: 'POST', headers: h, body: JSON.stringify({ nombre: 'sin id' }) });
    assert.equal(mala.status, 400);
  });

  it('pre-despachos: observaciones se guardan, se editan y una app antigua no las pisa', async () => {
    const h = { ...headers, 'Content-Type': 'application/json' };
    const sync = (b: object) => fetch(`${base}/api/predespachos/sync`, { method: 'POST', headers: h, body: JSON.stringify(b) });
    const leer = async () => {
      const r = (await (await fetch(`${base}/api/predespachos?estado=pendientes`, { headers })).json()) as { items: { id: string; observaciones: string }[] };
      return r.items.find((i) => i.id === 'obs1');
    };
    const base0 = { id: 'obs1', nombre: 'Ana', pedido: '1 patín' };
    assert.equal((await sync(base0)).status, 200);
    assert.equal((await leer())?.observaciones, '');
    await sync({ ...base0, observaciones: '  Falta comprar "Patines"\nNo hay tallas ' });
    assert.equal((await leer())?.observaciones, 'Falta comprar "Patines"\nNo hay tallas');
    // App antigua: no envía el campo → se conserva.
    await sync({ ...base0, nombre: 'Ana María' });
    const tras = await leer();
    assert.equal(tras?.observaciones, 'Falta comprar "Patines"\nNo hay tallas');
    // Enviar vacío sí las borra.
    await sync({ ...base0, observaciones: '' });
    assert.equal((await leer())?.observaciones, '');
  });

  it('pre-despachos: independiente se guarda y una app antigua no lo pisa', async () => {
    const h = { ...headers, 'Content-Type': 'application/json' };
    const sync = (b: object) => fetch(`${base}/api/predespachos/sync`, { method: 'POST', headers: h, body: JSON.stringify(b) });
    const leer = async () => {
      const r = (await (await fetch(`${base}/api/predespachos?estado=pendientes`, { headers })).json()) as { items: { id: string; independiente: boolean }[] };
      return r.items.find((i) => i.id === 'ind1');
    };
    const base0 = { id: 'ind1', nombre: 'Ana', pedido: '1 patín' };
    assert.equal((await sync(base0)).status, 200);
    assert.equal((await leer())?.independiente, false);
    await sync({ ...base0, independiente: true });
    assert.equal((await leer())?.independiente, true);
    // App antigua: no envía el campo → se conserva.
    await sync({ ...base0, nombre: 'Ana María' });
    assert.equal((await leer())?.independiente, true);
    await sync({ ...base0, independiente: false });
    assert.equal((await leer())?.independiente, false);
  });

  it('login: JWT, /me, rutas protegidas, token manipulado, inactivo y API_TOKEN estático', async () => {
    const { guardarUsuario } = await import('../src/usuarios');
    const { getPool } = await import('../src/db');
    const { firmarJwt } = await import('../src/jwt');
    await guardarUsuario('  Ana.Perez ', 'clave-segura-1', 'Ana Pérez', 'admin');
    const j = { 'Content-Type': 'application/json' };
    const login = (username: unknown, password: unknown) =>
      fetch(`${base}/api/auth/login`, { method: 'POST', headers: j, body: JSON.stringify({ username, password }) });

    // Login correcto (el usuario no distingue mayúsculas).
    const ok = await login('ANA.perez', 'clave-segura-1');
    assert.equal(ok.status, 200);
    const sesion = (await ok.json()) as { token: string; expires_in: number; user: { id: number; username: string; nombre: string; rol: string; password_hash?: string } };
    assert.equal(sesion.user.username, 'ana.perez');
    assert.equal(sesion.user.rol, 'admin');
    assert.equal(sesion.user.password_hash, undefined);
    assert.equal(sesion.expires_in, 30 * 86400);
    assert.equal(sesion.token.split('.').length, 3);

    // Credenciales malas: mismo mensaje para usuario inexistente y contraseña errónea.
    const m1 = await login('ana.perez', 'otra-clave');
    const m2 = await login('no.existe', 'clave-segura-1');
    assert.equal(m1.status, 401);
    assert.equal(m2.status, 401);
    assert.deepEqual(await m1.json(), await m2.json());
    assert.equal((await login('', '')).status, 400);
    assert.equal((await login(123, 'x')).status, 400);

    // /me y rutas protegidas con el JWT.
    const bearer = { Authorization: `Bearer ${sesion.token}` };
    const me = await fetch(`${base}/api/auth/me`, { headers: bearer });
    assert.equal(me.status, 200);
    assert.equal(((await me.json()) as { user: { nombre: string } }).user.nombre, 'Ana Pérez');
    assert.equal((await fetch(`${base}/api/predespachos`, { headers: bearer })).status, 200);
    assert.equal((await fetch(`${base}/api/auth/logout`, { method: 'POST', headers: bearer })).status, 200);
    assert.equal((await fetch(`${base}/api/auth/me`)).status, 401);
    assert.equal((await fetch(`${base}/api/predespachos`)).status, 401);

    // Token manipulado, firmado con otro secreto, expirado o con alg=none.
    const [h, c, s] = sesion.token.split('.') as [string, string, string];
    const alterado = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(c, 'base64url').toString()), rol: 'admin', sub: '999' })).toString('base64url');
    const sinFirma = `${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${c}.`;
    const ajeno = firmarJwt({ sub: String(sesion.user.id), username: 'ana.perez', rol: 'admin' }, 'otro-secreto-distinto-de-32-caracteres!!', 3600);
    const vencido = firmarJwt({ sub: String(sesion.user.id), username: 'ana.perez', rol: 'admin' }, process.env.JWT_SECRET!, 60, 1_000_000);
    for (const t of [`${h}.${alterado}.${s}`, sinFirma, ajeno, vencido, 'a.b.c']) {
      assert.equal((await fetch(`${base}/api/auth/me`, { headers: { Authorization: `Bearer ${t}` } })).status, 401, t);
    }

    // Usuario desactivado: pierde el acceso aunque el token no haya vencido; y no puede iniciar sesión.
    await getPool().query("UPDATE usuarios SET activo = FALSE WHERE username = 'ana.perez'");
    assert.equal((await fetch(`${base}/api/auth/me`, { headers: bearer })).status, 401);
    assert.equal((await login('ana.perez', 'clave-segura-1')).status, 401);
    await guardarUsuario('ana.perez', 'clave-nueva-123', 'Ana Pérez', 'operador'); // reactiva y cambia la contraseña
    assert.equal((await login('ana.perez', 'clave-segura-1')).status, 401);
    const de = (await (await login('ana.perez', 'clave-nueva-123')).json()) as { user: { rol: string } };
    assert.equal(de.user.rol, 'operador');

    // El API_TOKEN estático sigue funcionando (compatibilidad) pero no tiene usuario.
    assert.equal((await fetch(`${base}/api/predespachos`, { headers })).status, 200);
    assert.equal((await fetch(`${base}/api/auth/me`, { headers })).status, 401);
  });

  it('login: bloquea tras demasiados intentos fallidos', async () => {
    const { guardarUsuario } = await import('../src/usuarios');
    await guardarUsuario('luis', 'clave-segura-1', 'Luis');
    const intento = (password: string) =>
      fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'luis', password }) });
    for (let i = 0; i < 8; i++) assert.equal((await intento('mala')).status, 401);
    const bloqueo = await intento('clave-segura-1'); // aun con la contraseña buena
    assert.equal(bloqueo.status, 429);
    assert.ok(Number(bloqueo.headers.get('retry-after')) > 0);
  });

  it('configuración: GET vacío, PUT y GET', async () => {
    const vacio = (await (await fetch(`${base}/api/config`, { headers })).json()) as { negocio: string | null; contactos_copia: unknown[] };
    assert.equal(vacio.negocio, null);
    assert.deepEqual(vacio.contactos_copia, []);
    const body = { negocio: 'Mi Tienda', plantilla_despacho: 'Hola {destinatario}', plantilla_incidente: 'Inc {cliente}', plantilla_guia: 'Guía de Envío✅\nNombre: ', datos_pago: 'Banco X', contactos_copia: [{ rol: 'Jefe', nombre: 'Pedro', telefono: '584121111111' }] };
    const put = await fetch(`${base}/api/config/sync`, { method: 'PUT', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal(put.status, 200);
    const got = (await (await fetch(`${base}/api/config`, { headers })).json()) as typeof body;
    assert.equal(got.negocio, 'Mi Tienda');
    assert.equal(got.datos_pago, 'Banco X');
    assert.equal(got.plantilla_guia, 'Guía de Envío✅\nNombre: ');
    assert.deepEqual(got.contactos_copia, body.contactos_copia);
    const mala = await fetch(`${base}/api/config/sync`, { method: 'PUT', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ contactos_copia: 'no' }) });
    assert.equal(mala.status, 400);
  });

  it('files: rechaza claves con ..', async () => {
    assert.equal((await fetch(`${base}/api/files/envios/..%2F..%2Fetc/passwd`, { headers })).status, 400);
    assert.equal((await fetch(`${base}/api/files/otra/cosa.jpg`, { headers })).status, 400);
  });
});
