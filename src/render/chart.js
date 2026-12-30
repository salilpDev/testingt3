// Chart furniture drawn at screen resolution: graticule, soundings, compass rose and border.
import { WORLD_W as W, WORLD_H as H } from '../constants.js';
import { hash, valueNoise } from './geom.js';

const TAU = Math.PI * 2;

export function createChart(theme) {
  const soundings = []; // {x, y, text, minor}
  const rose = { x: 0, y: 0, r: 0 };
  const star = new Path2D(), ring = new Path2D(), half = new Path2D();
  for (const r of [1, 0.9, 0.56]) { ring.moveTo(r, 0); ring.arc(0, 0, r, 0, TAU); }
  for (let d = 0; d < 360; d += 5) {
    const a = d * TAU / 360, r0 = d % 30 === 0 ? 0.8 : d % 10 === 0 ? 0.85 : 0.9;
    ring.moveTo(Math.cos(a) * r0, Math.sin(a) * r0); ring.lineTo(Math.cos(a), Math.sin(a));
  }
  for (let k = 0; k < 8; k++) {
    const a = k * TAU / 8, l = k % 2 ? 0.5 : 0.78, w = k % 2 ? 0.07 : 0.11;
    const tx = Math.cos(a) * l, ty = Math.sin(a) * l, b = a + TAU / 8, c = a - TAU / 8;
    star.moveTo(0, 0); star.lineTo(Math.cos(b) * w, Math.sin(b) * w); star.lineTo(tx, ty); star.lineTo(Math.cos(c) * w, Math.sin(c) * w); star.closePath();
    half.moveTo(0, 0); half.lineTo(Math.cos(b) * w, Math.sin(b) * w); half.lineTo(tx, ty); half.closePath();
  }

  const placeRose = (shore) => {
    let best = 0;
    for (let y = 4; y < H - 4; y += 2) for (let x = 4; x < W - 4; x += 2) {
      const r = Math.min(shore[y * W + x] - 2, x - 2, y - 2, W - 2 - x, H - 2 - y);
      if (r > best + 0.01) { best = r; rose.x = x; rose.y = y; }
    }
    rose.r = best < 6 ? 0 : Math.min(best, 11);
  };

  return {
    rose,
    // shore: tiles to land. The rose stays put unless land reaches it.
    rebuild(shore, fresh) {
      if (fresh || (rose.r && shore[(rose.y | 0) * W + (rose.x | 0)] < rose.r + 1)) placeRose(shore);
      soundings.length = 0;
      const step = 7;
      for (let v = 0; v * step < H; v++) for (let u = 0; u * step < W; u++) {
        const x = (u + 0.2 + 0.6 * hash(u, v, 90)) * step, y = (v + 0.2 + 0.6 * hash(u, v, 91)) * step;
        if (x > W - 3 || y > H - 3 || x < 3 || y < 3) continue;
        const d = shore[(y | 0) * W + (x | 0)];
        if (d < 2.6 || (rose.r && Math.hypot(x - rose.x, y - rose.y) < rose.r + 3)) continue;
        const fathoms = Math.max(1, Math.round(d * 1.7 * (1 + 0.3 * valueNoise(x / 13, y / 13, 3)) + hash(u, v, 92) * 3 - 1));
        soundings.push({ x, y, text: String(fathoms), minor: (u + v) % 2 === 1 });
      }
    },
    drawSea(ctx, ox, oy, ppt, dpr, cw, ch) {
      const css = ppt / dpr;
      const l = Math.max(0, ox), r = Math.min(cw, ox + W * ppt), t = Math.max(0, oy), b = Math.min(ch, oy + H * ppt);
      const step = css > 22 ? 4 : css > 11 ? 8 : 16;
      ctx.beginPath();
      for (let x = step; x < W; x += step) { const p = Math.round(ox + x * ppt) + 0.5; if (p > l && p < r) { ctx.moveTo(p, t); ctx.lineTo(p, b); } }
      for (let y = step; y < H; y += step) { const p = Math.round(oy + y * ppt) + 0.5; if (p > t && p < b) { ctx.moveTo(l, p); ctx.lineTo(r, p); } }
      ctx.strokeStyle = theme.ink; ctx.globalAlpha = 0.09; ctx.lineWidth = Math.max(1, Math.round(dpr * 0.75)); ctx.stroke();

      if (rose.r) {
        const x = ox + rose.x * ppt, y = oy + rose.y * ppt, k = rose.r * ppt;
        if (x > -k && y > -k && x < cw + k && y < ch + k) {
          ctx.setTransform(k, 0, 0, k, x, y);
          ctx.strokeStyle = ctx.fillStyle = theme.accent;
          ctx.lineWidth = 0.8 * dpr / k;
          ctx.globalAlpha = 0.34; ctx.stroke(ring); ctx.stroke(star); ctx.fill(half);
          ctx.setTransform(1, 0, 0, 1, 0, 0);
        }
      }
      if (css >= 3) {
        ctx.globalAlpha = 0.8; ctx.fillStyle = '#5a93aa';
        ctx.font = `italic ${Math.round(Math.min(13, 8 + css * 0.25) * dpr)}px ${theme.font}`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        for (let i = 0; i < soundings.length; i++) {
          const s = soundings[i];
          if (s.minor && css < 7) continue;
          const x = ox + s.x * ppt, y = oy + s.y * ppt;
          if (x > -20 && y > -20 && x < cw + 20 && y < ch + 20) ctx.fillText(s.text, x, y);
        }
      }
      ctx.globalAlpha = 1;
    },
    // Paper margin and the alternating scale bar around the sheet.
    drawBorder(ctx, ox, oy, ppt, dpr, cw, ch, margin) {
      const l = Math.round(ox), t = Math.round(oy), r = Math.round(ox + W * ppt), b = Math.round(oy + H * ppt);
      if (l <= 0 && t <= 0 && r >= cw && b >= ch) return;
      const m = Math.round((margin - (margin > 20 ? 2 : 3)) * dpr); // the sheet's paper margin; desk beyond
      ctx.fillStyle = theme.desk;
      if (l > m) ctx.fillRect(0, 0, l - m, ch);
      if (r + m < cw) ctx.fillRect(r + m, 0, cw - r - m, ch);
      if (t > m) ctx.fillRect(0, 0, cw, t - m);
      if (b + m < ch) ctx.fillRect(0, b + m, cw, ch - b - m);
      ctx.fillStyle = theme.paper;
      if (l > 0) ctx.fillRect(l - m, t - m, m, b - t + 2 * m);
      if (r < cw) ctx.fillRect(r, t - m, m, b - t + 2 * m);
      if (t > 0) ctx.fillRect(l, t - m, r - l, m);
      if (b < ch) ctx.fillRect(l, b, r - l, m);
      const bar = Math.round((margin > 20 ? 4 : 3) * dpr), one = Math.max(1, Math.round(dpr));
      ctx.fillStyle = theme.ink; ctx.globalAlpha = 0.72;
      for (let x = 0, n = 0; x < W; x += 8, n++) if (n % 2) {
        const p = Math.round(ox + x * ppt), w = Math.round(ox + (x + 8) * ppt) - p;
        ctx.fillRect(p, t - bar, w, bar); ctx.fillRect(p, b, w, bar);
      }
      for (let y = 0, n = 0; y < H; y += 8, n++) if (n % 2) {
        const p = Math.round(oy + y * ppt), h = Math.round(oy + (y + 8) * ppt) - p;
        ctx.fillRect(l - bar, p, bar, h); ctx.fillRect(r, p, bar, h);
      }
      ctx.strokeStyle = theme.ink; ctx.lineWidth = one;
      const o = (one % 2) / 2;
      ctx.strokeRect(l - o, t - o, r - l + 2 * o, b - t + 2 * o);
      ctx.strokeRect(l - bar - one + o, t - bar - one + o, r - l + 2 * (bar + one - o), b - t + 2 * (bar + one - o));
      if (margin > 20) {
        ctx.globalAlpha = 0.75; ctx.fillStyle = theme.ink2;
        ctx.font = `${Math.round(10 * dpr)}px ${theme.font}`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        const off = bar + 9 * dpr;
        for (let x = 16; x < W; x += 16) { const p = ox + x * ppt; ctx.fillText(`${x}`, p, t - off); ctx.fillText(`${x}`, p, b + off); }
        for (let y = 16; y < H; y += 16) { const p = oy + y * ppt; ctx.fillText(`${y}`, l - off - 1 * dpr, p); ctx.fillText(`${y}`, r + off + 1 * dpr, p); }
      }
      ctx.globalAlpha = 1;
    },
  };
}
