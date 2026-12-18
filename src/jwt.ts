import { createHmac, timingSafeEqual } from 'node:crypto';

/** JWT HS256 mínimo con el módulo `crypto` de Node (sin dependencias). */
export interface JwtPayload {
  sub: string;
  username: string;
  rol: string;
  iat: number;
  exp: number;
}

const HEADER = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');

function firma(datos: string, secret: string): Buffer {
  return createHmac('sha256', secret).update(datos).digest();
}

/** `30d`, `12h`, `45m`, `90s` o un número de segundos. Lanza si no es válido. */
export function parseDuracion(texto: string): number {
  const m = /^(\d+)\s*([smhd]?)$/i.exec(texto.trim());
  if (!m) throw new Error(`JWT_EXPIRES_IN inválido: "${texto}" (usa 30d, 12h, 45m o segundos)`);
  const n = Number(m[1]);
  const mult = { '': 1, s: 1, m: 60, h: 3600, d: 86400 }[m[2]!.toLowerCase() as '' | 's' | 'm' | 'h' | 'd'];
  const seg = n * mult;
  if (seg <= 0) throw new Error('JWT_EXPIRES_IN debe ser mayor que cero');
  return seg;
}

export function firmarJwt(
  datos: { sub: string; username: string; rol: string },
  secret: string,
  expiraEnSegundos: number,
  ahoraSeg = Math.floor(Date.now() / 1000),
): string {
  const payload: JwtPayload = { ...datos, iat: ahoraSeg, exp: ahoraSeg + expiraEnSegundos };
  const cuerpo = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = firma(`${HEADER}.${cuerpo}`, secret).toString('base64url');
  return `${HEADER}.${cuerpo}.${sig}`;
}

/** Devuelve el contenido si la firma es válida y no expiró; si no, `null`. */
export function verificarJwt(token: string, secret: string, ahoraSeg = Math.floor(Date.now() / 1000)): JwtPayload | null {
  const partes = token.split('.');
  if (partes.length !== 3) return null;
  const [h, c, s] = partes as [string, string, string];
  try {
    const cabecera = JSON.parse(Buffer.from(h, 'base64url').toString('utf8')) as { alg?: string };
    if (cabecera.alg !== 'HS256') return null; // rechaza "none" y otros algoritmos
    const esperada = firma(`${h}.${c}`, secret);
    const recibida = Buffer.from(s, 'base64url');
    if (recibida.length !== esperada.length || !timingSafeEqual(recibida, esperada)) return null;
    const p = JSON.parse(Buffer.from(c, 'base64url').toString('utf8')) as Partial<JwtPayload>;
    if (typeof p.sub !== 'string' || typeof p.exp !== 'number' || p.exp <= ahoraSeg) return null;
    return p as JwtPayload;
  } catch {
    return null;
  }
}
