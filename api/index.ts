import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApp } from '../src/app';

const app = createApp();

/**
 * Punto de entrada serverless de Vercel. vercel.json reenvía `/api/<ruta>` a
 * `/api?__p=<ruta>`; aquí se restaura la URL original para que Express enrute
 * igual con el comportamiento actual y el anterior de los rewrites.
 */
export default function handler(req: IncomingMessage, res: ServerResponse): void {
  const u = new URL(req.url || '/', 'http://localhost');
  const p = u.searchParams.get('__p');
  if (u.pathname === '/api' && p === null && !u.search) {
    // Llegó desde el rewrite de "/": responde la raíz.
    req.url = '/';
  } else if (p !== null) {
    u.searchParams.delete('__p');
    req.url = `/api${p ? `/${p}` : ''}${u.search}`;
  }
  app(req, res);
}
