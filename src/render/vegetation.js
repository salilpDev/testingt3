// Food as vegetation: a soft green wash over the land, plus grass strokes when close.
// Drought dries both out.
import { WORLD_W as W, WORLD_H as H, TERRAIN as T } from '../constants.js';
import { hash } from './geom.js';

const STROKES = 5;
const jx = new Float32Array(W * H * STROKES), jy = new Float32Array(W * H * STROKES);
for (let y = 0, k = 0; y < H; y++) for (let x = 0; x < W; x++) for (let n = 0; n < STROKES; n++, k++) {
  jx[k] = x + 0.08 + 0.84 * ((n * 0.382 + hash(x, y, 60 + n) * 0.4) % 1);
  jy[k] = y + 0.15 + 0.8 * hash(x, y, 70 + n);
}

export function createVegetation() {
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  const image = g.createImageData(W, H), data = image.data;
  const shown = new Float32Array(W * H);
  let food = null, dry = 0, dryShown = 0, last = -1e9, dirty = false;

  return {
    set(f, drought) { food = f; dry = drought || 0; dirty = true; },
    reset() { last = -1e9; },
    refresh(now, terrain) {
      if (!food || !dirty || now - last < 130) return;
      const jump = now - last > 1e6 ? 1 : 0.45; // eased, so growth never flickers
      last = now;
      let moving = false;
      dryShown += (dry - dryShown) * jump;
      if (Math.abs(dry - dryShown) > 0.01) moving = true;
      const cr = 112 + 66 * dryShown, cg = 136 - 26 * dryShown, cb = 48 + 2 * dryShown;
      for (let k = 0, o = 0; k < shown.length; k++, o += 4) {
        const d = food[k] - shown[k];
        shown[k] += d * jump;
        if (d > 3 || d < -3) moving = true;
        const t = terrain[k];
        if (t < T.SAND) { data[o + 3] = 0; continue; }
        const green = t === T.GRASS || t === T.FOREST;
        const v = green ? shown[k] / 255 : 0;
        data[o] = cr; data[o + 1] = cg; data[o + 2] = cb;
        data[o + 3] = (green ? 72 * v * Math.sqrt(v) : 0) + dryShown * (green ? 48 : 24);
      }
      g.putImageData(image, 0, 0);
      dirty = moving;
    },
    draw(ctx, ox, oy, ppt, dpr, cw, ch, terrain) {
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(canvas, ox, oy, W * ppt, H * ppt);
      const css = ppt / dpr, fade = Math.min(1, (css - 12) / 6);
      if (fade <= 0) return;
      const x0 = Math.max(0, Math.floor(-ox / ppt)), x1 = Math.min(W - 1, Math.floor((cw - ox) / ppt));
      const y0 = Math.max(0, Math.floor(-oy / ppt)), y1 = Math.min(H - 1, Math.floor((ch - oy) / ppt));
      ctx.beginPath();
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const k = y * W + x;
        if (terrain[k] !== T.GRASS) continue;
        const f = shown[k] / 255 * STROKES;
        for (let n = 0; n < f; n++) {
          const grow = Math.min(1, f - n), q = k * STROKES + n;
          const px = ox + jx[q] * ppt, py = oy + jy[q] * ppt, l = (0.12 + 0.13 * grow) * ppt * grow;
          ctx.moveTo(px - l * 0.42, py - l * 0.8); ctx.lineTo(px, py); ctx.lineTo(px + l * 0.42, py - l * 0.8);
        }
      }
      ctx.strokeStyle = dryShown > 0.5 ? '#94763a' : '#6f8240';
      ctx.globalAlpha = 0.62 * fade;
      ctx.lineWidth = Math.max(1, 0.035 * ppt);
      ctx.stroke();
      ctx.globalAlpha = 1;
    },
  };
}
