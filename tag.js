// Frosted pill + @avikaslife over the spot where a logo was removed (same look as the laptop app).
// The blur is done with OpenCV (works the same on Android and iPhone Safari).
/* global cv */
let brandImg = null;
export async function loadBrand(url) {
  const blob = await (await fetch(url)).blob();
  brandImg = await createImageBitmap(blob);
}

export function drawTag(ctx, box) {
  if (!brandImg) return;
  const W = ctx.canvas.width, H = ctx.canvas.height;
  const { x, y, w, h } = box; if (w < 8 || h < 8) return;
  const cx = x + w / 2, cy = y + h / 2, ar = brandImg.width / brandImg.height;
  let ph = Math.max(24, Math.round(h * 0.92)); const pad = ph * 0.1;
  const th = Math.round(ph - 2 * pad), tw = Math.round(th * ar);
  let pw = Math.round(Math.max(tw + 2 * pad, w * 0.92)); pw = Math.min(pw, W); ph = Math.min(ph, H);
  const x0 = Math.round(Math.min(Math.max(cx - pw / 2, 0), W - pw)), y0 = Math.round(Math.min(Math.max(cy - ph / 2, 0), H - ph));
  // blur a slightly larger area (no hard edge effects), darken a little, then keep only the pill shape
  const m = Math.round(ph * 0.3), bx0 = Math.max(0, x0 - m), by0 = Math.max(0, y0 - m), bx1 = Math.min(W, x0 + pw + m), by1 = Math.min(H, y0 + ph + m);
  const area = ctx.getImageData(bx0, by0, bx1 - bx0, by1 - by0);
  const src = cv.matFromImageData(area), dst = new cv.Mat(), sigma = Math.max(3, ph * 0.09);
  cv.GaussianBlur(src, dst, new cv.Size(0, 0), sigma, sigma, cv.BORDER_REFLECT);
  const blurred = new ImageData(new Uint8ClampedArray(dst.data), area.width, area.height); src.delete(); dst.delete();
  const d = blurred.data;
  for (let i = 0; i < d.length; i += 4) { d[i] = d[i] * 0.73 + 10 * 0.27; d[i + 1] = d[i + 1] * 0.73 + 12 * 0.27; d[i + 2] = d[i + 2] * 0.73 + 18 * 0.27; d[i + 3] = 255; }
  const tmp = new OffscreenCanvas(area.width, area.height); tmp.getContext("2d").putImageData(blurred, 0, 0);
  ctx.save();
  ctx.beginPath(); ctx.roundRect(x0, y0, pw, ph, ph * 0.17); ctx.clip();
  ctx.drawImage(tmp, bx0, by0);
  ctx.restore();
  ctx.drawImage(brandImg, x0 + (pw - tw) / 2, y0 + (ph - th) / 2, tw, th);
}
