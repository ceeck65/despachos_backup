import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { firmarJwt, parseDuracion, verificarJwt } from '../src/jwt';
import { hashPassword, normalizarUsername, verifyPassword } from '../src/password';

describe('contraseñas (scrypt)', () => {
  it('verifica la correcta y rechaza la incorrecta', () => {
    const h = hashPassword('mi-clave-segura');
    assert.match(h, /^scrypt\$16384\$8\$1\$/);
    assert.ok(verifyPassword('mi-clave-segura', h));
    assert.ok(!verifyPassword('mi-clave-segura ', h));
    assert.ok(!verifyPassword('otra', h));
  });

  it('cada hash lleva su propia sal', () => {
    assert.notEqual(hashPassword('igual'), hashPassword('igual'));
  });

  it('un formato inválido nunca valida', () => {
    for (const mal of ['', 'texto', 'scrypt$1$2$3$a', 'bcrypt$16384$8$1$AAAA$BBBB', 'scrypt$0$8$1$AAAA$BBBB', 'scrypt$x$8$1$AAAA$BBBB']) {
      assert.ok(!verifyPassword('x', mal), mal);
    }
  });

  it('normaliza el usuario', () => assert.equal(normalizarUsername('  Ana.Perez '), 'ana.perez'));
});

describe('JWT HS256', () => {
  const secret = 'un-secreto-de-prueba-largo-de-32-caracteres';
  const datos = { sub: '7', username: 'ana', rol: 'operador' };

  it('firma y verifica', () => {
    const p = verificarJwt(firmarJwt(datos, secret, 60), secret);
    assert.equal(p?.sub, '7');
    assert.equal(p?.rol, 'operador');
  });

  it('rechaza secreto distinto, firma alterada y expirado', () => {
    const t = firmarJwt(datos, secret, 60, 1000);
    assert.equal(verificarJwt(t, 'otro', 1010), null);
    assert.equal(verificarJwt(`${t}x`, secret, 1010), null);
    assert.ok(verificarJwt(t, secret, 1059));
    assert.equal(verificarJwt(t, secret, 1060), null);
  });

  it('duraciones', () => {
    assert.equal(parseDuracion('30d'), 2592000);
    assert.equal(parseDuracion('12h'), 43200);
    assert.equal(parseDuracion('45m'), 2700);
    assert.equal(parseDuracion('3600'), 3600);
    assert.throws(() => parseDuracion('mucho'));
    assert.throws(() => parseDuracion('0d'));
  });
});
