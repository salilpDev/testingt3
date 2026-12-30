// Creature artwork, drawn from above and facing +x with a body length of 1.
// Small sizes come from sprite sheets; large ones are drawn directly.
const HUES = 30, FRAMES = 4, TAU = Math.PI * 2;
const CELLS = [16, 32, 48, 64, 128];
export const BODY = 0.7; // body length as a share of the sprite cell

// The gene is an ordinary color-wheel hue. Mapped to OKLCH at fixed lightness and chroma so every
// hue sits comfortably on the chart's palette.
const KNOTS = [29, 108, 142, 195, 262, 328, 389];
function okHue(h) {
  h = ((h % 360) + 360) % 360 / 60;
  const i = h | 0;
  return KNOTS[i] + (KNOTS[i + 1] - KNOTS[i]) * (h - i);
}
const colors = [0, 1].map((sp) => Array.from({ length: HUES }, (_, i) => {
  const h = okHue(i * 360 / HUES).toFixed(1);
  return sp
    ? { body: `oklch(0.53 0.155 ${h})`, dark: `oklch(0.33 0.09 ${h})`, light: `oklch(0.72 0.12 ${h})` }
    : { body: `oklch(0.60 0.105 ${h})`, dark: `oklch(0.36 0.065 ${h})`, light: `oklch(0.80 0.08 ${h})` };
}));
export const hueBucket = (h) => (Math.round(h / 360 * HUES) % HUES + HUES) % HUES;

const CASING = 'rgba(252,248,232,0.92)';

function herbivoreOutline(g) { // a rounded, heavy grazer
  g.beginPath();
  g.moveTo(0.5, 0);
  g.bezierCurveTo(0.5, 0.15, 0.32, 0.17, 0.22, 0.2);
  g.bezierCurveTo(0.05, 0.36, -0.46, 0.38, -0.46, 0);
  g.bezierCurveTo(-0.46, -0.38, 0.05, -0.36, 0.22, -0.2);
  g.bezierCurveTo(0.32, -0.17, 0.5, -0.15, 0.5, 0);
  g.closePath();
}
function predatorOutline(g) { // a lean dart with a forked rear
  g.beginPath();
  g.moveTo(0.58, 0);
  g.quadraticCurveTo(0.3, 0.09, 0.08, 0.27);
  g.quadraticCurveTo(-0.16, 0.2, -0.5, 0.3);
  g.quadraticCurveTo(-0.34, 0.1, -0.3, 0);
  g.quadraticCurveTo(-0.34, -0.1, -0.5, -0.3);
  g.quadraticCurveTo(-0.16, -0.2, 0.08, -0.27);
  g.quadraticCurveTo(0.3, -0.09, 0.58, 0);
  g.closePath();
}

// px: device px per body length. phase: 0..1 through a stride.
export function drawBody(g, species, bucket, px, phase) {
  const c = colors[species ? 1 : 0][bucket], s = Math.sin(phase * TAU);
  g.lineJoin = g.lineCap = 'round';
  const detail = px > 36, fine = px > 60;
  if (species) {
    if (detail) {
      g.strokeStyle = c.dark; g.lineWidth = 0.085;
      g.beginPath(); // legs, then tail
      for (let k = -1; k <= 1; k += 2) {
        g.moveTo(0.12, 0.16 * k); g.lineTo(0.2 + 0.09 * s * k, 0.35 * k);
        g.moveTo(-0.2, 0.13 * k); g.lineTo(-0.2 - 0.09 * s * k, 0.36 * k);
      }
      g.stroke();
      g.lineWidth = 0.07; g.beginPath(); g.moveTo(-0.28, 0);
      g.quadraticCurveTo(-0.48, 0.06 * s, -0.68, 0.13 * s); g.stroke();
    }
    predatorOutline(g);
    g.strokeStyle = CASING; g.lineWidth = Math.max(0.08, 3.2 / px); g.stroke();
    g.fillStyle = c.body; g.fill();
    g.strokeStyle = c.dark; g.lineWidth = Math.max(0.03, 0.8 / px); g.stroke();
    if (detail) {
      g.strokeStyle = c.dark; g.lineWidth = 0.045; g.beginPath();
      g.moveTo(-0.02, -0.15); g.lineTo(-0.07, 0); g.lineTo(-0.02, 0.15);
      g.moveTo(-0.17, -0.13); g.lineTo(-0.22, 0); g.lineTo(-0.17, 0.13); g.stroke();
      eyes(g, 0.27, 0.075, fine ? 0.036 : 0.045, '#fff3c4', fine);
    }
  } else {
    if (detail) {
      g.fillStyle = c.dark; g.beginPath();
      for (let k = -1; k <= 1; k += 2) {
        foot(g, 0.12 + 0.07 * s * k, 0.29 * k); foot(g, -0.26 - 0.07 * s * k, 0.31 * k);
      }
      g.fill();
      g.beginPath(); g.fillStyle = c.body; // ears
      for (let k = -1; k <= 1; k += 2) { g.moveTo(0.27, 0.19 * k); g.ellipse(0.2, 0.22 * k, 0.1, 0.055, -0.6 * k, 0, TAU); }
      g.fill(); g.strokeStyle = c.dark; g.lineWidth = 0.025; g.stroke();
    }
    herbivoreOutline(g);
    g.strokeStyle = CASING; g.lineWidth = Math.max(0.08, 3.2 / px); g.stroke();
    g.fillStyle = c.body; g.fill();
    g.strokeStyle = c.dark; g.lineWidth = Math.max(0.026, 0.75 / px); g.stroke();
    if (detail) {
      g.fillStyle = c.light; g.globalAlpha *= 0.75; g.beginPath();
      dot(g, -0.08, 0.12, 0.05); dot(g, -0.1, -0.12, 0.05); dot(g, -0.26, 0.1, 0.045); dot(g, -0.27, -0.1, 0.045); dot(g, -0.17, 0, 0.055);
      g.fill(); g.globalAlpha /= 0.75;
      eyes(g, 0.35, 0.085, 0.034, '#fffaf0', fine);
    }
  }
}
const dot = (g, x, y, r) => { g.moveTo(x + r, y); g.arc(x, y, r, 0, TAU); };
const foot = (g, x, y) => { g.moveTo(x + 0.08, y); g.ellipse(x, y, 0.08, 0.05, 0, 0, TAU); };
function eyes(g, x, y, r, color, pupils) {
  g.fillStyle = color; g.beginPath(); dot(g, x, y, r); dot(g, x, -y, r); g.fill();
  if (pupils) { g.fillStyle = '#17303b'; g.beginPath(); dot(g, x + r * 0.35, y, r * 0.55); dot(g, x + r * 0.35, -y, r * 0.55); g.fill(); }
}

export function createSprites() {
  const sheets = CELLS.map(() => null);
  function sheet(level) {
    const cell = CELLS[level], frames = cell >= 64 ? FRAMES : 1;
    const c = document.createElement('canvas');
    c.width = cell * HUES; c.height = cell * 2 * frames;
    const g = c.getContext('2d');
    for (let sp = 0; sp < 2; sp++) for (let f = 0; f < frames; f++) for (let h = 0; h < HUES; h++) {
      g.setTransform(cell * BODY, 0, 0, cell * BODY, (h + 0.5) * cell, (sp * frames + f + 0.5) * cell);
      drawBody(g, sp, h, cell * BODY, f / frames);
    }
    return (sheets[level] = { canvas: c, cell, frames });
  }
  return {
    get: (level) => sheets[level] || sheet(level),
    // Smallest sheet that is not enlarged noticeably, or -1 to draw directly.
    levelFor(lengthPx) {
      const need = lengthPx / BODY * 0.92;
      return need <= 16 ? 0 : need <= 32 ? 1 : need <= 48 ? 2 : need <= 64 ? 3 : need <= 128 ? 4 : -1;
    },
  };
}
