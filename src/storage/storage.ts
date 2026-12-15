import type { Readable } from 'node:stream';
import { getConfig } from '../config';
import { LocalStorageService } from './local';
import { S3StorageService } from './s3';

export interface StoredFile {
  body: Buffer;
  contentType: string;
}

export interface StoredStream {
  body: Readable;
  contentType: string;
  contentLength?: number;
}

/** Capa de almacenamiento de fotos: disco local o S3 / Cloudflare R2 / Supabase. */
export interface StorageService {
  /** Guarda el archivo bajo `key` y devuelve la misma `key`. */
  put(key: string, body: Buffer, contentType: string): Promise<string>;
  get(key: string): Promise<StoredFile | null>;
  /** Igual que `get` pero en streaming (sin cargar el archivo completo en memoria). */
  getStream(key: string): Promise<StoredStream | null>;
  delete(key: string): Promise<void>;
  /** URL que se guarda en la base y se entrega a la app. */
  urlFor(key: string): string;
  /** Inverso de `urlFor`: devuelve la key o `null` si la URL no es nuestra. */
  keyFromUrl(url: string): string | null;
}

let instance: StorageService | undefined;

export function getStorage(): StorageService {
  if (!instance) {
    const cfg = getConfig();
    instance =
      cfg.storageDriver === 's3'
        ? new S3StorageService(cfg.s3, cfg.publicBaseUrl)
        : new LocalStorageService(cfg.localStorageDir, cfg.publicBaseUrl);
  }
  return instance;
}

export function setStorageForTests(s: StorageService | undefined): void {
  instance = s;
}
