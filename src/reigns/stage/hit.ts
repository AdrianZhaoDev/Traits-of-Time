import { containsPoint, intersectRect, type Rect } from './math';

export type HitRole = 'button' | 'card' | 'megaphone' | 'relic' | 'stat' | 'backdrop';

export interface StageHitBox {
  id: string;
  rect: Rect;
  clipRect?: Rect;
  label: string;
  disabled: boolean;
  primary?: boolean;
  pressed?: boolean;
  zIndex: number;
  role: HitRole;
  scrollViewId?: string;
  contentTop?: number;
  data?: Record<string, unknown>;
  invoke?: () => unknown;
}

/**
 * Per-frame registry of interactive elements and visible narrative text.
 * Supports hit-testing, accessibility syncing, and deterministic test queries.
 */
export class StageHitRegistry {
  readonly boxes: StageHitBox[] = [];
  readonly texts: string[] = [];
  private readonly byId = new Map<string, StageHitBox>();

  clear(): void {
    this.boxes.length = 0;
    this.texts.length = 0;
    this.byId.clear();
  }

  addText(text: string): void {
    const trimmed = text.trim();
    if (trimmed) this.texts.push(trimmed);
  }

  register(box: StageHitBox): void {
    this.boxes.push(box);
    this.byId.set(box.id, box);
  }

  get(id: string): StageHitBox | null {
    return this.byId.get(id) ?? null;
  }

  getVisibleRect(id: string): Rect | null {
    const box = this.byId.get(id);
    if (!box) return null;
    if (!box.clipRect) return box.rect;
    return intersectRect(box.rect, box.clipRect);
  }

  hitTest(x: number, y: number): StageHitBox | null {
    let best: StageHitBox | null = null;
    for (let i = this.boxes.length - 1; i >= 0; i--) {
      const box = this.boxes[i]!;
      if (box.clipRect && !containsPoint(box.clipRect, x, y)) continue;
      if (!containsPoint(box.rect, x, y)) continue;
      if (!best || box.zIndex > best.zIndex) {
        best = box;
      }
    }
    return best;
  }

  getFocusableActions(): StageHitBox[] {
    return this.boxes.filter((box) => box.role !== 'backdrop' && box.role !== 'card' && Boolean(box.invoke));
  }
}
