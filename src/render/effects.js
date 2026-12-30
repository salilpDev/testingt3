// Annotations over the map: disasters, selection, vision range and the tool cursor.
import { hash } from './geom.js';

const TAU = Math.PI * 2;
const LIFE = { meteor: 7000, plague: 11000 };

export function createEffects(theme) {
  const active = []; // {kind, x, y, r, t0}
  const circle = (ctx, x, y, r) => { ctx.beginPath(); ctx.arc(x, y, Math.max(0, r), 0, TAU); };
  const cased = (ctx, width, color, dpr) => {
    ctx.strokeStyle = 'rgba(255,252,240,0.85)'; ctx.lineWidth = (width + 2) * dpr; ctx.stroke();
    ctx.strokeStyle = color; ctx.lineWidth = width * dpr; ctx.stroke();
  };

  return {
    reset() { active.length = 0; },
    add(e, now) {
      if (!LIFE[e.disaster] || !Number.isFinite(e.x) || !Number.isFinite(e.y)) return;
      if (active.length > 11) active.shift();
      active.push({ kind: e.disaster, x: e.x, y: e.y, r: e.radius > 0 ? e.radius : 8, t0: now });
    },
    // under: true draws the parts that lie on the ground, false those above the creatures.
    draw(ctx, ox, oy, ppt, dpr, now, still, under) {
      for (let i = active.length - 1; i >= 0; i--) {
        const e = active[i], age = now - e.t0, a = age / LIFE[e.kind];
        if (a >= 1) { if (!under) active.splice(i, 1); continue; }
        const x = ox + e.x * ppt, y = oy + e.y * ppt, r = e.r * ppt;
        if (e.kind === 'meteor') meteor(ctx, x, y, r, dpr, Math.max(0, age), a, still, under);
        else plague(ctx, x, y, r, dpr, Math.max(0, age), a, still, under);
      }
      ctx.globalAlpha = 1;
    },
    selection(ctx, x, y, r, dpr, now, still, alive) {
      const pulse = still || !alive ? 0 : Math.sin(now / 420) * 1.1 * dpr;
      const R = r + 4.5 * dpr + pulse;
      if (!alive) ctx.setLineDash([3 * dpr, 3 * dpr]);
      circle(ctx, x, y, R);
      cased(ctx, 1.8, theme.accent, dpr);
      ctx.setLineDash([]);
      ctx.beginPath();
      for (let k = 0; k < 4; k++) {
        const c = Math.cos(k * TAU / 4), s = Math.sin(k * TAU / 4);
        ctx.moveTo(x + c * (R + 1 * dpr), y + s * (R + 1 * dpr)); ctx.lineTo(x + c * (R + 5 * dpr), y + s * (R + 5 * dpr));
      }
      ctx.strokeStyle = theme.accent; ctx.lineWidth = 1.8 * dpr; ctx.stroke();
    },
    vision(ctx, x, y, r, dpr) {
      circle(ctx, x, y, r);
      ctx.fillStyle = theme.accent; ctx.globalAlpha = 0.055; ctx.fill();
      ctx.setLineDash([5 * dpr, 4 * dpr]);
      ctx.strokeStyle = theme.accent; ctx.globalAlpha = 0.65; ctx.lineWidth = dpr; ctx.stroke();
      ctx.setLineDash([]); ctx.globalAlpha = 1;
    },
    cursor(ctx, x, y, r, dpr) {
      circle(ctx, x, y, Math.max(3 * dpr, r));
      cased(ctx, 1.3, theme.ink, dpr);
      ctx.beginPath();
      const s = 3 * dpr;
      ctx.moveTo(x - s, y); ctx.lineTo(x + s, y); ctx.moveTo(x, y - s); ctx.lineTo(x, y + s);
      ctx.strokeStyle = theme.ink; ctx.lineWidth = dpr; ctx.stroke();
    },
  };

  function meteor(ctx, x, y, r, dpr, age, a, still, under) {
    if (under) { // scorched ground
      ctx.globalAlpha = 0.34 * (1 - a) * Math.min(1, age / 160);
      ctx.fillStyle = '#4a2c22'; circle(ctx, x, y, r * 0.62); ctx.fill();
      ctx.globalAlpha *= 0.7; circle(ctx, x, y, r); ctx.fill();
      return;
    }
    const color = '#b8400f';
    if (still) {
      ctx.globalAlpha = 1 - a; ctx.strokeStyle = color; ctx.lineWidth = 2 * dpr; circle(ctx, x, y, r); ctx.stroke();
      return;
    }
    const f = age / 420;
    if (f < 1) { // flash
      ctx.globalAlpha = 0.9 * (1 - f) * (1 - f); ctx.fillStyle = '#fff6d8';
      circle(ctx, x, y, r * (0.35 + 0.75 * f)); ctx.fill();
    }
    const w = age / 1500;
    if (w < 1) { // shock rings and ejecta, inked
      const out = 1 - Math.pow(1 - w, 3);
      ctx.strokeStyle = color;
      for (let k = 0; k < 3; k++) {
        const q = out - k * 0.16;
        if (q <= 0) continue;
        ctx.globalAlpha = (1 - w) * (0.95 - k * 0.27); ctx.lineWidth = (3 - k * 0.8) * dpr;
        circle(ctx, x, y, r * 1.45 * q); ctx.stroke();
      }
      ctx.globalAlpha = 1 - w; ctx.lineWidth = 1.6 * dpr; ctx.lineCap = 'round'; ctx.beginPath();
      for (let k = 0; k < 26; k++) {
        const t = (k + hash(k, 1) * 0.8) / 26 * TAU, l = 0.7 + 0.75 * hash(k, 2), r1 = r * l * out, r0 = r1 * (0.45 + 0.45 * w);
        ctx.moveTo(x + Math.cos(t) * r0, y + Math.sin(t) * r0); ctx.lineTo(x + Math.cos(t) * r1, y + Math.sin(t) * r1);
      }
      ctx.stroke();
    }
  }

  function plague(ctx, x, y, r, dpr, age, a, still, under) {
    const fade = Math.min(1, age / 300) * Math.min(1, (1 - a) * 3), color = '#5d5a12';
    const grow = still ? 1 : 1 - Math.pow(1 - Math.min(1, age / 700), 3), R = r * grow;
    if (under) {
      ctx.save(); circle(ctx, x, y, R); ctx.clip();
      ctx.globalAlpha = 0.16 * fade; ctx.fillStyle = '#8f8a1c'; ctx.fillRect(x - R, y - R, 2 * R, 2 * R);
      ctx.globalAlpha = 0.3 * fade; ctx.strokeStyle = color; ctx.lineWidth = dpr; ctx.beginPath();
      const step = Math.max(6 * dpr, r / 9);
      for (let d = -2 * r; d < 2 * r; d += step) { ctx.moveTo(x + d, y - r); ctx.lineTo(x + d + 2 * r, y + r); }
      ctx.stroke(); ctx.restore();
      return;
    }
    ctx.globalAlpha = fade; ctx.setLineDash([7 * dpr, 4 * dpr]);
    ctx.lineDashOffset = still ? 0 : -age / 60 * dpr;
    circle(ctx, x, y, R); cased(ctx, 1.8, color, dpr);
    ctx.setLineDash([]); ctx.lineDashOffset = 0;
  }
}
