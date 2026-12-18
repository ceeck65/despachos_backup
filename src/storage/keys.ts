/** Ruta controlada (con token) que sirve los archivos. */
export const FILES_ROUTE = '/api/files/';

/** Evita rutas con `..` o fuera de las carpetas permitidas. */
export function claveValida(key: string): boolean {
  return (
    /^(envios|incidentes|comprobantes)\/[A-Za-z0-9_\-./]+$/.test(key) &&
    !key.split('/').some((p) => p === '..' || p === '.' || p === '')
  );
}

export function contentTypePorExtension(key: string): string {
  const k = key.toLowerCase();
  if (k.endsWith('.png')) return 'image/png';
  if (k.endsWith('.webp')) return 'image/webp';
  if (k.endsWith('.pdf')) return 'application/pdf';
  return 'image/jpeg';
}
