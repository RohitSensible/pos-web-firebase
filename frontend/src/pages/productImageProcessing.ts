import { PRODUCT_IMAGE_MAX_BYTES, PRODUCT_IMAGE_TARGET_BYTES } from '../../../shared/productImageLimits.ts';
export { PRODUCT_IMAGE_MAX_BYTES, PRODUCT_IMAGE_TARGET_BYTES };

const LIMIT_LABEL = `${PRODUCT_IMAGE_MAX_BYTES / 1024} KB`;
export function productImageSizeLabel(file: Blob): string {
  return `${(file.size / 1024).toFixed(2)} KB · ${file.size <= PRODUCT_IMAGE_MAX_BYTES ? `Within ${LIMIT_LABEL} limit` : `Exceeds ${LIMIT_LABEL} limit`}`;
}
// Quality range for re-encoded product images. Output never goes below the floor.
// Measured in Chrome on real food photos: 0.65 shows no visible extra blocking over
// 0.70 at 1:1, but keeps more pixels within the byte limit.
// No sharpening is applied: at real thumbnail sizes it added grain around edges and
// cost about 6 JPEG quality points at the same dimensions, so it reduced clarity.
export const PRODUCT_IMAGE_START_QUALITY = 0.9;
export const PRODUCT_IMAGE_MIN_QUALITY = 0.65;
// WebP is the preferred output: at the same byte limit it keeps the full original
// resolution. Measured in Chrome on real food photos, full-size WebP down to about
// 0.30 looked cleaner than smaller images at higher quality (WebP softens rather
// than blocks), so its floor is lower than JPEG's.
export const PRODUCT_IMAGE_WEBP_MIN_QUALITY = 0.3;

export type ProductImageType = 'image/jpeg' | 'image/webp' | 'image/png';
// The declared type comes from the file extension, so the encoded bytes decide.
export async function detectProductImageType(file: Blob): Promise<ProductImageType | undefined> {
  const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const ascii = (start: number, end: number) => String.fromCharCode(...head.slice(start, end));
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'image/jpeg';
  if (head.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  if (head.length >= 8 && head[0] === 0x89 && ascii(1, 4) === 'PNG') return 'image/png';
  return undefined;
}
export async function isJpegBytes(file: Blob): Promise<boolean> {
  return await detectProductImageType(file) === 'image/jpeg';
}

// Browsers without a WebP encoder (Safari) silently return PNG from toBlob, so
// check the actual result each time and fall back to JPEG.
export function canEncodeWebp(): Promise<boolean> {
  const probe = document.createElement('canvas'); probe.width = probe.height = 1;
  return new Promise(resolve => probe.toBlob(blob => resolve(blob?.type === 'image/webp'), 'image/webp', 0.8));
}

// JPEG size grows roughly with pixel count, so scale the longest side by the square
// root of the measured overshoot at the quality floor, with a small safety margin.
// Each step shrinks by 3–25% and always by at least 1 px, so the loop terminates.
// The 0.97 margin can land slightly below the largest size that fits; the quality
// search then spends the spare bytes on higher quality at that size.
export function nextProductImageSize(size: number, floorBytes: number, minimumSize: number): number {
  const factor = Math.min(0.97, Math.max(0.75, Math.sqrt(PRODUCT_IMAGE_MAX_BYTES / floorBytes) * 0.97));
  return Math.max(minimumSize, Math.min(size - 1, Math.floor(size * factor)));
}
export const IMAGE_INPUT_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
export interface CropRegion { x: number; y: number; size: number; width?: number; height?: number }

export function cropRegion(width: number, height: number, zoom: number, x: number, y: number): CropRegion {
  const size = Math.min(width, height) / Math.max(1, zoom);
  return { size, x: (width - size) * Math.min(1, Math.max(0, x)), y: (height - size) * Math.min(1, Math.max(0, y)) };
}

export async function decodeProductImage(file: File): Promise<ImageBitmap> {
  if (!IMAGE_INPUT_TYPES.has(file.type)) throw new Error('Choose a JPEG, PNG, or WebP image.');
  if (file.size > 30 * 1024 * 1024) throw new Error('Choose an image smaller than 30 MB.');
  // Browser decoding applies JPEG EXIF orientation before crop coordinates are calculated.
  const image = await createImageBitmap(file, { imageOrientation: 'from-image' });
  if (image.width * image.height > 40_000_000) {
    image.close(); throw new Error('This image is too large to edit. Choose an image below 40 megapixels.');
  }
  return image;
}

function encode(canvas: HTMLCanvasElement, type = 'image/png', quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob
    ? resolve(blob) : reject(new Error('Unable to process this image. Please try another image.')), type, quality));
}

// Every upload is a WebP (or a JPEG where the browser cannot encode WebP) within the
// shared product image limit, whatever the source format. The Android POS must be
// able to display WebP product images.
export async function processProductImage(image: ImageBitmap, crop: CropRegion, source?: File): Promise<File> {
  if (source && source.size <= PRODUCT_IMAGE_TARGET_BYTES && crop.x === 0 && crop.y === 0
    && crop.width === image.width && crop.height === image.height && Math.max(image.width, image.height) <= 1600) {
    // An uncropped JPEG or WebP original that already fits is kept byte-for-byte,
    // labelled with its real type so the backend's content check accepts it.
    const actual = await detectProductImageType(source);
    if (actual === 'image/jpeg' || actual === 'image/webp') {
      return source.type === actual ? source : new File([source], source.name, { type: actual });
    }
  }
  const type = await canEncodeWebp() ? 'image/webp' : 'image/jpeg';
  const minimumQuality = type === 'image/webp' ? PRODUCT_IMAGE_WEBP_MIN_QUALITY : PRODUCT_IMAGE_MIN_QUALITY;
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Image editing is unavailable in this browser.');
  const cropWidth = crop.width ?? crop.size, cropHeight = crop.height ?? crop.size;
  const longestSide = Math.max(cropWidth, cropHeight);
  const draw = (size: number) => {
    canvas.width = Math.max(1, Math.floor(size * cropWidth / longestSide));
    canvas.height = Math.max(1, Math.floor(size * cropHeight / longestSide));
    context.imageSmoothingEnabled = true; context.imageSmoothingQuality = 'high';
    // Every candidate comes directly from the decoded original, never encoded output.
    // Honor the chosen crop or the full source proportions without stretching.
    // Transparent areas become white (as before), for both WebP and the JPEG fallback.
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, crop.x, crop.y, cropWidth, cropHeight, 0, 0, canvas.width, canvas.height);
  };
  const asFile = (blob: Blob) => {
    if (!blob.size || blob.size > PRODUCT_IMAGE_MAX_BYTES || blob.type !== type) {
      throw new Error(`Unable to prepare an image within ${LIMIT_LABEL}. Adjust the crop or choose a simpler image.`);
    }
    return new File([blob], type === 'image/webp' ? 'product.webp' : 'product.jpg', { type });
  };
  const nativeSize = Math.max(1, Math.floor(longestSide));
  // Resize from the decoded original; never return oversized output.
  const initialSize = Math.min(nativeSize, 1600);
  const minimumSize = Math.min(initialSize, 256);
  let size = initialSize;
  while (true) {
    draw(size);
    const preferred = await encode(canvas, type, PRODUCT_IMAGE_START_QUALITY);
    if (preferred.size <= PRODUCT_IMAGE_MAX_BYTES) return asFile(preferred);
    // Highest quality in [floor, start] that fits, using measured bytes only. Search
    // whole percents: browsers apply JPEG quality in whole percent; fewer encodes.
    let best = await encode(canvas, type, minimumQuality);
    if (best.size <= PRODUCT_IMAGE_MAX_BYTES) {
      let lower = Math.round(minimumQuality * 100), upper = Math.round(PRODUCT_IMAGE_START_QUALITY * 100) - 1;
      while (lower < upper) {
        const percent = Math.ceil((lower + upper) / 2);
        const candidate = await encode(canvas, type, percent / 100);
        if (candidate.size <= PRODUCT_IMAGE_MAX_BYTES) { lower = percent; best = candidate; }
        else upper = percent - 1;
      }
      return asFile(best);
    }
    if (size === minimumSize) {
      throw new Error(`Unable to prepare a clear image within ${LIMIT_LABEL}. Adjust the crop or choose a simpler image.`);
    }
    size = nextProductImageSize(size, best.size, minimumSize);
  }
}
