// Camera: a world point (tiles) at the canvas center plus a scale (CSS px per tile).
// Eased toward a target; zoom keeps the world point under the pointer fixed throughout the ease.
import { WORLD_W as W, WORLD_H as H } from '../constants.js';

const MAX_SCALE = 48, CLOSE_SCALE = 14;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

export function createCamera() {
  const cam = {
    x: W / 2, y: H / 2, scale: 5,  // what is on screen now
    w: 1, h: 1, margin: 24,        // viewport size and chart-border margin, CSS px
    minScale: 1, atFit: true, settledFor: 0,
  };
  const target = { x: W / 2, y: H / 2, scale: 5 };
  const anchor = { on: false, sx: 0, sy: 0, wx: 0, wy: 0 };
  const focus = { x0: 0, y0: 0, x1: W, y1: H }; // region that fit() frames on tall screens

  const clampAxis = (v, world, view, scale) => {
    const half = view / 2 / scale, pad = cam.margin / scale;
    return world + 2 * pad <= 2 * half ? world / 2 : clamp(v, half - pad, world - half + pad);
  };
  const clampTo = (c) => {
    c.x = clampAxis(c.x, W, cam.w, c.scale);
    c.y = clampAxis(c.y, H, cam.h, c.scale);
  };
  const holdAnchor = (c) => {
    c.x = anchor.wx - (anchor.sx - cam.w / 2) / c.scale;
    c.y = anchor.wy - (anchor.sy - cam.h / 2) / c.scale;
  };
  const snap = () => { cam.x = target.x; cam.y = target.y; cam.scale = target.scale; };

  cam.setFocus = (x0, y0, x1, y1) => { focus.x0 = x0; focus.y0 = y0; focus.x1 = x1; focus.y1 = y1; };

  cam.setViewport = (w, h) => {
    cam.w = Math.max(1, w); cam.h = Math.max(1, h);
    cam.margin = Math.min(w, h) < 560 ? 12 : 26;
    cam.minScale = Math.max(0.5, Math.min((cam.w - 2 * cam.margin) / W, (cam.h - 2 * cam.margin) / H));
    if (cam.atFit) cam.fit(true);
    else {
      cam.scale = clamp(cam.scale, cam.minScale, MAX_SCALE);
      target.scale = clamp(target.scale, cam.minScale, MAX_SCALE);
      anchor.on = false;
      clampTo(target); clampTo(cam);
    }
  };

  cam.fit = (instant) => {
    anchor.on = false;
    cam.atFit = true;
    let scale = cam.minScale, x = W / 2, y = H / 2;
    if (cam.h > cam.w) { // portrait: frame the island rather than the whole sheet
      const fw = focus.x1 - focus.x0, fh = focus.y1 - focus.y0;
      scale = clamp(Math.min(cam.w / fw, cam.h / fh), cam.minScale, MAX_SCALE);
      x = (focus.x0 + focus.x1) / 2; y = (focus.y0 + focus.y1) / 2;
    }
    target.x = x; target.y = y; target.scale = scale;
    clampTo(target);
    if (instant) snap();
  };

  cam.panBy = (dx, dy) => {
    cam.atFit = false;
    if (anchor.on) { anchor.sx += dx; anchor.sy += dy; }
    cam.x -= dx / cam.scale; cam.y -= dy / cam.scale;
    clampTo(cam);
    target.x = cam.x; target.y = cam.y;
  };

  // sx, sy: canvas-relative CSS px, or null to zoom about the center (used while following).
  cam.zoomAt = (sx, sy, factor) => {
    if (!(factor > 0) || !Number.isFinite(factor)) return;
    cam.atFit = false;
    target.scale = clamp(target.scale * factor, cam.minScale, MAX_SCALE);
    if (sx == null) { anchor.on = false; return; }
    anchor.wx = cam.x + (sx - cam.w / 2) / cam.scale;
    anchor.wy = cam.y + (sy - cam.h / 2) / cam.scale;
    anchor.sx = sx; anchor.sy = sy; anchor.on = true;
  };

  /** Zooms in to a scale where single creatures can be made out; never zooms out. */
  cam.closeUp = () => {
    cam.atFit = false; anchor.on = false;
    target.scale = Math.max(target.scale, CLOSE_SCALE);
  };

  cam.moveTo = (x, y) => {
    cam.atFit = false; anchor.on = false;
    target.x = x; target.y = y;
    clampTo(target);
  };

  cam.tick = (dt, instant) => {
    const before = cam.scale;
    const k = instant ? 1 : 1 - Math.exp(-dt / 75);
    if (Math.abs(target.scale / cam.scale - 1) < 0.0006) cam.scale = target.scale;
    else cam.scale *= Math.pow(target.scale / cam.scale, k);
    if (anchor.on) {
      holdAnchor(cam);
      // Zooming in only ever shows part of the current view, so no clamp is needed until it ends;
      // clamping midway would drag the point out from under the pointer.
      if (target.scale < cam.scale) clampTo(cam);
      target.x = cam.x; target.y = cam.y;
      if (cam.scale === target.scale) anchor.on = false;
    } else {
      clampTo(target);
      const kp = instant ? 1 : 1 - Math.exp(-dt / 110);
      cam.x += (target.x - cam.x) * kp; cam.y += (target.y - cam.y) * kp;
      if (Math.abs(target.x - cam.x) * cam.scale < 0.05) cam.x = target.x;
      if (Math.abs(target.y - cam.y) * cam.scale < 0.05) cam.y = target.y;
    }
    cam.settledFor = cam.scale === before ? cam.settledFor + dt : 0;
  };
  return cam;
}
