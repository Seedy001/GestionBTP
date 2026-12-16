import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { S3PhotoStorage } from '../src/lib/photo-storage';

/**
 * Stockage réel compatible S3 (Versity S3 Gateway). Lancé par la CI (job « exploitation »),
 * qui démarre le serveur et définit S3_TEST_ENDPOINT ; sauté ailleurs.
 */
const endpoint = process.env.S3_TEST_ENDPOINT;

describe.skipIf(!endpoint)('stockage des photos S3 réel', () => {
  const storage = new S3PhotoStorage({
    endpoint,
    region: 'us-east-1',
    bucket: `test-photos-${randomUUID().slice(0, 8)}`,
    accessKeyId: process.env.S3_TEST_ACCESS_KEY ?? 'photos-dev',
    secretAccessKey: process.env.S3_TEST_SECRET_KEY ?? 'photos-dev-secret',
    forcePathStyle: true,
  });

  it('crée le compartiment avec versionnage, puis écrit et relit une photo', async () => {
    expect(await storage.ensureBucket()).toBe('created');
    expect(await storage.ensureBucket()).toBe('exists');

    const data = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
    await storage.put('entreprise/chantier/photo.jpg', data, 'image/jpeg');
    const object = await storage.get('entreprise/chantier/photo.jpg');
    expect(object?.contentType).toBe('image/jpeg');
    expect(object && Buffer.compare(object.data, data)).toBe(0);
    expect(await storage.get('entreprise/chantier/absente.jpg')).toBeNull();
  });
});
