/**
 * Préparation d'une photo prise sur le chantier, avant de la garder sur le téléphone :
 * réduite à 1600 px de côté et recompressée en JPEG (environ 200 à 400 Ko au lieu de 3 à 8 Mo),
 * pour tenir dans le téléphone et partir en 3G.
 */
export const PHOTO_MAX_SIDE = 1600;
export const PHOTO_QUALITY = 0.72;

export interface PreparedPhoto {
  data: ArrayBuffer;
  type: 'image/jpeg';
  width: number;
  height: number;
}

/** Dimensions réduites en gardant les proportions. */
export function fitWithin(width: number, height: number, max = PHOTO_MAX_SIDE) {
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

async function decode(
  file: Blob,
): Promise<{ source: CanvasImageSource; width: number; height: number }> {
  // createImageBitmap applique l'orientation EXIF (photo prise en portrait).
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    return { source: bitmap, width: bitmap.width, height: bitmap.height };
  }
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return { source: image, width: image.naturalWidth, height: image.naturalHeight };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function preparePhoto(file: Blob): Promise<PreparedPhoto> {
  const { source, width, height } = await decode(file);
  const size = fitWithin(width, height);
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('canvas indisponible');
  context.drawImage(source, 0, 0, size.width, size.height);
  if ('close' in source && typeof source.close === 'function') source.close();
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/jpeg', PHOTO_QUALITY),
  );
  if (!blob) throw new Error('compression impossible');
  return { data: await blob.arrayBuffer(), type: 'image/jpeg', ...size };
}
