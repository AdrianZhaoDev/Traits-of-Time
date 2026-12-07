#!/usr/bin/env node
/**
 * Chuanyue V2 — Unified PixelFX Procedural Art & VFX Asset Pipeline
 *
 * Uses the open-source MIT `pixelfx` two-buffer (`color` + `light` + 4x4 Bayer dither)
 * engine from `local/pixelfx` (zero external image APIs, zero runtime dependencies).
 *
 * Usage:
 *   node tools/generate-pixelfx-assets.mjs [--only fx|portraits|relics|bg|ui|all] [--review]
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = resolve(__dirname, "..");
const PUBLIC_ROOT = resolve(PROJECT_ROOT, "public");
const PIXELFX_ROOT = resolve(PROJECT_ROOT, "local", "pixelfx");
const REVIEW_ROOT = resolve(PROJECT_ROOT, "local", "pixelfx-review");

if (!existsSync(resolve(PIXELFX_ROOT, "src/core/index.js"))) {
  console.error(
    "Missing local/pixelfx checkout. Clone https://github.com/patch-gg/pixelfx into local/pixelfx first.",
  );
  process.exit(1);
}

const core = await import(pathToFileURL(resolve(PIXELFX_ROOT, "src/core/index.js")).href);
const pngLib = await import(pathToFileURL(resolve(PIXELFX_ROOT, "tools/lib/png.mjs")).href);

const {
  createFrame,
  clearFrame,
  createFx,
  composite,
  Painter,
  Rng,
  hex,
  fit,
  clamp,
  ease,
  TAU,
  WHITE,
  noise2,
  fbm,
} = core;
const { encodePNG } = pngLib;

// ---------------------------------------------------------------------------
// Unified Ming Woodblock + Comic Pixel Palette
// ---------------------------------------------------------------------------
const PALETTES = {
  crimson: ["#4A0B08", "#6B1410", "#BF3527", "#F06449", "#FFA885", "#FFF0D6", "#FFFFFF"],
  gold: ["#4A2B04", "#7A4B08", "#B5710E", "#D99116", "#FFDA58", "#FFFBE0", "#FFFFFF"],
  jade: ["#0A2633", "#0F3D52", "#196C8A", "#2C96B5", "#4BC0D9", "#A6EEFA", "#D6FAFF", "#FFFFFF"],
  emerald: ["#0E2E1D", "#1E5631", "#338A4E", "#5EC46D", "#A9ED9E", "#ECFFE6", "#FFFFFF"],
  paper: ["#8F7A52", "#B8A274", "#D8C899", "#EDE0BC", "#F5E9C8", "#FFF9E9", "#FFFFFF"],
  ink: ["#181210", "#241C1A", "#302826", "#4A403D", "#6E625D", "#9B8F88"],
  skin: ["#8C583A", "#B87E58", "#E0A87E", "#F5CCA3", "#FFE6C8"],
  smoke: ["#241C1A", "#4A403D", "#8F8278", "#C8BCA8", "#EDE0BC", "#FFF9E9"],
  steel: ["#1D232A", "#3A4652", "#687887", "#9DB0C0", "#D3E0EA", "#FFFFFF"],
  indigo: ["#16182E", "#292D54", "#434A7D", "#6C74AB", "#A9B2DC", "#E4E8FA"],
};

const C_INK = hex("#241C1A");
const C_INK_SOFT = hex("#302826");
const C_PAPER = hex("#F5E9C8");
const C_PAPER_BRIGHT = hex("#FFF9E9");
const C_PAPER_SHADE = hex("#D8C899");
const C_CRIMSON_DARK = hex("#6B1410");
const C_CRIMSON = hex("#BF3527");
const C_CRIMSON_BRIGHT = hex("#F06449");
const C_GOLD_DARK = hex("#7A4B08");
const C_GOLD = hex("#D99116");
const C_GOLD_BRIGHT = hex("#FFDA58");
const C_GOLD_PALE = hex("#FFFBE0");
const C_JADE_DARK = hex("#0F3D52");
const C_JADE = hex("#196C8A");
const C_JADE_BRIGHT = hex("#4BC0D9");
const C_JADE_PALE = hex("#D6FAFF");
const C_WHITE = hex("#FFFFFF");

function ensureDir(filePath) {
  mkdirSync(dirname(filePath), { recursive: true });
}

function writePngFile(filePath, w, h, rgba) {
  ensureDir(filePath);
  const buf = encodePNG(w, h, rgba);
  writeFileSync(filePath, buf);
  return buf.length;
}

function writeJsonFile(filePath, data) {
  ensureDir(filePath);
  const text = JSON.stringify(data, null, 2) + "\n";
  writeFileSync(filePath, text, "utf8");
  return Buffer.byteLength(text, "utf8");
}

/** Nearest-neighbor integer upscale for crisp contact sheets. */
function upscaleRgba(rgba, w, h, scale) {
  const sw = w * scale;
  const sh = h * scale;
  const out = new Uint8ClampedArray(sw * sh * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const si = (y * w + x) * 4;
      const r = rgba[si];
      const g = rgba[si + 1];
      const b = rgba[si + 2];
      const a = rgba[si + 3];
      for (let dy = 0; dy < scale; dy++) {
        for (let dx = 0; dx < scale; dx++) {
          const di = ((y * scale + dy) * sw + (x * scale + dx)) * 4;
          out[di] = r;
          out[di + 1] = g;
          out[di + 2] = b;
          out[di + 3] = a;
        }
      }
    }
  }
  return { w: sw, h: sh, rgba: out };
}

/** Blit src RGBA over dst RGBA with alpha blending. */
function blitOver(dst, dw, dh, src, sw, sh, ox, oy) {
  for (let y = 0; y < sh; y++) {
    const dy = oy + y;
    if (dy < 0 || dy >= dh) continue;
    for (let x = 0; x < sw; x++) {
      const dx = ox + x;
      if (dx < 0 || dx >= dw) continue;
      const si = (y * sw + x) * 4;
      const sa = src[si + 3] / 255;
      if (sa <= 0) continue;
      const di = (dy * dw + dx) * 4;
      const da = dst[di + 3] / 255;
      const oa = sa + da * (1 - sa);
      if (oa <= 0) continue;
      dst[di] = Math.round((src[si] * sa + dst[di] * da * (1 - sa)) / oa);
      dst[di + 1] = Math.round((src[si + 1] * sa + dst[di + 1] * da * (1 - sa)) / oa);
      dst[di + 2] = Math.round((src[si + 2] * sa + dst[di + 2] * da * (1 - sa)) / oa);
      dst[di + 3] = Math.round(oa * 255);
    }
  }
}

/** Draw a 1px crisp dark outline around opaque pixels in frame.color. */
function applyPixelOutline(frame, outlineColor = C_INK, eightWay = false) {
  const { w, h, color } = frame;
  const copy = new Uint32Array(color);
  const dirs = eightWay
    ? [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]]
    : [[-1, 0], [1, 0], [0, -1], [0, 1]];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if ((copy[i] >>> 24) > 20) continue;
      for (const [dx, dy] of dirs) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx >= 0 && nx < w && ny >= 0 && ny < h && (copy[ny * w + nx] >>> 24) > 20) {
          color[i] = outlineColor;
          break;
        }
      }
    }
  }
}

/**
 * Unified Modern Die-Cut Sticker Post-Pass:
 * 1) 1px dark ink outline around sprite
 * 2) 2px warm-white sticker die-cut border
 * 3) 1px subtle bottom-right shadow
 * 4) Top-left diagonal gloss sheen in light buffer
 */
function applyStickerPass(frame) {
  const { w, h, color, light } = frame;
  // Pass 1: inner 1px dark ink outline
  applyPixelOutline(frame, C_INK, false);

  // Pass 2: 2px warm-white die-cut border (dilate distance <= 2.15)
  const solid = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    if ((color[i] >>> 24) > 20) solid[i] = 1;
  }
  const stickerMask = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      if (solid[idx]) continue;
      let near = false;
      for (let dy = -2; dy <= 2 && !near; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= h) continue;
        for (let dx = -2; dx <= 2; dx++) {
          if (dx * dx + dy * dy > 5) continue;
          const nx = x + dx;
          if (nx >= 0 && nx < w && solid[ny * w + nx]) {
            near = true;
            break;
          }
        }
      }
      if (near) {
        color[idx] = C_PAPER_BRIGHT;
        stickerMask[idx] = 1;
      }
    }
  }

  // Pass 3: 1px outer comic ink rim + subtle bottom-right drop shadow
  const withBorder = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    if ((color[i] >>> 24) > 20) withBorder[i] = 1;
  }
  const shadowColor = (120 << 24) | (0x1a << 16) | (0x1c << 8) | 0x24;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      if (withBorder[idx]) continue;
      const hasUp = y > 0 && withBorder[(y - 1) * w + x];
      const hasLeft = x > 0 && withBorder[y * w + (x - 1)];
      const hasUpLeft = x > 0 && y > 0 && withBorder[(y - 1) * w + (x - 1)];
      if (hasUp || hasLeft || hasUpLeft) {
        color[idx] = shadowColor;
      }
    }
  }

  // Pass 4: subtle diagonal glossy specular band on the inner sprite pixels
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      if (!solid[idx]) continue;
      const diag = x + y;
      if ((diag >= 24 && diag <= 27) || (diag >= 31 && diag <= 32)) {
        const d = light[idx];
        const r = Math.min(255, (d & 255) + 46);
        const g = Math.min(255, ((d >>> 8) & 255) + 44);
        const b = Math.min(255, ((d >>> 16) & 255) + 38);
        light[idx] = (255 << 24) | (b << 16) | (g << 8) | r;
      }
    }
  }
}

/** Helper: draw a crisp 4-point pixel star glint. */
function drawStarGlint(p, cx, cy, r, coreCol, rimCol, glowK = 0.4) {
  if (r < 1) {
    p.dot(cx, cy, coreCol, 1);
    return;
  }
  p.line(cx - r, cy, cx + r, cy, (u) => (Math.abs(u - 0.5) < 0.25 ? coreCol : rimCol), 1);
  p.line(cx, cy - r, cx, cy + r, (u) => (Math.abs(u - 0.5) < 0.25 ? coreCol : rimCol), 1);
  if (r >= 3) {
    p.dot(cx - 1, cy - 1, rimCol, 0.9);
    p.dot(cx + 1, cy - 1, rimCol, 0.9);
    p.dot(cx - 1, cy + 1, rimCol, 0.9);
    p.dot(cx + 1, cy + 1, rimCol, 0.9);
  }
  p.px(cx, cy, WHITE);
  if (glowK > 0) p.glow(cx, cy, r * 2.2 + 2, rimCol, glowK);
}

// ---------------------------------------------------------------------------
// 1. VFX SPRITE SHEETS (pixelfx engine + custom Chuanyue effects)
// ---------------------------------------------------------------------------

/** Custom pixelfx effect: FX_MEGAPHONE_WAVE */
const fxMegaphoneWave = {
  meta: {
    id: "chuanyue/megaphone-wave",
    name: "Megaphone Wave",
    size: [128, 128],
    origin: [64, 64],
    duration: 0.95,
    loop: false,
    fps: 20,
    layer: "front",
    options: { seed: 11 },
  },
  act: {
    windup: 0.06,
    recovery: 0.22,
    hits: [{ t: 0.08, freeze: 0.07 }],
  },
  create(o) {
    const gold = fit(PALETTES.gold, 7);
    const jade = fit(PALETTES.jade, 8);
    const crim = fit(PALETTES.crimson, 7);
    const R = new Rng(o.seed ?? 11);
    const sparks = Array.from({ length: 18 }, (_, i) => {
      const a = (i / 18) * TAU + R.range(-0.14, 0.14);
      return {
        a,
        sp: R.range(72, 135),
        delay: R.range(0, 0.08),
        life: R.range(0.35, 0.72),
        size: i % 3 === 0 ? 3 : 2,
        isCyan: i % 3 === 1,
      };
    });
    const arcs = Array.from({ length: 6 }, (_, i) => ({
      a: (i / 6) * TAU + R.range(-0.25, 0.25),
      jitter: R.range(0, 100),
    }));
    let t = 0;
    return {
      update(dt) { t += dt; },
      draw(p) {
        const dur = 0.95;
        if (t >= dur - 0.02) return;
        // 1-2 frame white hero core impact
        if (t < 0.12) {
          const k = 1 - t / 0.12;
          p.circle(0, 0, 16 * ease.outExpo(t / 0.12) + 4, (d) => (d < 0.65 ? WHITE : gold[4]), k);
          p.glow(0, 0, 34 * k + 10, gold[4], 0.85 * k);
        }
        // Comic starburst rays on impact
        if (t < 0.28) {
          const u = t / 0.28;
          const k = 1 - u;
          for (let i = 0; i < 12; i++) {
            const ang = (i / 12) * TAU + 0.15;
            const r0 = 8 + 20 * ease.outQuad(u);
            const r1 = r0 + (i % 2 === 0 ? 28 : 18) * k;
            const col = i % 3 === 0 ? WHITE : i % 2 === 0 ? gold[4] : jade[4];
            p.line(Math.cos(ang) * r0, Math.sin(ang) * r0, Math.cos(ang) * r1, Math.sin(ang) * r1, col, k * 1.2);
          }
        }
        // Three expanding concentric comic shockwave rings (Gold -> Cyan -> Crimson accent)
        const rings = [
          { start: 0.0, len: 0.48, maxR: 54, w: 5.5, col: gold[4], hot: WHITE, glow: gold[4] },
          { start: 0.09, len: 0.52, maxR: 50, w: 4.0, col: jade[4], hot: jade[6], glow: jade[4] },
          { start: 0.19, len: 0.55, maxR: 44, w: 3.0, col: crim[3], hot: gold[5], glow: crim[3] },
        ];
        for (const rg of rings) {
          const u = (t - rg.start) / rg.len;
          if (u <= 0 || u >= 1) continue;
          const r = 6 + rg.maxR * ease.outQuart(u);
          const w = Math.max(1.2, rg.w * (1 - u * 0.78));
          const a = clamp((1 - u) * 1.35);
          p.ring(0, 0, r, w, (v, ang) => {
            const wave = Math.sin(ang * 8 + t * 24);
            if (u < 0.22) return WHITE;
            if (v > 0.72) return C_INK;
            return wave > 0.35 ? rg.hot : rg.col;
          }, a);
          p.glowRing(0, 0, r, 6, rg.glow, 0.45 * (1 - u));
        }
        // Crackling electric comic arcs
        if (t > 0.04 && t < 0.62) {
          const u = (t - 0.04) / 0.58;
          const fade = 1 - u;
          for (const arc of arcs) {
            const rBase = 14 + 34 * ease.outCubic(u);
            const pts = [];
            for (let s = 0; s <= 4; s++) {
              const frac = s / 4;
              const ang = arc.a + (frac - 0.5) * 0.7;
              const rr = rBase + Math.sin(t * 50 + s * 3.1 + arc.jitter) * 5 * fade;
              pts.push([Math.cos(ang) * rr, Math.sin(ang) * rr]);
            }
            p.polyline(pts, u < 0.3 ? WHITE : jade[5], fade * 1.15);
            p.glowLine(pts[0][0], pts[0][1], pts[4][0], pts[4][1], 4, jade[4], 0.35 * fade);
          }
        }
        // Flying star sparks
        for (const sp of sparks) {
          const age = t - sp.delay;
          if (age < 0 || age > sp.life) continue;
          const u = age / sp.life;
          const dist = sp.sp * (1 - Math.exp(-age * 3.4)) * 0.42;
          const x = Math.cos(sp.a) * dist;
          const y = Math.sin(sp.a) * dist;
          const sz = Math.max(1, Math.round(sp.size * (1 - u * 0.8)));
          drawStarGlint(p, x, y, sz, WHITE, sp.isCyan ? jade[4] : gold[4], 0.3 * (1 - u));
        }
      },
    };
  },
};

/** Custom pixelfx effect: FX_LIGHTER_BURN */
const fxLighterBurn = {
  meta: {
    id: "chuanyue/lighter-burn",
    name: "Lighter Burn",
    size: [112, 120],
    origin: [56, 102],
    duration: 1.0,
    loop: false,
    fps: 18,
    layer: "front",
    options: { seed: 23 },
  },
  act: {
    windup: 0.05,
    recovery: 0.2,
    hits: [{ t: 0.12, freeze: 0.04 }],
  },
  create(o) {
    const fire = fit(["#3B0B08", "#6B1410", "#BF3527", "#F06449", "#FF9A2A", "#FFDA58", "#FFFBE0", "#FFFFFF"], 8);
    const ash = fit(PALETTES.smoke, 6);
    const R = new Rng(o.seed ?? 23);
    const tongues = Array.from({ length: 16 }, (_, i) => ({
      x: R.range(-34, 34),
      y0: R.range(-4, 8),
      delay: Math.abs(i - 7.5) * 0.015 + R.range(0, 0.09),
      life: R.range(0.45, 0.78),
      rise: R.range(48, 86),
      rad: R.range(6, 13),
      wob: R.range(0, TAU),
    }));
    const embers = Array.from({ length: 24 }, () => ({
      x: R.range(-36, 36),
      y0: R.range(-10, 6),
      vx: R.range(-16, 16),
      vy: -R.range(46, 98),
      delay: R.range(0.06, 0.42),
      life: R.range(0.35, 0.56),
      hot: R.next() > 0.35,
    }));
    let t = 0;
    return {
      update(dt) { t += dt; },
      draw(p) {
        if (t >= 0.96) return;
        // Ignition sweep bar at base
        if (t < 0.24) {
          const u = t / 0.24;
          const hw = 40 * ease.outCubic(Math.min(1, u * 1.5)) * (1 - u * 0.4);
          p.beam(-hw, -2, hw, -2, 6 * (1 - u * 0.6), (uu, v) => (v < 0.45 ? WHITE : fire[5]), 1 - u * 0.7);
          p.glow(0, -4, 32 * (1 - u * 0.5), fire[4], 0.6 * (1 - u));
        }
        // Rising sharp licking pixel fire tongues with smoke wisps
        for (const tg of tongues) {
          const age = t - tg.delay;
          if (age < 0 || age > tg.life) continue;
          const u = age / tg.life;
          const rise = ease.outQuad(u) * (tg.rise + 14);
          const sway = Math.sin(age * 13 + tg.wob) * 5.0 * u;
          const cx = tg.x + sway;
          const cy = tg.y0 - rise;
          const r = tg.rad * Math.sin(Math.min(1, u) * Math.PI) * (1.2 - u * 0.35);
          if (r < 1.0) continue;
          const hFlame = r * 2.4;
          // Ash smoke puff curling off upper tip
          if (u > 0.32) {
            p.disc(cx + sway * 0.35, cy - hFlame * 0.72, r * 0.72, ash[1], (1 - u) * 0.45);
          }
          // Teardrop / pointed licking flame shader (wide base, sharp dancing tip)
          p.shade(cx - r, cy - hFlame, cx + r, cy + r * 0.7, (x, y, o) => {
            const ny = (cy - y) / hFlame; // 0 at base, 1 at tip
            if (ny < -0.35 || ny > 1) return;
            const tipSway = ny > 0 ? Math.sin(ny * 4.5 + age * 18 + tg.wob) * r * 0.28 * ny : 0;
            const halfW = ny < 0
              ? r * Math.sqrt(Math.max(0, 1 - (ny / 0.35) ** 2))
              : r * Math.pow(1 - ny, 0.78);
            const dx = Math.abs(x - (cx + tipSway));
            if (dx > halfW || halfW < 0.25) return;
            const radial = dx / halfW;
            const heat = clamp((1 - radial * 0.75) * (1 - ny * 0.55) * (1.18 - u * 0.65));
            const idx = Math.min(7, Math.max(1, Math.floor(heat * 7.8)));
            o.c = fire[idx];
            o.a = clamp((1 - u) * 1.65);
          });
          p.glow(cx, cy - r * 0.3, r * 2.0, fire[4], 0.32 * (1 - u));
        }
        // Rising glowing ash embers
        for (const em of embers) {
          const age = t - em.delay;
          if (age < 0 || age > em.life) continue;
          const u = age / em.life;
          const x = em.x + em.vx * age + Math.sin(age * 14 + em.x) * 2.5;
          const y = em.y0 + em.vy * age;
          const col = em.hot ? (u < 0.4 ? WHITE : fire[5]) : ash[3];
          p.dot(x, y, col, (1 - u) * 1.4);
          if (em.hot) p.glow(x, y, 3.5, fire[4], 0.35 * (1 - u));
        }
      },
    };
  },
};

/** Custom pixelfx effect: FX_GLUE_SEAL */
const fxGlueSeal = {
  meta: {
    id: "chuanyue/glue-seal",
    name: "Glue Seal",
    size: [96, 96],
    origin: [48, 48],
    duration: 0.85,
    loop: false,
    fps: 20,
    layer: "front",
    options: { seed: 31 },
  },
  act: {
    windup: 0.04,
    recovery: 0.18,
    hits: [{ t: 0.12, freeze: 0.06 }],
  },
  create(o) {
    const jade = fit(PALETTES.jade, 8);
    const gold = fit(PALETTES.gold, 7);
    const paper = fit(PALETTES.paper, 7);
    const R = new Rng(o.seed ?? 31);
    const glints = Array.from({ length: 8 }, (_, i) => ({
      x: Math.cos((i / 8) * TAU + 0.4) * R.range(18, 34),
      y: Math.sin((i / 8) * TAU + 0.4) * R.range(18, 34),
      delay: 0.14 + R.range(0, 0.2),
      life: R.range(0.28, 0.45),
      size: i % 2 === 0 ? 4 : 2,
    }));
    let t = 0;
    return {
      update(dt) { t += dt; },
      draw(p) {
        if (t >= 0.82) return;
        // Two diagonal adhesive tape strips slapping into an X
        const strips = [
          { start: 0.0, x0: -26, y0: -22, x1: 26, y1: 22 },
          { start: 0.08, x0: 26, y0: -22, x1: -26, y1: 22 },
        ];
        for (const st of strips) {
          const u = (t - st.start) / 0.14;
          if (u <= 0) continue;
          const prog = ease.outExpo(Math.min(1, u));
          const fade = t > 0.5 ? clamp(1 - (t - 0.5) / 0.3) : 1;
          if (fade <= 0) continue;
          const ex = st.x0 + (st.x1 - st.x0) * prog;
          const ey = st.y0 + (st.y1 - st.y0) * prog;
          p.beam(st.x0, st.y0, ex, ey, 9, (uu, v) => {
            if (v > 0.82) return C_INK;
            if (v < 0.28) return paper[6];
            return paper[4];
          }, fade);
        }
        // Metallic lock ring snap + center hero glint
        if (t >= 0.12 && t < 0.72) {
          const u = (t - 0.12) / 0.6;
          const snapR = 30 - 10 * ease.outBack(Math.min(1, u * 3));
          const fade = u > 0.6 ? clamp(1 - (u - 0.6) / 0.4) : 1;
          p.ring(0, 0, snapR, 3, (v) => (v > 0.7 ? C_INK : u < 0.2 ? WHITE : gold[4]), fade);
          p.glowRing(0, 0, snapR, 5, jade[4], 0.45 * fade);
          if (u < 0.35) {
            const k = 1 - u / 0.35;
            drawStarGlint(p, 0, 0, Math.round(14 * k) + 2, WHITE, jade[5], 0.75 * k);
          }
        }
        for (const g of glints) {
          const age = t - g.delay;
          if (age < 0 || age > g.life) continue;
          const u = age / g.life;
          const sz = Math.max(1, Math.round(g.size * Math.sin(u * Math.PI)));
          drawStarGlint(p, g.x, g.y, sz, WHITE, gold[4], 0.4 * (1 - u));
        }
      },
    };
  },
};

/** Custom pixelfx effect: FX_COMBO_BURST */
const fxComboBurst = {
  meta: {
    id: "chuanyue/combo-burst",
    name: "Combo Burst",
    size: [128, 128],
    origin: [64, 64],
    duration: 1.05,
    loop: false,
    fps: 20,
    layer: "front",
    options: { seed: 42 },
  },
  act: {
    windup: 0.04,
    recovery: 0.2,
    hits: [{ t: 0.06, freeze: 0.06 }],
  },
  create(o) {
    const gold = fit(PALETTES.gold, 7);
    const crim = fit(PALETTES.crimson, 7);
    const R = new Rng(o.seed ?? 42);
    const stars = Array.from({ length: 16 }, (_, i) => ({
      a0: (i / 16) * TAU,
      spin: (i % 2 ? 1 : -1) * R.range(1.2, 2.6),
      maxR: R.range(28, 54),
      delay: R.range(0, 0.1),
      life: R.range(0.55, 0.9),
      size: i % 3 === 0 ? 4 : 2,
      crimson: i % 4 === 0,
    }));
    let t = 0;
    return {
      update(dt) { t += dt; },
      draw(p) {
        if (t >= 1.02) return;
        // White-gold hero starburst flash
        if (t < 0.22) {
          const u = t / 0.22;
          const k = 1 - u;
          const R0 = 10 + 36 * ease.outExpo(u);
          for (let i = 0; i < 8; i++) {
            const ang = (i / 8) * TAU + t * 2.5;
            const len = (i % 2 === 0 ? R0 : R0 * 0.65) * k;
            p.beam(0, 0, Math.cos(ang) * len, Math.sin(ang) * len, 4 * k + 1, (uu) => (uu < 0.4 ? WHITE : gold[4]), k * 1.2);
          }
          p.circle(0, 0, 12 * k + 2, WHITE, k);
          p.glow(0, 0, 38 * k + 8, gold[4], 0.8 * k);
        }
        // Double golden halo rings
        for (const [delay, dur, maxR, col] of [[0.0, 0.5, 52, gold[4]], [0.1, 0.55, 42, crim[3]]]) {
          const u = (t - delay) / dur;
          if (u <= 0 || u >= 1) continue;
          const r = 6 + maxR * ease.outQuart(u);
          p.ring(0, 0, r, Math.max(1.2, 4 * (1 - u)), u < 0.2 ? WHITE : col, (1 - u) * 1.3);
          p.glowRing(0, 0, r, 5, gold[4], 0.4 * (1 - u));
        }
        // Spinning radiant stars
        for (const s of stars) {
          const age = t - s.delay;
          if (age < 0 || age > s.life) continue;
          const u = age / s.life;
          const r = s.maxR * ease.outCubic(u);
          const ang = s.a0 + s.spin * age;
          const x = Math.cos(ang) * r;
          const y = Math.sin(ang) * r;
          const sz = Math.max(1, Math.round(s.size * (1 - u * 0.65)));
          drawStarGlint(p, x, y, sz, WHITE, s.crimson ? crim[3] : gold[4], 0.35 * (1 - u));
        }
      },
    };
  },
};

/** Custom pixelfx effect: FX_BOSS_WARNING */
const fxBossWarning = {
  meta: {
    id: "chuanyue/boss-warning",
    name: "Boss Warning",
    size: [144, 120],
    origin: [72, 60],
    duration: 1.0,
    loop: false,
    fps: 20,
    layer: "front",
    options: { seed: 66 },
  },
  act: {
    windup: 0.08,
    recovery: 0.24,
    hits: [{ t: 0.1, freeze: 0.09 }],
  },
  create(o) {
    const crim = fit(PALETTES.crimson, 7);
    const gold = fit(PALETTES.gold, 7);
    const R = new Rng(o.seed ?? 66);
    const shards = Array.from({ length: 14 }, (_, i) => ({
      a: (i / 14) * TAU + R.range(-0.18, 0.18),
      sp: R.range(60, 118),
      delay: 0.08 + R.range(0, 0.1),
      life: R.range(0.4, 0.72),
    }));
    let t = 0;
    return {
      update(dt) { t += dt; },
      draw(p) {
        if (t >= 0.96) return;
        // Diagonal crimson danger slash streaks (crossed X)
        const slashes = [
          { start: 0.0, x0: -58, y0: -38, x1: 58, y1: 38 },
          { start: 0.09, x0: 58, y0: -38, x1: -58, y1: 38 },
        ];
        for (const sl of slashes) {
          const age = t - sl.start;
          if (age < 0 || age > 0.55) continue;
          const u = age / 0.55;
          const p0 = ease.outExpo(Math.min(1, u * 3.8));
          const p1 = ease.inQuad(Math.max(0, (u - 0.2) / 0.8));
          const ax = sl.x0 + (sl.x1 - sl.x0) * p1;
          const ay = sl.y0 + (sl.y1 - sl.y0) * p1;
          const bx = sl.x0 + (sl.x1 - sl.x0) * p0;
          const by = sl.y0 + (sl.y1 - sl.y0) * p0;
          const w = Math.max(1.5, 9 * (1 - u));
          p.beam(ax, ay, bx, by, w, (uu, v) => {
            if (u < 0.16 && v < 0.55) return WHITE;
            if (v > 0.78) return crim[1];
            return v < 0.35 ? crim[5] : crim[2];
          }, clamp((1 - u) * 1.4));
          p.glowLine(ax, ay, bx, by, 7, crim[3], 0.55 * (1 - u));
        }
        // Crimson shockwave ring at crossing
        if (t >= 0.08 && t < 0.68) {
          const u = (t - 0.08) / 0.6;
          const r = 8 + 48 * ease.outQuart(u);
          p.ring(0, 0, r, Math.max(1.5, 5.5 * (1 - u)), (v) => (u < 0.15 ? WHITE : v > 0.7 ? C_INK : crim[2]), (1 - u) * 1.3);
          p.glowRing(0, 0, r, 7, crim[3], 0.55 * (1 - u));
        }
        // Warning shards
        for (const s of shards) {
          const age = t - s.delay;
          if (age < 0 || age > s.life) continue;
          const u = age / s.life;
          const dist = s.sp * ease.outCubic(u) * 0.55;
          const x = Math.cos(s.a) * dist;
          const y = Math.sin(s.a) * dist;
          const tx = Math.cos(s.a) * Math.max(0, dist - 7 * (1 - u));
          const ty = Math.sin(s.a) * Math.max(0, dist - 7 * (1 - u));
          p.line(tx, ty, x, y, u < 0.3 ? gold[5] : crim[3], (1 - u) * 1.3);
          p.glow(x, y, 4, crim[3], 0.35 * (1 - u));
        }
      },
    };
  },
};

/** Custom pixelfx effect: FX_STAT_UP */
const fxStatUp = {
  meta: {
    id: "chuanyue/stat-up",
    name: "Stat Up",
    size: [64, 72],
    origin: [32, 54],
    duration: 0.75,
    loop: false,
    fps: 18,
    layer: "front",
    options: { seed: 51 },
  },
  create(o) {
    const em = fit(PALETTES.emerald, 7);
    const gold = fit(PALETTES.gold, 7);
    const R = new Rng(o.seed ?? 51);
    const motes = Array.from({ length: 12 }, (_, i) => ({
      x: R.range(-18, 18),
      y0: R.range(-2, 10),
      vy: -R.range(36, 68),
      delay: R.range(0, 0.22),
      life: R.range(0.32, 0.52),
      isGold: i % 3 === 0,
      size: i % 4 === 0 ? 3 : 2,
    }));
    let t = 0;
    return {
      update(dt) { t += dt; },
      draw(p) {
        if (t >= 0.72) return;
        // Crisp rising emerald/gold chevron arrow
        if (t < 0.48) {
          const u = t / 0.48;
          const y = 4 - 28 * ease.outCubic(u);
          const fade = clamp((1 - u) * 1.6);
          const col = u < 0.25 ? WHITE : em[3];
          p.beam(-10, y + 6, 0, y - 4, 3, col, fade);
          p.beam(10, y + 6, 0, y - 4, 3, col, fade);
          p.glow(0, y, 14, em[3], 0.45 * fade);
        }
        for (const m of motes) {
          const age = t - m.delay;
          if (age < 0 || age > m.life) continue;
          const u = age / m.life;
          const x = m.x + Math.sin(age * 10 + m.x) * 2;
          const y = m.y0 + m.vy * age;
          const sz = Math.max(1, Math.round(m.size * (1 - u * 0.6)));
          drawStarGlint(p, x, y, sz, WHITE, m.isGold ? gold[4] : em[3], 0.3 * (1 - u));
        }
      },
    };
  },
};

/** Custom pixelfx effect: FX_STAT_DOWN */
const fxStatDown = {
  meta: {
    id: "chuanyue/stat-down",
    name: "Stat Down",
    size: [64, 72],
    origin: [32, 22],
    duration: 0.75,
    loop: false,
    fps: 18,
    layer: "front",
    options: { seed: 52 },
  },
  create(o) {
    const crim = fit(PALETTES.crimson, 7);
    const R = new Rng(o.seed ?? 52);
    const shards = Array.from({ length: 12 }, (_, i) => ({
      x: R.range(-18, 18),
      y0: R.range(-8, 4),
      vx: R.range(-12, 12),
      vy: R.range(38, 72),
      delay: R.range(0, 0.2),
      life: R.range(0.32, 0.52),
      big: i % 3 === 0,
    }));
    let t = 0;
    return {
      update(dt) { t += dt; },
      draw(p) {
        if (t >= 0.72) return;
        // Downward crimson warning chevron
        if (t < 0.45) {
          const u = t / 0.45;
          const y = -4 + 26 * ease.outCubic(u);
          const fade = clamp((1 - u) * 1.6);
          const col = u < 0.22 ? WHITE : crim[3];
          p.beam(-10, y - 6, 0, y + 4, 3, col, fade);
          p.beam(10, y - 6, 0, y + 4, 3, col, fade);
          p.glow(0, y, 14, crim[2], 0.45 * fade);
        }
        // Falling crimson shards
        for (const s of shards) {
          const age = t - s.delay;
          if (age < 0 || age > s.life) continue;
          const u = age / s.life;
          const x = s.x + s.vx * age;
          const y = s.y0 + s.vy * age + 28 * age * age;
          const fade = clamp((1 - u) * 1.5);
          if (s.big) {
            p.tri(x, y - 3, x - 2.5, y + 2, x + 2.5, y + 2, u < 0.25 ? crim[5] : crim[2], fade);
          } else {
            p.line(x, y - 3, x, y + 2, crim[3], fade);
          }
          p.glow(x, y, 4, crim[2], 0.3 * (1 - u));
        }
      },
    };
  },
};

/** Custom pixelfx effect: FX_SWIPE_PUFF */
const fxSwipePuff = {
  meta: {
    id: "chuanyue/swipe-puff",
    name: "Swipe Puff",
    size: [84, 56],
    origin: [42, 28],
    duration: 0.55,
    loop: false,
    fps: 20,
    layer: "front",
    options: { seed: 61 },
  },
  create(o) {
    const paper = fit(PALETTES.paper, 7);
    const R = new Rng(o.seed ?? 61);
    const puffs = Array.from({ length: 8 }, () => ({
      x0: R.range(-12, 12),
      y0: R.range(-12, 12),
      vx: R.range(24, 62),
      vy: R.range(-16, 16),
      r: R.range(5, 11),
      delay: R.range(0, 0.08),
      life: R.range(0.28, 0.46),
    }));
    const streaks = Array.from({ length: 6 }, (_, i) => ({
      y: -14 + i * 5.5 + R.range(-1, 1),
      len: R.range(18, 34),
      x0: R.range(-24, -4),
    }));
    let t = 0;
    return {
      update(dt) { t += dt; },
      draw(p) {
        if (t >= 0.52) return;
        // Comic speed lines
        if (t < 0.26) {
          const u = t / 0.26;
          const fade = 1 - u;
          for (const st of streaks) {
            const x = st.x0 + 48 * ease.outCubic(u);
            p.line(x - st.len * fade, st.y, x, st.y, paper[6], fade * 1.1);
          }
        }
        // Soft warm paper dust puffs
        for (const pf of puffs) {
          const age = t - pf.delay;
          if (age < 0 || age > pf.life) continue;
          const u = age / pf.life;
          const x = pf.x0 + pf.vx * ease.outQuad(u) * 0.45;
          const y = pf.y0 + pf.vy * ease.outQuad(u) * 0.45;
          const r = pf.r * (0.6 + 0.7 * Math.sin(u * Math.PI));
          p.disc(x, y, r, (d) => (d < 0.55 ? paper[5] : paper[3]), (1 - u) * 0.78);
        }
      },
    };
  },
};

/** Custom seamless loop: FX_ENV_SHANBEI (drifting loess dust motes) */
const fxEnvShanbei = {
  meta: {
    id: "chuanyue/env-shanbei",
    name: "Env Shanbei Dust",
    size: [160, 120],
    origin: [80, 60],
    duration: 2.0,
    loop: true,
    fps: 12,
    layer: "back",
    options: { seed: 71 },
  },
  create(o) {
    const gold = fit(PALETTES.gold, 7);
    const paper = fit(PALETTES.paper, 7);
    const R = new Rng(o.seed ?? 71);
    const motes = Array.from({ length: 24 }, (_, i) => ({
      x0: R.range(-80, 80),
      y0: R.range(-60, 60),
      sx: i % 3 === 0 ? 1 : 0.5,
      amp: R.range(3, 9),
      ph: R.range(0, TAU),
      big: i % 5 === 0,
      warm: i % 2 === 0,
    }));
    let t = 0;
    return {
      update(dt) { t += dt; },
      draw(p) {
        const phase = (t % 2.0) / 2.0;
        for (const m of motes) {
          let x = m.x0 + phase * 160 * m.sx;
          while (x > 80) x -= 160;
          let y = m.y0 + Math.sin(phase * TAU + m.ph) * m.amp;
          const twinkle = 0.45 + 0.55 * Math.sin(phase * TAU * 2 + m.ph);
          const col = m.warm ? gold[4] : paper[4];
          if (m.big) {
            p.dot(x, y, col, twinkle * 0.8);
            p.dot(x + 1, y, paper[5], twinkle * 0.55);
            p.glow(x, y, 4, gold[4], 0.22 * twinkle);
          } else {
            p.dot(x, y, col, twinkle * 0.65);
          }
        }
      },
    };
  },
};

/** Custom seamless loop: FX_ENV_JIANGNAN (diagonal drizzle streaks) */
const fxEnvJiangnan = {
  meta: {
    id: "chuanyue/env-jiangnan",
    name: "Env Jiangnan Rain",
    size: [160, 120],
    origin: [80, 60],
    duration: 1.5,
    loop: true,
    fps: 12,
    layer: "back",
    options: { seed: 72 },
  },
  create(o) {
    const jade = fit(PALETTES.jade, 8);
    const R = new Rng(o.seed ?? 72);
    const drops = Array.from({ length: 26 }, (_, i) => ({
      x0: R.range(-80, 80),
      y0: R.range(-60, 60),
      len: i % 3 === 0 ? 11 : 7,
      near: i % 3 === 0,
    }));
    let t = 0;
    return {
      update(dt) { t += dt; },
      draw(p) {
        const phase = (t % 1.5) / 1.5;
        for (const d of drops) {
          let x = d.x0 - phase * 40;
          let y = d.y0 + phase * 120;
          while (x < -80) x += 160;
          while (y > 60) y -= 120;
          const dx = -d.len * 0.33;
          const dy = d.len;
          p.line(x, y, x + dx, y + dy, d.near ? jade[6] : jade[4], d.near ? 0.65 : 0.38);
        }
      },
    };
  },
};

/** Custom seamless loop: FX_ENV_CAPITAL (warm drifting lantern embers & snow flecks) */
const fxEnvCapital = {
  meta: {
    id: "chuanyue/env-capital",
    name: "Env Capital Embers",
    size: [160, 120],
    origin: [80, 60],
    duration: 2.0,
    loop: true,
    fps: 12,
    layer: "back",
    options: { seed: 73 },
  },
  create(o) {
    const crim = fit(PALETTES.crimson, 7);
    const gold = fit(PALETTES.gold, 7);
    const R = new Rng(o.seed ?? 73);
    const items = Array.from({ length: 24 }, (_, i) => ({
      x0: R.range(-80, 80),
      y0: R.range(-60, 60),
      ph: R.range(0, TAU),
      ember: i % 2 === 0,
      amp: R.range(4, 10),
    }));
    let t = 0;
    return {
      update(dt) { t += dt; },
      draw(p) {
        const phase = (t % 2.0) / 2.0;
        for (const it of items) {
          const x = it.x0 + Math.sin(phase * TAU + it.ph) * it.amp;
          let y = it.ember ? it.y0 - phase * 120 : it.y0 + phase * 120;
          while (y < -60) y += 120;
          while (y > 60) y -= 120;
          const pulse = 0.55 + 0.45 * Math.sin(phase * TAU * 2 + it.ph);
          if (it.ember) {
            p.dot(x, y, pulse > 0.75 ? gold[5] : crim[3], 0.8 * pulse);
            p.glow(x, y, 4.5, gold[4], 0.3 * pulse);
          } else {
            p.dot(x, y, C_PAPER_BRIGHT, 0.55 * pulse);
          }
        }
      },
    };
  },
};

async function renderFxToSheet(id, fxMod, config) {
  const fps = config.fps ?? fxMod.meta.fps ?? 20;
  const dur = config.duration ?? fxMod.meta.duration;
  const loop = config.loop ?? fxMod.meta.loop ?? false;
  const [w, h] = fxMod.meta.size;
  const [ox, oy] = fxMod.meta.origin;
  const n = Math.max(1, Math.round(dur * fps));
  const dt = 1 / fps;

  const opts = { ...(fxMod.meta.options ?? {}), ...(config.options ?? {}) };
  if (config.seed !== undefined) opts.seed = config.seed;

  const frame = createFrame(w, h);
  const inst = createFx(fxMod, { ...opts, x: ox, y: oy });

  // Warmup for loops so particles start populated seamlessly
  if (loop && config.warmup) {
    for (let i = 0; i < Math.round(config.warmup * fps); i++) inst.update(dt);
  }

  const cols = config.columns ?? Math.min(n, Math.max(4, Math.ceil(Math.sqrt(n))));
  const rows = Math.ceil(n / cols);
  const sheetW = cols * w;
  const sheetH = rows * h;
  const sheetRgba = new Uint8ClampedArray(sheetW * sheetH * 4);
  const cellRgba = new Uint8ClampedArray(w * h * 4);
  const framesMeta = [];

  for (let i = 0; i < n; i++) {
    clearFrame(frame);
    inst.draw(frame, "back");
    inst.draw(frame, "front");
    composite(frame, cellRgba, null);

    const col = i % cols;
    const row = Math.floor(i / cols);
    const dstX = col * w;
    const dstY = row * h;
    for (let y = 0; y < h; y++) {
      const srcOff = y * w * 4;
      const dstOff = ((dstY + y) * sheetW + dstX) * 4;
      sheetRgba.set(cellRgba.subarray(srcOff, srcOff + w * 4), dstOff);
    }

    framesMeta.push({
      filename: `${id}_${String(i).padStart(3, "0")}`,
      frame: { x: dstX, y: dstY, w, h },
      rotated: false,
      trimmed: false,
      spriteSourceSize: { x: 0, y: 0, w, h },
      sourceSize: { w, h },
      duration: Math.round(1000 / fps),
    });

    inst.update(dt);
  }

  const pngPath = resolve(PUBLIC_ROOT, "fx", `${id}.png`);
  const pngBytes = writePngFile(pngPath, sheetW, sheetH, sheetRgba);

  return {
    id,
    source_id: fxMod.meta.id ?? id,
    image: `./fx/${id}.png`,
    layer: config.layer ?? fxMod.meta.layer ?? "front",
    frame_size: [w, h],
    fps,
    loop,
    frame_count: n,
    duration_seconds: Number(dur.toFixed(3)),
    texture_size: [sheetW, sheetH],
    png_bytes: pngBytes,
    columns: cols,
    rows,
    pivot: [ox, oy],
    seed: opts.seed ?? 1,
    act: fxMod.act ?? config.act ?? null,
    use: config.use ?? "",
    sheet: {
      frames: framesMeta,
      meta: {
        app: "https://github.com/patch-gg/pixelfx",
        version: "2",
        image: `${id}.png`,
        format: "RGBA8888",
        size: { w: sheetW, h: sheetH },
        scale: "1",
      },
    },
  };
}

async function generateAllVfx(review) {
  console.log("[1/5] Generating PixelFX VFX sprite sheets...");
  const collectBurstMod = await import(pathToFileURL(resolve(PIXELFX_ROOT, "src/fx/pickups/collect-burst.js")).href);
  const poofMod = await import(pathToFileURL(resolve(PIXELFX_ROOT, "src/fx/spawn/poof.js")).href);
  const confettiMod = await import(pathToFileURL(resolve(PIXELFX_ROOT, "src/fx/ui/confetti.js")).href);

  // Preserve existing FX_MING_CANDLE metadata from existing data.json so candle stays compatible
  let candleEntry = null;
  const existingDataPath = resolve(PUBLIC_ROOT, "fx/data.json");
  if (existsSync(existingDataPath)) {
    const prev = JSON.parse(readFileSync(existingDataPath, "utf8"));
    candleEntry = prev.assets?.find((a) => a.id === "FX_MING_CANDLE") ?? null;
    if (candleEntry) {
      candleEntry.layer = "back";
      candleEntry.act = null;
    }
  }

  const specs = [
    [
      "FX_COLLECT_BURST",
      collectBurstMod,
      {
        fps: 18,
        duration: 1.15,
        seed: 8,
        layer: "front",
        options: { palette: ["#4A2B04", "#7A4B08", "#B5710E", "#D99116", "#FFDA58", "#FFFBE0", "#FFFFFF"] },
        use: "暴富/获得遗物反馈：Imperial Sun Gold 爆裂星辉。",
      },
    ],
    [
      "FX_COMIC_POOF",
      poofMod,
      {
        fps: 15,
        duration: 1.35,
        seed: 7,
        layer: "front",
        options: {
          palette: ["#241C1A", "#6B1410", "#F5E9C8", "#BF3527", "#FFDA58", "#FFFFFF"],
          stars: ["#FFDA58", "#FFFBE0", "#FFFFFF"],
        },
        use: "荒诞退场/翻车：漫画蓬爆纸烟与星星。",
      },
    ],
    [
      "FX_ACHIEVE_CONFETTI",
      confettiMod,
      {
        fps: 14,
        duration: 2.2,
        seed: 9,
        layer: "front",
        options: { palette: ["#BF3527", "#F06449", "#FFDA58", "#4BC0D9", "#5EC46D", "#FFF9E9"] },
        use: "通关/成就：漫天明朝节庆彩带。",
      },
    ],
    ["FX_MEGAPHONE_WAVE", fxMegaphoneWave, { use: "大喇叭喊话：同心漫画冲击波+电弧+核心闪光。" }],
    ["FX_LIGHTER_BURN", fxLighterBurn, { use: "防风打火机换牌：上涌像素火焰与火星灰烬。" }],
    ["FX_GLUE_SEAL", fxGlueSeal, { use: "502 强力胶锁指标：交叉胶带贴合+金属锁扣高光。" }],
    ["FX_COMBO_BURST", fxComboBurst, { use: "羁绊/组合技激活：放射金色星爆与旋转火花。" }],
    ["FX_BOSS_WARNING", fxBossWarning, { use: "Boss 登场警示：朱红交叉斩击波纹与碎片。" }],
    ["FX_STAT_UP", fxStatUp, { use: "指标正向飙升：翠绿/金星上升箭头。" }],
    ["FX_STAT_DOWN", fxStatDown, { use: "指标骤降告警：朱红碎片下坠。" }],
    ["FX_SWIPE_PUFF", fxSwipePuff, { use: "划牌飞出：定向速度线与暖纸尘雾。" }],
    ["FX_ENV_SHANBEI", fxEnvShanbei, { use: "陕北环境氛围（循环）：黄土微光浮尘。" }],
    ["FX_ENV_JIANGNAN", fxEnvJiangnan, { use: "江南环境氛围（循环）：斜织青瓷细雨。" }],
    ["FX_ENV_CAPITAL", fxEnvCapital, { use: "京师环境氛围（循环）：暖红宫灯火星与微雪。" }],
  ];

  const assets = [];
  if (candleEntry) assets.push(candleEntry);
  let totalBytes = 0;
  for (const [id, mod, cfg] of specs) {
    const entry = await renderFxToSheet(id, mod, cfg);
    assets.push(entry);
    totalBytes += entry.png_bytes;
  }

  const dataJson = {
    version: 2,
    assets,
    source: {
      project: "patch-gg/pixelfx",
      url: "https://github.com/patch-gg/pixelfx",
      license: "MIT",
      notice: "licenses/pixelfx.NOTICE.md",
    },
  };
  const jsonBytes = writeJsonFile(existingDataPath, dataJson);
  console.log(`  -> Wrote ${assets.length} FX entries (${(totalBytes / 1024).toFixed(1)} KB new PNGs, data.json ${(jsonBytes / 1024).toFixed(1)} KB)`);

  if (review) {
    // Render a single review montage showing the peak frame of every new FX on dark & warm paper tiles
    const previewIds = specs.map(([id]) => id);
    const tile = 136;
    const cols = 4;
    const rows = Math.ceil(previewIds.length / cols);
    const cw = cols * tile;
    const ch = rows * tile;
    const out = new Uint8ClampedArray(cw * ch * 4);
    for (let i = 0; i < cw * ch; i++) {
      out[i * 4] = 32; out[i * 4 + 1] = 25; out[i * 4 + 2] = 24; out[i * 4 + 3] = 255;
    }
    for (let idx = 0; idx < previewIds.length; idx++) {
      const [id, mod, cfg] = specs[idx];
      const [w, h] = mod.meta.size;
      const [ox, oy] = mod.meta.origin;
      const fps = cfg.fps ?? mod.meta.fps ?? 20;
      const dur = cfg.duration ?? mod.meta.duration;
      const sampleT = mod.meta.loop ? dur * 0.35 : dur * 0.24;
      const frame = createFrame(w, h);
      const opts = { ...(mod.meta.options ?? {}), ...(cfg.options ?? {}) };
      if (cfg.seed !== undefined) opts.seed = cfg.seed;
      const inst = createFx(mod, { ...opts, x: ox, y: oy });
      const steps = Math.max(1, Math.round(sampleT * fps));
      for (let s = 0; s < steps; s++) inst.update(1 / fps);
      clearFrame(frame);
      inst.draw(frame, "back");
      inst.draw(frame, "front");
      const rgba = new Uint8ClampedArray(w * h * 4);
      composite(frame, rgba, null);
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const tx = col * tile + Math.floor((tile - Math.min(tile, w)) / 2);
      const ty = row * tile + Math.floor((tile - Math.min(tile, h)) / 2);
      blitOver(out, cw, ch, rgba, w, h, tx, ty);
    }
    writePngFile(resolve(REVIEW_ROOT, "fx_contact.png"), cw, ch, out);
  }
}

// ---------------------------------------------------------------------------
// 2. 14 CHARACTER PORTRAITS (64x64 x 4 expressions = 256x64 strips)
// ---------------------------------------------------------------------------
const PORTRAIT_SPECS = [
  { key: "edict", name: "传旨官", bg: "#8F241B", rim: "#FFDA58", robe: "#BF3527", robeTrim: "#FFDA58", skin: 1, hat: "edict", prop: "scroll", beard: "none" },
  { key: "magistrate", name: "县太爷", bg: "#194A5E", rim: "#FFDA58", robe: "#293B5F", robeTrim: "#D99116", skin: 1, hat: "wusha", prop: "badge", beard: "mustache" },
  { key: "clerk", name: "师爷", bg: "#3B4A58", rim: "#D6FAFF", robe: "#415D78", robeTrim: "#D8C899", skin: 0, hat: "square", prop: "brush", beard: "goatee" },
  { key: "merchant", name: "掌柜", bg: "#1E5631", rim: "#FFDA58", robe: "#2F6B48", robeTrim: "#FFDA58", skin: 1, hat: "melon", prop: "coin", beard: "short" },
  { key: "farmer", name: "老农", bg: "#7A5428", rim: "#FFE6A8", robe: "#7D5A3C", robeTrim: "#D8C899", skin: 2, hat: "bamboo", prop: "straw", beard: "stubble" },
  { key: "doctor", name: "郎中", bg: "#196C8A", rim: "#A6EEFA", robe: "#2C7DA0", robeTrim: "#F5E9C8", skin: 0, hat: "headband_sage", prop: "gourd", beard: "long_white" },
  { key: "patrol", name: "捕快", bg: "#5C1B18", rim: "#F06449", robe: "#2B282A", robeTrim: "#BF3527", skin: 2, hat: "yamen", prop: "blade", beard: "none" },
  { key: "soldier", name: "边军", bg: "#4D3324", rim: "#FFDA58", robe: "#5A6570", robeTrim: "#BF3527", skin: 2, hat: "helmet", prop: "plume", beard: "stubble" },
  { key: "kid", name: "顽童", bg: "#B5710E", rim: "#FFFBE0", robe: "#D95D39", robeTrim: "#FFDA58", skin: 0, hat: "buns", prop: "none", beard: "none", isKid: true },
  { key: "bandit", name: "山贼", bg: "#4A1816", rim: "#F06449", robe: "#3D2B24", robeTrim: "#BF3527", skin: 2, hat: "bandana", prop: "scar", beard: "rough" },
  { key: "taoist", name: "道士", bg: "#292D54", rim: "#4BC0D9", robe: "#3A4478", robeTrim: "#FFF9E9", skin: 0, hat: "topknot", prop: "whisk", beard: "goatee" },
  { key: "beggar", name: "流民", bg: "#5E503F", rim: "#D8C899", robe: "#6E5D4B", robeTrim: "#9B8F88", skin: 2, hat: "messy", prop: "bowl", beard: "stubble" },
  { key: "craftsman", name: "匠人", bg: "#6E3B1E", rim: "#FF9A2A", robe: "#544136", robeTrim: "#196C8A", skin: 2, hat: "clothband", prop: "hammer", beard: "short" },
  { key: "scholar", name: "秀才", bg: "#2B5B6C", rim: "#FFF9E9", robe: "#D6E2DC", robeTrim: "#415D78", skin: 0, hat: "scholar", prop: "fan", beard: "none" },
];

const EXPRESSIONS_4 = ["neutral", "smirk", "sweat", "panic"];

function drawPortraitFrame(frame, spec, expr) {
  const p = new Painter(frame);
  const bgCol = hex(spec.bg);
  const bgWarm = hex("#F2E4C4");
  const rimCol = hex(spec.rim);
  const robeCol = hex(spec.robe);
  const trimCol = hex(spec.robeTrim);

  const skinRamps = [
    [hex("#C28A68"), hex("#E8B892"), hex("#FBE0C2"), hex("#FFF2E0")], // fair
    [hex("#A8704E"), hex("#D69C72"), hex("#F0C096"), hex("#FCE0BE")], // warm
    [hex("#8A5436"), hex("#B87A54"), hex("#D99B72"), hex("#EDBC96")], // tanned
  ];
  const sk = skinRamps[spec.skin ?? 1];
  const cheekCol = hex("#E88A78");

  // 1. Bright warm-tinted Ming woodblock medallion interior so dark hair/hats pop cleanly!
  p.circle(32, 33, 27.5, (d, ang) => {
    const lit = Math.cos(ang + 2.35) * 0.5 + 0.5;
    if (d < 0.52) return bgWarm;
    if (d < 0.82 && lit > 0.45) return C_PAPER;
    return bgCol;
  });
  // Subtle woodblock halftone paper texture inside medallion
  p.circle(32, 33, 24, (d) => (d < 0.65 ? bgWarm : bgCol), 0.35);
  p.glow(21, 21, 24, rimCol, 0.32);

  // 2. Shoulders & Ming cross-collar robe (交领右衽)
  const shoulderY = spec.isKid ? 48 : 46;
  const shoulderW = spec.isKid ? 15 : 19;
  p.ellipse(32, shoulderY + 12, shoulderW + 1, 16, C_INK);
  p.ellipse(32, shoulderY + 12, shoulderW, 15, (d, ang) => {
    if (d > 0.84) return C_INK_SOFT;
    const lx = Math.cos(ang) * d;
    return lx < -0.3 ? trimCol : robeCol;
  });
  p.ellipse(32, shoulderY + 12, shoulderW - 2, 13.5, robeCol);
  // Ming cross-collar V trim
  p.beam(24, shoulderY + 1, 32, shoulderY + 11, 3.2, trimCol);
  p.beam(40, shoulderY + 1, 32, shoulderY + 11, 3.2, trimCol);
  p.line(23, shoulderY + 2, 32, shoulderY + 13, C_INK);
  p.line(41, shoulderY + 2, 32, shoulderY + 13, C_INK);

  // Neck
  p.rect(28, shoulderY - 5, 8, 7, sk[0]);
  p.rect(29, shoulderY - 5, 5, 6, sk[1]);

  // 3. Head silhouette (expressive comic proportions)
  const headY = spec.isKid ? 34 : 32;
  const headRx = spec.isKid ? 11 : 12;
  const headRy = spec.isKid ? 11.5 : 13;
  // Ears
  p.circle(32 - headRx, headY + 1, 3.2, C_INK);
  p.circle(32 - headRx, headY + 1, 2.2, sk[1]);
  p.circle(32 + headRx, headY + 1, 3.2, C_INK);
  p.circle(32 + headRx, headY + 1, 2.2, sk[0]);
  // Head outline + stepped top-left lighting
  p.ellipse(32, headY, headRx + 1.2, headRy + 1.2, C_INK);
  p.ellipse(32, headY, headRx, headRy, (d, ang) => {
    const lx = Math.cos(ang) * d;
    const ly = Math.sin(ang) * d;
    if (lx + ly > 0.62) return sk[0];
    if (lx + ly < -0.45) return sk[3];
    if (lx + ly < 0.25) return sk[2];
    return sk[1];
  });
  // Subtle comic cheek blush
  p.dot(32 - 7, headY + 3, cheekCol, 0.75);
  p.dot(32 - 6, headY + 3, cheekCol, 0.75);
  p.dot(32 + 6, headY + 3, cheekCol, 0.55);
  p.dot(32 + 7, headY + 3, cheekCol, 0.55);

  // 4. Hat / Hair (distinct Ming silhouette!)
  const hatTop = headY - headRy;
  switch (spec.hat) {
    case "edict": {
      // Tall imperial eunuch gold-trimmed cap
      p.rect(21, hatTop - 9, 22, 13, C_INK);
      p.rect(22, hatTop - 8, 20, 11, C_CRIMSON_DARK);
      p.rect(23, hatTop - 7, 18, 4, C_CRIMSON);
      p.rect(22, hatTop + 1, 20, 3, C_GOLD_BRIGHT);
      p.circle(32, hatTop - 2, 3, C_GOLD_BRIGHT);
      p.px(32, hatTop - 2, C_WHITE);
      break;
    }
    case "wusha": {
      // Iconic Ming winged official black gauze hat (乌纱帽) with bold side wings
      p.rect(6, hatTop - 1, 52, 4, C_INK);
      p.rect(7, hatTop, 13, 2, hex("#434A59"));
      p.rect(44, hatTop, 13, 2, hex("#434A59"));
      p.ellipse(32, hatTop - 2, 12, 7, C_INK);
      p.ellipse(32, hatTop - 3, 10, 5.5, hex("#323640"));
      p.rect(25, hatTop - 8, 14, 5, C_INK);
      p.rect(26, hatTop - 7, 12, 3, hex("#4E5668"));
      p.rect(22, hatTop + 1, 20, 2, C_GOLD_BRIGHT);
      break;
    }
    case "square": {
      // Ming 四方平定巾
      p.rect(19, hatTop - 7, 26, 10, C_INK);
      p.rect(20, hatTop - 6, 24, 8, hex("#334454"));
      p.rect(21, hatTop - 5, 22, 3, hex("#4E677D"));
      p.rect(20, hatTop + 1, 24, 2, C_PAPER_SHADE);
      break;
    }
    case "melon": {
      // Merchant round skullcap (瓜皮帽) with gold bead
      p.ellipse(32, hatTop + 1, 13, 8, C_INK);
      p.ellipse(32, hatTop + 1, 11.5, 6.5, hex("#1E5631"));
      p.line(32, hatTop - 5, 32, hatTop + 3, C_GOLD);
      p.circle(32, hatTop - 6, 2.5, C_GOLD_BRIGHT);
      p.px(31, hatTop - 7, C_WHITE);
      break;
    }
    case "bamboo": {
      // Wide woven bamboo conical hat (斗笠)
      p.tri(32, hatTop - 11, 7, hatTop + 5, 57, hatTop + 5, C_INK);
      p.tri(32, hatTop - 9, 10, hatTop + 4, 54, hatTop + 4, hex("#D9A84E"));
      p.tri(32, hatTop - 9, 10, hatTop + 4, 32, hatTop + 4, hex("#F0C86E"));
      p.line(13, hatTop + 2, 51, hatTop + 2, hex("#9C6B28"));
      p.line(20, hatTop - 2, 44, hatTop - 2, hex("#9C6B28"));
      break;
    }
    case "headband_sage": {
      // Grey-white hair + dark cloth sage cap
      p.ellipse(32, hatTop + 2, 13, 7, C_INK);
      p.ellipse(32, hatTop + 1, 11, 5.5, hex("#D8D4CC"));
      p.rect(22, hatTop - 4, 20, 6, C_JADE_DARK);
      p.rect(24, hatTop - 3, 16, 2, C_JADE_BRIGHT);
      break;
    }
    case "yamen": {
      // Conical yamen runner hat with red tassel
      p.tri(32, hatTop - 10, 14, hatTop + 4, 50, hatTop + 4, C_INK);
      p.tri(32, hatTop - 8, 17, hatTop + 3, 47, hatTop + 3, hex("#363234"));
      p.rect(28, hatTop - 10, 8, 4, C_CRIMSON);
      p.line(32, hatTop - 10, 38, hatTop - 2, C_CRIMSON_BRIGHT);
      break;
    }
    case "helmet": {
      // Iron Ming helmet with crimson plume
      p.ellipse(32, hatTop + 1, 14, 9, C_INK);
      p.ellipse(32, hatTop + 1, 12.5, 7.5, hex("#687887"));
      p.arc(32, hatTop + 1, 11, 3, Math.PI * 1.1, Math.PI * 1.7, hex("#D3E0EA"));
      p.rect(20, hatTop + 2, 24, 3, C_INK);
      p.tri(32, hatTop - 14, 28, hatTop - 5, 36, hatTop - 5, C_CRIMSON_BRIGHT);
      p.px(32, hatTop - 12, C_GOLD_BRIGHT);
      break;
    }
    case "buns": {
      // Kid double hair buns (双髻) with crimson ribbons
      p.ellipse(32, hatTop + 2, 12, 6, C_INK);
      p.circle(20, hatTop - 2, 5, C_INK);
      p.circle(44, hatTop - 2, 5, C_INK);
      p.circle(20, hatTop - 2, 3.2, hex("#3D3230"));
      p.circle(44, hatTop - 2, 3.2, hex("#3D3230"));
      p.rect(18, hatTop + 1, 5, 2, C_CRIMSON_BRIGHT);
      p.rect(41, hatTop + 1, 5, 2, C_CRIMSON_BRIGHT);
      break;
    }
    case "bandana": {
      // Crimson bandit headscarf with trailing knot
      p.ellipse(32, hatTop + 1, 13, 7, C_INK);
      p.ellipse(32, hatTop + 1, 11.5, 5.5, C_CRIMSON);
      p.rect(20, hatTop + 1, 24, 3, C_CRIMSON_DARK);
      p.tri(44, hatTop + 1, 52, hatTop - 3, 50, hatTop + 6, C_CRIMSON_BRIGHT);
      break;
    }
    case "topknot": {
      // Taoist topknot (混元髻) with wooden pin
      p.ellipse(32, hatTop + 2, 12.5, 6, C_INK);
      p.circle(32, hatTop - 5, 5, C_INK);
      p.circle(32, hatTop - 5, 3.5, hex("#3B3330"));
      p.line(23, hatTop - 5, 41, hatTop - 5, C_GOLD_BRIGHT);
      p.px(32, hatTop - 5, C_JADE_BRIGHT);
      break;
    }
    case "messy": {
      // Spiky messy beggar hair
      p.ellipse(32, hatTop + 2, 13, 6.5, C_INK);
      for (const [bx, by] of [[20, -4], [26, -7], [33, -8], [40, -6], [44, -2]]) {
        p.tri(bx, hatTop + by, bx - 4, hatTop + 3, bx + 4, hatTop + 3, C_INK);
      }
      break;
    }
    case "clothband": {
      // Craftsman indigo cloth headband (抹额)
      p.ellipse(32, hatTop + 2, 12.5, 6.5, C_INK);
      p.rect(19, hatTop, 26, 5, C_JADE_DARK);
      p.rect(20, hatTop + 1, 24, 2, C_JADE_BRIGHT);
      break;
    }
    case "scholar": {
      // Tall Ming scholar cap (儒巾)
      p.rect(21, hatTop - 9, 22, 12, C_INK);
      p.rect(22, hatTop - 8, 20, 10, hex("#2A3B4C"));
      p.rect(23, hatTop - 7, 18, 3, hex("#4A667E"));
      p.rect(21, hatTop + 1, 22, 2, C_PAPER_BRIGHT);
      break;
    }
  }

  // 5. Facial features & 4 distinct expressions!
  const eyeY = headY - 1;
  const mouthY = headY + 6;
  const lx = 27;
  const rx = 37;

  if (expr === "neutral") {
    // Crisp expressive eyes with white glint
    p.rect(lx - 1, eyeY - 1, 3, 3, C_INK);
    p.rect(rx - 1, eyeY - 1, 3, 3, C_INK);
    p.px(lx - 1, eyeY - 1, C_WHITE);
    p.px(rx - 1, eyeY - 1, C_WHITE);
    // Brows
    p.line(lx - 3, eyeY - 4, lx + 2, eyeY - 4, C_INK);
    p.line(rx - 2, eyeY - 4, rx + 3, eyeY - 4, C_INK);
    // Composed mouth
    p.line(29, mouthY, 35, mouthY, C_INK);
  } else if (expr === "smirk") {
    // Sly half-lidded eyes
    p.rect(lx - 2, eyeY, 4, 2, C_INK);
    p.rect(rx - 2, eyeY, 4, 2, C_INK);
    p.px(lx - 1, eyeY, C_WHITE);
    p.px(rx - 1, eyeY, C_WHITE);
    // Asymmetric cocky brows
    p.line(lx - 3, eyeY - 3, lx + 2, eyeY - 4, C_INK);
    p.line(rx - 2, eyeY - 5, rx + 3, eyeY - 3, C_INK);
    // Confident curved grin
    p.line(28, mouthY, 34, mouthY, C_INK);
    p.line(34, mouthY, 37, mouthY - 2, C_INK);
    p.px(32, mouthY + 1, C_WHITE);
  } else if (expr === "sweat") {
    // Worried wide eyes glancing sideways
    p.rect(lx - 2, eyeY - 2, 4, 4, C_WHITE);
    p.rect(rx - 2, eyeY - 2, 4, 4, C_WHITE);
    p.rect(lx, eyeY - 1, 2, 2, C_INK);
    p.rect(rx, eyeY - 1, 2, 2, C_INK);
    // Furrowed worried brows
    p.line(lx - 3, eyeY - 3, lx + 2, eyeY - 5, C_INK);
    p.line(rx - 2, eyeY - 5, rx + 3, eyeY - 3, C_INK);
    // Wavy tense mouth
    p.polyline([[28, mouthY + 1], [30, mouthY - 1], [33, mouthY + 1], [36, mouthY - 1]], C_INK);
    // Bright cyan comic sweatdrop on right temple
    p.tri(43, headY - 6, 40, headY - 1, 46, headY - 1, C_INK);
    p.circle(43, headY, 3.2, C_INK);
    p.tri(43, headY - 5, 41, headY - 1, 45, headY - 1, C_JADE_BRIGHT);
    p.circle(43, headY, 2.2, C_JADE_BRIGHT);
    p.px(42, headY - 1, C_WHITE);
    p.glow(43, headY, 5, C_JADE_BRIGHT, 0.35);
  } else if (expr === "panic") {
    // Huge white comic shock eyes with tiny pupils
    p.circle(lx, eyeY, 3.2, C_INK);
    p.circle(rx, eyeY, 3.2, C_INK);
    p.circle(lx, eyeY, 2.3, C_WHITE);
    p.circle(rx, eyeY, 2.3, C_WHITE);
    p.px(lx, eyeY, C_INK);
    p.px(rx, eyeY, C_INK);
    // High arched shock brows
    p.line(lx - 3, eyeY - 5, lx + 1, eyeY - 6, C_INK);
    p.line(rx - 1, eyeY - 6, rx + 3, eyeY - 5, C_INK);
    // Open shouting/gasping mouth
    p.ellipse(32, mouthY + 1, 4.2, 3.2, C_INK);
    p.ellipse(32, mouthY + 1, 3.0, 2.0, C_CRIMSON_DARK);
    p.rect(30, mouthY - 1, 4, 1, C_WHITE);
    // Twin shock ticks near temples
    p.line(15, headY - 6, 18, headY - 3, C_CRIMSON_BRIGHT);
    p.line(49, headY - 6, 46, headY - 3, C_CRIMSON_BRIGHT);
    p.line(14, headY - 1, 17, headY - 1, C_GOLD_BRIGHT);
    p.line(50, headY - 1, 47, headY - 1, C_GOLD_BRIGHT);
  }

  // Nose dot
  p.px(32, headY + 2, sk[0]);

  // 6. Beards & signature props
  if (spec.beard === "mustache") {
    p.line(27, mouthY - 2, 37, mouthY - 2, C_INK);
    p.px(26, mouthY - 1, C_INK);
    p.px(38, mouthY - 1, C_INK);
  } else if (spec.beard === "goatee") {
    p.tri(32, headY + 15, 29, mouthY + 3, 35, mouthY + 3, C_INK);
  } else if (spec.beard === "long_white") {
    p.tri(32, headY + 18, 25, mouthY + 2, 39, mouthY + 2, hex("#EDEBE6"));
    p.line(25, mouthY + 2, 32, headY + 18, C_INK);
    p.line(39, mouthY + 2, 32, headY + 18, C_INK);
  } else if (spec.beard === "short" || spec.beard === "rough") {
    p.arc(32, headY + 4, 10, 3, 0.25, Math.PI - 0.25, C_INK_SOFT, 0.85);
  }

  // Signature small prop badge in bottom-right corner of portrait
  if (spec.prop === "scar") {
    p.line(35, headY - 1, 40, headY + 4, C_CRIMSON);
  } else if (spec.prop === "scroll") {
    p.rect(44, 42, 12, 16, C_INK);
    p.rect(45, 43, 10, 14, C_GOLD_BRIGHT);
    p.rect(46, 45, 8, 2, C_CRIMSON);
    p.rect(46, 49, 8, 2, C_CRIMSON);
  } else if (spec.prop === "coin") {
    p.circle(49, 50, 7, C_INK);
    p.circle(49, 50, 5.5, C_GOLD_BRIGHT);
    p.rect(47, 48, 4, 4, C_INK);
    p.glow(49, 50, 8, C_GOLD_BRIGHT, 0.35);
  } else if (spec.prop === "fan") {
    p.tri(48, 56, 41, 43, 55, 43, C_INK);
    p.tri(48, 55, 42, 44, 54, 44, C_PAPER_BRIGHT);
    p.line(48, 55, 48, 44, C_JADE);
  } else if (spec.prop === "gourd") {
    p.circle(49, 53, 5, C_INK);
    p.circle(49, 46, 3.5, C_INK);
    p.circle(49, 53, 3.8, C_GOLD);
    p.circle(49, 46, 2.5, C_GOLD_BRIGHT);
  } else if (spec.prop === "blade") {
    p.beam(46, 57, 54, 42, 4, C_INK);
    p.beam(47, 56, 53, 43, 2, hex("#D3E0EA"));
  } else if (spec.prop === "brush") {
    p.line(46, 56, 53, 42, C_INK);
    p.line(47, 56, 54, 42, C_GOLD);
    p.circle(54, 41, 2, C_INK);
  } else if (spec.prop === "bowl") {
    p.ellipse(49, 53, 7, 4.5, C_INK);
    p.ellipse(49, 53, 5.5, 3, hex("#9C7456"));
    p.ellipse(49, 52, 4, 1.5, hex("#D8B896"));
  } else if (spec.prop === "hammer") {
    p.line(46, 57, 51, 46, hex("#9C6644"));
    p.rect(47, 42, 9, 5, C_INK);
    p.rect(48, 43, 7, 3, hex("#9DB0C0"));
  }

  // 7. Clean circular medallion clip + crisp Ming gold/ink bezel ring
  const { w, h, color, light } = frame;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = x + 0.5 - 32;
      const dy = y + 0.5 - 33;
      const r = Math.hypot(dx, dy);
      if (r > 29.6) {
        // Allow wide hats (bamboo / wusha wings) to poke cleanly above y < 24
        if (!(y < 26 && (spec.hat === "bamboo" || spec.hat === "wusha" || spec.hat === "helmet"))) {
          color[y * w + x] = 0;
          light[y * w + x] = 0;
        }
      } else if (r >= 27.6) {
        color[y * w + x] = C_INK;
      } else if (r >= 26.2) {
        color[y * w + x] = dx + dy < 0 ? C_GOLD_BRIGHT : C_GOLD;
      } else if (r >= 25.2) {
        color[y * w + x] = C_INK;
      }
    }
  }
}

function generateAllPortraits(review) {
  console.log("[2/5] Generating 14 Character Portraits (4 expressions each)...");
  const fw = 64;
  const fh = 64;
  const cols = EXPRESSIONS_4.length;
  const manifest = {
    version: 2,
    frameWidth: fw,
    frameHeight: fh,
    columns: cols,
    rows: 1,
    expressions: {
      neutral: 0,
      smirk: 1,
      sweat: 2,
      panic: 3,
      blank: 0,
      shout: 3,
    },
    portraits: {},
  };

  let totalBytes = 0;
  const reviewRows = PORTRAIT_SPECS.length;
  const reviewRgba = review ? new Uint8ClampedArray(fw * cols * fh * reviewRows * 4) : null;

  for (let pIdx = 0; pIdx < PORTRAIT_SPECS.length; pIdx++) {
    const spec = PORTRAIT_SPECS[pIdx];
    const stripW = fw * cols;
    const stripRgba = new Uint8ClampedArray(stripW * fh * 4);
    const frame = createFrame(fw, fh);
    const cellRgba = new Uint8ClampedArray(fw * fh * 4);

    for (let eIdx = 0; eIdx < cols; eIdx++) {
      clearFrame(frame);
      drawPortraitFrame(frame, spec, EXPRESSIONS_4[eIdx]);
      composite(frame, cellRgba, null);
      for (let y = 0; y < fh; y++) {
        const srcOff = y * fw * 4;
        const dstOff = (y * stripW + eIdx * fw) * 4;
        stripRgba.set(cellRgba.subarray(srcOff, srcOff + fw * 4), dstOff);
      }
    }

    const outPath = resolve(PUBLIC_ROOT, "art/portraits", `${spec.key}.png`);
    const bytes = writePngFile(outPath, stripW, fh, stripRgba);
    totalBytes += bytes;
    manifest.portraits[spec.key] = {
      file: `art/portraits/${spec.key}.png`,
      name: spec.name,
      accent: spec.rim,
      bytes,
    };

    if (reviewRgba) {
      blitOver(reviewRgba, stripW, fh * reviewRows, stripRgba, stripW, fh, 0, pIdx * fh);
    }
  }

  writeJsonFile(resolve(PUBLIC_ROOT, "art/portraits/manifest.json"), manifest);
  console.log(`  -> Wrote ${PORTRAIT_SPECS.length} portrait strips (${(totalBytes / 1024).toFixed(1)} KB total)`);

  if (reviewRgba) {
    // 2x upscale for crystal clear inspection
    const up = upscaleRgba(reviewRgba, fw * cols, fh * reviewRows, 2);
    writePngFile(resolve(REVIEW_ROOT, "portraits_contact.png"), up.w, up.h, up.rgba);
  }
}

// ---------------------------------------------------------------------------
// 3. 18 UNIFIED MODERN DIE-CUT STICKER RELICS (48x48 each)
// ---------------------------------------------------------------------------
function drawRelicIcon(frame, id) {
  const p = new Painter(frame);
  const steel = fit(PALETTES.steel, 6);
  const em = fit(PALETTES.emerald, 7);

  switch (id) {
    case "CARD_MODERN_CORN": {
      // Golden corn cob with green peeled husks
      p.ellipse(24, 21, 7, 13, C_GOLD);
      p.ellipse(23, 20, 5.5, 11, C_GOLD_BRIGHT);
      for (let y = 12; y <= 30; y += 3) {
        for (let x = 20; x <= 27; x += 3) {
          p.px(x, y, C_GOLD_PALE);
          p.px(x + 1, y + 1, C_GOLD_DARK);
        }
      }
      // Peeled green husks left & right
      p.poly([[24, 38], [13, 30], [11, 18], [18, 25], [22, 34]], em[2]);
      p.poly([[24, 38], [35, 30], [37, 18], [30, 25], [26, 34]], em[3]);
      p.poly([[24, 39], [19, 34], [24, 29], [29, 34]], em[1]);
      break;
    }
    case "CARD_MODERN_GLUE": {
      // Classic yellow-red 502 superglue squeeze tube tilted diagonally
      p.poly([[11, 34], [27, 14], [34, 21], [18, 40]], C_GOLD_BRIGHT);
      p.poly([[15, 30], [27, 15], [31, 19], [19, 34]], C_CRIMSON);
      p.rect(20, 23, 7, 5, C_WHITE);
      // Crimp bottom
      p.beam(10, 34, 18, 40, 3, C_CRIMSON_DARK);
      // Pointed nozzle + gleaming glue drop
      p.tri(37, 11, 28, 15, 33, 20, steel[4]);
      p.circle(38, 10, 2.2, C_JADE_BRIGHT);
      p.px(37, 9, C_WHITE);
      p.glow(38, 10, 6, C_JADE_BRIGHT, 0.5);
      break;
    }
    case "CARD_MODERN_FLASHLIGHT": {
      // Cyan/yellow hand-crank flashlight with glowing yellow lens beam
      p.poly([[10, 27], [25, 16], [31, 23], [16, 34]], C_JADE);
      p.poly([[12, 26], [24, 17], [27, 20], [15, 29]], C_JADE_BRIGHT);
      // Flared head
      p.poly([[24, 14], [32, 11], [37, 19], [29, 25]], C_GOLD_BRIGHT);
      p.ellipse(34, 15, 3.5, 5, C_GOLD_PALE);
      // Crank handle
      p.beam(16, 31, 21, 37, 2.5, C_CRIMSON);
      // Beam rays
      p.line(37, 13, 41, 10, C_GOLD_PALE);
      p.line(38, 17, 42, 17, C_GOLD_BRIGHT);
      p.glow(35, 15, 10, C_GOLD_BRIGHT, 0.65);
      break;
    }
    case "CARD_NATIVE_BOWL": {
      // Rustic stoneware chipped bowl with crack & warm broth glint
      p.ellipse(24, 28, 14, 9, hex("#7D5A44"));
      p.ellipse(24, 23, 14, 5, hex("#B89172"));
      p.ellipse(24, 23, 11, 3.2, hex("#D9A84E"));
      p.rect(18, 35, 12, 3, hex("#5C4030"));
      // Chip & crack
      p.tri(30, 19, 34, 18, 33, 22, C_INK);
      p.polyline([[28, 25], [26, 29], [29, 33]], C_INK);
      p.line(18, 23, 23, 22, C_WHITE);
      break;
    }
    case "CARD_MODERN_CALCULATOR": {
      // Retro pocket calculator with green LCD & crisp buttons
      p.rect(12, 9, 24, 31, steel[1]);
      p.rect(13, 10, 22, 29, steel[2]);
      // Solar strip
      p.rect(25, 11, 9, 3, hex("#4A2B04"));
      // Green LCD
      p.rect(15, 15, 18, 6, em[3]);
      p.rect(16, 16, 16, 4, em[4]);
      p.line(26, 17, 30, 17, C_INK);
      p.line(29, 17, 29, 19, C_INK);
      // Button grid
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 4; c++) {
          const col = c === 3 ? C_CRIMSON_BRIGHT : C_PAPER_BRIGHT;
          p.rect(15 + c * 5, 23 + r * 5, 3, 3, col);
        }
      }
      break;
    }
    case "CARD_MODERN_ANTIBIOTIC": {
      // White-and-crimson medical kit/manual + capsule pill
      p.rect(11, 12, 22, 26, C_PAPER_BRIGHT);
      p.rect(11, 12, 4, 26, C_CRIMSON);
      // Red cross
      p.rect(21, 18, 4, 12, C_CRIMSON_BRIGHT);
      p.rect(17, 22, 12, 4, C_CRIMSON_BRIGHT);
      // Capsule pill in front right
      p.beam(30, 32, 36, 26, 6, (u) => (u < 0.5 ? C_CRIMSON_BRIGHT : C_GOLD_BRIGHT));
      p.px(31, 30, C_WHITE);
      break;
    }
    case "CARD_MODERN_LIGHTER": {
      // Chrome/crimson flip-top windproof lighter with bright flame
      p.rect(15, 21, 16, 18, C_CRIMSON);
      p.rect(16, 22, 5, 16, C_CRIMSON_BRIGHT);
      // Open flip lid
      p.poly([[15, 21], [10, 13], [17, 11], [21, 21]], steel[4]);
      // Chimney
      p.rect(21, 16, 8, 5, steel[3]);
      // Bright pixel flame
      p.ellipse(25, 11, 3.5, 5.5, C_GOLD_BRIGHT);
      p.ellipse(25, 12, 2, 3.5, C_WHITE);
      p.glow(25, 11, 10, C_GOLD_BRIGHT, 0.7);
      break;
    }
    case "CARD_NATIVE_BOOK": {
      // Thread-bound Ming blue primer book + brass steelyard weight
      p.rect(11, 12, 20, 26, C_JADE_DARK);
      p.rect(12, 13, 18, 24, C_JADE);
      // White title slip
      p.rect(15, 15, 5, 12, C_PAPER_BRIGHT);
      // Thread stitching
      for (let y = 15; y <= 34; y += 5) p.line(28, y, 31, y, C_PAPER_BRIGHT);
      // Brass steelyard rod & weight
      p.line(18, 36, 38, 28, C_GOLD_BRIGHT);
      p.circle(35, 34, 4, C_GOLD);
      p.px(34, 33, C_GOLD_PALE);
      break;
    }
    case "CARD_MODERN_TAPE_MEASURE": {
      // Yellow-and-black construction tape measure with extended ruler
      p.circle(21, 24, 11, C_INK_SOFT);
      p.circle(21, 24, 9, C_GOLD_BRIGHT);
      p.circle(21, 24, 4, C_INK_SOFT);
      p.circle(21, 24, 2, C_CRIMSON_BRIGHT);
      // Extended yellow tape strip
      p.rect(22, 31, 17, 5, C_GOLD_BRIGHT);
      for (let x = 24; x <= 37; x += 3) p.line(x, 31, x, 33, C_INK);
      p.rect(38, 30, 2, 7, steel[4]);
      break;
    }
    case "CARD_MODERN_RADIO": {
      // Retro red/cream transistor radio with speaker grille & antenna
      p.line(31, 16, 39, 8, steel[4]);
      p.circle(39, 8, 1.8, C_CRIMSON_BRIGHT);
      p.rect(10, 16, 28, 22, C_CRIMSON);
      p.rect(11, 17, 26, 20, C_CRIMSON_BRIGHT);
      // Cream speaker panel
      p.rect(13, 21, 13, 13, C_PAPER_BRIGHT);
      for (let y = 23; y <= 32; y += 2) p.line(15, y, 24, y, C_INK_SOFT);
      // Tuning dial & knobs
      p.rect(28, 21, 7, 5, C_JADE_PALE);
      p.line(31, 21, 31, 25, C_CRIMSON);
      p.circle(31, 31, 3, C_GOLD_BRIGHT);
      break;
    }
    case "CARD_MODERN_RUBBER_STAMP": {
      // Wooden handle + crimson rubber stamp base + red seal
      p.circle(24, 14, 5, hex("#B87A4B"));
      p.rect(21, 16, 6, 9, hex("#9C6644"));
      p.rect(13, 24, 22, 6, hex("#B87A4B"));
      p.rect(14, 30, 20, 4, C_CRIMSON_BRIGHT);
      // Red ink stamp mark underneath
      p.rect(15, 36, 18, 3, C_CRIMSON);
      p.px(22, 12, C_GOLD_PALE);
      break;
    }
    case "CARD_MODERN_THERMOS": {
      // Classic vintage crimson vacuum thermos with metallic cup lid
      p.rect(18, 10, 12, 6, steel[4]);
      p.rect(19, 11, 4, 4, C_WHITE);
      p.rect(16, 16, 16, 22, C_CRIMSON);
      p.rect(17, 17, 5, 20, C_CRIMSON_BRIGHT);
      // Gold decorative bands
      p.rect(16, 21, 16, 3, C_GOLD_BRIGHT);
      p.rect(16, 31, 16, 2, C_GOLD_BRIGHT);
      // Handle
      p.ring(33, 25, 5, 2, steel[3]);
      break;
    }
    case "CARD_MODERN_CARBON_PAPER": {
      // Layered white paper + deep indigo-blue carbon sheet
      p.rect(12, 11, 20, 25, C_PAPER_BRIGHT);
      for (let y = 16; y <= 28; y += 4) p.line(15, y, 28, y, C_PAPER_SHADE);
      // Indigo carbon sheet offset on top-right
      p.rect(17, 15, 20, 24, hex("#292D54"));
      p.rect(18, 16, 18, 22, hex("#434A7D"));
      // Curled bright corner
      p.tri(37, 39, 31, 39, 37, 33, C_JADE_BRIGHT);
      break;
    }
    case "CARD_MODERN_TALLY_COUNTER": {
      // Chrome mechanical hand clicker counter
      p.circle(24, 25, 12, steel[2]);
      p.circle(24, 25, 10, steel[4]);
      p.circle(24, 25, 8, steel[3]);
      // Top thumb clicker
      p.rect(21, 9, 6, 5, C_CRIMSON_BRIGHT);
      // Dark 4-digit counter window
      p.rect(16, 22, 16, 6, C_INK);
      for (let x = 18; x <= 29; x += 3) p.rect(x, 23, 2, 4, C_PAPER_BRIGHT);
      // Finger ring on side
      p.ring(36, 26, 4.5, 1.8, steel[4]);
      break;
    }
    case "CARD_MODERN_INSULATED_BAG": {
      // Jade-cyan insulated lunchbox/cooler bag with handle & silver zip
      p.ring(24, 15, 6, 2, C_JADE_DARK);
      p.rect(11, 16, 26, 22, C_JADE);
      p.rect(12, 17, 24, 8, C_JADE_BRIGHT);
      // Silver zipper & clasp
      p.line(11, 24, 37, 24, steel[5]);
      p.rect(22, 23, 4, 4, C_GOLD_BRIGHT);
      // Snowflake / cool emblem
      drawStarGlint(p, 24, 32, 3, C_WHITE, C_JADE_PALE, 0.25);
      break;
    }
    case "CARD_MODERN_SPARE_CELL": {
      // Chunky D-cell battery in bold gold/black/crimson bands
      p.rect(20, 9, 8, 3, steel[4]);
      p.rect(15, 12, 18, 26, C_INK_SOFT);
      p.rect(15, 12, 18, 9, C_GOLD_BRIGHT);
      p.rect(15, 31, 18, 7, C_CRIMSON);
      // Bright lightning bolt in center
      p.poly([[25, 15], [20, 25], [24, 25], [22, 34], [28, 23], [24, 23]], C_GOLD_PALE);
      p.glow(24, 24, 9, C_GOLD_BRIGHT, 0.4);
      break;
    }
    case "CARD_MODERN_FOLDING_SIGN": {
      // Yellow-gold A-frame folding number sign
      p.poly([[16, 12], [32, 12], [36, 37], [12, 37]], C_GOLD_BRIGHT);
      p.poly([[18, 14], [30, 14], [33, 35], [15, 35]], C_GOLD);
      // Bold number / warning triangle
      p.rect(20, 18, 8, 12, C_PAPER_BRIGHT);
      p.line(24, 20, 24, 28, C_CRIMSON);
      p.line(22, 21, 24, 20, C_CRIMSON);
      break;
    }
    case "CARD_MODERN_EARPLUGS": {
      // Bright orange-coral foam earplugs connected by cyan cord
      p.arc(24, 28, 10, 2, 0.1, Math.PI - 0.1, C_JADE_BRIGHT);
      // Left plug
      p.ellipse(15, 22, 4, 6.5, C_CRIMSON_BRIGHT);
      p.ellipse(14, 20, 2, 3, C_GOLD_BRIGHT);
      // Right plug
      p.ellipse(33, 22, 4, 6.5, C_CRIMSON_BRIGHT);
      p.ellipse(32, 20, 2, 3, C_GOLD_BRIGHT);
      // Mute wave accent
      p.line(21, 14, 27, 20, C_WHITE);
      p.line(27, 14, 21, 20, C_WHITE);
      break;
    }
  }
}

function generateAllRelics(review) {
  console.log("[3/5] Generating 18 Unified Modern Sticker Relics (48x48)...");
  const relicsJson = JSON.parse(
    readFileSync(resolve(PROJECT_ROOT, "assets/resources/data/reigns_ming/relics.json"), "utf8"),
  );
  const size = 48;
  const manifest = {
    version: 2,
    width: size,
    height: size,
    style: "modern-diecut-pixel-sticker",
    relics: {},
  };

  let totalBytes = 0;
  const cols = 6;
  const rows = Math.ceil(relicsJson.length / cols);
  const reviewRgba = review ? new Uint8ClampedArray(cols * size * rows * size * 4) : null;
  if (reviewRgba) {
    // Fill review background with Ming warm paper so white sticker borders pop!
    for (let i = 0; i < cols * size * rows * size; i++) {
      reviewRgba[i * 4] = 216; reviewRgba[i * 4 + 1] = 200; reviewRgba[i * 4 + 2] = 153; reviewRgba[i * 4 + 3] = 255;
    }
  }

  const frame = createFrame(size, size);
  const rgba = new Uint8ClampedArray(size * size * 4);

  for (let i = 0; i < relicsJson.length; i++) {
    const relic = relicsJson[i];
    clearFrame(frame);
    drawRelicIcon(frame, relic.id);
    applyStickerPass(frame);
    composite(frame, rgba, null);

    const outPath = resolve(PUBLIC_ROOT, "art/relics", `${relic.id}.png`);
    const bytes = writePngFile(outPath, size, size, rgba);
    totalBytes += bytes;

    manifest.relics[relic.id] = {
      file: `art/relics/${relic.id}.png`,
      name: relic.name,
      shortName: relic.shortName,
      rarity: relic.rarity,
      legacyIcon: relic.icon,
      bytes,
    };

    if (reviewRgba) {
      const col = i % cols;
      const row = Math.floor(i / cols);
      blitOver(reviewRgba, cols * size, rows * size, rgba, size, size, col * size, row * size);
    }
  }

  writeJsonFile(resolve(PUBLIC_ROOT, "art/relics/manifest.json"), manifest);
  console.log(`  -> Wrote ${relicsJson.length} sticker relics (${(totalBytes / 1024).toFixed(1)} KB total)`);

  if (reviewRgba) {
    const up = upscaleRgba(reviewRgba, cols * size, rows * size, 3);
    writePngFile(resolve(REVIEW_ROOT, "relics_contact.png"), up.w, up.h, up.rgba);
  }
}

// ---------------------------------------------------------------------------
// 4. 3 REGIONAL ATMOSPHERE BACKDROPS (180x320) + PAPER GRAIN (96x96)
// ---------------------------------------------------------------------------
/** Helper: smooth 4x4 Bayer dithered sky bands. */
function drawDitheredSky(p, w, h, bands) {
  const segs = bands.length - 1;
  for (let y = 0; y < h; y++) {
    const pos = (y / Math.max(1, h - 1)) * segs;
    const idx = Math.min(segs - 1, Math.floor(pos));
    const frac = pos - idx;
    for (let x = 0; x < w; x++) {
      p.px(x, y, bands[idx]);
      if (frac > 0.12) {
        p.dot(x, y, bands[idx + 1], clamp((frac - 0.12) / 0.76));
      }
    }
  }
}

function drawBackdropShanbei(frame) {
  const p = new Painter(frame);
  const sky = [hex("#5E2C1C"), hex("#8C4326"), hex("#BD6936"), hex("#DDA059"), hex("#F2D492")];
  drawDitheredSky(p, 180, 205, sky);

  // Warm setting sun disc + glow
  p.circle(136, 66, 21, hex("#FFF2C2"));
  p.circle(136, 66, 15, C_WHITE);
  p.glow(136, 66, 54, hex("#FFDA58"), 0.48);

  // Far loess mesas with sunlit rim highlights
  p.shade(0, 128, 180, 320, (x, y) => {
    const ridge1 = 156 + Math.round(fbm(x * 0.024, 1.2, 3) * 24);
    const ridge2 = 198 + Math.round(fbm(x * 0.03 + 5, 2.7, 3) * 24);
    const ridge3 = 248 + Math.round(fbm(x * 0.038 + 9, 4.1, 2) * 18);
    if (y >= ridge3) return y <= ridge3 + 2 ? hex("#633B24") : hex("#3D2418");
    if (y >= ridge2) return y <= ridge2 + 2 ? hex("#9E6338") : hex("#633B24");
    if (y >= ridge1) return y <= ridge1 + 2 ? hex("#C78448") : hex("#8C5532");
    return 0;
  });

  // Distant Ming Great Wall beacon tower (烽火台) on left mesa
  p.poly([[26, 178], [32, 145], [52, 145], [58, 178]], hex("#4A2B1A"));
  p.poly([[45, 145], [52, 145], [58, 178], [50, 178]], hex("#6E4026")); // sunlit right edge
  p.rect(30, 141, 24, 5, hex("#3D2418"));
  for (let x = 31; x <= 51; x += 5) p.rect(x, 137, 3, 4, hex("#3D2418"));
  // Organic dithered beacon smoke wisp rising into sky
  for (let i = 0; i < 10; i++) {
    const sy = 134 - i * 6;
    const sx = 42 + i * 2.2 + Math.sin(i * 0.9) * 2;
    p.circle(sx, sy, 3.5 + i * 0.65, hex("#EEDBB2"), clamp(0.45 - i * 0.04));
  }
}

function drawBackdropJiangnan(frame) {
  const p = new Painter(frame);
  const sky = [hex("#193847"), hex("#2B5C6E"), hex("#4F8B99"), hex("#8EC1C9"), hex("#D4ECEB")];
  drawDitheredSky(p, 180, 210, sky);

  // Soft pale moon behind clouds
  p.circle(44, 58, 15, hex("#F0FAFC"));
  p.glow(44, 58, 42, hex("#A6EEFA"), 0.42);

  // Misty ink-wash distant hills
  p.shade(0, 120, 180, 225, (x, y) => {
    const h1 = 152 + Math.sin(x * 0.03) * 14 + Math.cos(x * 0.07) * 7;
    const h2 = 182 + Math.sin(x * 0.04 + 2) * 12;
    if (y >= h2) return hex("#2B525E");
    if (y >= h1) return hex("#457480");
    return 0;
  });

  // White-wall black-tile Jiangnan houses (粉墙黛瓦) with warm glowing windows
  p.rect(6, 188, 46, 38, hex("#E8ECE8"));
  p.rect(6, 188, 6, 38, hex("#C8D4D2"));
  p.poly([[0, 191], [28, 173], [58, 191]], hex("#263038"));
  p.rect(20, 200, 7, 9, C_GOLD_BRIGHT);
  p.glow(23, 204, 10, C_GOLD_BRIGHT, 0.35);

  p.rect(128, 182, 52, 44, hex("#DFE6E4"));
  p.poly([[120, 185], [152, 165], [180, 185]], hex("#263038"));
  p.rect(144, 196, 7, 9, C_GOLD_BRIGHT);
  p.rect(158, 196, 7, 9, C_GOLD_BRIGHT);
  p.glow(154, 200, 14, C_GOLD_BRIGHT, 0.35);

  // Jade canal water + arched stone bridge + subtle reflection
  p.rect(0, 224, 180, 96, hex("#194B5C"));
  p.shade(0, 224, 180, 320, (x, y) => {
    if ((y % 6 === 0) && noise2(x * 0.1, y * 0.2) > 0.3) return hex("#4BC0D9");
    return y > 272 ? hex("#103240") : 0;
  });
  // Arched stone bridge silhouette + pale reflection in water
  p.arc(90, 232, 34, 8, Math.PI, TAU, hex("#3D4A52"));
  p.arc(90, 232, 34, 2, Math.PI, TAU, hex("#687887"));
  p.arc(90, 232, 30, 4, 0.15, Math.PI - 0.15, hex("#2A6B7D"), 0.45);
  // Horizontal feathered mist band over water line (no hard disc!)
  for (let y = 210; y <= 232; y++) {
    const k = 1 - Math.abs(y - 222) / 12;
    for (let x = 0; x < 180; x++) {
      if (k > 0) p.dot(x, y, hex("#D6FAFF"), k * 0.32);
    }
  }
  // Drooping willow branches from top corners
  for (const bx of [6, 16, 26, 154, 166, 174]) {
    const len = 34 + (bx % 5) * 8;
    for (let i = 0; i < len; i++) {
      const wx = bx + Math.sin(i * 0.12) * 3;
      p.px(wx, i, hex("#183630"));
      if (i % 4 === 0) p.px(wx + 1, i + 1, hex("#2C594D"));
    }
  }
}

function drawBackdropCapital(frame) {
  const p = new Painter(frame);
  const sky = [hex("#121224"), hex("#241B38"), hex("#4F2238"), hex("#8C2D2B"), hex("#C75B39")];
  drawDitheredSky(p, 180, 215, sky);

  // Subtle twilight stars in upper sky
  const R = new Rng(1644);
  for (let i = 0; i < 24; i++) {
    const sx = Math.floor(R.range(6, 174));
    const sy = Math.floor(R.range(6, 98));
    p.dot(sx, sy, i % 4 === 0 ? C_GOLD_PALE : C_PAPER_BRIGHT, R.range(0.35, 0.85));
  }

  // Two-tier Imperial Forbidden City silhouette (紫禁城重檐飞檐)
  // Top pavilion roof with upturned flying eaves
  p.poly([[52, 146], [90, 126], [128, 146]], hex("#241C1A"));
  p.poly([[44, 144], [52, 146], [128, 146], [136, 144], [126, 150], [54, 150]], C_GOLD_BRIGHT);
  p.rect(58, 150, 64, 16, hex("#6B1410"));
  // Lower wide palace roof with upturned eaves
  p.poly([[26, 176], [58, 162], [122, 162], [154, 176]], hex("#241C1A"));
  p.poly([[16, 174], [26, 176], [154, 176], [164, 174], [152, 180], [28, 180]], C_GOLD_BRIGHT);
  // Lower palace crimson walls & pillars
  p.rect(34, 180, 112, 38, hex("#6B1410"));
  p.rect(0, 216, 180, 104, hex("#241412"));
  for (let x = 42; x <= 138; x += 16) p.rect(x, 182, 4, 34, hex("#9E291F"));
  // Courtyard white-marble terrace steps (汉白玉须弥座)
  p.rect(20, 216, 140, 8, hex("#D8C899"));
  p.rect(10, 226, 160, 8, hex("#9E8A62"));
  p.rect(0, 236, 180, 4, hex("#5E4B36"));

  // Glowing imperial red palace lanterns + warm reflection
  for (const [lx, ly] of [[34, 194], [146, 194], [64, 196], [116, 196]]) {
    p.line(lx, 180, lx, ly - 5, C_GOLD);
    p.ellipse(lx, ly, 4.5, 6, C_CRIMSON_BRIGHT);
    p.circle(lx, ly, 2, C_GOLD_PALE);
    p.glow(lx, ly, 18, C_GOLD_BRIGHT, 0.58);
  }
}

function drawPaperGrain(frame) {
  const p = new Painter(frame);
  const R = new Rng(909);
  for (let y = 0; y < 96; y++) {
    for (let x = 0; x < 96; x++) {
      const n = R.next();
      if (n < 0.08) {
        p.blendPx(x, y, C_INK, 0.08);
      } else if (n > 0.93) {
        p.blendPx(x, y, C_PAPER_BRIGHT, 0.1);
      } else if (((x + y) % 6 === 0) && ((x - y + 96) % 6 === 0)) {
        p.blendPx(x, y, C_PAPER_SHADE, 0.06);
      }
    }
  }
}

function generateAllBg(review) {
  console.log("[4/5] Generating 3 Regional Atmosphere Backdrops + Paper Grain...");
  const bw = 180;
  const bh = 320;
  const regions = [
    ["R_SHANBEI", drawBackdropShanbei, "陕北黄土夕照与烽火台"],
    ["R_JIANGNAN", drawBackdropJiangnan, "江南烟雨粉墙黛瓦拱桥"],
    ["R_CAPITAL", drawBackdropCapital, "京师紫禁飞檐与暖红宫灯"],
  ];

  const manifest = { version: 2, width: bw, height: bh, regions: {}, overlay: null };
  let totalBytes = 0;
  const reviewRgba = review ? new Uint8ClampedArray(bw * 3 * bh * 4) : null;
  const frame = createFrame(bw, bh);
  const rgba = new Uint8ClampedArray(bw * bh * 4);

  for (let i = 0; i < regions.length; i++) {
    const [id, drawFn, desc] = regions[i];
    clearFrame(frame);
    drawFn(frame);
    composite(frame, rgba, null);
    const outPath = resolve(PUBLIC_ROOT, "art/bg", `${id}.png`);
    const bytes = writePngFile(outPath, bw, bh, rgba);
    totalBytes += bytes;
    manifest.regions[id] = { file: `art/bg/${id}.png`, desc, bytes };
    if (reviewRgba) blitOver(reviewRgba, bw * 3, bh, rgba, bw, bh, i * bw, 0);
  }

  // Seamless paper grain overlay
  const gFrame = createFrame(96, 96);
  const gRgba = new Uint8ClampedArray(96 * 96 * 4);
  drawPaperGrain(gFrame);
  composite(gFrame, gRgba, null);
  const grainBytes = writePngFile(resolve(PUBLIC_ROOT, "art/bg/paper_grain.png"), 96, 96, gRgba);
  totalBytes += grainBytes;
  manifest.overlay = { file: "art/bg/paper_grain.png", width: 96, height: 96, tile: true, bytes: grainBytes };

  writeJsonFile(resolve(PUBLIC_ROOT, "art/bg/manifest.json"), manifest);
  console.log(`  -> Wrote 3 regional backdrops + paper grain (${(totalBytes / 1024).toFixed(1)} KB total)`);

  if (reviewRgba) {
    writePngFile(resolve(REVIEW_ROOT, "bg_contact.png"), bw * 3, bh, reviewRgba);
  }
}

// ---------------------------------------------------------------------------
// 5. UI PIXEL ICONS (megaphone, stats, cadpa_12, card_back)
// ---------------------------------------------------------------------------
function drawMegaphoneFrame(frame, state) {
  const p = new Painter(frame);
  const ox = state === 1 ? -1 : state === 2 ? -2 : 0;
  const oy = state === 1 ? 1 : 0;
  // Handle
  p.poly([[20 + ox, 34 + oy], [26 + ox, 34 + oy], [23 + ox, 50 + oy], [17 + ox, 50 + oy]], C_INK_SOFT);
  p.line(21 + ox, 36 + oy, 19 + ox, 48 + oy, hex("#6E625D"));
  // Rear battery cap
  p.rect(11 + ox, 24 + oy, 9, 14, C_CRIMSON_DARK);
  p.rect(12 + ox, 25 + oy, 7, 5, C_CRIMSON);
  // Horn cone (iconic Ming red + Imperial gold bell)
  p.poly([[19 + ox, 24 + oy], [43 + ox, 12 + oy], [43 + ox, 46 + oy], [19 + ox, 36 + oy]], C_CRIMSON);
  p.poly([[20 + ox, 25 + oy], [42 + ox, 14 + oy], [42 + ox, 24 + oy], [20 + ox, 30 + oy]], C_CRIMSON_BRIGHT);
  // Gold bell rim
  p.ellipse(44 + ox, 29 + oy, 5, 17, C_GOLD_DARK);
  p.ellipse(43 + ox, 29 + oy, 4, 16, C_GOLD_BRIGHT);
  p.ellipse(44 + ox, 29 + oy, 2.2, 11, C_CRIMSON_DARK);
  p.circle(44 + ox, 29 + oy, 3, C_GOLD_PALE);

  applyPixelOutline(frame, C_INK, false);

  if (state === 1) {
    // Charging: cyan/gold electric arcs
    p.arc(46, 29, 13, 2, -0.8, 0.8, C_JADE_BRIGHT);
    p.glow(44, 29, 16, C_JADE_BRIGHT, 0.55);
    drawStarGlint(p, 52, 16, 3, C_WHITE, C_GOLD_BRIGHT, 0.5);
  } else if (state === 2) {
    // Blast: booming comic soundwaves & flash
    p.arc(44, 29, 13, 3, -0.95, 0.95, C_WHITE);
    p.arc(46, 29, 19, 2.5, -0.9, 0.9, C_GOLD_BRIGHT);
    p.line(48, 22, 58, 16, C_GOLD_BRIGHT);
    p.line(49, 29, 60, 29, C_WHITE);
    p.line(48, 36, 58, 42, C_GOLD_BRIGHT);
    p.glow(48, 29, 20, C_GOLD_BRIGHT, 0.7);
  }
}

function drawStatIcon(frame, stat) {
  const p = new Painter(frame);
  if (stat === "physique") {
    // Bold vitality heart / pulse vessel
    p.circle(11, 13, 6.5, C_CRIMSON);
    p.circle(21, 13, 6.5, C_CRIMSON);
    p.tri(5, 15, 27, 15, 16, 28, C_CRIMSON);
    p.circle(10, 12, 4, C_CRIMSON_BRIGHT);
    p.px(9, 10, C_WHITE);
    p.px(10, 10, C_WHITE);
    applyPixelOutline(frame, C_INK, false);
  } else if (stat === "silver") {
    // Imperial gold sycee ingot (元宝)
    p.poly([[4, 15], [10, 25], [22, 25], [28, 15], [23, 18], [9, 18]], C_GOLD);
    p.poly([[6, 16], [11, 23], [21, 23], [26, 16], [21, 18], [11, 18]], C_GOLD_BRIGHT);
    p.ellipse(16, 14, 6.5, 4.5, C_GOLD_BRIGHT);
    p.ellipse(15, 13, 4, 2.5, C_GOLD_PALE);
    p.px(14, 12, C_WHITE);
    applyPixelOutline(frame, C_INK, false);
    p.glow(16, 15, 10, C_GOLD_BRIGHT, 0.35);
  } else if (stat === "network") {
    // Jade-cyan lantern / knot medallion
    p.circle(16, 16, 10, C_JADE);
    p.circle(15, 15, 7.5, C_JADE_BRIGHT);
    p.circle(16, 16, 4, C_JADE_DARK);
    p.rect(14, 14, 4, 4, C_GOLD_BRIGHT);
    p.rect(12, 4, 8, 3, C_GOLD);
    p.rect(12, 25, 8, 3, C_GOLD);
    applyPixelOutline(frame, C_INK, false);
  } else if (stat === "authority") {
    // Imperial crimson-gold official jade seal (官印)
    p.rect(12, 7, 8, 6, C_GOLD_BRIGHT);
    p.rect(14, 9, 4, 2, C_GOLD_DARK);
    p.rect(7, 13, 18, 12, C_CRIMSON);
    p.rect(8, 14, 16, 4, C_CRIMSON_BRIGHT);
    p.rect(9, 25, 14, 3, C_GOLD_BRIGHT);
    p.rect(12, 18, 8, 4, C_GOLD_PALE);
    applyPixelOutline(frame, C_INK, false);
  }
}

function drawCadpa12(frame) {
  const p = new Painter(frame);
  // Outer rounded shield card
  p.rect(2, 2, 44, 56, C_INK);
  p.rect(4, 4, 40, 52, C_WHITE);
  // Blue CADPA header & body
  p.rect(6, 6, 36, 36, C_JADE);
  p.rect(7, 7, 34, 10, C_JADE_BRIGHT);
  // Bold "12+" text
  p.text("12+", 24, 16, C_WHITE, { font: "big", scale: 2, align: "center", shadow: C_JADE_DARK });
  // Bottom CADPA bar
  p.rect(6, 44, 36, 10, C_JADE_DARK);
  p.text("CADPA", 24, 46, C_WHITE, { font: "mini", scale: 1, align: "center" });
}

function drawCardBack(frame) {
  const p = new Painter(frame);
  // Ming woodblock comic card back (96x128)
  p.rect(0, 0, 96, 128, C_INK);
  p.rect(3, 3, 90, 122, C_CRIMSON_DARK);
  p.rect(6, 6, 84, 116, C_GOLD_BRIGHT);
  p.rect(8, 8, 80, 112, C_CRIMSON);
  // Inner woodblock lattice pattern
  for (let y = 14; y < 114; y += 8) {
    for (let x = 14; x < 82; x += 8) {
      p.dot(x, y, C_CRIMSON_DARK, 0.7);
      p.dot(x + 4, y + 4, C_CRIMSON_BRIGHT, 0.35);
    }
  }
  // Corner fretwork (回纹)
  for (const [cx, cy] of [[12, 12], [74, 12], [12, 106], [74, 106]]) {
    p.rect(cx, cy, 10, 10, C_GOLD_BRIGHT);
    p.rect(cx + 2, cy + 2, 6, 6, C_CRIMSON);
    p.rect(cx + 4, cy + 4, 2, 2, C_GOLD_BRIGHT);
  }
  // Central medallion with megaphone emblem
  p.circle(48, 64, 26, C_INK);
  p.circle(48, 64, 24, C_GOLD_BRIGHT);
  p.circle(48, 64, 21, C_PAPER);
  // Mini gold-red megaphone silhouette in center
  p.poly([[36, 61], [54, 52], [54, 74], [36, 67]], C_CRIMSON);
  p.rect(39, 67, 4, 8, C_INK);
  p.ellipse(55, 63, 2.5, 11, C_GOLD_DARK);
  p.arc(57, 63, 7, 2, -0.8, 0.8, C_JADE);
  p.glow(48, 64, 28, C_GOLD_BRIGHT, 0.25);
}

function generateAllUi(review) {
  console.log("[5/5] Generating UI Pixel Icons (megaphone, stats, cadpa_12, card_back)...");
  let totalBytes = 0;

  // 1. megaphone.png (192x64, 3 frames)
  const mw = 64;
  const mh = 64;
  const megaStrip = new Uint8ClampedArray(mw * 3 * mh * 4);
  const mFrame = createFrame(mw, mh);
  const mCell = new Uint8ClampedArray(mw * mh * 4);
  for (let s = 0; s < 3; s++) {
    clearFrame(mFrame);
    drawMegaphoneFrame(mFrame, s);
    composite(mFrame, mCell, null);
    for (let y = 0; y < mh; y++) {
      megaStrip.set(mCell.subarray(y * mw * 4, (y + 1) * mw * 4), (y * mw * 3 + s * mw) * 4);
    }
  }
  const megaBytes = writePngFile(resolve(PUBLIC_ROOT, "art/ui/megaphone.png"), mw * 3, mh, megaStrip);
  totalBytes += megaBytes;

  // 2. stats.png (128x32, 4 frames)
  const sw = 32;
  const sh = 32;
  const statNames = ["physique", "silver", "network", "authority"];
  const statStrip = new Uint8ClampedArray(sw * 4 * sh * 4);
  const sFrame = createFrame(sw, sh);
  const sCell = new Uint8ClampedArray(sw * sh * 4);
  for (let i = 0; i < 4; i++) {
    clearFrame(sFrame);
    drawStatIcon(sFrame, statNames[i]);
    composite(sFrame, sCell, null);
    for (let y = 0; y < sh; y++) {
      statStrip.set(sCell.subarray(y * sw * 4, (y + 1) * sw * 4), (y * sw * 4 + i * sw) * 4);
    }
  }
  const statBytes = writePngFile(resolve(PUBLIC_ROOT, "art/ui/stats.png"), sw * 4, sh, statStrip);
  totalBytes += statBytes;

  // 3. cadpa_12.png (48x60)
  const cFrame = createFrame(48, 60);
  const cRgba = new Uint8ClampedArray(48 * 60 * 4);
  drawCadpa12(cFrame);
  composite(cFrame, cRgba, null);
  const cadpaBytes = writePngFile(resolve(PUBLIC_ROOT, "art/ui/cadpa_12.png"), 48, 60, cRgba);
  totalBytes += cadpaBytes;

  // 4. card_back.png (96x128)
  const cbFrame = createFrame(96, 128);
  const cbRgba = new Uint8ClampedArray(96 * 128 * 4);
  drawCardBack(cbFrame);
  composite(cbFrame, cbRgba, null);
  const cardBackBytes = writePngFile(resolve(PUBLIC_ROOT, "art/ui/card_back.png"), 96, 128, cbRgba);
  totalBytes += cardBackBytes;

  const manifest = {
    version: 2,
    megaphone: {
      file: "art/ui/megaphone.png",
      frameWidth: 64,
      frameHeight: 64,
      columns: 3,
      frames: { idle: 0, charging: 1, blast: 2 },
      bytes: megaBytes,
    },
    stats: {
      file: "art/ui/stats.png",
      frameWidth: 32,
      frameHeight: 32,
      columns: 4,
      frames: { physique: 0, silver: 1, network: 2, authority: 3 },
      bytes: statBytes,
    },
    cadpa12: { file: "art/ui/cadpa_12.png", width: 48, height: 60, bytes: cadpaBytes },
    cardBack: { file: "art/ui/card_back.png", width: 96, height: 128, bytes: cardBackBytes },
  };
  writeJsonFile(resolve(PUBLIC_ROOT, "art/ui/manifest.json"), manifest);
  console.log(`  -> Wrote UI pixel icon packs (${(totalBytes / 1024).toFixed(1)} KB total)`);

  if (review) {
    const rw = 360;
    const rh = 180;
    const out = new Uint8ClampedArray(rw * rh * 4);
    for (let i = 0; i < rw * rh; i++) {
      out[i * 4] = 235; out[i * 4 + 1] = 222; out[i * 4 + 2] = 188; out[i * 4 + 3] = 255;
    }
    blitOver(out, rw, rh, megaStrip, mw * 3, mh, 12, 12);
    blitOver(out, rw, rh, statStrip, sw * 4, sh, 12, 92);
    blitOver(out, rw, rh, cRgba, 48, 60, 160, 92);
    blitOver(out, rw, rh, cbRgba, 96, 128, 240, 20);
    const up = upscaleRgba(out, rw, rh, 2);
    writePngFile(resolve(REVIEW_ROOT, "ui_contact.png"), up.w, up.h, up.rgba);
  }
}

// ---------------------------------------------------------------------------
// Main CLI Entrypoint
// ---------------------------------------------------------------------------
const args = process.argv.slice(2);
const review = args.includes("--review");
const onlyIdx = args.indexOf("--only");
const only = onlyIdx >= 0 ? args[onlyIdx + 1] : "all";

if (only === "all" || only === "fx") await generateAllVfx(review);
if (only === "all" || only === "portraits") generateAllPortraits(review);
if (only === "all" || only === "relics") generateAllRelics(review);
if (only === "all" || only === "bg") generateAllBg(review);
if (only === "all" || only === "ui") generateAllUi(review);

console.log("PixelFX asset generation complete.");
