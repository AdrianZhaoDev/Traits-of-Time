import { clamp, containsPoint, type Rect } from './math';

/**
 * Custom inertial Canvas ScrollView operating strictly in logical-750 coordinates.
 * Eliminates the minigame-canvas-engine WeChat dpr=NaN ScrollView failure permanently.
 */
export class CanvasScrollView {
  scrollTop = 0;
  velocity = 0;
  viewport: Rect = { x: 0, y: 0, w: 750, h: 600 };
  contentHeight = 0;

  private dragging = false;
  private dragMoved = false;
  private lastY = 0;
  private lastTime = 0;
  private startY = 0;

  constructor(readonly id: string) {}

  get maxScroll(): number {
    return Math.max(0, this.contentHeight - this.viewport.h);
  }

  get isDragging(): boolean {
    return this.dragging;
  }

  get didDragMove(): boolean {
    return this.dragMoved;
  }

  get isActive(): boolean {
    return this.dragging || Math.abs(this.velocity) > 8 || this.scrollTop < 0 || this.scrollTop > this.maxScroll;
  }

  setMetrics(viewport: Rect, contentHeight: number): void {
    this.viewport = viewport;
    this.contentHeight = Math.max(0, contentHeight);
    if (!this.dragging) {
      this.scrollTop = clamp(this.scrollTop, 0, this.maxScroll);
    }
  }

  reset(): void {
    this.scrollTop = 0;
    this.velocity = 0;
    this.dragging = false;
    this.dragMoved = false;
  }

  scrollTo(y: number): void {
    this.scrollTop = clamp(y, 0, this.maxScroll);
    this.velocity = 0;
  }

  ensureVisible(itemTopInContent: number, itemHeight: number, padding = 20): void {
    const viewTop = this.scrollTop;
    const viewBottom = this.scrollTop + this.viewport.h;
    if (itemTopInContent < viewTop + padding) {
      this.scrollTo(itemTopInContent - padding);
    } else if (itemTopInContent + itemHeight > viewBottom - padding) {
      this.scrollTo(itemTopInContent + itemHeight - this.viewport.h + padding);
    }
  }

  onPointerDown(x: number, y: number, now: number): boolean {
    if (!containsPoint(this.viewport, x, y)) return false;
    this.dragging = true;
    this.dragMoved = false;
    this.startY = y;
    this.lastY = y;
    this.lastTime = now;
    this.velocity = 0;
    return true;
  }

  onPointerMove(x: number, y: number, now: number): boolean {
    if (!this.dragging) return false;
    const dy = y - this.lastY;
    if (Math.abs(y - this.startY) > 10) {
      this.dragMoved = true;
    }
    const max = this.maxScroll;
    let delta = -dy;
    // Rubber-band resistance past top/bottom boundaries
    if ((this.scrollTop < 0 && delta < 0) || (this.scrollTop > max && delta > 0)) {
      delta *= 0.32;
    }
    this.scrollTop += delta;
    const dt = Math.max(0.008, (now - this.lastTime) / 1000);
    const instantVelocity = delta / dt;
    this.velocity = this.velocity * 0.45 + instantVelocity * 0.55;
    this.lastY = y;
    this.lastTime = now;
    return this.dragMoved;
  }

  onPointerUp(): boolean {
    if (!this.dragging) return false;
    this.dragging = false;
    const moved = this.dragMoved;
    this.dragMoved = false;
    if (!moved) {
      this.velocity = 0;
    } else {
      this.velocity = clamp(this.velocity, -2800, 2800);
    }
    return moved;
  }

  onPointerCancel(): void {
    this.dragging = false;
    this.dragMoved = false;
    this.velocity = 0;
    this.scrollTop = clamp(this.scrollTop, 0, this.maxScroll);
  }

  onWheel(deltaLogicalY: number): void {
    this.velocity = 0;
    this.scrollTop = clamp(this.scrollTop + deltaLogicalY, 0, this.maxScroll);
  }

  step(dtSeconds: number): boolean {
    const dt = clamp(dtSeconds, 0, 0.05);
    if (this.dragging) return true;
    const max = this.maxScroll;

    // Rubber-band spring back when overscrolled
    if (this.scrollTop < 0) {
      this.scrollTop += (0 - this.scrollTop) * Math.min(1, dt * 16);
      this.velocity *= Math.exp(-dt * 14);
      if (Math.abs(this.scrollTop) < 0.6) {
        this.scrollTop = 0;
        this.velocity = 0;
      }
      return true;
    }
    if (this.scrollTop > max) {
      this.scrollTop += (max - this.scrollTop) * Math.min(1, dt * 16);
      this.velocity *= Math.exp(-dt * 14);
      if (Math.abs(this.scrollTop - max) < 0.6) {
        this.scrollTop = max;
        this.velocity = 0;
      }
      return true;
    }

    if (Math.abs(this.velocity) > 8) {
      this.scrollTop += this.velocity * dt;
      this.velocity *= Math.exp(-dt * 5.2);
      if (this.scrollTop < -90) {
        this.scrollTop = -90;
        this.velocity = 0;
      } else if (this.scrollTop > max + 90) {
        this.scrollTop = max + 90;
        this.velocity = 0;
      }
      return true;
    }

    this.velocity = 0;
    return false;
  }

  drawScrollbar(ctx: CanvasRenderingContext2D, color = 'rgba(48,40,38,0.28)'): void {
    const max = this.maxScroll;
    if (max <= 4) return;
    const trackH = this.viewport.h - 16;
    const ratio = clamp(this.viewport.h / Math.max(this.viewport.h, this.contentHeight), 0.14, 0.9);
    const thumbH = Math.max(36, trackH * ratio);
    const progress = clamp(this.scrollTop / max, 0, 1);
    const thumbY = this.viewport.y + 8 + (trackH - thumbH) * progress;
    const thumbX = this.viewport.x + this.viewport.w - 10;
    ctx.save();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.roundRect?.(thumbX, thumbY, 6, thumbH, 3);
    if (!ctx.roundRect) {
      ctx.rect(thumbX, thumbY, 6, thumbH);
    }
    ctx.fill();
    ctx.restore();
  }
}
