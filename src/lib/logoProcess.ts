/**
 * Logo des documents : à partir d'une image (logo foncé sur fond clair, ou logo transparent de n'importe quelle couleur),
 * produit deux PNG transparents recadrés : blanc (blocs foncés) et couleur du thème (fond clair). Navigateur (canvas).
 */
import type { RGB } from './pdfTheme';

export interface ProcessedLogo { white: string; dark: string; ratio: number }

/** Alpha of each pixel: the image's own transparency when it has some, else the darkness of the pixel. */
export function logoAlpha(px: Uint8ClampedArray): Uint8ClampedArray {
  const n = px.length / 4;
  let transparent = 0;
  for (let i = 0; i < n; i++) if (px[i * 4 + 3] < 245) transparent++;
  const useAlpha = transparent > n * 0.05;
  const out = new Uint8ClampedArray(n);
  for (let i = 0; i < n; i++) {
    const r = px[i * 4], g = px[i * 4 + 1], b = px[i * 4 + 2], a = px[i * 4 + 3];
    if (useAlpha) { out[i] = a; continue; }
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    out[i] = Math.max(0, Math.min(255, Math.round((235 - lum) * 1.35))) * (a / 255);
  }
  return out;
}

/** Bounding box of the visible pixels, with a small margin. */
export function logoBox(alpha: Uint8ClampedArray, w: number, h: number) {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (alpha[y * w + x] > 24) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return null;
  const m = Math.round(Math.max(x1 - x0, y1 - y0) * 0.03);
  return { x: Math.max(0, x0 - m), y: Math.max(0, y0 - m), w: Math.min(w, x1 + m + 1) - Math.max(0, x0 - m), h: Math.min(h, y1 + m + 1) - Math.max(0, y0 - m) };
}

/** Image type from the first bytes (Safari / WebKit needs a typed Blob to decode). */
export function sniffImageType(b: Uint8Array): string {
  const s = (o: number, n: number) => String.fromCharCode(...b.slice(o, o + n));
  if (b[0] === 0x89 && s(1, 3) === 'PNG') return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (s(0, 4) === 'RIFF' && s(8, 4) === 'WEBP') return 'image/webp';
  if (s(4, 4) === 'ftyp') return /avif/.test(s(8, 4)) ? 'image/avif' : 'image/heic';
  if (s(0, 3) === 'GIF') return 'image/gif';
  return 'application/octet-stream';
}

/** Decodes an image file: createImageBitmap, else an <img> element (WebKit fallback). */
async function decode(bytes: Uint8Array): Promise<CanvasImageSource & { width: number; height: number }> {
  const blob = new Blob([bytes as BlobPart], { type: sniffImageType(bytes) });
  try { return await createImageBitmap(blob); } catch { /* fallback */ }
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    await new Promise<void>((ok, ko) => { img.onload = () => ok(); img.onerror = () => ko(new Error('Image illisible : enregistrez le logo en PNG ou JPEG et réessayez.')); img.src = url; });
    return Object.assign(img, { width: img.naturalWidth, height: img.naturalHeight });
  } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
}

export async function processLogo(bytes: Uint8Array, dark: RGB): Promise<ProcessedLogo> {
  const bmp = await decode(bytes);
  const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
  const ctx = c.getContext('2d')!; ctx.drawImage(bmp, 0, 0);
  const img = ctx.getImageData(0, 0, c.width, c.height);
  const alpha = logoAlpha(img.data);
  const box = logoBox(alpha, c.width, c.height);
  if (!box) throw new Error('Logo vide : utilisez une image avec un logo visible (foncé sur fond clair, ou transparent).');
  const scale = Math.min(1, 900 / box.w);
  const W = Math.max(1, Math.round(box.w * scale)), H = Math.max(1, Math.round(box.h * scale));
  const tone = (rgb: RGB) => {
    const src = document.createElement('canvas'); src.width = box.w; src.height = box.h;
    const sctx = src.getContext('2d')!; const out = sctx.createImageData(box.w, box.h);
    for (let y = 0; y < box.h; y++) for (let x = 0; x < box.w; x++) {
      const o = (y * box.w + x) * 4; const a = alpha[(y + box.y) * c.width + x + box.x];
      out.data[o] = rgb[0]; out.data[o + 1] = rgb[1]; out.data[o + 2] = rgb[2]; out.data[o + 3] = a;
    }
    sctx.putImageData(out, 0, 0);
    const dst = document.createElement('canvas'); dst.width = W; dst.height = H;
    const dctx = dst.getContext('2d')!; dctx.imageSmoothingQuality = 'high'; dctx.drawImage(src, 0, 0, W, H);
    return dst.toDataURL('image/png');
  };
  return { white: tone([255, 255, 255]), dark: tone(dark), ratio: W / H };
}
