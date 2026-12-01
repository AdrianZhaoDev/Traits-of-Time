import { Layout, ScrollView, env, type Element as LayoutElement, type IStyle } from 'minigame-canvas-engine';
import { GameAudio } from '../audio';
import { GAME_NAME } from '../brand';
import { PixelEffects } from '../effects';
import { HomeBackdrop } from '../home';
import type { GamePlatform } from '../platform';
import { ink, type UiAction, type UiScene } from '../ui';
import { ReignsArtRegistry, drawActiveSwipeCard, type SwipeDragVisual } from './art';
import type { StatDelta, SwipeAppSnapshot, SwipeControllerPort, SwipeStat } from './types';
import { SwipeViewBuilder } from './view';

const SCREEN_LABELS: Record<SwipeAppSnapshot['screen'] | NonNullable<SwipeAppSnapshot['overlay']>, string> = {
  home: '首页',
  identity: '身份揭晓',
  game: '明末滑卡',
  relicDraft: '奇物三选一',
  relicDetail: '随身奇物详情',
  codex: '作死图鉴',
  sound: '声音设置',
  restart: '确认重开',
  saveFailure: '存档未确认',
  revivePrompt: '绝境时空喊停',
  ending: '终局战报',
};

const STATS: readonly SwipeStat[] = ['physique', 'silver', 'network', 'authority'];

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

interface RangeGesture {
  action: UiAction;
  id: number;
}

interface CardDragState {
  startX: number;
  startY: number;
  dx: number;
  dy: number;
}

interface CardFlyAnimation {
  side: 'left' | 'right';
  startDx: number;
  startDy: number;
  startedAt: number;
  durationMs: number;
}

interface CardSnapAnimation {
  startDx: number;
  startDy: number;
  startedAt: number;
  durationMs: number;
}

interface WechatInput {
  onTouchStart(callback: (event: TouchInput) => void): void;
  onTouchMove(callback: (event: TouchInput) => void): void;
  onTouchEnd(callback: (event: TouchInput) => void): void;
  onTouchCancel(callback: (event: TouchInput) => void): void;
  offTouchStart(callback: (event: TouchInput) => void): void;
  offTouchMove(callback: (event: TouchInput) => void): void;
  offTouchEnd(callback: (event: TouchInput) => void): void;
  offTouchCancel(callback: (event: TouchInput) => void): void;
}

/** Pure interactive Canvas renderer & swipe gesture host for the Reigns remake. */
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
  private feedback: { layout: Layout; id: string; fill: string | undefined; primary: boolean; pressed: boolean } | null = null;

  private pressX = 0;
  private pressY = 0;
  private cssScale = 750 / 360;
  private baseScene: UiScene | null = null;
  private overlayScene: UiScene | null = null;
  private state: SwipeAppSnapshot;
  private pendingRender = true;
  private height = 1334;
  private safeTop = 0;
  private safeBottom = 0;
  private frameId = 0;
  private visible = true;
  private disposed = false;

  private pointerId: number | null = null;
  private rangeGesture: RangeGesture | null = null;
  private cardDrag: CardDragState | null = null;
  private flyAnim: CardFlyAnimation | null = null;
  private snapAnim: CardSnapAnimation | null = null;
  private cardEnterAt = 0;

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
    });
    this.view = new SwipeViewBuilder(controller, this.audio, platform, () => {
      this.pendingRender = true;
    });

    this.resize();
    this.installInput();
    if (platform.kind === 'web') this.installAccessibility();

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
          this.baseLayout.ticker.start();
          if (this.state.overlay) this.overlayLayout.ticker.start();
        }
      }),
    );

    if (this.reducedMotion) {
      const changed = (): void => {
        this.clearFeedback();
      };
      this.reducedMotion.addEventListener('change', changed);
      this.cleanups.push(() => this.reducedMotion?.removeEventListener('change', changed));
    }

    this.cleanups.push(
      controller.subscribe((snapshot, event) => {
        const previous = this.state;
        this.clearFeedback();
        this.state = snapshot;
        if (this.live && snapshot.notice !== previous.notice) {
          this.live.textContent = snapshot.notice;
        }
        this.pendingRender = true;
        if (snapshot.overlay && snapshot.overlay !== previous.overlay) {
          this.cancelPointer();
        }

        const ended = snapshot.run?.ended !== null && snapshot.run?.ended !== undefined;
        this.audio.playMusic(snapshot.screen === 'home' || snapshot.screen === 'identity' ? 'home' : ended ? 'ending' : 'life');
        this.audio.playAmbience(snapshot.screen === 'game' && !ended ? snapshot.run?.region ?? null : null);

        if (event) this.handleUiEvent(event);
      }),
    );

    void this.effects.initialize().catch(() => controller.notify('像素特效素材未能载入，滑卡推演仍可继续。'));
    this.audio.playMusic('home');
    this.frameId = requestAnimationFrame(this.frame);
  }

  private cardCenterLogical(): { x: number; y: number } {
    const box = this.cardStageEl?.layoutBox;
    if (!box) return { x: 375, y: this.height * 0.52 };
    return { x: box.absoluteX + box.width / 2, y: box.absoluteY + box.height / 2 };
  }

  private handleUiEvent(event: NonNullable<Parameters<Parameters<SwipeControllerPort['subscribe']>[0]>[1]>): void {
    const center = this.cardCenterLogical();
    switch (event.kind) {
      case 'card_drawn':
        this.cardEnterAt = Date.now();
        this.audio.playCue('reveal');
        break;
      case 'swiped': {
        this.audio.playCue('choice');
        const bigPositive = Object.values(event.delta).some((v) => typeof v === 'number' && v >= 10);
        if (event.hijackTriggered || event.side === 'megaphone' || bigPositive) {
          this.effects.play('gold', center);
          this.audio.playCue('gain');
        }
        break;
      }
      case 'relic_picked':
        this.audio.playCue('item');
        this.effects.play('gold', { x: 375, y: 170 });
        break;
      case 'combo_activated':
        this.audio.playCue('achievement');
        this.effects.play('gold', center);
        break;
      case 'relic_unlocked':
        this.audio.playCue('item');
        this.effects.play('gold', { x: 375, y: 260 });
        break;
      case 'megaphone_activated':
        this.audio.playCue('achievement');
        this.effects.play('gold', { x: 140, y: 185 });
        break;
      case 'revived':
        this.audio.playCue('achievement');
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
  }

  private renderScene(layout: Layout, context: CanvasRenderingContext2D, scene: UiScene): void {
    if (this.feedback?.layout === layout) this.clearFeedback();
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

  private computeDragVisual(now: number, stageWidth: number): SwipeDragVisual {
    const thresholdX = Math.min(130, Math.max(95, stageWidth * 0.24));
    let offsetX = 0;
    let offsetY = 0;
    let flyingSide: SwipeDragVisual['flyingSide'] = null;

    if (this.flyAnim) {
      const t = Math.min(1, (now - this.flyAnim.startedAt) / this.flyAnim.durationMs);
      const eased = 1 - (1 - t) ** 2;
      const targetX = this.flyAnim.side === 'left' ? -820 : 820;
      offsetX = this.flyAnim.startDx + (targetX - this.flyAnim.startDx) * eased;
      offsetY = this.flyAnim.startDy + 40 * eased;
      flyingSide = this.flyAnim.side;
    } else if (this.snapAnim) {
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

    const clampedTilt = Math.max(-14, Math.min(14, offsetX / 18));
    return {
      offsetX,
      offsetY,
      rotationRad: (clampedTilt * Math.PI) / 180,
      thresholdX,
      flyingSide,
    };
  }

  private drawDragStatDots(context: CanvasRenderingContext2D, drag: SwipeDragVisual): void {
    const activeCard = this.state.activeCard;
    if (!activeCard) return;

    let previewDelta: StatDelta | null = null;
    if (drag.flyingSide === null && Math.abs(drag.offsetX) > 16 * this.cssScale) {
      const choice = drag.offsetX < 0 ? activeCard.left : activeCard.right;
      if (choice.previewHint !== 'hidden') previewDelta = choice.delta;
    } else if (activeCard.megaphoneActive && activeCard.megaphoneChoice) {
      previewDelta = activeCard.megaphoneChoice.delta;
    }
    if (!previewDelta) return;

    for (const stat of STATS) {
      const delta = previewDelta[stat];
      if (!delta) continue;
      const dotEl = this.baseLayout.getElementById(`statDot_${stat}`);
      if (!dotEl) continue;
      const box = dotEl.layoutBox;
      const cx = box.absoluteX + box.width / 2;
      const cy = box.absoluteY + box.height / 2;
      const radius = (Math.abs(delta) >= 10 ? 5.5 : 3.5) * this.cssScale;
      context.save();
      context.fillStyle = Math.abs(delta) >= 10 ? ink.accent : ink.text;
      context.strokeStyle = ink.sun;
      context.lineWidth = 1.5 * this.cssScale;
      context.beginPath();
      context.arc(cx, cy, radius, 0, Math.PI * 2);
      context.fill();
      if (Math.abs(delta) >= 10) context.stroke();
      context.restore();
    }
  }

  private readonly frame = (): void => {
    if (this.disposed) return;
    if (this.visible) {
      const now = Date.now();
      if (this.flyAnim && now - this.flyAnim.startedAt >= this.flyAnim.durationMs) {
        const side = this.flyAnim.side;
        this.flyAnim = null;
        this.controller.swipeCard(side);
      }
      if (this.pendingRender) {
        this.pendingRender = false;
        this.baseScene = this.view.base(this.state, this.height, this.safeTop, this.safeBottom);
        this.renderScene(this.baseLayout, this.baseContext, this.baseScene);
        this.homeIllustration = this.state.screen === 'home' ? this.baseLayout.getElementById('homeIllustration') : null;
        const homeScroll = this.state.screen === 'home' ? this.baseLayout.getElementById('homeScroll') : null;
        this.homeScroll = homeScroll instanceof ScrollView ? homeScroll : null;
        this.cardStageEl = this.state.screen === 'game' ? this.baseLayout.getElementById('cardStage') : null;

        if (this.state.overlay) {
          this.overlayScene = this.view.overlay(this.state, this.height, this.safeTop, this.safeBottom);
          this.renderScene(this.overlayLayout, this.overlayContext, this.overlayScene);
        } else {
          this.overlayScene = null;
          this.overlayLayout.clear();
          this.overlayLayout.ticker.stop();
          this.overlayContext.clearRect(0, 0, 750, this.height);
        }
        this.syncAccessibility();
      }

      const context = this.platform.context;
      context.setTransform(this.platform.canvas.width / 750, 0, 0, this.platform.canvas.height / this.height, 0, 0);
      context.clearRect(0, 0, 750, this.height);
      context.drawImage(this.baseCanvas, 0, 0, 750, this.height);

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
      if (this.state.screen === 'game' && this.cardStageEl && activeCard && !this.state.run?.ended && !this.state.run?.pendingRevive) {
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
        this.drawDragStatDots(context, drag);
      }

      this.effects.draw(context, 750, this.height - this.safeBottom, now, this.state.screen === 'game', false);
      if (this.state.overlay) {
        context.drawImage(this.overlayCanvas, 0, 0, 750, this.height);
      }
      this.drawFocus(context);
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
    const layout = this.state.overlay ? this.overlayLayout : this.baseLayout;
    const actions = (this.state.overlay ? this.overlayScene : this.baseScene)?.actions ?? [];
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
    if (this.state.screen !== 'game' || this.state.overlay || !this.state.activeCard || this.state.run?.ended) {
      return false;
    }
    if (!this.cardStageEl) return false;
    const rect = this.baseLayout.getElementViewportRect(this.cardStageEl);
    return point.x >= rect.left && point.x <= rect.right && point.y >= rect.top && point.y <= rect.bottom;
  }

  private clearFeedback(): void {
    const feedback = this.feedback;
    if (!feedback) return;
    this.feedback = null;
    const element = feedback.layout.getElementById(feedback.id + (feedback.primary ? '_face' : ''));
    if (!element) return;
    if (feedback.fill !== undefined) element.style.backgroundColor = feedback.fill;
    if (feedback.primary) {
      element.style.left = 0;
      element.style.top = 0;
    }
  }

  private showFeedback(action: UiAction | undefined, pressed: boolean): void {
    if (this.feedback?.id === action?.id && this.feedback?.pressed === pressed) return;
    this.clearFeedback();
    if (!action || action.disabled || action.kind === 'range') return;
    const layout = this.state.overlay ? this.overlayLayout : this.baseLayout;
    const primary = Boolean(action.primary);
    const element = layout.getElementById(action.id + (primary ? '_face' : ''));
    if (!element) return;
    this.feedback = { layout, id: action.id, fill: element.style.backgroundColor, primary, pressed };
    element.style.backgroundColor = ink.sunSoft;
    if (primary && pressed && !this.reducedMotion?.matches) {
      element.style.left = Math.ceil(2 * this.cssScale);
      element.style.top = Math.ceil(2 * this.cssScale);
    }
  }

  private route(name: TouchName, event: TouchInput, point: Point): void {
    if (name === 'touchstart') {
      if (this.pointerId !== null || this.flyAnim) return;
      this.pointerId = point.id;
      this.focusId = null;
      this.audio.unlock();
      const action = this.actionAt(point);
      this.pressX = point.x;
      this.pressY = point.y;
      this.showFeedback(action, true);
      if (action?.kind === 'range') {
        this.rangeGesture = { action, id: point.id };
        return;
      }
      if (!action && this.isInsideCardStage(point)) {
        this.snapAnim = null;
        this.cardDrag = { startX: point.x, startY: point.y, dx: 0, dy: 0 };
        return;
      }
    }

    if (this.pointerId !== point.id) return;

    if (this.cardDrag) {
      if (name === 'touchmove') {
        this.cardDrag.dx = (point.x - this.cardDrag.startX) * this.cssScale;
        this.cardDrag.dy = (point.y - this.cardDrag.startY) * this.cssScale * 0.18;
      } else if (name === 'touchend') {
        const dx = (point.x - this.cardDrag.startX) * this.cssScale;
        const dy = (point.y - this.cardDrag.startY) * this.cssScale * 0.18;
        const stageW = this.cardStageEl?.layoutBox.width ?? 680;
        const thresholdX = Math.min(130, Math.max(95, stageW * 0.24));
        this.cardDrag = null;
        this.pointerId = null;
        if (Math.abs(dx) >= thresholdX) {
          const side = dx < 0 ? 'left' : 'right';
          if (this.reducedMotion?.matches) {
            this.controller.swipeCard(side);
          } else {
            this.flyAnim = { side, startDx: dx, startDy: dy, startedAt: Date.now(), durationMs: 130 };
          }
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

    if (this.rangeGesture) {
      if (name === 'touchend' || name === 'touchcancel') {
        this.rangeGesture = null;
        this.pointerId = null;
      }
      return;
    }

    (this.state.overlay ? this.overlayLayout : this.baseLayout).eventHandler(name)(event);
    if (
      name === 'touchmove'
      && (Math.abs(point.x - this.pressX) > 12 || Math.abs(point.y - this.pressY) > 12 || this.actionAt(point)?.id !== this.feedback?.id)
    ) {
      this.clearFeedback();
    }
    if (name === 'touchend' || name === 'touchcancel') {
      this.pointerId = null;
      this.clearFeedback();
    }
  }

  private cancelPointer(): void {
    this.clearFeedback();
    this.rangeGesture = null;
    if (this.cardDrag && !this.reducedMotion?.matches && Math.abs(this.cardDrag.dx) > 4) {
      this.snapAnim = { startDx: this.cardDrag.dx, startDy: this.cardDrag.dy, startedAt: Date.now(), durationMs: 120 };
    }
    this.cardDrag = null;
    this.pointerId = null;
  }

  private installInput(): void {
    if (this.platform.kind === 'wechat') {
      const host = globalThis as typeof globalThis & { wx?: WechatInput; GameGlobal?: { wx?: WechatInput } };
      const wx = host.wx ?? host.GameGlobal?.wx;
      if (!wx) throw new Error('微信触摸接口不可用。');
      const bind = (name: TouchName): ((event: TouchInput) => void) => (event) => {
        const touch =
          this.pointerId === null
            ? event.changedTouches[0] ?? event.touches[0]
            : event.changedTouches.find((item) => item.identifier === this.pointerId);
        if (touch) {
          this.route(name, event, { x: touch.clientX ?? touch.pageX, y: touch.clientY ?? touch.pageY, id: touch.identifier ?? 0 });
        } else if (name === 'touchcancel' && event.changedTouches.length === 0) {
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
          if (event.pointerType === 'mouse') this.showFeedback(action, false);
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
      const layout = this.state.overlay ? this.overlayLayout : this.baseLayout;
      const scene = this.state.overlay ? this.overlayScene : this.baseScene;
      const id = scene?.scrollIds[0];
      const scroll = id ? layout.getElementById(id) : null;
      if (!(scroll instanceof ScrollView)) return;
      scroll.scrollTo(0, Math.max(0, scroll.scrollTop + event.deltaY * 750 / this.platform.getViewport().width), false);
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
      if (event.key === 'Escape') {
        this.controller.closeOverlay();
        event.preventDefault();
        return;
      }
      if (event.key === 'Tab' && this.state.overlay && this.semanticActions) {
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
      if (this.state.screen === 'game' && !this.state.overlay && this.state.activeCard && !this.state.run?.ended && !this.flyAnim) {
        if (event.key === 'ArrowLeft' || event.key === 'a' || event.key === 'A') {
          this.audio.unlock();
          this.controller.swipeCard('left');
          event.preventDefault();
          return;
        }
        if (event.key === 'ArrowRight' || event.key === 'd' || event.key === 'D') {
          this.audio.unlock();
          this.controller.swipeCard('right');
          event.preventDefault();
          return;
        }
        if (event.key === 'm' || event.key === 'M') {
          this.audio.unlock();
          if (this.state.activeCard.megaphoneActive) this.controller.useMegaphoneChoice();
          else if (this.state.activeCard.canUseMegaphone) this.controller.activateMegaphone();
          event.preventDefault();
          return;
        }
      }
      if (event.target === this.platform.canvas && (event.key === 'Enter' || event.key === ' ')) {
        const action = (this.state.overlay ? this.overlayScene : this.baseScene)?.actions.find((entry) => !entry.disabled);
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
    const scene = this.state.overlay ? this.overlayScene : this.baseScene;
    if (!scene) return;
    const layer = this.state.screen + ':' + (this.state.overlay ?? 'base');
    const changedLayer = layer !== this.previousLayer;
    this.previousLayer = layer;

    this.semantic.setAttribute('role', this.state.overlay ? 'dialog' : 'group');
    this.semantic.setAttribute('aria-label', GAME_NAME + ' · ' + SCREEN_LABELS[this.state.overlay ?? this.state.screen]);
    if (this.state.overlay) this.semantic.setAttribute('aria-modal', 'true');
    else this.semantic.removeAttribute('aria-modal');

    const lines = [...scene.text];
    if (this.state.screen === 'game' && this.state.activeCard && !this.state.overlay) {
      lines.unshift(`${this.state.activeCard.card.speakerName}：${this.state.activeCard.card.prompt}`);
    }
    const narrative = lines.join('\n');
    if (this.semanticText.textContent !== narrative) this.semanticText.textContent = narrative;

    const actions: UiAction[] = [...scene.actions];
    if (this.state.screen === 'game' && !this.state.overlay && this.state.activeCard && !this.state.run?.ended) {
      const card = this.state.activeCard;
      actions.push(
        { id: 'swipeLeft', label: `左滑：${card.left.label}`, disabled: this.state.busy, invoke: () => this.controller.swipeCard('left') },
        { id: 'swipeRight', label: `右滑：${card.right.label}`, disabled: this.state.busy, invoke: () => this.controller.swipeCard('right') },
      );
    }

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
        });
        element.addEventListener('blur', () => {
          if (this.focusId === action.id) this.focusId = null;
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
    if (changedLayer && this.state.overlay) {
      this.semanticActions.querySelector<HTMLElement>('button:not(:disabled)')?.focus({ preventScroll: true });
    } else if (focus && document.getElementById(focus)) {
      (document.getElementById(focus) as HTMLElement).focus({ preventScroll: true });
    }
  }

  private drawFocus(context: CanvasRenderingContext2D): void {
    if (!this.focusId) return;
    const layout = this.state.overlay ? this.overlayLayout : this.baseLayout;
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
