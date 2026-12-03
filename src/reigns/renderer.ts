import { Layout, ScrollView, env, type Element as LayoutElement, type IStyle } from 'minigame-canvas-engine';
import { GameAudio } from '../audio';
import { GAME_NAME } from '../brand';
import { PixelEffects } from '../effects';
import { HomeBackdrop } from '../home-art';
import type { GamePlatform } from '../platform';
import { fonts, ink, type UiAction, type UiScene } from '../ui';
import { ReignsArtRegistry, drawActiveSwipeCard, type SwipeDragVisual } from './art';
import {
  MEGAPHONE_MODES,
  SWIPE_STATS,
  SWIPE_STAT_LABELS,
  type CardSide,
  type ChoiceView,
  type SwipeAppSnapshot,
  type SwipeControllerPort,
  type SwipeStat,
  type SwipeUiEvent,
} from './types';
import { SwipeViewBuilder, type CustomCanvasSlot } from './view';

const SCREEN_LABELS: Record<SwipeAppSnapshot['screen'] | NonNullable<SwipeAppSnapshot['overlay']> | 'feedback', string> = {
  home: '首页',
  game: '明末滑卡',
  feedback: '本幕结果',
  relicDraft: '奇物补给',
  relicDetail: '随身奇物详情',
  megaphone: '大喇叭三路喊话',
  codex: '图鉴与工坊',
  sound: '声音设置',
  restart: '确认开启新局',
  saveFailure: '本机存档未确认',
  revivePrompt: '绝境时空喊停',
  ending: '大明奇葩号外',
};

type TouchName = 'touchstart' | 'touchmove' | 'touchend' | 'touchcancel';

interface Point {
  x: number;
  y: number;
  id: number;
}

interface TouchInput {
  type: string;
  timeStamp: number;
  touches: { identifier: number; pageX: number; pageY: number; clientX: number; clientY: number; timeStamp: number }[];
  changedTouches: TouchInput['touches'];
}

interface RawWechatTouch {
  identifier?: number;
  pageX?: number;
  pageY?: number;
  clientX?: number;
  clientY?: number;
  timeStamp?: number;
}

interface RawWechatTouchEvent {
  type?: string;
  timeStamp?: number;
  touches?: RawWechatTouch[];
  changedTouches?: RawWechatTouch[];
}

interface CardDragState {
  startX: number;
  startY: number;
  dx: number;
  dy: number;
  crossedSide: CardSide | null;
}

interface CardSnapAnimation {
  startDx: number;
  startDy: number;
  startedAt: number;
  durationMs: number;
}

interface FloatingDelta {
  stat: SwipeStat;
  delta: number;
  startX: number;
  startY: number;
  targetX: number;
  targetY: number;
  startedAt: number;
  durationMs: number;
}

interface WechatRuntimeInput {
  onTouchStart(callback: (event: RawWechatTouchEvent) => void): void;
  onTouchMove(callback: (event: RawWechatTouchEvent) => void): void;
  onTouchEnd(callback: (event: RawWechatTouchEvent) => void): void;
  onTouchCancel(callback: (event: RawWechatTouchEvent) => void): void;
  offTouchStart(callback: (event: RawWechatTouchEvent) => void): void;
  offTouchMove(callback: (event: RawWechatTouchEvent) => void): void;
  offTouchEnd(callback: (event: RawWechatTouchEvent) => void): void;
  offTouchCancel(callback: (event: RawWechatTouchEvent) => void): void;
  vibrateShort?(options?: { type?: 'heavy' | 'medium' | 'light' }): void;
  onMemoryWarning?(callback: () => void): void;
  offMemoryWarning?(callback: () => void): void;
}

/** Interactive Canvas renderer, swipe gesture host, result retention layer, and accessibility bridge. */
export class SwipeRenderer {
  readonly baseLayout: Layout;
  readonly overlayLayout: Layout;
  private readonly baseCanvas: HTMLCanvasElement;
  private readonly overlayCanvas: HTMLCanvasElement;
  private readonly baseContext: CanvasRenderingContext2D;
  private readonly overlayContext: CanvasRenderingContext2D;
  private readonly view: SwipeViewBuilder;
  private readonly audio: GameAudio;
  private readonly effects: PixelEffects;
  private readonly homeBackdrop: HomeBackdrop;
  private readonly art: ReignsArtRegistry;
  private readonly relicIcons = new Map<string, string>();
  private readonly cleanups: (() => void)[] = [];

  private homeIllustration: LayoutElement | null = null;
  private homeScroll: ScrollView | null = null;
  private cardStageEl: LayoutElement | null = null;
  private feedbackButtonState: { layout: Layout; id: string; fill: string | undefined; primary: boolean; pressed: boolean } | null = null;

  private pressX = 0;
  private pressY = 0;
  private cssScale = 750 / 360;
  private baseScene: UiScene | null = null;
  private overlayScene: UiScene | null = null;
  private state: SwipeAppSnapshot;
  private pendingRender = true;
  private compositeDirty = true;
  private readonly lastScrollTops = new Map<string, number>();
  private surfaceNeedsReport = false;
  private height = 1334;
  private safeTop = 0;
  private safeBottom = 0;
  private frameId = 0;
  private visible = true;
  private disposed = false;

  private pointerId: number | null = null;
  private cardDrag: CardDragState | null = null;
  private snapAnim: CardSnapAnimation | null = null;
  private hoverPreviewSide: CardSide | null = null;
  private cardEnterAt = 0;

  private lastFeedbackKey: string | null = null;
  private floatingDeltas: FloatingDelta[] = [];

  private previousLayer = '';
  private focusId: string | null = null;
  private readonly reducedMotion = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  private semantic: HTMLElement | null = null;
  private semanticText: HTMLElement | null = null;
  private semanticActions: HTMLElement | null = null;
  private live: HTMLElement | null = null;

  constructor(private readonly platform: GamePlatform, readonly controller: SwipeControllerPort) {
    const ignoreBinding = (): void => {};
    env.onTouchStart = env.onTouchMove = env.onTouchEnd = env.onTouchCancel = ignoreBinding;
    env.offTouchStart = env.offTouchMove = env.offTouchEnd = env.offTouchCancel = ignoreBinding;
    env.createCanvas = () => platform.createCanvas();
    env.createImage = () => platform.createImage();
    env.getDevicePixelRatio = () => platform.getViewport().pixelRatio;
    env.getRootCanvasSize = () => ({ width: 750, height: this.height });

    this.baseLayout = new Layout({});
    this.overlayLayout = new Layout({});
    this.baseCanvas = platform.createCanvas();
    this.overlayCanvas = platform.createCanvas();
    const baseContext = this.baseCanvas.getContext('2d');
    const overlayContext = this.overlayCanvas.getContext('2d');
    if (!baseContext || !overlayContext) throw new Error('无法创建游戏离屏画布。');
    this.baseContext = baseContext;
    this.overlayContext = overlayContext;

    this.state = controller.snapshot;
    for (const relic of this.state.content.relics) {
      this.relicIcons.set(relic.id, relic.icon);
    }

    this.audio = new GameAudio(platform);
    this.effects = new PixelEffects(platform);
    this.homeBackdrop = new HomeBackdrop(platform);
    this.art = new ReignsArtRegistry(platform, () => {
      this.pendingRender = true;
      this.compositeDirty = true;
    });
    this.view = new SwipeViewBuilder(controller, this.audio, platform, () => {
      this.pendingRender = true;
      this.compositeDirty = true;
    });

    this.resize();
    this.installInput();
    if (platform.kind === 'web') this.installAccessibility();

    if (platform.kind === 'wechat') {
      const host = globalThis as typeof globalThis & { wx?: WechatRuntimeInput; GameGlobal?: { wx?: WechatRuntimeInput } };
      const wx = host.wx ?? host.GameGlobal?.wx;
      if (wx?.onMemoryWarning) {
        const onMemoryWarning = (): void => {
          this.art.trimMemory();
          this.compositeDirty = true;
        };
        wx.onMemoryWarning(onMemoryWarning);
        this.cleanups.push(() => wx.offMemoryWarning?.(onMemoryWarning));
      }
    }

    this.cleanups.push(
      platform.onResize(() => {
        this.resize();
        this.cancelPointer();
      }),
    );
    this.cleanups.push(
      platform.onVisibility((visible) => {
        this.visible = visible;
        if (!visible) {
          this.cancelPointer();
          this.baseLayout.ticker.stop();
          this.overlayLayout.ticker.stop();
        } else {
          this.compositeDirty = true;
          this.baseLayout.ticker.start();
          if (this.hasOverlayLayer()) this.overlayLayout.ticker.start();
        }
      }),
    );

    if (this.reducedMotion) {
      const changed = (): void => {
        this.clearButtonFeedback();
        this.floatingDeltas = [];
        this.pendingRender = true;
        this.compositeDirty = true;
      };
      this.reducedMotion.addEventListener('change', changed);
      this.cleanups.push(() => this.reducedMotion?.removeEventListener('change', changed));
    }

    this.cleanups.push(
      controller.subscribe((snapshot, event) => {
        const previous = this.state;
        this.clearButtonFeedback();
        this.state = snapshot;
        if (this.live && snapshot.notice !== previous.notice) {
          this.live.textContent = snapshot.notice;
        }
        this.pendingRender = true;
        this.compositeDirty = true;

        // Sync feedback layer strictly with controller snapshot; player advances explicitly so text is never cut off.
        const fb = snapshot.feedback;
        if (fb && fb.outcome.key !== this.lastFeedbackKey) {
          this.lastFeedbackKey = fb.outcome.key;
          this.cancelPointer();
          this.hoverPreviewSide = null;
          this.spawnFloatingDeltas(fb.outcome.delta);
        } else if (!fb && this.lastFeedbackKey !== null) {
          this.lastFeedbackKey = null;
        }

        if ((snapshot.overlay && snapshot.overlay !== previous.overlay) || (fb && !previous.feedback)) {
          this.cancelPointer();
          this.hoverPreviewSide = null;
        }

        this.audio.setExternalSuspend(snapshot.busy);
        const ended = Boolean(snapshot.run?.ended || snapshot.overlay === 'ending');
        this.audio.playMusic(snapshot.screen === 'home' ? 'home' : ended ? 'ending' : 'life');
        this.audio.playAmbience(snapshot.screen === 'game' && !ended ? snapshot.run?.region ?? null : null);

        if (event) this.handleUiEvent(event);
      }),
    );

    void this.effects.initialize({ includeCandle: false }).catch(() => controller.notify('像素特效素材未能载入，滑卡推演仍可继续。'));
    this.audio.playMusic('home');
    this.frameId = requestAnimationFrame(this.frame);
  }

  private hasOverlayLayer(): boolean {
    return this.state.feedback !== null || this.state.overlay !== null;
  }

  private vibrate(type: 'light' | 'medium' | 'heavy'): void {
    if (this.platform.kind !== 'wechat' || this.reducedMotion?.matches) return;
    try {
      const host = globalThis as typeof globalThis & { wx?: WechatRuntimeInput; GameGlobal?: { wx?: WechatRuntimeInput } };
      const wx = host.wx ?? host.GameGlobal?.wx;
      if (typeof wx?.vibrateShort !== 'function') return;
      try {
        wx.vibrateShort({ type });
      } catch {
        wx.vibrateShort();
      }
    } catch {
      /* 能力降级：震动不可用时静默忽略 */
    }
  }

  private cardCenterLogical(): { x: number; y: number } {
    const box = this.cardStageEl?.layoutBox;
    if (!box) return { x: 375, y: this.height * 0.5 };
    return { x: box.absoluteX + box.width / 2, y: box.absoluteY + box.height / 2 };
  }

  private spawnFloatingDeltas(delta: Partial<Record<SwipeStat, number>>): void {
    if (this.reducedMotion?.matches) return;
    const center = this.cardCenterLogical();
    const now = Date.now();
    for (const stat of SWIPE_STATS) {
      const val = delta[stat];
      if (!val) continue;
      const col = this.baseLayout.getElementById(`statCol_${stat}`);
      const targetX = col ? col.layoutBox.absoluteX + col.layoutBox.width / 2 : center.x;
      const targetY = col ? col.layoutBox.absoluteY + col.layoutBox.height / 2 : this.safeTop + 80;
      this.floatingDeltas.push({
        stat,
        delta: val,
        startX: center.x + (targetX - center.x) * 0.25,
        startY: center.y - 30,
        targetX,
        targetY,
        startedAt: now,
        durationMs: 720,
      });
    }
  }

  private handleUiEvent(event: SwipeUiEvent): void {
    const center = this.cardCenterLogical();
    switch (event.kind) {
      case 'card_drawn':
        this.cardEnterAt = Date.now();
        this.audio.playCue('reveal');
        break;
      case 'choice_committed': {
        this.audio.playCue('choice');
        const { outcome } = event;
        if (outcome.kind === 'peril') {
          this.vibrate('heavy');
          this.effects.play('poof', center);
        } else if (outcome.kind === 'highlight') {
          this.vibrate('medium');
          this.effects.play('gold', center);
          this.audio.playCue('gain');
        } else {
          this.vibrate('light');
        }
        break;
      }
      case 'relic_picked':
        this.audio.playCue('item');
        this.vibrate('medium');
        this.effects.play('gold', { x: 375, y: 170 });
        break;
      case 'relic_used':
        this.audio.playCue('item');
        this.vibrate('light');
        this.effects.play('gold', center);
        break;
      case 'combo_activated':
        this.audio.playCue('achievement');
        this.vibrate('medium');
        this.effects.play('gold', center);
        break;
      case 'relic_unlocked':
        this.audio.playCue('item');
        this.effects.play('gold', { x: 375, y: 260 });
        break;
      case 'talent_purchased':
        this.audio.playCue('achievement');
        this.effects.play('gold', { x: 375, y: 260 });
        break;
      case 'reward_granted':
        this.audio.playCue('gain');
        this.effects.play('gold', center);
        break;
      case 'revived':
        this.audio.playCue('achievement');
        this.vibrate('medium');
        this.effects.play('gold', center);
        break;
      case 'draft_rerolled':
        this.audio.playCue('reveal');
        break;
      case 'bonus_reputation_claimed':
        this.audio.playCue('gain');
        this.effects.play('gold', { x: 375, y: 260 });
        break;
      case 'died':
        this.audio.playCue('death');
        this.effects.play('poof', center);
        break;
      case 'victory':
        this.audio.playCue('achievement');
        this.vibrate('medium');
        this.effects.play('confetti', { x: 375, y: this.height * 0.45 });
        break;
    }
  }

  private resize(): void {
    const viewport = this.platform.getViewport();
    this.height = Math.round(750 * viewport.height / viewport.width);
    this.safeTop = Math.round(750 * viewport.safeTop / viewport.width);
    this.safeBottom = Math.round(750 * viewport.safeBottom / viewport.width);
    this.cssScale = 750 / viewport.width;
    this.platform.canvas.width = Math.round(viewport.width * viewport.pixelRatio);
    this.platform.canvas.height = Math.round(viewport.height * viewport.pixelRatio);
    for (const canvas of [this.baseCanvas, this.overlayCanvas]) {
      canvas.width = this.platform.canvas.width;
      canvas.height = this.platform.canvas.height;
    }
    this.baseContext.setTransform(this.baseCanvas.width / 750, 0, 0, this.baseCanvas.height / this.height, 0, 0);
    this.overlayContext.setTransform(this.overlayCanvas.width / 750, 0, 0, this.overlayCanvas.height / this.height, 0, 0);
    const rect = this.platform.kind === 'web' ? this.platform.canvas.getBoundingClientRect() : { left: 0, top: 0 };
    for (const layout of [this.baseLayout, this.overlayLayout]) {
      layout.updateViewPort({ x: rect.left, y: rect.top, width: viewport.width, height: viewport.height });
    }
    this.pendingRender = true;
    this.compositeDirty = true;
  }

  private renderScene(layout: Layout, context: CanvasRenderingContext2D, scene: UiScene): void {
    if (this.feedbackButtonState?.layout === layout) this.clearButtonFeedback();
    const positions = new Map<string, number>();
    for (const id of scene.scrollIds) {
      const previous = layout.getElementById(id);
      if (previous instanceof ScrollView) positions.set(id, previous.scrollTop);
    }
    layout.clear();
    context.clearRect(0, 0, 750, this.height);
    layout.init(
      scene.xml,
      scene.styles as Record<string, IStyle>,
      (value: string) =>
        value.replace(/&#10;/g, '\n').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'),
    );
    layout.layout(context);
    for (const action of scene.actions) {
      const element = layout.getElementById(action.id);
      if (!element || action.kind) continue;
      element.on('click', () => {
        this.invoke(action);
      });
    }
    const scrollers = scene.scrollIds.map((id) => ({ id, scroll: layout.getElementById(id) }));
    layout.ticker.next(() => {
      for (const { id, scroll } of scrollers) {
        if (!(scroll instanceof ScrollView) || layout.getElementById(id) !== scroll) continue;
        scroll.scrollTo(0, positions.get(id) ?? 0, false);
      }
    });
  }

  private drawCustomSlots(
    context: CanvasRenderingContext2D,
    layout: Layout,
    slots: readonly CustomCanvasSlot[],
  ): void {
    for (const slot of slots) {
      const el = layout.getElementById(slot.id);
      if (!el) continue;
      const box = el.layoutBox;
      if (box.width <= 0 || box.height <= 0) continue;

      context.save();
      let visible = true;
      for (let parent = el.parent; parent; parent = parent.parent) {
        if (!(parent instanceof ScrollView)) continue;
        const clip = parent.layoutBox;
        if (
          box.absoluteY + box.height < clip.absoluteY
          || box.absoluteY > clip.absoluteY + clip.height
        ) {
          visible = false;
          break;
        }
        context.beginPath();
        context.rect(clip.absoluteX, clip.absoluteY, clip.width, clip.height);
        context.clip();
      }

      if (visible) {
        if (slot.kind === 'vectorRelic') {
          const canvas = this.art.getVectorRelicCanvas(slot.icon);
          context.drawImage(canvas, box.absoluteX, box.absoluteY, box.width, box.height);
        } else if (slot.kind === 'portrait') {
          const canvas = this.art.getPortraitCanvas(slot.portraitKey, slot.expression);
          const inset = Math.ceil(2 * this.cssScale);
          context.drawImage(
            canvas,
            box.absoluteX + inset,
            box.absoluteY + inset,
            Math.max(1, box.width - inset * 2),
            Math.max(1, box.height - inset * 2),
          );
        }
      }
      context.restore();
    }
  }

  private computeDragVisual(now: number, stageWidth: number): SwipeDragVisual {
    const thresholdX = Math.min(130, Math.max(92, stageWidth * 0.23));
    let offsetX = 0;
    let offsetY = 0;

    if (this.snapAnim) {
      const t = Math.min(1, (now - this.snapAnim.startedAt) / this.snapAnim.durationMs);
      const remain = (1 - t) ** 3;
      offsetX = this.snapAnim.startDx * remain;
      offsetY = this.snapAnim.startDy * remain;
      if (t >= 1) this.snapAnim = null;
    } else if (this.cardDrag) {
      offsetX = this.cardDrag.dx;
      offsetY = this.cardDrag.dy;
    } else if (this.cardEnterAt > 0 && !this.reducedMotion?.matches) {
      const elapsed = now - this.cardEnterAt;
      if (elapsed < 160) {
        const remain = 1 - elapsed / 160;
        offsetY = 18 * remain * remain;
      } else {
        this.cardEnterAt = 0;
      }
    }

    const dragSide: CardSide | null = Math.abs(offsetX) > 12 * this.cssScale
      ? offsetX < 0 ? 'left' : 'right'
      : null;
    const previewSide = dragSide ?? this.hoverPreviewSide;
    const clampedTilt = Math.max(-14, Math.min(14, offsetX / 18));
    return {
      offsetX,
      offsetY,
      rotationRad: (clampedTilt * Math.PI) / 180,
      thresholdX,
      previewSide,
    };
  }

  private drawDragStatPreview(context: CanvasRenderingContext2D, drag: SwipeDragVisual): void {
    const activeCard = this.state.activeCard;
    if (!activeCard || !drag.previewSide) return;

    const choice: ChoiceView = drag.previewSide === 'left' ? activeCard.left : activeCard.right;
    const px = (v: number): number => Math.ceil(v * this.cssScale);

    for (const stat of SWIPE_STATS) {
      const dotEl = this.baseLayout.getElementById(`statDot_${stat}`);
      if (!dotEl) continue;
      const box = dotEl.layoutBox;
      const cx = box.absoluteX + box.width / 2;
      const cy = box.absoluteY + box.height / 2;

      const hitsBoundary = choice.boundary.some((e) => e.stat === stat);
      const isProtected = Boolean(choice.protectedBy && stat === 'physique');

      let label = '';
      let color: string = ink.text;
      let isLarge = false;

      if (choice.impact.kind === 'exact') {
        const val = choice.impact.delta[stat];
        if (val) {
          label = val > 0 ? `+${val}` : String(val);
          color = hitsBoundary ? ink.accent : val > 0 ? '#1E6F43' : ink.accent;
          isLarge = Math.abs(val) >= 10;
        }
      } else {
        const mark = choice.impact.marks[stat];
        if (mark) {
          label = mark.direction === 'up'
            ? mark.size === 'large' ? '▲▲' : mark.size === 'hidden' ? '▲?' : '▲'
            : mark.size === 'large' ? '▼▼' : mark.size === 'hidden' ? '▼?' : '▼';
          color = hitsBoundary ? ink.accent : mark.direction === 'up' ? '#1E6F43' : ink.accent;
          isLarge = mark.size === 'large';
        }
      }

      if (!label && !hitsBoundary && !isProtected) continue;

      context.save();
      if (hitsBoundary) {
        const colEl = this.baseLayout.getElementById(`statCol_${stat}`);
        if (colEl) {
          const cb = colEl.layoutBox;
          context.strokeStyle = ink.accent;
          context.lineWidth = px(2.5);
          context.strokeRect(cb.absoluteX + 1, cb.absoluteY + 1, cb.width - 2, cb.height - 2);
        }
      }

      const display = hitsBoundary ? `${label}!` : isProtected ? `${label}🛡` : label;
      context.font = `${isLarge || hitsBoundary ? '900' : '800'} ${px(isLarge || choice.impact.kind === 'exact' ? 12 : 11)}px ${fonts.title}`;
      context.fillStyle = color;
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillText(display, cx, cy);
      context.restore();
    }
  }

  private drawFloatingDeltas(context: CanvasRenderingContext2D, now: number): void {
    if (this.floatingDeltas.length === 0) return;
    const px = (v: number): number => Math.ceil(v * this.cssScale);
    const active: FloatingDelta[] = [];

    for (const item of this.floatingDeltas) {
      const t = (now - item.startedAt) / item.durationMs;
      if (t >= 1) continue;
      active.push(item);

      const ease = 1 - (1 - t) ** 3;
      const x = item.startX + (item.targetX - item.startX) * ease;
      const y = item.startY + (item.targetY - item.startY) * ease - Math.sin(t * Math.PI) * px(18);
      const alpha = t < 0.72 ? 1 : Math.max(0, 1 - (t - 0.72) / 0.28);

      const text = `${SWIPE_STAT_LABELS[item.stat]} ${item.delta > 0 ? `+${item.delta}` : item.delta}`;
      context.save();
      context.globalAlpha = alpha;
      context.font = `900 ${px(15)}px ${fonts.title}`;
      const textW = context.measureText(text).width + px(14);
      const pillH = px(26);
      context.fillStyle = item.delta > 0 ? ink.sun : ink.accent;
      context.strokeStyle = ink.text;
      context.lineWidth = px(1.5);
      context.fillRect(x - textW / 2, y - pillH / 2, textW, pillH);
      context.strokeRect(x - textW / 2, y - pillH / 2, textW, pillH);
      context.fillStyle = item.delta > 0 ? ink.text : ink.accentInk;
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillText(text, x, y);
      context.restore();
    }
    this.floatingDeltas = active;
  }

  private hasScrollMoved(): boolean {
    let moved = false;
    const check = (layout: Layout, scene: UiScene | null): void => {
      if (!scene) return;
      for (const id of scene.scrollIds) {
        const el = layout.getElementById(id);
        if (!(el instanceof ScrollView)) continue;
        const prev = this.lastScrollTops.get(id);
        if (prev !== el.scrollTop) {
          this.lastScrollTops.set(id, el.scrollTop);
          moved = true;
        }
      }
    };
    check(this.baseLayout, this.baseScene);
    if (this.hasOverlayLayer()) check(this.overlayLayout, this.overlayScene);
    return moved;
  }

  private reportVisibleSurfaces(): void {
    if (!this.surfaceNeedsReport || this.state.busy) return;
    this.surfaceNeedsReport = false;
    const { screen, overlay, feedback, run, activeCard, rewardOffers } = this.state;
    if (screen === 'home' && !overlay && !feedback) {
      this.controller.reportSurfaceShown({ kind: 'home' });
      return;
    }
    if (screen === 'game' && !overlay && !feedback && run?.turn === 1 && activeCard) {
      this.controller.reportSurfaceShown({ kind: 'first_card', key: activeCard.key });
      return;
    }
    if (!feedback && overlay && rewardOffers.length > 0) {
      for (const offer of rewardOffers) {
        if (offer.status !== 'claimed') {
          this.controller.reportSurfaceShown({ kind: 'reward_offer', request: offer.request });
        }
      }
    }
  }

  private readonly frame = (): void => {
    if (this.disposed) return;
    const now = Date.now();

    if (this.visible) {
      let needsComposite = this.compositeDirty
        || this.pendingRender
        || this.pointerId !== null
        || this.cardDrag !== null
        || this.snapAnim !== null
        || this.cardEnterAt > 0
        || this.floatingDeltas.length > 0
        || this.effects.hasActiveEffect(false);

      if (this.pendingRender) {
        this.pendingRender = false;
        needsComposite = true;
        this.lastScrollTops.clear();
        this.baseScene = this.view.base(this.state, this.height, this.safeTop, this.safeBottom);
        this.renderScene(this.baseLayout, this.baseContext, this.baseScene);
        this.homeIllustration = this.state.screen === 'home' ? this.baseLayout.getElementById('homeIllustration') : null;
        const homeScroll = this.state.screen === 'home' ? this.baseLayout.getElementById('homeScroll') : null;
        this.homeScroll = homeScroll instanceof ScrollView ? homeScroll : null;
        this.cardStageEl = this.state.screen === 'game' ? this.baseLayout.getElementById('cardStage') : null;

        if (this.state.feedback) {
          this.overlayScene = this.view.feedback(this.state, this.height, this.safeTop, this.safeBottom);
          this.renderScene(this.overlayLayout, this.overlayContext, this.overlayScene);
        } else if (this.state.overlay) {
          this.overlayScene = this.view.overlay(this.state, this.height, this.safeTop, this.safeBottom);
          this.renderScene(this.overlayLayout, this.overlayContext, this.overlayScene);
        } else {
          this.overlayScene = null;
          this.overlayLayout.clear();
          this.overlayLayout.ticker.stop();
          this.overlayContext.clearRect(0, 0, 750, this.height);
        }
        this.syncAccessibility();
        this.surfaceNeedsReport = true;
      }

      if (this.hasScrollMoved()) needsComposite = true;

      if (needsComposite) {
        this.compositeDirty = false;
        const context = this.platform.context;
        context.setTransform(this.platform.canvas.width / 750, 0, 0, this.platform.canvas.height / this.height, 0, 0);
        context.clearRect(0, 0, 750, this.height);
        context.drawImage(this.baseCanvas, 0, 0, 750, this.height);

        // Draw vector relic icons & custom base canvas slots
        this.drawCustomSlots(context, this.baseLayout, this.view.getCustomSlots('base'));

        if (this.homeIllustration && this.homeScroll) {
          const box = this.homeIllustration.layoutBox;
          const clip = this.homeScroll.layoutBox;
          context.save();
          context.beginPath();
          context.rect(clip.absoluteX, clip.absoluteY, clip.width, clip.height);
          context.clip();
          this.homeBackdrop.draw(context, box.absoluteX, box.absoluteY, box.width, box.height);
          context.restore();
        }

        const activeCard = this.state.activeCard;
        if (
          this.state.screen === 'game'
          && this.cardStageEl
          && activeCard
          && !this.state.feedback
          && !this.state.run?.ended
          && !this.state.run?.pendingRevive
        ) {
          const box = this.cardStageEl.layoutBox;
          const drag = this.computeDragVisual(now, box.width);
          drawActiveSwipeCard(
            context,
            { left: box.absoluteX, top: box.absoluteY, width: box.width, height: box.height },
            activeCard,
            drag,
            this.cssScale,
            this.art,
            this.relicIcons,
          );
          this.drawDragStatPreview(context, drag);
        }

        this.effects.draw(context, 750, this.height - this.safeBottom, now, this.state.screen === 'game', false);

        if (this.hasOverlayLayer()) {
          context.drawImage(this.overlayCanvas, 0, 0, 750, this.height);
          this.drawCustomSlots(context, this.overlayLayout, this.view.getCustomSlots('overlay'));
        }

        this.drawFloatingDeltas(context, now);
        this.drawFocus(context);
      }

      this.reportVisibleSurfaces();
    }
    this.frameId = requestAnimationFrame(this.frame);
  };

  private invoke(action: UiAction): void {
    if (action.disabled) return;
    this.audio.unlock();
    this.audio.playCue('tap');
    try {
      const result = action.invoke();
      if (result instanceof Promise) {
        void result.catch((error) =>
          this.controller.notify(error instanceof Error ? error.message : '操作未能完成，请重试。'),
        );
      }
    } catch (error) {
      this.controller.notify(error instanceof Error ? error.message : '操作未能完成，请重试。');
    }
  }

  private actionAt(point: Point): UiAction | undefined {
    const useOverlay = this.hasOverlayLayer();
    const layout = useOverlay ? this.overlayLayout : this.baseLayout;
    const actions = (useOverlay ? this.overlayScene : this.baseScene)?.actions ?? [];
    for (let index = actions.length - 1; index >= 0; index--) {
      const action = actions[index];
      if (!action || action.disabled) continue;
      if (action.id === 'dismissOverlay') {
        const panel = layout.getElementById('modal');
        if (panel) {
          const bounds = layout.getElementViewportRect(panel);
          if (point.x >= bounds.left && point.x <= bounds.right && point.y >= bounds.top && point.y <= bounds.bottom) {
            continue;
          }
        }
      }
      const element = layout.getElementById(action.id);
      if (!element) continue;
      const rect = layout.getElementViewportRect(element);
      if (point.x < rect.left || point.x > rect.right || point.y < rect.top || point.y > rect.bottom) continue;
      let parent = element.parent;
      let clipped = false;
      while (parent) {
        if (parent instanceof ScrollView) {
          const clip = layout.getElementViewportRect(parent);
          if (point.x < clip.left || point.x > clip.right || point.y < clip.top || point.y > clip.bottom) {
            clipped = true;
            break;
          }
        }
        parent = parent.parent;
      }
      if (!clipped) return action;
    }
    return undefined;
  }

  private isInsideCardStage(point: Point): boolean {
    if (
      this.state.screen !== 'game'
      || this.hasOverlayLayer()
      || this.state.busy
      || !this.state.activeCard
      || this.state.run?.ended
    ) {
      return false;
    }
    if (!this.cardStageEl) return false;
    const rect = this.baseLayout.getElementViewportRect(this.cardStageEl);
    return point.x >= rect.left && point.x <= rect.right && point.y >= rect.top && point.y <= rect.bottom;
  }

  private clearButtonFeedback(): void {
    const fb = this.feedbackButtonState;
    if (!fb) return;
    this.feedbackButtonState = null;
    this.compositeDirty = true;
    const element = fb.layout.getElementById(fb.id + (fb.primary ? '_face' : ''));
    if (!element) return;
    if (fb.fill !== undefined) element.style.backgroundColor = fb.fill;
    if (fb.primary) {
      element.style.left = 0;
      element.style.top = 0;
    }
  }

  private showButtonFeedback(action: UiAction | undefined, pressed: boolean): void {
    // Update L/R button hover/press preview on the active card & HUD
    if (!this.hasOverlayLayer() && !this.cardDrag) {
      const nextPreview: CardSide | null =
        action?.id === 'choiceLeftBtn' ? 'left'
        : action?.id === 'choiceRightBtn' ? 'right'
        : null;
      if (this.hoverPreviewSide !== nextPreview) {
        this.hoverPreviewSide = nextPreview;
        this.compositeDirty = true;
      }
    }
    if (this.feedbackButtonState?.id === action?.id && this.feedbackButtonState?.pressed === pressed) return;
    this.clearButtonFeedback();
    if (!action || action.disabled || action.kind === 'range') return;
    const layout = this.hasOverlayLayer() ? this.overlayLayout : this.baseLayout;
    const primary = Boolean(action.primary);
    const element = layout.getElementById(action.id + (primary ? '_face' : ''));
    if (!element) return;
    this.feedbackButtonState = { layout, id: action.id, fill: element.style.backgroundColor, primary, pressed };
    this.compositeDirty = true;
    element.style.backgroundColor = ink.sunSoft;
    if (primary && pressed && !this.reducedMotion?.matches) {
      element.style.left = Math.ceil(2 * this.cssScale);
      element.style.top = Math.ceil(2 * this.cssScale);
    }
  }

  private route(name: TouchName, event: TouchInput, point: Point): void {
    this.compositeDirty = true;
    if (name === 'touchstart') {
      if (this.pointerId !== null) return;
      this.pointerId = point.id;
      this.focusId = null;
      this.audio.unlock();
      const action = this.actionAt(point);
      this.pressX = point.x;
      this.pressY = point.y;
      this.showButtonFeedback(action, true);
      if (!action && this.isInsideCardStage(point)) {
        this.snapAnim = null;
        this.hoverPreviewSide = null;
        this.cardDrag = { startX: point.x, startY: point.y, dx: 0, dy: 0, crossedSide: null };
        return;
      }
    }

    if (this.pointerId !== point.id) return;

    if (this.cardDrag) {
      const stageW = this.cardStageEl?.layoutBox.width ?? 680;
      const thresholdX = Math.min(130, Math.max(92, stageW * 0.23));
      if (name === 'touchmove') {
        const dx = (point.x - this.cardDrag.startX) * this.cssScale;
        const dy = (point.y - this.cardDrag.startY) * this.cssScale * 0.16;
        this.cardDrag.dx = dx;
        this.cardDrag.dy = dy;
        const nextSide: CardSide | null = Math.abs(dx) >= thresholdX ? (dx < 0 ? 'left' : 'right') : null;
        if (nextSide && nextSide !== this.cardDrag.crossedSide) {
          this.cardDrag.crossedSide = nextSide;
          this.vibrate('light');
        } else if (!nextSide) {
          this.cardDrag.crossedSide = null;
        }
      } else if (name === 'touchend') {
        const dx = (point.x - this.cardDrag.startX) * this.cssScale;
        const dy = (point.y - this.cardDrag.startY) * this.cssScale * 0.16;
        this.cardDrag = null;
        this.pointerId = null;
        const activeCard = this.state.activeCard;
        if (Math.abs(dx) >= thresholdX && activeCard && !this.hasOverlayLayer() && !this.state.busy) {
          // Immediately commit with current InteractionKey (§6.2: commit decoupled from animation!)
          const side: CardSide = dx < 0 ? 'left' : 'right';
          this.controller.swipeCard(activeCard.key, side);
        } else if (Math.abs(dx) > 4) {
          this.snapAnim = this.reducedMotion?.matches
            ? null
            : { startDx: dx, startDy: dy, startedAt: Date.now(), durationMs: 140 };
        }
      } else if (name === 'touchcancel') {
        this.cancelPointer();
      }
      return;
    }

    (this.hasOverlayLayer() ? this.overlayLayout : this.baseLayout).eventHandler(name)(event);
    if (
      name === 'touchmove'
      && (Math.abs(point.x - this.pressX) > 12 || Math.abs(point.y - this.pressY) > 12 || this.actionAt(point)?.id !== this.feedbackButtonState?.id)
    ) {
      this.clearButtonFeedback();
    }
    if (name === 'touchend' || name === 'touchcancel') {
      this.pointerId = null;
      this.clearButtonFeedback();
      this.hoverPreviewSide = null;
    }
  }

  private cancelPointer(): void {
    this.compositeDirty = true;
    this.clearButtonFeedback();
    if (this.cardDrag && !this.reducedMotion?.matches && Math.abs(this.cardDrag.dx) > 4) {
      this.snapAnim = { startDx: this.cardDrag.dx, startDy: this.cardDrag.dy, startedAt: Date.now(), durationMs: 120 };
    }
    this.cardDrag = null;
    this.pointerId = null;
    this.hoverPreviewSide = null;
  }

  private installInput(): void {
    if (this.platform.kind === 'wechat') {
      const host = globalThis as typeof globalThis & { wx?: WechatRuntimeInput; GameGlobal?: { wx?: WechatRuntimeInput } };
      const wx = host.wx ?? host.GameGlobal?.wx;
      if (!wx) throw new Error('微信触摸接口不可用。');
      const bind = (name: TouchName): ((event: RawWechatTouchEvent) => void) => (event) => {
        const changed = Array.isArray(event?.changedTouches) ? event.changedTouches : [];
        const active = Array.isArray(event?.touches) ? event.touches : [];
        const raw =
          this.pointerId === null
            ? changed[0] ?? active[0]
            : changed.find((item) => (item.identifier ?? 0) === this.pointerId);
        if (raw) {
          const x = raw.clientX ?? raw.pageX ?? 0;
          const y = raw.clientY ?? raw.pageY ?? 0;
          const id = raw.identifier ?? 0;
          const timeStamp = raw.timeStamp || event?.timeStamp || Date.now();
          // Normalize pageX/pageY so minigame-canvas-engine Layout.eventHandler & ScrollView never drop WeChat touches.
          const normalized = {
            identifier: id,
            pageX: raw.pageX ?? x,
            pageY: raw.pageY ?? y,
            clientX: raw.clientX ?? x,
            clientY: raw.clientY ?? y,
            timeStamp,
          };
          const normalizedEvent: TouchInput = {
            type: name,
            timeStamp,
            touches: name === 'touchend' || name === 'touchcancel' ? [] : [normalized],
            changedTouches: [normalized],
          };
          this.route(name, normalizedEvent, { x, y, id });
        } else if (name === 'touchcancel' && changed.length === 0) {
          this.cancelPointer();
        }
      };
      const start = bind('touchstart');
      const move = bind('touchmove');
      const end = bind('touchend');
      const cancel = bind('touchcancel');
      wx.onTouchStart(start);
      wx.onTouchMove(move);
      wx.onTouchEnd(end);
      wx.onTouchCancel(cancel);
      this.cleanups.push(() => {
        wx.offTouchStart(start);
        wx.offTouchMove(move);
        wx.offTouchEnd(end);
        wx.offTouchCancel(cancel);
      });
      return;
    }

    const canvas = this.platform.canvas;
    const handlers: [string, EventListener][] = [];
    for (const [domName, name] of [
      ['pointerdown', 'touchstart'],
      ['pointermove', 'touchmove'],
      ['pointerup', 'touchend'],
      ['pointercancel', 'touchcancel'],
    ] as const) {
      const handler = ((event: PointerEvent) => {
        if (event.button > 0 || !event.isPrimary) return;
        if (domName === 'pointermove' && this.pointerId === null) {
          const action = this.actionAt({ x: event.clientX, y: event.clientY, id: event.pointerId });
          const inCard = this.isInsideCardStage({ x: event.clientX, y: event.clientY, id: event.pointerId });
          canvas.style.cursor = action ? 'pointer' : inCard ? 'grab' : 'default';
          if (event.pointerType === 'mouse') this.showButtonFeedback(action, false);
          return;
        }
        if (domName === 'pointerdown') canvas.setPointerCapture(event.pointerId);
        const touch = {
          identifier: event.pointerId,
          pageX: event.clientX,
          pageY: event.clientY,
          clientX: event.clientX,
          clientY: event.clientY,
          timeStamp: event.timeStamp,
        };
        this.route(
          name,
          {
            type: name,
            timeStamp: event.timeStamp,
            touches: name === 'touchend' || name === 'touchcancel' ? [] : [touch],
            changedTouches: [touch],
          },
          { x: event.clientX, y: event.clientY, id: event.pointerId },
        );
        if (domName === 'pointermove' && this.cardDrag) canvas.style.cursor = 'grabbing';
        event.preventDefault();
      }) as EventListener;
      canvas.addEventListener(domName, handler, { passive: false });
      handlers.push([domName, handler]);
    }

    const wheel = (event: WheelEvent): void => {
      const useOverlay = this.hasOverlayLayer();
      const layout = useOverlay ? this.overlayLayout : this.baseLayout;
      const scene = useOverlay ? this.overlayScene : this.baseScene;
      const id = scene?.scrollIds[0];
      const scroll = id ? layout.getElementById(id) : null;
      if (!(scroll instanceof ScrollView)) return;
      scroll.scrollTo(0, Math.max(0, scroll.scrollTop + event.deltaY * 750 / this.platform.getViewport().width), false);
      this.compositeDirty = true;
      event.preventDefault();
    };
    const blur = (): void => {
      this.cancelPointer();
      this.focusId = null;
    };
    const lostCapture = (event: PointerEvent): void => {
      if (this.pointerId === event.pointerId) this.cancelPointer();
    };
    canvas.addEventListener('lostpointercapture', lostCapture);
    canvas.addEventListener('wheel', wheel, { passive: false });
    window.addEventListener('blur', blur);
    this.cleanups.push(() => {
      for (const [name, callback] of handlers) canvas.removeEventListener(name, callback);
      canvas.removeEventListener('lostpointercapture', lostCapture);
      canvas.removeEventListener('wheel', wheel);
      window.removeEventListener('blur', blur);
    });
  }

  private installAccessibility(): void {
    const semantic = document.getElementById('game-accessibility');
    if (!semantic) return;
    this.semantic = semantic;
    this.semanticText = document.createElement('div');
    this.semanticText.setAttribute('role', 'log');
    this.semanticActions = document.createElement('div');
    this.live = document.createElement('p');
    this.live.setAttribute('role', 'status');
    this.live.setAttribute('aria-live', 'polite');
    semantic.replaceChildren(this.semanticText, this.semanticActions, this.live);

    const keydown = (event: KeyboardEvent): void => {
      if (event.repeat && event.key !== 'Tab') return;

      // Feedback retention layer: Enter / Space skips immediately (§6.2)
      if (this.state.feedback && !this.state.busy) {
        if (event.key === 'Enter' || event.key === ' ') {
          this.audio.unlock();
          this.controller.ackFeedback(this.state.feedback.outcome.key);
          event.preventDefault();
          return;
        }
      }

      if (event.key === 'Escape') {
        if (!this.state.feedback) {
          this.controller.closeOverlay();
          event.preventDefault();
        }
        return;
      }

      if (event.key === 'Tab' && this.hasOverlayLayer() && this.semanticActions) {
        const controls = [...this.semanticActions.querySelectorAll<HTMLElement>('button:not(:disabled)')];
        const first = controls[0];
        const last = controls[controls.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          last?.focus({ preventScroll: true });
          event.preventDefault();
        } else if (!event.shiftKey && document.activeElement === last) {
          first?.focus({ preventScroll: true });
          event.preventDefault();
        }
      }

      // Megaphone overlay quick keys 1/2/3
      if (this.state.overlay === 'megaphone' && this.state.activeCard && !this.state.busy) {
        const mode = event.key === '1'
          ? MEGAPHONE_MODES[0]
          : event.key === '2'
            ? MEGAPHONE_MODES[1]
            : event.key === '3'
              ? MEGAPHONE_MODES[2]
              : null;
        if (mode && this.state.activeCard.charge > 0) {
          this.audio.unlock();
          this.controller.useMegaphoneChoice(this.state.activeCard.key, mode);
          event.preventDefault();
          return;
        }
      }

      // Base card stage keyboard controls
      if (
        this.state.screen === 'game'
        && !this.hasOverlayLayer()
        && this.state.activeCard
        && !this.state.busy
        && !this.state.run?.ended
      ) {
        if (event.key === 'ArrowLeft' || event.key === 'a' || event.key === 'A') {
          this.audio.unlock();
          this.controller.swipeCard(this.state.activeCard.key, 'left');
          event.preventDefault();
          return;
        }
        if (event.key === 'ArrowRight' || event.key === 'd' || event.key === 'D') {
          this.audio.unlock();
          this.controller.swipeCard(this.state.activeCard.key, 'right');
          event.preventDefault();
          return;
        }
        if (event.key === 'm' || event.key === 'M') {
          this.audio.unlock();
          this.controller.openMegaphone(this.state.activeCard.key);
          event.preventDefault();
          return;
        }
      }

      if (event.target === this.platform.canvas && (event.key === 'Enter' || event.key === ' ')) {
        const activeScene = this.hasOverlayLayer() ? this.overlayScene : this.baseScene;
        const action = activeScene?.actions.find((entry) => !entry.disabled);
        if (action) this.invoke(action);
        event.preventDefault();
      }
    };
    document.addEventListener('keydown', keydown);
    this.cleanups.push(() => {
      document.removeEventListener('keydown', keydown);
      semantic.replaceChildren();
    });
  }

  private syncAccessibility(): void {
    if (!this.semantic || !this.semanticActions || !this.semanticText) return;
    const useOverlay = this.hasOverlayLayer();
    const scene = useOverlay ? this.overlayScene : this.baseScene;
    if (!scene) return;

    const layerKey = this.state.feedback
      ? `feedback:${this.state.feedback.outcome.key}`
      : `${this.state.screen}:${this.state.overlay ?? 'base'}`;
    const changedLayer = layerKey !== this.previousLayer;
    this.previousLayer = layerKey;

    const labelKey = this.state.feedback ? 'feedback' : (this.state.overlay ?? this.state.screen);
    this.semantic.setAttribute('role', useOverlay ? 'dialog' : 'group');
    this.semantic.setAttribute('aria-label', `${GAME_NAME} · ${SCREEN_LABELS[labelKey]}`);
    if (useOverlay) this.semantic.setAttribute('aria-modal', 'true');
    else this.semantic.removeAttribute('aria-modal');

    const lines = [...scene.text];
    if (this.state.screen === 'game' && this.state.activeCard && !useOverlay) {
      lines.unshift(`${this.state.activeCard.card.speakerName}：${this.state.activeCard.card.prompt}`);
    }
    const narrative = lines.join('\n');
    if (this.semanticText.textContent !== narrative) this.semanticText.textContent = narrative;

    const actions: UiAction[] = [...scene.actions];
    const present = new Map([...this.semanticActions.children].map((element) => [element.id, element]));
    const focus = document.activeElement?.id;
    for (const action of actions) {
      const id = 'access_' + action.id;
      let element = present.get(id) as HTMLButtonElement | undefined;
      if (!element) {
        element = document.createElement('button');
        element.id = id;
        element.addEventListener('focus', () => {
          this.focusId = action.id;
          this.compositeDirty = true;
        });
        element.addEventListener('blur', () => {
          if (this.focusId === action.id) {
            this.focusId = null;
            this.compositeDirty = true;
          }
        });
        this.semanticActions.append(element);
      }
      present.delete(id);
      element.disabled = action.disabled;
      element.textContent = action.label;
      element.onclick = () => {
        this.invoke(action);
      };
    }
    for (const element of present.values()) element.remove();
    if (changedLayer && useOverlay) {
      this.semanticActions.querySelector<HTMLElement>('button:not(:disabled)')?.focus({ preventScroll: true });
    } else if (changedLayer && !useOverlay) {
      this.semanticActions.querySelector<HTMLElement>('button:not(:disabled)')?.focus({ preventScroll: true });
    } else if (focus && document.getElementById(focus)) {
      (document.getElementById(focus) as HTMLElement).focus({ preventScroll: true });
    }
  }

  private drawFocus(context: CanvasRenderingContext2D): void {
    if (!this.focusId) return;
    const layout = this.hasOverlayLayer() ? this.overlayLayout : this.baseLayout;
    const element = layout.getElementById(this.focusId);
    if (!element) return;
    const box = element.layoutBox;
    const inset = Math.ceil(3 * this.cssScale);
    context.save();
    for (let parent = element.parent; parent; parent = parent.parent) {
      if (!(parent instanceof ScrollView)) continue;
      const clip = parent.layoutBox;
      context.beginPath();
      context.rect(clip.absoluteX, clip.absoluteY, clip.width, clip.height);
      context.clip();
    }
    context.strokeStyle = ink.focus;
    context.lineWidth = inset;
    context.strokeRect(box.absoluteX + inset, box.absoluteY + inset, box.width - 2 * inset, box.height - 2 * inset);
    context.restore();
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    this.cancelPointer();
    this.floatingDeltas = [];
    for (const cleanup of this.cleanups) cleanup();
    this.audio.dispose();
    this.effects.dispose();
    this.homeBackdrop.dispose();
    this.art.dispose();
    this.baseLayout.clearAll();
    this.overlayLayout.clearAll();
    this.baseLayout.ticker.stop();
    this.overlayLayout.ticker.stop();
  }
}
