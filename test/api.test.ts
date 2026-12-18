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
    await getPool().query('TRUNCATE envios, incidentes, configuracion, predespachos, usuarios, public_intentos RESTART IDENTITY');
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

  /** Campos obligatorios del formulario público (además de nombre, teléfono y pedido). */
  const COMPLETO = {
    cedula: 'V-29522066',
    metodo_entrega: 'envio_agencia',
    agencia: 'MRW',
    direccion: 'Calle 1, Zulia',
    medio_pago: 'pago_movil',
  };
  const pedidoPublico = async (over: Record<string, unknown> = {}, ip = '203.0.113.50') => {
    const r = await fetch(`${base}/api/public/pre-despachos`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip },
      body: JSON.stringify({ ...COMPLETO, nombre: 'Maira Guillén', telefono: '0412-565-6980', pedido: '1 carpa rosada', ...over }),
    });
    assert.equal(r.status, 201);
    return r.json() as Promise<{ folio: string }>;
  };
  const jh = { ...headers, 'Content-Type': 'application/json' };
  const pend = async (qs = '') =>
    (await (await fetch(`${base}/api/pedidos-pendientes${qs}`, { headers })).json()) as {
      total: number;
      items: Record<string, unknown>[];
    };
  const aprobados = async (qs = '?estado=todos&limit=200') =>
    (await (await fetch(`${base}/api/predespachos${qs}`, { headers })).json()) as {
      total: number;
      items: Record<string, unknown>[];
    };

  it('formulario público: entra como por_aprobar (con Baúl y comprobante) y no es pre-despacho aún', async () => {
    const { getPool } = await import('../src/db');
    await getPool().query('TRUNCATE public_intentos');
    await getPool().query("DELETE FROM predespachos WHERE origen = 'publico'");
    const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\n');
    const fd = new FormData();
    fd.set(
      'data',
      JSON.stringify({
        nombre: 'Maira Guillén',
        cedula: 'V-29522066',
        telefono: '0412-565-6980',
        agencia: 'MRW',
        direccion: 'Calle 1, Zulia',
        pedido: '1 carpa rosada',
        metodo_entrega: 'baul',
        medio_pago: 'pago_movil',
        monto_cancelar: '25',
        referencia_pago: '0012345',
      }),
    );
    fd.set('comprobante', new Blob([PDF], { type: 'application/pdf' }), 'pago.pdf');
    const r = await fetch(`${base}/api/public/pre-despachos`, { method: 'POST', body: fd });
    assert.equal(r.status, 201);
    const out = (await r.json()) as { ok: boolean; folio: string; baul: boolean; comprobante: boolean };
    assert.match(out.folio, /^WEB-\d{6}$/);
    assert.equal(out.baul, true);
    assert.equal(out.comprobante, true);

    // No aparece en Pre-despachos (lo que sincronizan las apps)…
    assert.equal((await aprobados()).items.some((i) => i.nombre === 'Maira Guillén'), false);
    assert.equal((await aprobados('?incluir_eliminados=1&limit=200')).items.some((i) => i.origen === 'publico'), false);

    // …sino en la bandeja, con todos los campos crudos.
    const bandeja = await pend();
    const it0 = bandeja.items.find((i) => i.nombre === 'Maira Guillén');
    assert.ok(it0);
    assert.equal(it0.estatus_aprobacion, 'por_aprobar');
    assert.equal(it0.telefono, '584125656980');
    assert.equal(it0.origen, 'publico');
    assert.equal(it0.es_baul, true);
    assert.equal(it0.metodo_entrega, 'baul');
    assert.equal(it0.medio_pago, 'pago_movil');
    assert.equal(it0.monto_cancelar, '25');
    assert.equal(it0.independiente, false);
    assert.equal(it0.convertido, false);
    const url = String(it0.comprobante_url);
    assert.match(url, /\/api\/files\/comprobantes\/\d+\.pdf$/);

    // El comprobante solo se ve con sesión.
    const ruta = url.slice(url.indexOf('/api/files/'));
    assert.equal((await fetch(`${base}${ruta}`)).status, 401);
    const f = await fetch(`${base}${ruta}`, { headers });
    assert.equal(f.status, 200);
    assert.equal(f.headers.get('content-type'), 'application/pdf');

    // Una app no puede colarse por el sync para tocarlo.
    const sync = await fetch(`${base}/api/predespachos/sync`, {
      method: 'POST',
      headers: jh,
      body: JSON.stringify({ id: it0.id, nombre: 'Otro', es_baul: false }),
    });
    assert.equal(sync.status, 409);
    assert.equal((await pend()).items.find((i) => i.id === it0.id)?.nombre, 'Maira Guillén');
  });

  it('formulario público: devuelve el nombre del negocio sin sesión', async () => {
    const { getPool } = await import('../src/db');
    await getPool().query("DELETE FROM configuracion WHERE clave = 'default'");
    const vacio = await fetch(`${base}/api/public/negocio`);
    assert.equal(vacio.status, 200);
    assert.deepEqual(await vacio.json(), { negocio: '' });
    await fetch(`${base}/api/config`, {
      method: 'PUT',
      headers: jh,
      body: JSON.stringify({ negocio: '  Bazar Maxi Núñez  ' }),
    });
    const r = await fetch(`${base}/api/public/negocio`);
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { negocio: 'Bazar Maxi Núñez' });
    // No expone el resto de la configuración.
    assert.deepEqual(Object.keys((await (await fetch(`${base}/api/public/negocio`)).json()) as object), ['negocio']);
    await getPool().query("DELETE FROM configuracion WHERE clave = 'default'");
  });

  it('bandeja: exige sesión y filtra por texto, método, baúl y fechas', async () => {
    const { getPool } = await import('../src/db');
    await getPool().query('TRUNCATE public_intentos');
    await getPool().query("DELETE FROM predespachos WHERE origen = 'publico'");
    const f1 = await pedidoPublico({ nombre: 'Ana Baul', pedido: '2 sillas', metodo_entrega: 'baul' }, '203.0.113.1');
    const f2 = await pedidoPublico({ nombre: 'Luis Delivery', pedido: '1 mesa', metodo_entrega: 'delivery' }, '203.0.113.2');
    await pedidoPublico({ nombre: 'Rosa Sin', pedido: '3 carros' }, '203.0.113.3');
    // El folio que recibe el cliente sirve para buscar el pedido (completo, en minúsculas o solo los dígitos).
    assert.deepEqual((await pend(`?q=${f1.folio}`)).items.map((i) => i.nombre), ['Ana Baul']);
    assert.deepEqual((await pend(`?q=${f2.folio.toLowerCase()}`)).items.map((i) => i.nombre), ['Luis Delivery']);
    assert.deepEqual((await pend(`?q=${f2.folio.slice(4)}`)).items.map((i) => i.nombre), ['Luis Delivery']);
    assert.equal((await pend('?q=WEB-000000')).total, 0);

    assert.equal((await fetch(`${base}/api/pedidos-pendientes`)).status, 401);
    assert.equal((await pend()).total, 3);
    assert.deepEqual((await pend('?q=sillas')).items.map((i) => i.nombre), ['Ana Baul']);
    assert.deepEqual((await pend('?q=565-6980')).total, 0); // se busca por el teléfono guardado
    assert.equal((await pend('?q=584125656980')).total, 3);
    assert.deepEqual((await pend('?metodo_entrega=delivery')).items.map((i) => i.nombre), ['Luis Delivery']);
    assert.deepEqual((await pend('?baul=1')).items.map((i) => i.nombre), ['Ana Baul']);
    assert.equal((await pend('?baul=0')).total, 2);
    assert.equal((await pend('?desde=2999-01-01')).total, 0);
    assert.equal((await pend('?hasta=2000-01-01')).total, 0);
    assert.equal((await pend('?desde=2000-01-01')).total, 3);
    assert.equal((await pend('?orden=asc')).items[0]?.nombre, 'Ana Baul');
    assert.equal((await fetch(`${base}/api/pedidos-pendientes?metodo_entrega=dron`, { headers })).status, 400);
    assert.equal((await fetch(`${base}/api/pedidos-pendientes?estado=raro`, { headers })).status, 400);
    assert.equal((await fetch(`${base}/api/pedidos-pendientes?baul=2`, { headers })).status, 400);
  });

  it('bandeja: editar corrige datos y mantiene coherente el Baúl', async () => {
    const { getPool } = await import('../src/db');
    await getPool().query('TRUNCATE public_intentos');
    await getPool().query("DELETE FROM predespachos WHERE origen = 'publico'");
    await pedidoPublico({ metodo_entrega: 'baul' });
    const id = String((await pend()).items[0]?.id);
    const patch = (b: object) =>
      fetch(`${base}/api/pedidos-pendientes/${id}`, { method: 'PATCH', headers: jh, body: JSON.stringify(b) });

    const ok = await patch({ pedido: '2 carpas', telefono: '+57 300 123 4567', agencia: ' ZOOM ', direccion: 'Av. 5' });
    assert.equal(ok.status, 200);
    const p = ((await ok.json()) as { pedido: Record<string, unknown> }).pedido;
    assert.equal(p.pedido, '2 carpas');
    assert.equal(p.telefono, '573001234567');
    assert.equal(p.agencia, 'ZOOM');
    assert.equal(p.es_baul, true);

    // Quitar el Baúl libera también el método.
    const sinBaul = ((await (await patch({ es_baul: false })).json()) as { pedido: Record<string, unknown> }).pedido;
    assert.equal(sinBaul.es_baul, false);
    assert.equal(sinBaul.metodo_entrega, '');
    // Elegir el método Baúl lo marca.
    const conBaul = ((await (await patch({ metodo_entrega: 'baul' })).json()) as { pedido: Record<string, unknown> }).pedido;
    assert.equal(conBaul.es_baul, true);

    assert.equal((await patch({ pedido: '  ' })).status, 400);
    assert.equal((await patch({ nombre: 'A' })).status, 400);
    assert.equal((await patch({ telefono: '12' })).status, 400);
    assert.equal((await patch({ medio_pago: 'trueque' })).status, 400);
    assert.equal(
      (await fetch(`${base}/api/pedidos-pendientes/no-existe`, { method: 'PATCH', headers: jh, body: '{}' })).status,
      404,
    );
  });

  it('bandeja: aprobar lo pasa a Pre-despachos pendiente (una sola vez)', async () => {
    const { getPool } = await import('../src/db');
    await getPool().query('TRUNCATE public_intentos');
    await getPool().query("DELETE FROM predespachos WHERE origen = 'publico'");
    await pedidoPublico({ nombre: 'Para Aprobar', metodo_entrega: 'baul' });
    const id = String((await pend()).items[0]?.id);

    assert.equal((await fetch(`${base}/api/pedidos-pendientes/${id}/aprobar`, { method: 'POST' })).status, 401);
    const r = await fetch(`${base}/api/pedidos-pendientes/${id}/aprobar`, { method: 'POST', headers });
    assert.equal(r.status, 200);
    const fila = ((await r.json()) as { predespacho: Record<string, unknown> }).predespacho;
    assert.equal(fila.estatus_aprobacion, 'aprobado');
    assert.ok(fila.aprobado_at);
    assert.equal(fila.convertido, false);
    assert.equal(fila.eliminado, false);

    // Sale de la bandeja y entra al listado de pre-despachos pendientes (con su Baúl).
    assert.equal((await pend()).total, 0);
    const pendientes = await aprobados('?estado=pendientes');
    const nuevo = pendientes.items.find((i) => i.id === id);
    assert.ok(nuevo);
    assert.equal(nuevo.es_baul, true);
    assert.equal(nuevo.origen, 'publico');

    // Ya aprobado: otra aprobación o un rechazo dan 409; un id inexistente, 404.
    assert.equal((await fetch(`${base}/api/pedidos-pendientes/${id}/aprobar`, { method: 'POST', headers })).status, 409);
    assert.equal((await fetch(`${base}/api/pedidos-pendientes/${id}/rechazar`, { method: 'POST', headers })).status, 409);
    assert.equal((await fetch(`${base}/api/pedidos-pendientes/nada/aprobar`, { method: 'POST', headers })).status, 404);

    // Ahora sí lo puede sincronizar la app (por ejemplo al convertirlo).
    const sync = await fetch(`${base}/api/predespachos/sync`, {
      method: 'POST',
      headers: jh,
      body: JSON.stringify({ id, nombre: 'Para Aprobar', es_baul: false, convertido: true, origen: 'interno' }),
    });
    assert.equal(sync.status, 200);
    const tras = (await aprobados('?estado=convertidos')).items.find((i) => i.id === id);
    assert.equal(tras?.es_baul, false);
    assert.equal(tras?.origen, 'publico'); // el origen no cambia
  });

  it('bandeja: aprobar como registro aparte o fusionado en otro pre-despacho', async () => {
    const { getPool } = await import('../src/db');
    await getPool().query('TRUNCATE public_intentos');
    await getPool().query("DELETE FROM predespachos WHERE origen = 'publico'");
    await pedidoPublico({ nombre: 'Clon Aparte' }, '203.0.113.11');
    await pedidoPublico({ nombre: 'Se Fusiona' }, '203.0.113.12');
    const ids = Object.fromEntries((await pend()).items.map((i) => [i.nombre, String(i.id)]));

    const aparte = await fetch(`${base}/api/pedidos-pendientes/${ids['Clon Aparte']}/aprobar`, {
      method: 'POST',
      headers: jh,
      body: JSON.stringify({ independiente: true }),
    });
    assert.equal(aparte.status, 200);
    assert.equal(((await aparte.json()) as { predespacho: { independiente: boolean } }).predespacho.independiente, true);

    // Fusionar en un pre-despacho que no existe → 400 y el pedido sigue por aprobar.
    const mala = await fetch(`${base}/api/pedidos-pendientes/${ids['Se Fusiona']}/aprobar`, {
      method: 'POST',
      headers: jh,
      body: JSON.stringify({ fusionado_en: 'inexistente' }),
    });
    assert.equal(mala.status, 400);
    assert.equal((await pend()).total, 1);

    const f = await fetch(`${base}/api/pedidos-pendientes/${ids['Se Fusiona']}/aprobar`, {
      method: 'POST',
      headers: jh,
      body: JSON.stringify({ fusionado_en: ids['Clon Aparte'] }),
    });
    assert.equal(f.status, 200);
    // No queda como pre-despacho aparte: se entrega como borrado lógico.
    assert.equal((await aprobados('?estado=todos&limit=200')).items.some((i) => i.id === ids['Se Fusiona']), false);
    const conBorrados = (await aprobados('?incluir_eliminados=1&limit=200')).items.find((i) => i.id === ids['Se Fusiona']);
    assert.equal(conBorrados?.eliminado, true);
    assert.equal(conBorrados?.fusionado_en, ids['Clon Aparte']);
  });

  it('bandeja: rechazar con motivo lo saca de Pre-despachos y queda registrado', async () => {
    const { getPool } = await import('../src/db');
    await getPool().query('TRUNCATE public_intentos');
    await getPool().query("DELETE FROM predespachos WHERE origen = 'publico'");
    await pedidoPublico({ nombre: 'Para Rechazar' });
    const id = String((await pend()).items[0]?.id);

    const r = await fetch(`${base}/api/pedidos-pendientes/${id}/rechazar`, {
      method: 'POST',
      headers: jh,
      body: JSON.stringify({ motivo: 'Pago no recibido' }),
    });
    assert.equal(r.status, 200);
    const fila = ((await r.json()) as { pedido: Record<string, unknown> }).pedido;
    assert.equal(fila.estatus_aprobacion, 'rechazado');
    assert.equal(fila.motivo_rechazo, 'Pago no recibido');
    assert.ok(fila.rechazado_at);

    assert.equal((await pend()).total, 0);
    assert.equal((await pend('?estado=rechazados')).total, 1);
    assert.equal((await pend('?estado=todos')).total, 1);
    assert.equal((await aprobados('?incluir_eliminados=1&limit=200')).items.some((i) => i.id === id), false);
    assert.equal((await fetch(`${base}/api/pedidos-pendientes/${id}/aprobar`, { method: 'POST', headers })).status, 409);
    // Rechazar sin motivo también vale.
    await pedidoPublico({ nombre: 'Sin Motivo' }, '203.0.113.99');
    const id2 = String((await pend()).items[0]?.id);
    assert.equal((await fetch(`${base}/api/pedidos-pendientes/${id2}/rechazar`, { method: 'POST', headers })).status, 200);
  });

  it('formulario público: valida campos, archivo y honeypot', async () => {
    const { getPool } = await import('../src/db');
    await getPool().query('TRUNCATE public_intentos');
    const h = { 'Content-Type': 'application/json' };
    const post = (b: object) =>
      fetch(`${base}/api/public/pre-despachos`, { method: 'POST', headers: h, body: JSON.stringify(b) });
    assert.equal((await post({ nombre: 'An', telefono: '04125656980', pedido: 'x' })).status, 400);
    assert.equal((await post({ nombre: 'Ana Perez', telefono: '12', pedido: 'x' })).status, 400);
    assert.equal((await post({ nombre: 'Ana Perez', telefono: '04125656980', pedido: '' })).status, 400);
    assert.equal(
      (await post({ ...COMPLETO, nombre: 'Ana Perez', telefono: '04125656980', pedido: 'x', metodo_entrega: 'dron' })).status,
      400,
    );
    // Archivo que dice ser imagen pero no lo es.
    const fd = new FormData();
    fd.set('data', JSON.stringify({ ...COMPLETO, nombre: 'Ana Perez', telefono: '04125656980', pedido: 'x' }));
    fd.set('comprobante', new Blob(['<?php echo 1; ?>'], { type: 'image/png' }), 'x.png');
    assert.equal((await fetch(`${base}/api/public/pre-despachos`, { method: 'POST', body: fd })).status, 400);
    // Tipo no permitido.
    const fd2 = new FormData();
    fd2.set('data', JSON.stringify({ ...COMPLETO, nombre: 'Ana Perez', telefono: '04125656980', pedido: 'x' }));
    fd2.set('comprobante', new Blob(['hola'], { type: 'text/html' }), 'x.html');
    assert.equal((await fetch(`${base}/api/public/pre-despachos`, { method: 'POST', body: fd2 })).status, 400);
    // Demasiado grande.
    const fd3 = new FormData();
    fd3.set('data', JSON.stringify({ ...COMPLETO, nombre: 'Ana Perez', telefono: '04125656980', pedido: 'x' }));
    fd3.set('comprobante', new Blob([Buffer.alloc(5 * 1024 * 1024, 1)], { type: 'image/jpeg' }), 'x.jpg');
    assert.equal((await fetch(`${base}/api/public/pre-despachos`, { method: 'POST', body: fd3 })).status, 400);

    // Honeypot: responde bien pero no guarda.
    const antes = ((await (await fetch(`${base}/api/predespachos?limit=200`, { headers })).json()) as { total: number }).total;
    const trampa = await post({ ...COMPLETO, nombre: 'Bot Spam', telefono: '04125656980', pedido: 'x', website: 'http://spam' });
    assert.equal(trampa.status, 201);
    const despues = ((await (await fetch(`${base}/api/predespachos?limit=200`, { headers })).json()) as { total: number }).total;
    assert.equal(despues, antes);
  });

  it('formulario público: cédula, entrega, agencia, dirección y medio de pago son obligatorios', async () => {
    const { getPool } = await import('../src/db');
    await getPool().query('TRUNCATE public_intentos');
    const completo = { ...COMPLETO, nombre: 'Ana Perez', telefono: '04125656980', pedido: 'x' };
    const post = (b: object) =>
      fetch(`${base}/api/public/pre-despachos`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(b),
      });
    const casos: Array<[string, string]> = [
      ['cedula', 'Escribe tu cédula o RIF'],
      ['metodo_entrega', 'Elige el método de entrega'],
      ['agencia', 'Elige la agencia de envío'],
      ['direccion', 'Escribe tu dirección y estado'],
      ['medio_pago', 'Elige el medio de pago'],
    ];
    for (const [campo, mensaje] of casos) {
      for (const vacio of ['', '   ']) {
        const r = await post({ ...completo, [campo]: vacio });
        assert.equal(r.status, 400, `${campo} = "${vacio}"`);
        assert.equal(((await r.json()) as { message: string }).message, mensaje);
      }
      const sin: Record<string, unknown> = { ...completo };
      delete sin[campo];
      assert.equal((await post(sin)).status, 400, `sin ${campo}`);
    }
    assert.equal((await post(completo)).status, 201);
    // Baúl cuenta como método de entrega aunque no se elija otro.
    const { metodo_entrega: _m, ...sinMetodo } = completo;
    assert.equal((await post({ ...sinMetodo, es_baul: true })).status, 201);
    await getPool().query('TRUNCATE public_intentos');
  });

  it('formulario público: limita los envíos seguidos por IP y deja pasar otra IP', async () => {
    const { getPool } = await import('../src/db');
    await getPool().query('TRUNCATE public_intentos');
    const post = (ip: string) =>
      fetch(`${base}/api/public/pre-despachos`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip },
        body: JSON.stringify({ ...COMPLETO, nombre: 'Cliente Prueba', telefono: '04125656980', pedido: '1 carro' }),
      });
    for (let i = 0; i < 5; i++) assert.equal((await post('203.0.113.7')).status, 201);
    const bloqueado = await post('203.0.113.7');
    assert.equal(bloqueado.status, 429);
    assert.ok(bloqueado.headers.get('retry-after'));
    assert.equal((await post('198.51.100.9')).status, 201);
    await getPool().query('TRUNCATE public_intentos');
  });

  it('formulario público: CORS abierto solo para POST y sin cabeceras de sesión', async () => {
    const r = await fetch(`${base}/api/public/pre-despachos`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://otro.example', 'Access-Control-Request-Method': 'POST' },
    });
    assert.equal(r.headers.get('access-control-allow-origin'), '*');
    assert.match(r.headers.get('access-control-allow-methods') ?? '', /POST/);
    assert.doesNotMatch(r.headers.get('access-control-allow-headers') ?? '', /Authorization/i);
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
    // Enlace y mensaje del formulario público: se guardan, y una app antigua (que no los envía) no los borra.
    const conForm = await fetch(`${base}/api/config`, { method: 'PUT', headers: jh, body: JSON.stringify({ ...body, url_formulario: ' https://mi.tienda/guia ', plantilla_formulario: 'Llena: {enlace}' }) });
    assert.equal(conForm.status, 200);
    const g2 = (await (await fetch(`${base}/api/config`, { headers })).json()) as Record<string, unknown>;
    assert.equal(g2.url_formulario, 'https://mi.tienda/guia');
    assert.equal(g2.plantilla_formulario, 'Llena: {enlace}');
    await fetch(`${base}/api/config`, { method: 'PUT', headers: jh, body: JSON.stringify(body) });
    const g3 = (await (await fetch(`${base}/api/config`, { headers })).json()) as Record<string, unknown>;
    assert.equal(g3.url_formulario, 'https://mi.tienda/guia');
    const malaUrl = await fetch(`${base}/api/config`, { method: 'PUT', headers: jh, body: JSON.stringify({ ...body, url_formulario: 'javascript:alert(1)' }) });
    assert.equal(malaUrl.status, 400);
    assert.deepEqual(got.contactos_copia, body.contactos_copia);
    const mala = await fetch(`${base}/api/config/sync`, { method: 'PUT', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ contactos_copia: 'no' }) });
    assert.equal(mala.status, 400);
  });

  it('files: rechaza claves con ..', async () => {
    assert.equal((await fetch(`${base}/api/files/envios/..%2F..%2Fetc/passwd`, { headers })).status, 400);
    assert.equal((await fetch(`${base}/api/files/otra/cosa.jpg`, { headers })).status, 400);
  });
});
