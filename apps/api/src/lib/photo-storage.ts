import {
  CreateBucketCommand,
  GetBucketVersioningCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutBucketVersioningCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';

/**
 * Stockage des fichiers de photos, hors de la base (un objet par photo).
 * La base ne garde que la fiche et la clé de l'objet (photos.storage_key).
 */
export interface PhotoStorage {
  put(key: string, data: Buffer, contentType: string): Promise<void>;
  /** Renvoie null si l'objet n'existe pas. */
  get(key: string): Promise<{ data: Buffer; contentType: string } | null>;
}

export interface S3Settings {
  endpoint?: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
}

/** Stockage compatible S3 : serveur S3 local (Versity S3 Gateway), ou le stockage objet de l'hébergeur. */
export class S3PhotoStorage implements PhotoStorage {
  private readonly client: S3Client;

  constructor(private readonly settings: S3Settings) {
    this.client = new S3Client({
      endpoint: settings.endpoint,
      region: settings.region,
      forcePathStyle: settings.forcePathStyle,
      credentials: {
        accessKeyId: settings.accessKeyId,
        secretAccessKey: settings.secretAccessKey,
      },
    });
  }

  async put(key: string, data: Buffer, contentType: string): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.settings.bucket,
        Key: key,
        Body: data,
        ContentType: contentType,
      }),
    );
  }

  async get(key: string): Promise<{ data: Buffer; contentType: string } | null> {
    try {
      const object = await this.client.send(
        new GetObjectCommand({ Bucket: this.settings.bucket, Key: key }),
      );
      if (!object.Body) return null;
      const bytes = await object.Body.transformToByteArray();
      return { data: Buffer.from(bytes), contentType: object.ContentType ?? 'image/jpeg' };
    } catch (error) {
      if ((error as { name?: string }).name === 'NoSuchKey') return null;
      throw error;
    }
  }

  /**
   * Crée le compartiment s'il n'existe pas et active le versionnage : une photo écrasée ou
   * supprimée par erreur reste récupérable (voir docs/EXPLOITATION.md).
   */
  async ensureBucket(): Promise<'created' | 'exists'> {
    let result: 'created' | 'exists' = 'exists';
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.settings.bucket }));
    } catch {
      await this.client.send(new CreateBucketCommand({ Bucket: this.settings.bucket }));
      result = 'created';
    }
    try {
      await this.client.send(
        new PutBucketVersioningCommand({
          Bucket: this.settings.bucket,
          VersioningConfiguration: { Status: 'Enabled' },
        }),
      );
    } catch (error) {
      // Certaines clés n'ont pas le droit de régler le compartiment : on accepte si le
      // versionnage a déjà été activé dans la console de l'hébergeur.
      const current = await this.client
        .send(new GetBucketVersioningCommand({ Bucket: this.settings.bucket }))
        .catch(() => null);
      if (current?.Status !== 'Enabled') throw error;
    }
    return result;
  }
}

/** Stockage en mémoire (tests). */
export class MemoryPhotoStorage implements PhotoStorage {
  readonly objects = new Map<string, { data: Buffer; contentType: string }>();

  async put(key: string, data: Buffer, contentType: string): Promise<void> {
    this.objects.set(key, { data: Buffer.from(data), contentType });
  }

  async get(key: string): Promise<{ data: Buffer; contentType: string } | null> {
    return this.objects.get(key) ?? null;
  }
}

/** Réglages S3 tirés de l'environnement, ou null si le stockage des photos n'est pas configuré. */
export function s3SettingsFromEnv(env: {
  S3_ENDPOINT?: string;
  S3_REGION: string;
  S3_BUCKET?: string;
  S3_ACCESS_KEY?: string;
  S3_SECRET_KEY?: string;
  S3_FORCE_PATH_STYLE: boolean;
}): S3Settings | null {
  if (!env.S3_BUCKET || !env.S3_ACCESS_KEY || !env.S3_SECRET_KEY) return null;
  return {
    endpoint: env.S3_ENDPOINT,
    region: env.S3_REGION,
    bucket: env.S3_BUCKET,
    accessKeyId: env.S3_ACCESS_KEY,
    secretAccessKey: env.S3_SECRET_KEY,
    forcePathStyle: env.S3_FORCE_PATH_STYLE,
  };
}
