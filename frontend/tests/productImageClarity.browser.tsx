import '../src/index.css';
import { cropRegion, decodeProductImage, processProductImage, PRODUCT_IMAGE_TARGET_BYTES, PRODUCT_IMAGE_MAX_BYTES, productImageSizeLabel,
  isJpegBytes, nextProductImageSize, PRODUCT_IMAGE_MIN_QUALITY, PRODUCT_IMAGE_START_QUALITY,
  detectProductImageType, tileCropRegion, PRODUCT_IMAGE_TILE_ASPECT } from '../src/pages/productImageProcessing.ts';

const assert = (value: unknown, message: string) => { if (!value) throw new Error(message); };
const measurements: unknown[] = [];
const results = document.getElementById('test-results')!;
const gallery = document.getElementById('root')!;
gallery.innerHTML = '<h1>Product image clarity</h1><p>Original / processed, displayed at 320px. Checkerboard indicates transparency.</p>';
const style = document.createElement('style');
style.textContent = 'body{font:16px sans-serif;background:#eee;color:#111}article{display:inline-block;vertical-align:top;width:680px;margin:8px;background:white;padding:12px}img{width:320px;height:240px;object-fit:contain;background:repeating-conic-gradient(#ddd 0% 25%,#fff 0% 50%) 0/16px 16px;margin:4px}';
document.head.append(style);
async function file(canvas: HTMLCanvasElement, type: string) {
  const blob = await new Promise<Blob>(resolve => canvas.toBlob(value => resolve(value!), type, 0.94));
  return new File([blob], 'source', { type: blob.type });
}
void (async () => {
  for (const [name, width, height, type, detail, alpha] of [
    ['Landscape label', 1200, 800, 'image/jpeg', false, false],
    ['Portrait transparent', 800, 1200, 'image/png', false, true],
    ['Detailed texture', 1024, 1024, 'image/png', true, false],
    ['WebP label', 900, 600, 'image/webp', false, false],
    ['Small source', 160, 80, 'image/jpeg', false, false],
    ['Wide label', 1600, 400, 'image/png', false, false],
  ] as const) {
    const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext('2d')!;
    if (detail) {
      const pixels = ctx.createImageData(width, height); let seed = 13;
      for (let i = 0; i < pixels.data.length; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        pixels.data[i] = i % 4 === 3 ? 255 : seed >>> 24;
      }
      ctx.putImageData(pixels, 0, 0);
    } else {
      ctx.fillStyle = '#f9edcc'; ctx.fillRect(alpha ? width / 4 : 0, 0, alpha ? width / 2 : width, height);
      ctx.fillStyle = '#176344'; ctx.fillRect(width * .3, height * .1, width * .4, height * .8);
    }
    ctx.fillStyle = '#fff'; ctx.fillRect(width * .25, height * .35, width * .5, height * .3);
    ctx.fillStyle = '#142820'; ctx.font = `bold ${Math.max(12, width / 25)}px sans-serif`;
    ctx.fillText('TEA 250g', width * .28, height * .48);
    ctx.font = `${Math.max(10, width / 40)}px sans-serif`; ctx.fillText('Rs 199 | Batch 123', width * .28, height * .57);
    const source = await file(canvas, type);
    const bitmap = await decodeProductImage(source);
    const crop = { x: 0, y: 0, size: Math.max(width, height), width, height };
    const processed = await processProductImage(bitmap, crop, source);
    const output = await decodeProductImage(processed);
    // Original-mode uploads are centre-cropped to the POS tile shape (2:1), never stretched.
    const tile = tileCropRegion(crop);
    assert(Math.abs(output.width / output.height - PRODUCT_IMAGE_TILE_ASPECT) < 0.03, `${name}: output has the 2:1 tile shape`);
    assert(output.width <= tile.width! + 0.5 && output.height <= tile.height! + 0.5, `${name}: never upscaled`);
    assert(Math.max(output.width, output.height) >= Math.min(256, Math.floor(Math.max(tile.width!, tile.height!))), `${name}: minimum usable resolution retained`);
    assert(processed.size <= PRODUCT_IMAGE_MAX_BYTES, 'Safety bound');
    assert(processed.type === 'image/jpeg' && await detectProductImageType(processed) === 'image/jpeg',
      'Every output is a real JPEG, the format the Android POS displays');
    if (tile === crop && source.size <= PRODUCT_IMAGE_TARGET_BYTES && await isJpegBytes(source)) {
      assert(processed === source, 'Small tile-shaped JPEG original is reused byte-for-byte');
    } else assert(processed !== source, 'Other sources are re-encoded as JPEG');
    const decoded = document.createElement('canvas'); decoded.width = output.width; decoded.height = output.height;
    const dctx = decoded.getContext('2d')!; dctx.drawImage(output, 0, 0);
    if (alpha) { const corner = dctx.getImageData(0, 0, 1, 1).data; assert(corner[3] === 255 && [0, 1, 2].every(channel => corner[channel]! >= 240), 'Transparent corners become white'); }
    // Compare at the normal 320px display size, including both source and encoded
    // detail. This catches severe blur or lost labels without testing encoder internals.
    // The source is compared over the same centred tile region that was kept.
    function display(image: ImageBitmap, region?: { x: number; y: number; width: number; height: number }) {
      const c = document.createElement('canvas'); c.width = 320; c.height = Math.round(320 / PRODUCT_IMAGE_TILE_ASPECT);
      // White backing matches the output, which fills transparency with white.
      const x = c.getContext('2d')!; x.fillStyle = '#ffffff'; x.fillRect(0, 0, c.width, c.height);
      x.imageSmoothingQuality = 'high';
      if (region) x.drawImage(image, region.x, region.y, region.width, region.height, 0, 0, c.width, c.height);
      else x.drawImage(image, 0, 0, c.width, c.height);
      return x.getImageData(0, 0, c.width, c.height).data;
    }
    const a = display(bitmap, { x: tile.x, y: tile.y, width: tile.width!, height: tile.height! }), b = display(output); let squared = 0;
    for (let i = 0; i < a.length; i++) squared += (a[i] - b[i]) ** 2;
    const rmse = Math.sqrt(squared / a.length);
    assert(rmse < 25, `${name}: excessive normal-display distortion (${rmse})`);
    measurements.push({ name, inputBytes: source.size, outputBytes: processed.size, dimensions: `${output.width}x${output.height}`, format: processed.type, displayRmse: Number(rmse.toFixed(2)), target: processed.size <= PRODUCT_IMAGE_TARGET_BYTES });
    const article = document.createElement('article');
    const heading = document.createElement('h2'); heading.textContent = name; article.append(heading);
    for (const f of [source, processed]) { const img = document.createElement('img'); img.src = URL.createObjectURL(f); article.append(img); }
    const caption = document.createElement('p'); caption.textContent = `${source.size} → ${processed.size} bytes · ${output.width}×${output.height} · ${productImageSizeLabel(processed)}`; article.append(caption); gallery.append(article);
    bitmap.close(); output.close();
  }
  assert(PRODUCT_IMAGE_MAX_BYTES === 30 * 1024, 'Shared product image limit is 30 KiB');

  // Byte-guided resize step: sqrt of the measured overshoot × 0.97, bounded to 3–15%.
  assert(nextProductImageSize(1000, PRODUCT_IMAGE_MAX_BYTES * 4, 256) === 750, 'Large overshoot is capped at a 25% step');
  assert(PRODUCT_IMAGE_MIN_QUALITY === 0.65 && PRODUCT_IMAGE_START_QUALITY === 0.9, 'JPEG quality range is 0.65–0.90');
  const tinyStep = nextProductImageSize(1000, PRODUCT_IMAGE_MAX_BYTES + 1, 256);
  assert(tinyStep <= 970 && tinyStep >= 965, 'Tiny overshoot still shrinks by at least 3%');
  assert(nextProductImageSize(1000, PRODUCT_IMAGE_MAX_BYTES * 1.21, 256) === 881, 'Moderate overshoot uses the byte-guided estimate');
  assert(nextProductImageSize(260, PRODUCT_IMAGE_MAX_BYTES * 4, 256) === 256, 'Resizing never goes below the minimum');
  assert(nextProductImageSize(20, PRODUCT_IMAGE_MAX_BYTES + 1, 10) === 19, 'Every step shrinks by at least one pixel');

  // Small WebP/PNG files labelled as JPEG by their extension are never reused: the Android
  // POS cannot show WebP, so they are re-encoded as real JPEGs at their native tile size.
  const flat = document.createElement('canvas'); flat.width = 400; flat.height = 200;
  const flatContext = flat.getContext('2d')!; flatContext.fillStyle = '#ffffff'; flatContext.fillRect(0, 0, 400, 300);
  flatContext.fillStyle = '#c0392b'; flatContext.fillRect(100, 60, 200, 180);
  // Count pixel writes: processing draws and encodes only; it never rewrites pixels.
  let pixelWrites = 0;
  const realPutImageData = CanvasRenderingContext2D.prototype.putImageData;
  CanvasRenderingContext2D.prototype.putImageData = function(...args: Parameters<CanvasRenderingContext2D['putImageData']>) {
    pixelWrites++; return realPutImageData.apply(this, args as never);
  } as CanvasRenderingContext2D['putImageData'];
  for (const [type, name] of [['image/webp', 'small.jpeg'], ['image/png', 'small.jpg']] as const) {
    const blob = await new Promise<Blob>(resolve => flat.toBlob(value => resolve(value!), type, 0.9));
    assert(blob.type === type && blob.size <= PRODUCT_IMAGE_MAX_BYTES, `${type} fixture fits the limit`);
    const disguised = new File([blob], name, { type: 'image/jpeg' });
    assert(!await isJpegBytes(disguised), `${type} bytes are not detected as JPEG`);
    const bitmap = await decodeProductImage(disguised);
    const result = await processProductImage(bitmap, { x: 0, y: 0, size: 400, width: 400, height: 200 }, disguised); bitmap.close();
    assert(result !== disguised && result.type === 'image/jpeg' && await isJpegBytes(result), `Small ${type} labelled JPEG is re-encoded as a real JPEG, never reused`);
    const same = new Uint8Array(await result.arrayBuffer()), original = new Uint8Array(await blob.arrayBuffer());
    assert(same.length !== original.length || same.some((byte, i) => byte !== original[i]), `${type} bytes are never stored unchanged`);
    const decoded = await decodeProductImage(result);
    assert(decoded.width === 400 && decoded.height === 200, `${type}: tile-shaped image keeps its native dimensions`); decoded.close();
  }
  assert(pixelWrites === 0, 'Native-size processing never rewrites pixels');
  const realJpeg = await file(flat, 'image/jpeg');
  assert(await isJpegBytes(realJpeg) && realJpeg.size <= PRODUCT_IMAGE_TARGET_BYTES, 'Real JPEG fixture fits the limit');
  const realBitmap = await decodeProductImage(realJpeg);
  assert(await processProductImage(realBitmap, { x: 0, y: 0, size: 400, width: 400, height: 200 }, realJpeg) === realJpeg, 'Real small JPEG is still reused byte-for-byte');
  realBitmap.close();

  // Non-tile shapes are centre-cropped to 2:1 without stretching; an explicit square crop stays square.
  const bands = document.createElement('canvas'); bands.width = bands.height = 300;
  const bandsContext = bands.getContext('2d')!;
  for (const [colour, y] of [['#ff0000', 0], ['#00ff00', 100], ['#0000ff', 200]] as const) { bandsContext.fillStyle = colour; bandsContext.fillRect(0, y, 300, 100); }
  const bandsBitmap = await createImageBitmap(bands);
  const centred = await decodeProductImage(await processProductImage(bandsBitmap, { x: 0, y: 0, size: 300, width: 300, height: 300 }));
  assert(centred.width === 300 && centred.height === 150, 'Square Original-mode image becomes a 300x150 tile, not stretched');
  const centredPixels = (() => { const c = document.createElement('canvas'); c.width = 300; c.height = 150; const x = c.getContext('2d')!; x.drawImage(centred, 0, 0); return x.getImageData(0, 0, 300, 150).data; })();
  const at = (x: number, y: number) => centredPixels.slice((y * 300 + x) * 4, (y * 300 + x) * 4 + 3);
  assert(at(150, 75)[1]! > 200 && at(150, 75)[0]! < 60, 'The centre of the image is kept');
  assert(at(150, 5)[0]! > 200 && at(150, 144)[2]! > 200, 'Equal amounts are trimmed from the top and bottom');
  centred.close();
  const square = await decodeProductImage(await processProductImage(bandsBitmap, cropRegion(300, 300, 1, 0.5, 0.5)));
  assert(square.width === square.height, 'An explicit square crop from the crop dialog stays square'); square.close(); bandsBitmap.close();

  // Photo-like source: gradient, many soft overlapping shapes and fine grain, saved as
  // lossy WebP but labelled .jpeg, like many images downloaded from search results.
  const photo = document.createElement('canvas'); photo.width = 495; photo.height = 340;
  const photoContext = photo.getContext('2d')!;
  const gradient = photoContext.createLinearGradient(0, 0, 495, 340);
  gradient.addColorStop(0, '#7a3b12'); gradient.addColorStop(0.5, '#d99a4e'); gradient.addColorStop(1, '#f3dcb0');
  photoContext.fillStyle = gradient; photoContext.fillRect(0, 0, 495, 340);
  let photoSeed = 7;
  const random = () => (photoSeed = (Math.imul(photoSeed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  for (let i = 0; i < 260; i++) {
    photoContext.fillStyle = `hsla(${20 + random() * 30}, ${40 + random() * 40}%, ${25 + random() * 50}%, 0.55)`;
    photoContext.beginPath(); photoContext.ellipse(random() * 495, random() * 340, 4 + random() * 40, 3 + random() * 25, random() * Math.PI, 0, Math.PI * 2); photoContext.fill();
  }
  const grain = photoContext.getImageData(0, 0, 495, 340);
  for (let i = 0; i < grain.data.length; i += 4) {
    const noise = (random() - 0.5) * 46;
    for (let channel = 0; channel < 3; channel++) grain.data[i + channel] = Math.max(0, Math.min(255, grain.data[i + channel]! + noise));
  }
  photoContext.putImageData(grain, 0, 0);
  const photoBlob = await new Promise<Blob>(resolve => photo.toBlob(value => resolve(value!), 'image/webp', 0.9));
  assert(photoBlob.type === 'image/webp' && photoBlob.size > PRODUCT_IMAGE_MAX_BYTES, 'Photo fixture is a WebP larger than the limit');
  const photoSource = new File([photoBlob], 'Chicken.jpeg', { type: 'image/jpeg' });
  // Record every JPEG encode to verify the quality range and resize steps actually used.
  const encodes: { width: number; quality: number; size: number }[] = [];
  const realToBlob = HTMLCanvasElement.prototype.toBlob;
  HTMLCanvasElement.prototype.toBlob = function(callback, type, quality) {
    const width = this.width;
    realToBlob.call(this, blob => { if (blob && type === 'image/jpeg') encodes.push({ width, quality: quality ?? -1, size: blob.size }); callback(blob); }, type, quality);
  };
  pixelWrites = 0; // ignore the fixture's own grain write above
  const photoBitmap = await decodeProductImage(photoSource);
  let photoOutput: File;
  try { photoOutput = await processProductImage(photoBitmap, { x: 0, y: 0, size: 495, width: 495, height: 340 }, photoSource); }
  finally { HTMLCanvasElement.prototype.toBlob = realToBlob; photoBitmap.close(); CanvasRenderingContext2D.prototype.putImageData = realPutImageData; }
  assert(pixelWrites === 0, 'Downscaled photo is not sharpened or otherwise rewritten after resampling');
  assert(photoOutput !== photoSource && photoOutput.type === 'image/jpeg' && await isJpegBytes(photoOutput), 'Mislabelled WebP photo becomes a real JPEG');
  assert(photoOutput.size > 0 && photoOutput.size <= PRODUCT_IMAGE_MAX_BYTES, 'Photo output never exceeds 30,720 bytes');
  assert(encodes.length > 0 && encodes.every(entry => entry.quality >= PRODUCT_IMAGE_MIN_QUALITY && entry.quality <= PRODUCT_IMAGE_START_QUALITY),
    'Every encode stays within the 0.65–0.90 JPEG quality range');
  assert(encodes.every(entry => Math.abs(entry.quality * 100 - Math.round(entry.quality * 100)) < 1e-9), 'Quality is searched in whole percents');
  const chosen = encodes.filter(entry => entry.size === photoOutput.size).at(-1);
  assert(chosen && chosen.quality >= PRODUCT_IMAGE_MIN_QUALITY, 'Chosen encoding respects the quality floor');
  const widths = [...new Set(encodes.map(entry => entry.width))];
  for (let i = 1; i < widths.length; i++) {
    assert(widths[i]! < widths[i - 1]! && widths[i]! >= Math.floor(widths[i - 1]! * 0.75), 'Each resize shrinks by at most 25%');
    const floorAtPrevious = encodes.find(entry => entry.width === widths[i - 1] && entry.quality === PRODUCT_IMAGE_MIN_QUALITY);
    assert(floorAtPrevious && floorAtPrevious.size > PRODUCT_IMAGE_MAX_BYTES, 'Dimensions shrink only after the quality floor does not fit');
  }
  const photoDecoded = await decodeProductImage(photoOutput);
  assert(photoDecoded.width >= 256 && photoDecoded.width <= 495 && Math.abs(photoDecoded.width / photoDecoded.height - PRODUCT_IMAGE_TILE_ASPECT) < 0.03,
    'Photo is centre-cropped to the 2:1 tile shape, never enlarged, and respects the minimum size');
  const photoMeasurement = { inputBytes: photoSource.size, outputBytes: photoOutput.size, dimensions: `${photoDecoded.width}x${photoDecoded.height}`,
    quality: Number(chosen!.quality.toFixed(3)), sizesTried: widths };
  photoDecoded.close();
  results.textContent = JSON.stringify({ passed: ['2:1 tile shape, transparency, reuse, real JPEG output for every source format, hard 30 KB limit, and display decoding',
    'Byte-guided resize steps are bounded to 3–25% and always progress',
    'Small WebP/PNG labelled JPEG are re-encoded as real JPEGs at native tile size; real small tile-shaped JPEGs are still reused',
    'Photo-like mislabelled WebP fits 30 KiB as a real JPEG tile, whole-percent quality 0.65–0.90, resizing only after the quality floor fails',
    'No sharpening or pixel rewriting: output is the resampled source encoded at the highest fitting quality'],
  measurements, photo: photoMeasurement });
})().catch(error => { results.textContent = JSON.stringify({ failed: String(error), measurements }); });
