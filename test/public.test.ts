import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  detectarTipoComprobante,
  folioDe,
  nuevoIdPublico,
  normalizarTelefonoPublico,
  parsePedidoPublico,
} from '../src/public';

const base = {
  nombre: 'Ana Perez',
  telefono: '0412-565-6980',
  pedido: '1 carpa',
  cedula: 'V-29522066',
  metodo_entrega: 'envio_agencia',
  agencia: 'MRW',
  direccion: 'Calle 1, Zulia',
  medio_pago: 'pago_movil',
};

describe('formulario público: validación pura', () => {
  it('normaliza teléfonos venezolanos e internacionales', () => {
    assert.equal(normalizarTelefonoPublico('0412-565-6980'), '584125656980');
    assert.equal(normalizarTelefonoPublico('4125656980'), '584125656980');
    assert.equal(normalizarTelefonoPublico('584125656980'), '584125656980');
    assert.equal(normalizarTelefonoPublico('+58 412 565 6980'), '584125656980');
    assert.equal(normalizarTelefonoPublico('+0412 565 6980'), '584125656980');
    assert.equal(normalizarTelefonoPublico('+57 300 123 4567'), '573001234567');
    assert.equal(normalizarTelefonoPublico('0057 3001234567'), '573001234567');
    assert.equal(normalizarTelefonoPublico('+1 809 555 1234'), '18095551234');
    assert.equal(normalizarTelefonoPublico('123'), null);
    assert.equal(normalizarTelefonoPublico(''), null);
  });

  it('exige nombre, teléfono y pedido', () => {
    assert.equal(parsePedidoPublico({ ...base, nombre: ' a ' }).ok, false);
    assert.equal(parsePedidoPublico({ ...base, telefono: 'abc' }).ok, false);
    assert.equal(parsePedidoPublico({ ...base, pedido: '  ' }).ok, false);
    assert.equal(parsePedidoPublico(base).ok, true);
  });

  it('exige cédula, método de entrega, agencia, dirección y medio de pago', () => {
    for (const k of ['cedula', 'metodo_entrega', 'agencia', 'direccion', 'medio_pago']) {
      assert.equal(parsePedidoPublico({ ...base, [k]: '' }).ok, false, k);
      assert.equal(parsePedidoPublico({ ...base, [k]: '  ' }).ok, false, k);
    }
    const r = parsePedidoPublico({ ...base, agencia: '  ' });
    assert.ok(!r.ok);
    assert.equal(r.error, 'Elige la agencia de envío');
    // La agencia ya no se rellena sola con «Otra».
    const ok = parsePedidoPublico({ ...base, agencia: ' Zoom ' });
    assert.ok(ok.ok);
    assert.equal(ok.value.agencia, 'Zoom');
    // Baúl sustituye al método de entrega.
    const { metodo_entrega: _m, ...sin } = base;
    assert.equal(parsePedidoPublico(sin).ok, false);
    assert.equal(parsePedidoPublico({ ...sin, es_baul: true }).ok, true);
  });

  it('Baúl: por método o por la marca, y no se pierde', () => {
    const a = parsePedidoPublico({ ...base, metodo_entrega: 'baul' });
    assert.ok(a.ok);
    assert.equal(a.value.es_baul, true);
    const b = parsePedidoPublico({ ...base, es_baul: true, metodo_entrega: 'delivery' });
    assert.ok(b.ok);
    assert.equal(b.value.es_baul, true);
    assert.equal(b.value.metodo_entrega, 'baul');
    const c = parsePedidoPublico({ ...base, metodo_entrega: 'delivery' });
    assert.ok(c.ok);
    assert.equal(c.value.es_baul, false);
  });

  it('rechaza método o medio de pago desconocidos', () => {
    assert.equal(parsePedidoPublico({ ...base, metodo_entrega: 'dron' }).ok, false);
    assert.equal(parsePedidoPublico({ ...base, medio_pago: 'trueque' }).ok, false);
    const r = parsePedidoPublico({ ...base, medio_pago: 'Pago_Movil', monto_cancelar: ' 25 USD ' });
    assert.ok(r.ok);
    assert.equal(r.value.medio_pago, 'pago_movil');
    assert.equal(r.value.monto_cancelar, '25 USD');
  });

  it('detecta el honeypot y recorta campos largos', () => {
    const r = parsePedidoPublico({ ...base, website: 'http://spam', pedido: 'x'.repeat(5000) });
    assert.ok(r.ok);
    assert.equal(r.value.trampa, 'http://spam');
    assert.equal(r.value.pedido.length, 2000);
  });

  it('reconoce el comprobante por su firma, no por lo que declara el navegador', () => {
    assert.equal(detectarTipoComprobante(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))?.ext, '.jpg');
    assert.equal(detectarTipoComprobante(Buffer.from('%PDF-1.7 xx'))?.mime, 'application/pdf');
    assert.equal(
      detectarTipoComprobante(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))?.ext,
      '.png',
    );
    assert.equal(detectarTipoComprobante(Buffer.from('RIFF0000WEBPVP8 '))?.ext, '.webp');
    assert.equal(detectarTipoComprobante(Buffer.from('<?php echo 1; ?>')), null);
    assert.equal(detectarTipoComprobante(Buffer.alloc(0)), null);
  });

  it('el folio sale del id y los ids no se repiten', () => {
    assert.equal(folioDe('1799999999999123'), 'WEB-999123');
    const ids = new Set(Array.from({ length: 50 }, () => nuevoIdPublico()));
    assert.ok(ids.size > 40);
  });
});
