import { Router } from 'express';
import { claveValida } from '../storage/keys';
import { getStorage } from '../storage/storage';

export const filesRouter = Router();

/** GET /api/files/<key>: sirve una foto (requiere token). */
filesRouter.get('/*', async (req, res, next) => {
  try {
    const key = (req.params as Record<string, string>)['0'] ?? '';
    if (!claveValida(key)) return void res.status(400).json({ error: 'validacion', message: 'Clave inválida' });
    const f = await getStorage().getStream(key);
    if (!f) return void res.status(404).json({ error: 'no_encontrado', message: 'Archivo no encontrado' });
    res.setHeader('Content-Type', f.contentType);
    if (f.contentLength !== undefined) res.setHeader('Content-Length', String(f.contentLength));
    res.setHeader('Cache-Control', 'private, max-age=3600');
    f.body.on('error', next);
    f.body.pipe(res);
  } catch (err) {
    next(err);
  }
});
