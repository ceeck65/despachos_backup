import { timingSafeEqual } from 'node:crypto';
import { NextFunction, Request, Response } from 'express';
import { getConfig } from './config';

function iguales(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

/** Exige `Authorization: Bearer <API_TOKEN>`. */
export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const token = getConfig().apiToken;
  if (!token) {
    res.status(500).json({ error: 'config', message: 'API_TOKEN no está configurado en el servidor' });
    return;
  }
  const header = req.header('authorization') || '';
  const m = /^Bearer\s+(.+)$/i.exec(header);
  if (!m || !iguales(m[1]!.trim(), token)) {
    res.status(401).json({ error: 'unauthorized', message: 'Token inválido o ausente' });
    return;
  }
  next();
}
