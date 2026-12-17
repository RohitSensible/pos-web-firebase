// AI Menu Upload: prepares a menu photo for OCR in browser memory.
// The whole menu is kept (no cropping), the photo's own orientation is applied, an optional
// manual rotation is added, and oversized photos are scaled down. The selected file is not
// changed and nothing is uploaded. Product-image compression is not used here.
import { decodeProductImage } from './productImageProcessing.ts';

export const MENU_IMAGE_MAX_SIDE = 2576;
// Small photos are enlarged up to this factor: OCR reads small text better when larger.
const SMALL_IMAGE_SIDE = 1000;
const MAX_ENLARGEMENT = 2;

export type MenuRotation = 0 | 90 | 180 | 270;
export const nextMenuRotation = (rotation: MenuRotation, step: 90 | -90): MenuRotation =>
  ((rotation + step + 360) % 360) as MenuRotation;

// Output size for a decoded image: rotated, never cropped, longest side at most maxSide.
export function menuImageSize(width: number, height: number, rotation: MenuRotation, maxSide = MENU_IMAGE_MAX_SIDE) {
  const turned = rotation === 90 || rotation === 270;
  const outWidth = turned ? height : width, outHeight = turned ? width : height;
  const longest = Math.max(outWidth, outHeight);
  const scale = Math.min(maxSide / longest, longest < SMALL_IMAGE_SIDE ? MAX_ENLARGEMENT : 1);
  return { width: Math.max(1, Math.round(outWidth * scale)), height: Math.max(1, Math.round(outHeight * scale)), scale };
}

export async function prepareMenuImage(file: File, rotation: MenuRotation = 0): Promise<Blob> {
  // decodeProductImage checks the type, applies EXIF orientation and limits the pixel count.
  const image = await decodeProductImage(file);
  try {
    const size = menuImageSize(image.width, image.height, rotation);
    const canvas = document.createElement('canvas');
    canvas.width = size.width; canvas.height = size.height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Image processing is unavailable in this browser.');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.imageSmoothingEnabled = true; context.imageSmoothingQuality = 'high';
    context.translate(canvas.width / 2, canvas.height / 2);
    context.rotate(rotation * Math.PI / 180);
    const drawWidth = image.width * size.scale, drawHeight = image.height * size.scale;
    context.drawImage(image, -drawWidth / 2, -drawHeight / 2, drawWidth, drawHeight);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob
      ? resolve(blob) : reject(new Error('This photo could not be prepared. Choose another photo.')), 'image/png'));
  } finally {
    image.close();
  }
}

// ---- Helpers for a second OCR reading (images stay in memory) ----
type Box = { x0: number; y0: number; x1: number; y1: number };
const luminance = (pixels: Uint8ClampedArray, index: number) => 0.299 * pixels[index]! + 0.587 * pixels[index + 1]! + 0.114 * pixels[index + 2]!;

function otsuThreshold(values: Float32Array): number {
  const histogram = new Array<number>(256).fill(0);
  for (const value of values) histogram[Math.min(255, Math.max(0, Math.round(value)))]!++;
  let total = 0;
  for (let level = 0; level < 256; level++) total += level * histogram[level]!;
  let sumBelow = 0, countBelow = 0, best = -1, threshold = 128;
  for (let level = 0; level < 256; level++) {
    countBelow += histogram[level]!;
    if (!countBelow) continue;
    const countAbove = values.length - countBelow;
    if (!countAbove) break;
    sumBelow += level * histogram[level]!;
    const between = countBelow * countAbove * (sumBelow / countBelow - (total - sumBelow) / countAbove) ** 2;
    if (between > best) { best = between; threshold = level; }
  }
  return threshold;
}

// Light text on a dark or coloured background reads better inverted to dark on light.
// A black-on-white copy of the menu in which each pixel is compared with its own neighbourhood
// (about two text heights wide): text darker or lighter than what surrounds it becomes black.
// This makes text readable on coloured labels, price boxes, dark panels and uneven light, where
// one threshold for the whole photo loses it. The photo itself is not changed.
export function adaptiveMenuImage(image: ImageBitmap, textHeight: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  const width = canvas.width = image.width, height = canvas.height = image.height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Image processing is unavailable in this browser.');
  context.drawImage(image, 0, 0);
  const data = context.getImageData(0, 0, width, height), pixels = data.data;
  const values = new Float32Array(width * height);
  for (let index = 0; index < values.length; index++) values[index] = luminance(pixels, index * 4);
  // Running sums (an integral image) give each pixel's neighbourhood average quickly.
  const sums = new Float64Array((width + 1) * (height + 1));
  for (let y = 0; y < height; y++) {
    let row = 0;
    for (let x = 0; x < width; x++) {
      row += values[y * width + x]!;
      sums[(y + 1) * (width + 1) + x + 1] = sums[y * (width + 1) + x + 1]! + row;
    }
  }
  const half = Math.max(8, Math.round(textHeight));
  for (let y = 0; y < height; y++) {
    const top = Math.max(0, y - half), bottom = Math.min(height, y + half + 1);
    for (let x = 0; x < width; x++) {
      const left = Math.max(0, x - half), right = Math.min(width, x + half + 1);
      const area = (bottom - top) * (right - left);
      const total = sums[bottom * (width + 1) + right]! - sums[top * (width + 1) + right]! - sums[bottom * (width + 1) + left]! + sums[top * (width + 1) + left]!;
      const index = y * width + x;
      const value = Math.abs(values[index]! - total / area) > 28 ? 0 : 255;
      pixels[index * 4] = pixels[index * 4 + 1] = pixels[index * 4 + 2] = value;
    }
  }
  context.putImageData(data, 0, 0);
  return canvas;
}

// The whole photo turned clockwise by 90, 180 or 270 degrees (nothing cropped), as a PNG.
export async function rotatedMenuImage(image: ImageBitmap, degrees: 90 | 180 | 270): Promise<Blob> {
  const canvas = document.createElement('canvas');
  const turned = degrees !== 180;
  canvas.width = turned ? image.height : image.width; canvas.height = turned ? image.width : image.height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Image processing is unavailable in this browser.');
  context.translate(canvas.width / 2, canvas.height / 2);
  context.rotate(degrees * Math.PI / 180);
  context.drawImage(image, -image.width / 2, -image.height / 2);
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Image processing failed.')), 'image/png'));
}

export function invertedMenuImage(image: ImageBitmap): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = image.width; canvas.height = image.height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Image processing is unavailable in this browser.');
  context.drawImage(image, 0, 0);
  const data = context.getImageData(0, 0, canvas.width, canvas.height), pixels = data.data;
  for (let index = 0; index < pixels.length; index += 4) {
    const value = 255 - luminance(pixels, index);
    pixels[index] = pixels[index + 1] = pixels[index + 2] = value;
  }
  context.putImageData(data, 0, 0);
  return canvas;
}

// One text box (for example a heading on a coloured ribbon) enlarged and made black on white
// with its own contrast. Text-coloured areas touching the edge are the surroundings, not letters.
export function lineImageForOcr(image: ImageBitmap, box: Box, zoom = 3, pad = 4): HTMLCanvasElement {
  const sx = Math.max(0, box.x0 - pad), sy = Math.max(0, box.y0 - pad);
  const sw = Math.max(1, Math.min(image.width - sx, box.x1 - box.x0 + pad * 2)), sh = Math.max(1, Math.min(image.height - sy, box.y1 - box.y0 + pad * 2));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(sw * zoom); canvas.height = Math.round(sh * zoom);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Image processing is unavailable in this browser.');
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  const data = context.getImageData(0, 0, canvas.width, canvas.height), pixels = data.data;
  const width = canvas.width, height = canvas.height;
  const values = new Float32Array(width * height);
  for (let index = 0; index < values.length; index++) values[index] = luminance(pixels, index * 4);
  const threshold = otsuThreshold(values);
  let light = 0;
  for (const value of values) if (value > threshold) light++;
  // Letters are the smaller of the two tones.
  const lightText = light < values.length / 2;
  const text = new Uint8Array(values.length);
  for (let index = 0; index < values.length; index++) text[index] = (lightText ? values[index]! > threshold : values[index]! <= threshold) ? 1 : 0;
  const stack: number[] = [];
  for (let x = 0; x < width; x++) stack.push(x, (height - 1) * width + x);
  for (let y = 0; y < height; y++) stack.push(y * width, y * width + width - 1);
  while (stack.length) {
    const index = stack.pop()!;
    if (!text[index]) continue;
    text[index] = 0;
    const x = index % width, y = (index - x) / width;
    if (x > 0) stack.push(index - 1);
    if (x < width - 1) stack.push(index + 1);
    if (y > 0) stack.push(index - width);
    if (y < height - 1) stack.push(index + width);
  }
  for (let index = 0; index < values.length; index++) {
    const value = text[index] ? 0 : 255;
    pixels[index * 4] = pixels[index * 4 + 1] = pixels[index * 4 + 2] = value;
  }
  context.putImageData(data, 0, 0);
  return canvas;
}
