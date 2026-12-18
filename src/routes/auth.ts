import { Router } from 'express';
import { requireAuth, usuarioDe } from '../auth';
import { getConfig } from '../config';
import { firmarJwt } from '../jwt';
import { hashPassword, normalizarUsername, verifyPassword } from '../password';
import { buscarPorUsername, publico } from '../usuarios';

export const authRouter = Router();

// Límite de intentos fallidos por IP + usuario (en memoria: por instancia, protege de fuerza bruta simple).
const MAX_FALLOS = 8;
const VENTANA_MS = 15 * 60 * 1000;
const fallos = new Map<string, { n: number; desde: number }>();

function clave(ip: string, username: string): string {
  return `${ip}|${username}`;
}

function bloqueado(k: string): number {
  const f = fallos.get(k);
  if (!f) return 0;
  const resta = f.desde + VENTANA_MS - Date.now();
  if (resta <= 0) {
    fallos.delete(k);
    return 0;
  }
  return f.n >= MAX_FALLOS ? Math.ceil(resta / 1000) : 0;
}

function registrarFallo(k: string): void {
  if (fallos.size > 5000) fallos.clear();
  const f = fallos.get(k);
  if (!f || f.desde + VENTANA_MS <= Date.now()) fallos.set(k, { n: 1, desde: Date.now() });
  else f.n++;
}

// Hash de relleno: se verifica igual cuando el usuario no existe, para que el tiempo no delate qué usuarios hay.
let relleno: string | undefined;

/** POST /api/auth/login {username, password} → {token, expires_in, user}. Público. */
authRouter.post('/login', async (req, res, next) => {
  try {
    const cfg = getConfig();
    if (!cfg.jwtSecret) {
      return void res.status(500).json({ error: 'config', message: 'JWT_SECRET no está configurado en el servidor' });
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (typeof body.username !== 'string' || typeof body.password !== 'string' || !body.username.trim() || !body.password) {
      return void res.status(400).json({ error: 'validacion', message: 'Escribe usuario y contraseña' });
    }
    if (body.username.length > 64 || body.password.length > 200) {
      return void res.status(401).json({ error: 'credenciales', message: 'Usuario o contraseña incorrectos' });
    }
    const username = normalizarUsername(body.username);
    const k = clave(String(req.header('x-forwarded-for') || req.ip || '').split(',')[0]!.trim(), username);
    const espera = bloqueado(k);
    if (espera > 0) {
      res.setHeader('Retry-After', String(espera));
      return void res
        .status(429)
        .json({ error: 'demasiados_intentos', message: 'Demasiados intentos fallidos. Espera unos minutos e inténtalo de nuevo.' });
    }

    const u = await buscarPorUsername(username);
    relleno ??= hashPassword('relleno-para-igualar-tiempos');
    const ok = verifyPassword(body.password, u?.password_hash ?? relleno);
    if (!u || !ok || !u.activo) {
      registrarFallo(k);
      return void res.status(401).json({ error: 'credenciales', message: 'Usuario o contraseña incorrectos' });
    }
    fallos.delete(k);
    const token = firmarJwt({ sub: String(u.id), username: u.username, rol: u.rol }, cfg.jwtSecret, cfg.jwtExpiresInSeg);
    res.json({ token, expires_in: cfg.jwtExpiresInSeg, user: publico(u) });
  } catch (err) {
    next(err);
  }
});

/** GET /api/auth/me: valida la sesión y devuelve el usuario. */
authRouter.get('/me', requireAuth, (_req, res) => {
  const user = usuarioDe(res);
  if (!user) {
    return void res.status(401).json({ error: 'unauthorized', message: 'Esta sesión no corresponde a un usuario' });
  }
  res.json({ user });
});

/** POST /api/auth/logout: la sesión es un JWT sin estado; el cliente descarta el token. */
authRouter.post('/logout', requireAuth, (_req, res) => {
  res.json({ ok: true });
});
