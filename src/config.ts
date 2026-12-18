import 'dotenv/config';
import { parseDuracion } from './jwt';

export type StorageDriver = 'local' | 's3';

export interface AppConfig {
  port: number;
  apiToken: string;
  jwtSecret: string;
  /** Duración de la sesión en segundos (JWT_EXPIRES_IN, por defecto 30d). */
  jwtExpiresInSeg: number;
  publicBaseUrl: string;
  corsOrigin: string;
  databaseUrl: string;
  databaseSsl: boolean;
  storageDriver: StorageDriver;
  localStorageDir: string;
  s3: {
    bucket: string;
    region: string;
    endpoint: string;
    accessKeyId: string;
    secretAccessKey: string;
    forcePathStyle: boolean;
    publicBaseUrl: string;
  };
}

const bool = (v: string | undefined, def = false): boolean =>
  v === undefined || v === '' ? def : ['1', 'true', 'yes', 'si'].includes(v.toLowerCase());

const trimSlash = (v: string): string => v.replace(/\/+$/, '');

let cached: AppConfig | undefined;

/** Lee y valida las variables de entorno (una sola vez). */
export function getConfig(): AppConfig {
  if (cached) return cached;
  const e = process.env;
  const enVercel = !!e.VERCEL;
  const driver = (e.STORAGE_DRIVER || (enVercel ? 's3' : 'local')).toLowerCase();
  if (driver !== 'local' && driver !== 's3') {
    throw new Error('STORAGE_DRIVER debe ser "local" o "s3"');
  }
  if (enVercel && driver === 'local') {
    throw new Error('En Vercel el disco es efímero: usa STORAGE_DRIVER=s3 (Neon Object Storage)');
  }
  cached = {
    port: Number(e.PORT || 3000),
    apiToken: e.API_TOKEN || '',
    jwtSecret: e.JWT_SECRET || '',
    jwtExpiresInSeg: parseDuracion(e.JWT_EXPIRES_IN || '30d'),
    publicBaseUrl: trimSlash(
      e.PUBLIC_BASE_URL ||
        (e.VERCEL_PROJECT_PRODUCTION_URL || e.VERCEL_URL
          ? `https://${e.VERCEL_PROJECT_PRODUCTION_URL || e.VERCEL_URL}`
          : ''),
    ),
    corsOrigin: e.CORS_ORIGIN || '*',
    databaseUrl: e.DATABASE_URL || '',
    databaseSsl: bool(e.DATABASE_SSL, /sslmode=(require|verify)/i.test(e.DATABASE_URL || '')),
    storageDriver: driver,
    localStorageDir: e.LOCAL_STORAGE_DIR || './uploads',
    s3: {
      bucket: e.S3_BUCKET || '',
      region: e.S3_REGION || 'auto',
      endpoint: e.S3_ENDPOINT || '',
      accessKeyId: e.S3_ACCESS_KEY_ID || '',
      secretAccessKey: e.S3_SECRET_ACCESS_KEY || '',
      forcePathStyle: bool(e.S3_FORCE_PATH_STYLE, true),
      // Bucket público: sin S3_PUBLIC_BASE_URL se arma <endpoint>/<bucket>.
      publicBaseUrl: trimSlash(
        e.S3_PUBLIC_BASE_URL ||
          (e.S3_ENDPOINT && e.S3_BUCKET ? `${trimSlash(e.S3_ENDPOINT)}/${e.S3_BUCKET}` : ''),
      ),
    },
  };
  return cached;
}

/** Solo para pruebas: fuerza a releer el entorno. */
export function resetConfigCache(): void {
  cached = undefined;
}
