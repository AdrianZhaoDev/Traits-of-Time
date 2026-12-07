import type { PixelEffects } from '../../effects';
import { fonts, ink } from '../../ui';
import { SWIPE_STAT_LABELS, type SwipeStat } from '../types';
import { canvasFont, clamp, easeOutBack, easeOutCubic, lerp, type Rect } from './math';

interface Shockwave {
  x: number;
  y: number;
  color: string;
  maxRadius: number;
  elapsed: number;
  duration: number;
  lineWidth: number;
}

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  gravity: number;
  size: number;
  color: string;
  elapsed: number;
  duration: number;
  shape: 'circle' | 'star' | 'ember';
}

interface StatOrb {
  fromX: number;
  fromY: number;
  ctrlX: number;
  ctrlY: number;
  toX: number;
  toY: number;
  stat: SwipeStat;
  delta: number;
  elapsed: number;
  duration: number;
  onArrive?: (stat: SwipeStat, delta: number) => void;
  arrived: boolean;
}

interface ComicCallout {
  x: number;
  y: number;
  text: string;
  fill: string;
  stroke: string;
  rotation: number;
  elapsed: number;
  duration: number;
  baseScale: number;
}

interface FlameDissolve {
  rect: Rect;
  elapsed: number;
  duration: number;
}

/**
 * Proportional juice engine: trauma camera shake, hit-stop, comic shockwaves,
 * flying stat orbs, embers/flames, and comic callout pops.
 */
export class JuiceSystem {
  private trauma = 0;
  private shakeClock = 0;
  private hitStopRemaining = 0;
  private shockwaves: Shockwave[] = [];
  private sparks: Spark[] = [];
  private statOrbs: StatOrb[] = [];
  private callouts: ComicCallout[] = [];
  private flameDissolve: FlameDissolve | null = null;

  get isHitStopped(): boolean {
    return this.hitStopRemaining > 0;
  }

  get isActive(): boolean {
    return (
      this.trauma > 0.005
      || this.hitStopRemaining > 0
      || this.shockwaves.length > 0
      || this.sparks.length > 0
      || this.statOrbs.length > 0
      || this.callouts.length > 0
      || this.flameDissolve !== null
    );
  }

  addTrauma(amount: number, reducedMotion = false): void {
    if (reducedMotion) return;
    this.trauma = clamp(this.trauma + amount, 0, 1);
  }

  triggerHitStop(durationMs: number, reducedMotion = false): void {
    if (reducedMotion) return;
    this.hitStopRemaining = Math.max(this.hitStopRemaining, durationMs / 1000);
  }

  getCameraOffset(reducedMotion = false): { x: number; y: number; rot: number } {
    if (reducedMotion || this.trauma <= 0.005) return { x: 0, y: 0, rot: 0 };
    const intensity = this.trauma * this.trauma;
    const t = this.shakeClock;
    return {
      x: Math.sin(t * 53.1) * 18 * intensity,
      y: Math.cos(t * 61.7) * 14 * intensity,
      rot: Math.sin(t * 47.3) * 0.022 * intensity,
    };
  }

  spawnShockwave(x: number, y: number, color: string, maxRadius = 260, count = 2, reducedMotion = false): void {
    if (reducedMotion) return;
    for (let i = 0; i < count; i++) {
      this.shockwaves.push({
        x,
        y,
        color,
        maxRadius: maxRadius + i * 55,
        elapsed: -i * 0.075,
        duration: 0.42 + i * 0.08,
        lineWidth: 10 - i * 2.5,
      });
    }
  }

  spawnSparks(
    x: number,
    y: number,
    color: string,
    count = 12,
    shape: Spark['shape'] = 'circle',
    reducedMotion = false,
  ): void {
    if (reducedMotion) return;
    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.45;
      const speed = 150 + Math.random() * 280;
      this.sparks.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - (shape === 'ember' ? 180 : 60),
        gravity: shape === 'ember' ? -140 : 480,
        size: 5 + Math.random() * 7,
        color,
        elapsed: 0,
        duration: 0.35 + Math.random() * 0.28,
        shape,
      });
    }
  }

  spawnStatOrb(
    fromX: number,
    fromY: number,
    toX: number,
    toY: number,
    stat: SwipeStat,
    delta: number,
    onArrive?: (stat: SwipeStat, delta: number) => void,
    reducedMotion = false,
  ): void {
    if (reducedMotion) {
      onArrive?.(stat, delta);
      return;
    }
    const midX = (fromX + toX) / 2 + (Math.random() - 0.5) * 140;
    const midY = Math.min(fromY, toY) - 60 - Math.random() * 70;
    this.statOrbs.push({
      fromX,
      fromY,
      ctrlX: midX,
      ctrlY: midY,
      toX,
      toY,
      stat,
      delta,
      elapsed: 0,
      duration: 0.42,
      onArrive,
      arrived: false,
    });
  }

  spawnCallout(
    x: number,
    y: number,
    text: string,
    options: { fill?: string; stroke?: string; scale?: number; reducedMotion?: boolean } = {},
  ): void {
    if (options.reducedMotion) return;
    this.callouts.push({
      x,
      y,
      text,
      fill: options.fill ?? ink.sun,
      stroke: options.stroke ?? ink.text,
      rotation: (Math.random() - 0.5) * 0.22,
      elapsed: 0,
      duration: 0.72,
      baseScale: options.scale ?? 1,
    });
  }

  triggerLighterBurn(rect: Rect, reducedMotion = false): void {
    if (reducedMotion) return;
    this.flameDissolve = { rect: { ...rect }, elapsed: 0, duration: 0.52 };
    for (let i = 0; i < 20; i++) {
      const rx = rect.x + Math.random() * rect.w;
      const ry = rect.y + rect.h * (0.45 + Math.random() * 0.5);
      this.sparks.push({
        x: rx,
        y: ry,
        vx: (Math.random() - 0.5) * 120,
        vy: -220 - Math.random() * 240,
        gravity: -90,
        size: 7 + Math.random() * 10,
        color: i % 2 === 0 ? '#FF7A28' : ink.sun,
        elapsed: 0,
        duration: 0.45 + Math.random() * 0.25,
        shape: 'ember',
      });
    }
  }

  triggerMegaphoneBlast(
    originX: number,
    originY: number,
    effects: PixelEffects,
    reducedMotion = false,
  ): void {
    this.triggerHitStop(60, reducedMotion);
    this.addTrauma(0.68, reducedMotion);
    this.spawnShockwave(originX, originY, ink.accent, 320, 3, reducedMotion);
    this.spawnShockwave(originX, originY, ink.sun, 220, 2, reducedMotion);
    this.spawnSparks(originX, originY, ink.sun, 14, 'star', reducedMotion);
    this.spawnCallout(originX + 46, originY - 64, '嗡——！', {
      fill: ink.sun,
      stroke: ink.accent,
      scale: 1.18,
      reducedMotion,
    });
    effects.play('poof', { x: originX, y: originY });
  }

  step(dtSeconds: number): void {
    const dt = clamp(dtSeconds, 0, 0.05);
    if (this.hitStopRemaining > 0) {
      this.hitStopRemaining = Math.max(0, this.hitStopRemaining - dt);
    }

    if (this.trauma > 0) {
      this.shakeClock += dt;
      this.trauma = Math.max(0, this.trauma - dt * 1.9);
    }

    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const wave = this.shockwaves[i]!;
      wave.elapsed += dt;
      if (wave.elapsed >= wave.duration) this.shockwaves.splice(i, 1);
    }

    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const s = this.sparks[i]!;
      s.elapsed += dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vy += s.gravity * dt;
      if (s.elapsed >= s.duration) this.sparks.splice(i, 1);
    }

    for (let i = this.statOrbs.length - 1; i >= 0; i--) {
      const orb = this.statOrbs[i]!;
      orb.elapsed += dt;
      if (orb.elapsed >= orb.duration) {
        if (!orb.arrived) {
          orb.arrived = true;
          orb.onArrive?.(orb.stat, orb.delta);
        }
        this.statOrbs.splice(i, 1);
      }
    }

    for (let i = this.callouts.length - 1; i >= 0; i--) {
      const c = this.callouts[i]!;
      c.elapsed += dt;
      if (c.elapsed >= c.duration) this.callouts.splice(i, 1);
    }

    if (this.flameDissolve) {
      this.flameDissolve.elapsed += dt;
      if (this.flameDissolve.elapsed >= this.flameDissolve.duration) {
        this.flameDissolve = null;
      }
    }
  }

  draw(ctx: CanvasRenderingContext2D): void {
    // 1. Shockwaves
    for (const wave of this.shockwaves) {
      if (wave.elapsed < 0) continue;
      const t = clamp(wave.elapsed / wave.duration, 0, 1);
      const radius = lerp(24, wave.maxRadius, easeOutCubic(t));
      const alpha = (1 - t) * 0.85;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = wave.color;
      ctx.lineWidth = Math.max(2, wave.lineWidth * (1 - t * 0.65));
      ctx.beginPath();
      ctx.arc(wave.x, wave.y, radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 2. Lighter rising flame burn curtain
    if (this.flameDissolve) {
      const { rect, elapsed, duration } = this.flameDissolve;
      const t = clamp(elapsed / duration, 0, 1);
      const burnH = rect.h * easeOutCubic(Math.min(1, t * 1.25));
      const burnTop = rect.y + rect.h - burnH;
      ctx.save();
      ctx.globalAlpha = (1 - t) * 0.88;
      const grad = ctx.createLinearGradient(rect.x, burnTop, rect.x, rect.y + rect.h);
      grad.addColorStop(0, '#FFDA58');
      grad.addColorStop(0.35, '#FF6B24');
      grad.addColorStop(1, 'rgba(191,53,39,0.2)');
      ctx.fillStyle = grad;
      ctx.fillRect(rect.x, burnTop, rect.w, burnH);
      ctx.restore();
    }

    // 3. Sparks & embers
    for (const s of this.sparks) {
      const t = clamp(s.elapsed / s.duration, 0, 1);
      const alpha = 1 - t;
      const size = s.size * (1 - t * 0.5);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = s.color;
      if (s.shape === 'star') {
        ctx.translate(s.x, s.y);
        ctx.rotate(t * 5);
        ctx.fillRect(-size, -size * 0.35, size * 2, size * 0.7);
        ctx.fillRect(-size * 0.35, -size, size * 0.7, size * 2);
      } else {
        ctx.beginPath();
        ctx.arc(s.x, s.y, size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // 4. Flying stat orbs
    for (const orb of this.statOrbs) {
      const t = easeOutCubic(clamp(orb.elapsed / orb.duration, 0, 1));
      const inv = 1 - t;
      const x = inv * inv * orb.fromX + 2 * inv * t * orb.ctrlX + t * t * orb.toX;
      const y = inv * inv * orb.fromY + 2 * inv * t * orb.ctrlY + t * t * orb.toY;
      const positive = orb.delta > 0;
      const fill = positive ? '#2E8B57' : ink.accent;
      ctx.save();
      ctx.fillStyle = fill;
      ctx.strokeStyle = ink.paper;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(x, y, 16, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = ink.paper;
      ctx.font = canvasFont('bold', 18, fonts.title);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const tag = `${SWIPE_STAT_LABELS[orb.stat].slice(0, 1)}${positive ? '+' : ''}${orb.delta}`;
      ctx.fillText(tag, x, y - 24);
      ctx.restore();
    }

    // 5. Floating comic callouts
    for (const c of this.callouts) {
      const t = clamp(c.elapsed / c.duration, 0, 1);
      const pop = t < 0.24 ? easeOutBack(t / 0.24) : 1;
      const fade = t > 0.68 ? 1 - (t - 0.68) / 0.32 : 1;
      const floatY = c.y - t * 44;
      ctx.save();
      ctx.globalAlpha = clamp(fade, 0, 1);
      ctx.translate(c.x, floatY);
      ctx.rotate(c.rotation);
      ctx.scale(pop * c.baseScale, pop * c.baseScale);
      ctx.font = canvasFont('bold', 44, fonts.title);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 8;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = c.stroke;
      ctx.strokeText(c.text, 0, 0);
      ctx.fillStyle = c.fill;
      ctx.fillText(c.text, 0, 0);
      ctx.restore();
    }
  }

  clear(): void {
    this.trauma = 0;
    this.hitStopRemaining = 0;
    this.shockwaves = [];
    this.sparks = [];
    this.statOrbs = [];
    this.callouts = [];
    this.flameDissolve = null;
  }
}
