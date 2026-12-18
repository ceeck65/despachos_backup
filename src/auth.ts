import { timingSafeEqual } from 'node:crypto';
import { NextFunction, Request, Response } from 'express';
import { getConfig } from './config';
import { verificarJwt } from './jwt';
import { UsuarioPublico, buscarPorId, publico } from './usuarios';

function iguales(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

const noAutorizado = (res: Response, message = 'Token inválido o ausente'): void =>
  void res.status(401).json({ error: 'unauthorized', message });

/** Usuario autenticado con JWT (en `res.locals.usuario`); `null` con el API_TOKEN estático. */
export const usuarioDe = (res: Response): UsuarioPublico | null =>
  (res.locals.usuario as UsuarioPublico | null | undefined) ?? null;

/**
 * Exige `Authorization: Bearer <token>`: un JWT de sesión (usuario activo) o,
 * por compatibilidad con instalaciones anteriores, el `API_TOKEN` estático.
 */
export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const cfg = getConfig();
    if (!cfg.apiToken && !cfg.jwtSecret) {
      return void res
        .status(500)
        .json({ error: 'config', message: 'Falta configurar JWT_SECRET (o API_TOKEN) en el servidor' });
    }
    const m = /^Bearer\s+(.+)$/i.exec(req.header('authorization') || '');
    if (!m) return noAutorizado(res);
    const token = m[1]!.trim();

    if (cfg.jwtSecret && token.split('.').length === 3) {
      const p = verificarJwt(token, cfg.jwtSecret);
      const id = p ? Number(p.sub) : NaN;
      if (!p || !Number.isInteger(id)) return noAutorizado(res);
      // Un usuario desactivado o eliminado pierde el acceso aunque su token no haya vencido.
      const u = await buscarPorId(id);
      if (!u || !u.activo) return noAutorizado(res, 'Sesión no válida');
      res.locals.usuario = publico(u);
      return next();
    }
    if (cfg.apiToken && iguales(token, cfg.apiToken)) {
      res.locals.usuario = null;
      return next();
    }
    return noAutorizado(res);
  } catch (err) {
    next(err);
  }
}
