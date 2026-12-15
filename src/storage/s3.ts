import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import type { Readable } from 'node:stream';
import { FILES_ROUTE, claveValida, contentTypePorExtension } from './keys';
import type { StorageService, StoredFile, StoredStream } from './storage';

export interface S3Options {
  bucket: string;
  region: string;
  endpoint: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
  publicBaseUrl: string;
}

/** Neon Object Storage / S3 / Cloudflare R2 / Supabase (API compatible con S3): ideal para Vercel. */
export class S3StorageService implements StorageService {
  private readonly client: S3Client;

  constructor(
    private readonly opt: S3Options,
    private readonly apiPublicBaseUrl: string,
  ) {
    if (!opt.bucket || !opt.accessKeyId || !opt.secretAccessKey) {
      throw new Error('Faltan S3_BUCKET, S3_ACCESS_KEY_ID o S3_SECRET_ACCESS_KEY');
    }
    this.client = new S3Client({
      region: opt.region,
      endpoint: opt.endpoint || undefined,
      forcePathStyle: opt.forcePathStyle,
      credentials: { accessKeyId: opt.accessKeyId, secretAccessKey: opt.secretAccessKey },
    });
  }

  async put(key: string, body: Buffer, contentType: string): Promise<string> {
    if (!claveValida(key)) throw new Error('Clave de archivo inválida');
    await this.client.send(
      new PutObjectCommand({ Bucket: this.opt.bucket, Key: key, Body: body, ContentType: contentType }),
    );
    return key;
  }

  async get(key: string): Promise<StoredFile | null> {
    if (!claveValida(key)) return null;
    try {
      const r = await this.client.send(new GetObjectCommand({ Bucket: this.opt.bucket, Key: key }));
      if (!r.Body) return null;
      return {
        body: Buffer.from(await r.Body.transformToByteArray()),
        contentType: r.ContentType || contentTypePorExtension(key),
      };
    } catch {
      return null;
    }
  }

  async getStream(key: string): Promise<StoredStream | null> {
    if (!claveValida(key)) return null;
    try {
      const r = await this.client.send(new GetObjectCommand({ Bucket: this.opt.bucket, Key: key }));
      if (!r.Body) return null;
      return {
        body: r.Body as Readable,
        contentType: r.ContentType || contentTypePorExtension(key),
        contentLength: r.ContentLength,
      };
    } catch {
      return null;
    }
  }

  async delete(key: string): Promise<void> {
    if (!claveValida(key)) return;
    try {
      await this.client.send(new DeleteObjectCommand({ Bucket: this.opt.bucket, Key: key }));
    } catch {
      /* mejor esfuerzo */
    }
  }

  urlFor(key: string): string {
    return this.opt.publicBaseUrl
      ? `${this.opt.publicBaseUrl}/${key}`
      : `${this.apiPublicBaseUrl}${FILES_ROUTE}${key}`;
  }

  keyFromUrl(url: string): string | null {
    let key: string | null = null;
    if (this.opt.publicBaseUrl && url.startsWith(`${this.opt.publicBaseUrl}/`)) {
      key = url.slice(this.opt.publicBaseUrl.length + 1);
    } else {
      const i = url.indexOf(FILES_ROUTE);
      if (i >= 0) key = url.slice(i + FILES_ROUTE.length);
    }
    return key && claveValida(key) ? key : null;
  }
}
