import express, { NextFunction, Request, Response } from 'express';
import cors from 'cors';
import multer from 'multer';
import { requireAuth } from './auth';
import { getConfig } from './config';
import { authRouter } from './routes/auth';
import { configRouter } from './routes/config';
import { enviosRouter } from './routes/envios';
import { filesRouter } from './routes/files';
import { healthRouter } from './routes/health';
import { incidentesRouter } from './routes/incidentes';
import { pedidosRouter } from './routes/pedidos';
import { predespachosRouter } from './routes/predespachos';
import { publicRouter } from './routes/public';

/** Construye la app Express (la usan `server.ts` y la función serverless de Vercel). */
export function createApp(): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '2mb' }));
  // Formulario público de clientes: sin sesión, CORS abierto solo para GET/POST (sin credenciales).
  app.use(
    '/api/public',
    cors({ origin: '*', methods: ['GET', 'POST', 'OPTIONS'], allowedHeaders: ['Content-Type'], maxAge: 86400 }),
    publicRouter,
  );
  // CORS (Flutter Web): `CORS_ORIGIN` = "*" o lista separada por comas.
  const origen = getConfig().corsOrigin;
  app.use(
    cors({
      origin: origen === '*' ? '*' : origen.split(',').map((o) => o.trim()).filter(Boolean),
      methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Authorization', 'Content-Type'],
      maxAge: 86400,
    }),
  );

  // Raíz pública: evita errores al abrir la URL base en el navegador.
  app.get('/', (_req, res) => {
    res.json({ ok: true, service: 'despachos-backup', health: '/api/health' });
  });

  // Sin autenticación: /api/health, POST /api/auth/login (me y logout la exigen) y /api/public/*.
  app.use('/api', healthRouter);
  app.use('/api/auth', authRouter);

  app.use('/api', requireAuth);
  app.use('/api/envios', enviosRouter);
  app.use('/api/incidentes', incidentesRouter);
  app.use('/api/predespachos', predespachosRouter);
  app.use('/api/pedidos-pendientes', pedidosRouter);
  app.use('/api/config', configRouter);
  app.use('/api/files', filesRouter);

  app.use((_req, res) => {
    res.status(404).json({ error: 'no_encontrado', message: 'Ruta no encontrada' });
  });

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof multer.MulterError) {
      return void res.status(400).json({ error: 'archivo', message: err.message });
    }
    const e = err as { type?: string; message?: string };
    if (e.type === 'entity.parse.failed') {
      return void res.status(400).json({ error: 'validacion', message: 'JSON inválido' });
    }
    if (e.message === 'Solo se aceptan imágenes JPEG, PNG o WebP' || e.message === 'El comprobante debe ser una imagen (JPG, PNG, WebP) o un PDF') {
      return void res.status(400).json({ error: 'archivo', message: e.message });
    }
    console.error(err);
    res.status(500).json({ error: 'interno', message: 'Error interno del servidor' });
  });

  return app;
}
