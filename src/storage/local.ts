import { createReadStream, promises as fs } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { FILES_ROUTE, claveValida, contentTypePorExtension } from './keys';
import type { StorageService, StoredFile, StoredStream } from './storage';

/** Disco local: pensado para servidor propio (en Vercel el disco es efímero). */
export class LocalStorageService implements StorageService {
  private readonly root: string;

  constructor(
    dir: string,
    private readonly publicBaseUrl: string,
  ) {
    this.root = resolve(dir);
  }

  private path(key: string): string {
    if (!claveValida(key)) throw new Error('Clave de archivo inválida');
    const p = resolve(join(this.root, key));
    if (!p.startsWith(this.root + sep)) throw new Error('Ruta fuera del almacenamiento');
    return p;
  }

  async put(key: string, body: Buffer): Promise<string> {
    const p = this.path(key);
    await fs.mkdir(dirname(p), { recursive: true });
    await fs.writeFile(p, body);
    return key;
  }

  async get(key: string): Promise<StoredFile | null> {
    try {
      return { body: await fs.readFile(this.path(key)), contentType: contentTypePorExtension(key) };
    } catch {
      return null;
    }
  }

  async getStream(key: string): Promise<StoredStream | null> {
    try {
      const p = this.path(key);
      const st = await fs.stat(p);
      return { body: createReadStream(p), contentType: contentTypePorExtension(key), contentLength: st.size };
    } catch {
      return null;
    }
  }

  async delete(key: string): Promise<void> {
    try {
      await fs.unlink(this.path(key));
    } catch {
      /* ya no existe */
    }
  }

  urlFor(key: string): string {
    return `${this.publicBaseUrl}${FILES_ROUTE}${key}`;
  }

  keyFromUrl(url: string): string | null {
    const i = url.indexOf(FILES_ROUTE);
    if (i < 0) return null;
    const key = url.slice(i + FILES_ROUTE.length);
    return claveValida(key) ? key : null;
  }
}
