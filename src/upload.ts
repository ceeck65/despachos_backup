import multer from 'multer';

const IMAGENES = new Set(['image/jpeg', 'image/png', 'image/webp']);

/** multipart/form-data en memoria (compatible con Vercel). Máx. 4 MB por foto (Vercel limita todo el cuerpo a ~4,5 MB). */
export const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 4 * 1024 * 1024, files: 10 },
  fileFilter: (_req, file, cb) => {
    if (IMAGENES.has(file.mimetype)) cb(null, true);
    else cb(new Error('Solo se aceptan imágenes JPEG, PNG o WebP'));
  },
});

export function extensionDe(mime: string): string {
  if (mime === 'image/png') return '.png';
  if (mime === 'image/webp') return '.webp';
  return '.jpg';
}

/** Id seguro para usar dentro de una ruta de archivo. */
export function idParaRuta(id: string): string {
  return id.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 100);
}
