import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

// scrypt nativo de Node (sin dependencias C++). Formato: scrypt$N$r$p$salt$hash (base64url).
const N = 16384;
const R = 8;
const P = 1;
const KEYLEN = 64;

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, KEYLEN, { N, r: R, p: P });
  return ['scrypt', N, R, P, salt.toString('base64url'), hash.toString('base64url')].join('$');
}

/** Compara en tiempo constante. Devuelve false ante cualquier formato inválido. */
export function verifyPassword(password: string, stored: string): boolean {
  const partes = stored.split('$');
  if (partes.length !== 6 || partes[0] !== 'scrypt') return false;
  const [n, r, p] = [Number(partes[1]), Number(partes[2]), Number(partes[3])];
  if (![n, r, p].every((v) => Number.isInteger(v) && v > 0)) return false;
  try {
    const salt = Buffer.from(partes[4]!, 'base64url');
    const esperado = Buffer.from(partes[5]!, 'base64url');
    if (!salt.length || !esperado.length) return false;
    const calculado = scryptSync(password, salt, esperado.length, { N: n, r, p, maxmem: 128 * n * r * 2 });
    return calculado.length === esperado.length && timingSafeEqual(calculado, esperado);
  } catch {
    return false;
  }
}

/** Nombre de usuario en minúsculas y sin espacios en los extremos. */
export function normalizarUsername(u: string): string {
  return u.trim().toLowerCase();
}
