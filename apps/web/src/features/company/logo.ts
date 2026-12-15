import { MAX_LOGO_BYTES } from '@chantier/shared';

/** Taille d'une image encodée en base64 (data URL), en octets. */
export function dataUrlBytes(dataUrl: string): number {
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.floor((base64.length * 3) / 4) - padding;
}

/** Dimensions réduites pour tenir dans un carré de `max` pixels, sans agrandir. */
export function fitInside(width: number, height: number, max: number) {
  const scale = Math.min(1, max / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/**
 * Réduit le logo sur le téléphone (300 px au plus) avant l'envoi : il apparaît en en-tête des PDF.
 * PNG si l'image le permet (fond transparent gardé), JPEG sinon.
 */
export async function resizeLogo(file: File, max = 300): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const { width, height } = fitInside(bitmap.width, bitmap.height, max);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('canvas_unavailable');
  context.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  const png = canvas.toDataURL('image/png');
  if (dataUrlBytes(png) <= MAX_LOGO_BYTES) return png;
  // Image trop riche pour du PNG : JPEG sur fond blanc.
  context.globalCompositeOperation = 'destination-over';
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, width, height);
  for (const quality of [0.85, 0.7, 0.5]) {
    const jpeg = canvas.toDataURL('image/jpeg', quality);
    if (dataUrlBytes(jpeg) <= MAX_LOGO_BYTES) return jpeg;
  }
  throw new Error('logo_too_large');
}
