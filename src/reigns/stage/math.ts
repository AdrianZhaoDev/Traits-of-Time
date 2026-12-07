export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function easeOutCubic(t: number): number {
  const p = clamp(t, 0, 1);
  return 1 - (1 - p) ** 3;
}

export function easeOutBack(t: number): number {
  const p = clamp(t, 0, 1);
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * (p - 1) ** 3 + c1 * (p - 1) ** 2;
}

export function easeInOutQuad(t: number): number {
  const p = clamp(t, 0, 1);
  return p < 0.5 ? 2 * p * p : 1 - ((-2 * p + 2) ** 2) / 2;
}

export function containsPoint(rect: Rect, x: number, y: number): boolean {
  return x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h;
}

export function intersectRect(a: Rect, b: Rect): Rect | null {
  const left = Math.max(a.x, b.x);
  const top = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.w, b.x + b.w);
  const bottom = Math.min(a.y + a.h, b.y + b.h);
  if (right <= left || bottom <= top) return null;
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/**
 * WeChat-Android-safe Canvas font helper: ONLY emits 'normal' or 'bold'.
 * Numeric weights like 600/800/900 break rendering on older Android WebView/WeChat Canvas.
 */
export function canvasFont(weight: 'normal' | 'bold', sizePx: number, family: string): string {
  return `${weight} ${Math.max(10, Math.round(sizePx))}px ${family}`;
}

export function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

export function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines?: number): string[] {
  const limit = Math.max(20, maxWidth);
  const lines: string[] = [];
  const paragraphs = text.replace(/\r\n?/g, '\n').split('\n');
  for (let p = 0; p < paragraphs.length; p++) {
    const para = paragraphs[p]!;
    if (para.length === 0) {
      lines.push('');
      continue;
    }
    let current = '';
    for (const ch of para) {
      const next = current + ch;
      if (current !== '' && ctx.measureText(next).width > limit) {
        if (maxLines && lines.length + 1 >= maxLines) {
          let trimmed = current;
          while (trimmed.length > 0 && ctx.measureText(`${trimmed}…`).width > limit) {
            trimmed = trimmed.slice(0, -1);
          }
          lines.push(`${trimmed}…`);
          return lines;
        }
        lines.push(current);
        current = ch;
      } else {
        current = next;
      }
    }
    if (maxLines && lines.length + 1 >= maxLines && p < paragraphs.length - 1) {
      let trimmed = current;
      while (trimmed.length > 0 && ctx.measureText(`${trimmed}…`).width > limit) {
        trimmed = trimmed.slice(0, -1);
      }
      lines.push(`${trimmed}…`);
      return lines;
    }
    lines.push(current);
  }
  return lines.length > 0 ? lines : [''];
}

export function drawWrappedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  options: { align?: CanvasTextAlign; maxLines?: number } = {},
): number {
  const align = options.align ?? 'left';
  const lines = wrapLines(ctx, text, maxWidth, options.maxLines);
  ctx.textAlign = align;
  ctx.textBaseline = 'top';
  const drawX = align === 'center' ? x + maxWidth / 2 : align === 'right' ? x + maxWidth : x;
  for (let i = 0; i < lines.length; i++) {
    ctx.fillText(lines[i]!, drawX, y + i * lineHeight);
  }
  return lines.length * lineHeight;
}

/** Smooth damped harmonic oscillator for tactile UI motion (cards, bars, dock pops). */
export class Spring {
  value: number;
  target: number;
  velocity = 0;

  constructor(
    initial: number,
    public stiffness = 280,
    public damping = 24,
    public epsilon = 0.08,
  ) {
    this.value = initial;
    this.target = initial;
  }

  snap(value: number): void {
    this.value = value;
    this.target = value;
    this.velocity = 0;
  }

  impulse(deltaVelocity: number): void {
    this.velocity += deltaVelocity;
  }

  step(dtSeconds: number): boolean {
    const dt = clamp(dtSeconds, 0, 0.05);
    if (this.isSettled()) {
      this.value = this.target;
      this.velocity = 0;
      return false;
    }
    const force = (this.target - this.value) * this.stiffness;
    const dampingForce = this.velocity * this.damping;
    this.velocity += (force - dampingForce) * dt;
    this.value += this.velocity * dt;
    if (this.isSettled()) {
      this.value = this.target;
      this.velocity = 0;
      return false;
    }
    return true;
  }

  isSettled(): boolean {
    return Math.abs(this.target - this.value) <= this.epsilon && Math.abs(this.velocity) <= this.epsilon * 2;
  }
}
