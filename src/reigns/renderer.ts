import { GameAudio } from '../audio';
import { GAME_NAME } from '../brand';
import { PixelEffects } from '../effects';
import { HomeBackdrop } from '../home-art';
import type { GamePlatform } from '../platform';
import { ink } from '../ui';
import { ReignsArtRegistry } from './art';
import { drawGameStage } from './stage/game-stage';
import { StageHitRegistry, type StageHitBox } from './stage/hit';
import { drawHomeScreen } from './stage/home-view';
import { JuiceSystem } from './stage/juice';
import { clamp, containsPoint, easeOutCubic, type Rect } from './stage/math';
import { drawActiveOverlay } from './stage/overlays';
import type { CanvasScrollView } from './stage/scroll';
import type {
  CardMotionState,
  RadialWheelState,
  RelicDragState,
  StageDrawContext,
  StageLocalUiState,
  StatVisualState,
} from './stage/state';
import {
  MEGAPHONE_MODES,
  SWIPE_STATS,
  type CardSide,
  type MegaphoneMode,
  type SwipeAppSnapshot,
  type SwipeControllerPort,
  type SwipeStat,
  type SwipeUiEvent,
} from './types';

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

type ActiveGesture =
  | { kind: 'none' }
  | { kind: 'button'; box: StageHitBox; startX: number; startY: number }
  | { kind: 'scroll'; scroll: CanvasScrollView; box: StageHitBox | null; startX: number; startY: number }
  | { kind: 'card'; startX: number; startY: number; lastX: number; lastTime: number; vx: number; crossedSide: CardSide | null }
  | { kind: 'megaphone'; startX: number; startY: number; startedAt: number; wheelOpened: boolean }
  | { kind: 'relic'; relicId: string; slotIndex: number; box: StageHitBox; startX: number; startY: number; dragging: boolean };

interface SnapReturnAnim {
  startX: number;
  startY: number;
  elapsed: number;
  duration: number;
}

interface FlingAnim {
  vx: number;
  vy: number;
  vRot: number;
  elapsed: number;
  duration: number;
}

/**
 * Custom 60fps Canvas 2D Stage Engine & Renderer (zero minigame-canvas-engine).
 * Identical coordinate system (750 logical units wide) across Web and WeChat Minigame.
 */
export class SwipeRenderer {
  private readonly audio: GameAudio;
  private readonly effects: PixelEffects;
  private readonly homeBackdrop: HomeBackdrop;
  private readonly art: ReignsArtRegistry;
  private readonly juice = new JuiceSystem();
  private readonly hits = new StageHitRegistry();
  private readonly scrolls = new Map<string, CanvasScrollView>();
  private readonly relicIcons = new Map<string, string>();
  private readonly cleanups: (() => void)[] = [];

  private state: SwipeAppSnapshot;
  private cssScale = 750 / 390;
  private logicalHeight = 1334;
  private safeTop = 0;
  private safeBottom = 0;
  private viewportWidth = 390;
  private viewportHeight = 844;
  private pixelRatio = 2;

  private frameId = 0;
  private lastFrameNow = 0;
  private visible = true;
  private disposed = false;
  private dirty = true;
  private surfaceNeedsReport = true;

  private activePointerId: number | null = null;
  private gesture: ActiveGesture = { kind: 'none' };
  private snapAnim: SnapReturnAnim | null = null;
  private flingAnim: FlingAnim | null = null;
  private lastCardKey: string | null = null;

  private readonly statsVisual: Record<SwipeStat, StatVisualState> = {
    physique: { displayValue: 50, trailValue: 50, pulse: 0, flash: 'none', flashAlpha: 0 },
    silver: { displayValue: 50, trailValue: 50, pulse: 0, flash: 'none', flashAlpha: 0 },
    network: { displayValue: 50, trailValue: 50, pulse: 0, flash: 'none', flashAlpha: 0 },
    authority: { displayValue: 50, trailValue: 50, pulse: 0, flash: 'none', flashAlpha: 0 },
  };

  private readonly cardMotion: CardMotionState = {
    offsetX: 0,
    offsetY: 0,
    rotationRad: 0,
    scale: 1,
    alpha: 1,
    thresholdX: 112,
    previewSide: null,
    flinging: false,
    dealProgress: 1,
  };

  private readonly wheel: RadialWheelState = {
    active: false,
    originX: 150,
    originY: 1100,
    pointerX: 150,
    pointerY: 1100,
    hoveredMode: null,
    openProgress: 0,
  };

  private readonly relicDrag: RelicDragState = {
    active: false,
    relicId: '',
    slotIndex: -1,
    x: 0,
    y: 0,
    targetStat: null,
    overCard: false,
  };

  private readonly local: StageLocalUiState = {
    menuOpen: false,
    rulesOpen: false,
    recapOpen: false,
    ageNoticeOpen: false,
    codexTab: 'relics',
    vibrationEnabled: true,
    pressedId: null,
    focusedId: null,
    comboBanner: null,
    bossBanner: null,
  };

  private readonly statRects: Record<SwipeStat, Rect> = {
    physique: { x: 24, y: 120, w: 160, h: 100 },
    silver: { x: 200, y: 120, w: 160, h: 100 },
    network: { x: 376, y: 120, w: 160, h: 100 },
    authority: { x: 552, y: 120, w: 160, h: 100 },
  };
  private cardRect: Rect = { x: 42, y: 260, w: 666, h: 680 };
  private megaphoneRect: Rect = { x: 36, y: 1080, w: 220, h: 190 };
  private readonly relicSlotRects: Rect[] = [];

  private previousLayer = '';
  private readonly reducedMotion = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  private semantic: HTMLElement | null = null;
  private semanticText: HTMLElement | null = null;
  private semanticActions: HTMLElement | null = null;
  private live: HTMLElement | null = null;

  constructor(private readonly platform: GamePlatform, readonly controller: SwipeControllerPort) {
    this.state = controller.snapshot;
    for (const relic of this.state.content.relics) {
      this.relicIcons.set(relic.id, relic.icon);
    }

    this.audio = new GameAudio(platform);
    this.local.vibrationEnabled = this.audio.vibrateEnabled;
    this.effects = new PixelEffects(platform);
    this.homeBackdrop = new HomeBackdrop(platform);
    this.art = new ReignsArtRegistry(platform, () => this.markDirty());

    this.syncStatsInstant();
    this.resize();
    this.installInput();
    if (platform.kind === 'web') this.installAccessibility();

    this.cleanups.push(platform.onResize(() => this.resize()));
    this.cleanups.push(platform.onVisibility((visible) => {
      this.visible = visible;
      this.lastFrameNow = 0;
      if (!visible) {
        this.cancelGesture();
      } else {
        this.markDirty();
      }
    }));

    const wx = (globalThis as { wx?: WechatRuntimeInput }).wx;
    if (platform.kind === 'wechat' && wx?.onMemoryWarning) {
      const onMem = (): void => this.art.trimMemory();
      wx.onMemoryWarning(onMem);
      this.cleanups.push(() => wx.offMemoryWarning?.(onMem));
    }

    this.cleanups.push(controller.subscribe((snapshot, event) => {
      this.onSnapshot(snapshot, event);
    }));

    void this.effects.initialize({ includeCandle: false }).catch(() => {});
    this.renderFrame(Date.now());
    this.scheduleFrame();
  }

  // -------------------------------------------------------------------------
  // Public inspection API (used by tests & dev tools, zero layout-engine deps)
  // -------------------------------------------------------------------------

  getHitBox(id: string): StageHitBox | null {
    return this.hits.get(id);
  }

  scrollIntoView(id: string): void {
    const box = this.hits.get(id);
    if (!box?.scrollViewId || box.contentTop === undefined) return;
    const scroll = this.scrolls.get(box.scrollViewId);
    if (!scroll) return;
    scroll.ensureVisible(box.contentTop, box.rect.h, 16);
    this.renderFrame(Date.now());
  }

  getViewportRect(id: string): { left: number; right: number; top: number; bottom: number } | null {
    const rect = this.hits.getVisibleRect(id) ?? this.hits.get(id)?.rect ?? null;
    if (!rect) return null;
    const inv = 1 / this.cssScale;
    return {
      left: rect.x * inv,
      right: (rect.x + rect.w) * inv,
      top: rect.y * inv,
      bottom: (rect.y + rect.h) * inv,
    };
  }

  getVisibleText(): string {
    return this.hits.texts.join('\n');
  }

  getCardOffsetX(): number {
    return this.cardMotion.offsetX;
  }

  // -------------------------------------------------------------------------
  // Lifecycle & State Sync
  // -------------------------------------------------------------------------

  private isReducedMotion(): boolean {
    return Boolean(this.reducedMotion?.matches);
  }

  private markDirty(): void {
    this.dirty = true;
    this.scheduleFrame();
  }

  private resize(): void {
    const vp = this.platform.getViewport();
    this.viewportWidth = Math.max(240, vp.width || 390);
    this.viewportHeight = Math.max(240, vp.height || 844);
    this.pixelRatio = Math.max(1, vp.pixelRatio || 1);
    this.cssScale = 750 / this.viewportWidth;
    this.logicalHeight = Math.max(360, Math.round(this.viewportHeight * this.cssScale));
    this.safeTop = Math.round((vp.safeTop || 0) * this.cssScale);
    this.safeBottom = Math.round((vp.safeBottom || 0) * this.cssScale);
    this.cardMotion.thresholdX = Math.max(96, Math.round(52 * this.cssScale));

    const canvas = this.platform.canvas;
    const targetW = Math.round(this.viewportWidth * this.pixelRatio);
    const targetH = Math.round(this.viewportHeight * this.pixelRatio);
    if (canvas.width !== targetW) canvas.width = targetW;
    if (canvas.height !== targetH) canvas.height = targetH;

    this.markDirty();
  }

  private syncStatsInstant(): void {
    const stats = this.state.run?.stats;
    if (!stats) return;
    for (const stat of SWIPE_STATS) {
      this.statsVisual[stat].displayValue = stats[stat];
      this.statsVisual[stat].trailValue = stats[stat];
      this.statsVisual[stat].pulse = 0;
      this.statsVisual[stat].flashAlpha = 0;
    }
  }

  private onSnapshot(snapshot: SwipeAppSnapshot, event: SwipeUiEvent | null): void {
    const prevRunId = this.state.run?.runId ?? null;
    const prevScreen = this.state.screen;
    this.state = snapshot;
    this.surfaceNeedsReport = true;

    if (snapshot.screen !== prevScreen || snapshot.overlay !== null) {
      this.local.menuOpen = false;
      this.local.recapOpen = false;
      this.local.rulesOpen = false;
    }

    if (snapshot.run?.runId !== prevRunId) {
      this.syncStatsInstant();
      this.lastCardKey = null;
      this.juice.clear();
    }

    // Trigger deal-in entrance when a new card arrives
    const nextCardKey = snapshot.activeCard?.key ?? null;
    if (nextCardKey && nextCardKey !== this.lastCardKey) {
      this.lastCardKey = nextCardKey;
      this.cardMotion.offsetX = 0;
      this.cardMotion.offsetY = 0;
      this.cardMotion.rotationRad = 0;
      this.cardMotion.scale = 1;
      this.cardMotion.alpha = 1;
      this.cardMotion.previewSide = null;
      this.cardMotion.flinging = false;
      this.cardMotion.dealProgress = this.isReducedMotion() ? 1 : 0;
      this.snapAnim = null;
      this.flingAnim = null;
      if (snapshot.activeCard?.card.isBoss) {
        this.local.bossBanner = { title: snapshot.activeCard.card.speakerName, elapsed: 0, duration: 1.6 };
        this.effects.play('boss', { x: 375, y: this.logicalHeight * 0.42 });
        this.audio.duckMusic(0.4, 700);
      }
    }

    // Update music, ambience, danger heartbeat & PixelFX ambient region loop
    this.audio.setExternalSuspend(snapshot.busy);
    const inActivePlay = snapshot.screen === 'game' && !snapshot.overlay;
    this.audio.setDangerHeartbeat(inActivePlay && snapshot.dangerStats.length > 0);
    this.effects.setAmbient(inActivePlay && !this.isReducedMotion() ? (snapshot.run?.region ?? null) : null);
    if (snapshot.screen === 'home') {
      this.audio.playMusic('home');
      this.audio.playAmbience(null);
    } else if (snapshot.overlay === 'ending') {
      this.audio.playMusic('ending');
      this.audio.playAmbience(null);
    } else {
      this.audio.playMusic('life');
      this.audio.playAmbience(snapshot.run?.region ?? null);
    }

    // Juice & Audio cues for UI events
    if (event) {
      this.handleUiEvent(event);
    }

    this.markDirty();
  }

  private handleUiEvent(event: SwipeUiEvent): void {
    const reduced = this.isReducedMotion();
    const cardCx = this.cardRect.x + this.cardRect.w / 2;
    const cardCy = this.cardRect.y + this.cardRect.h / 2;

    switch (event.kind) {
      case 'card_drawn':
        this.audio.playCue('reveal');
        break;
      case 'choice_committed': {
        const { outcome } = event;
        this.audio.playCue(outcome.kind === 'peril' ? 'death' : outcome.kind === 'highlight' ? 'gain' : 'choice');
        if (outcome.action.side === 'megaphone') {
          this.audio.duckMusic(0.32, 850);
          this.juice.triggerMegaphoneBlast(
            this.megaphoneRect.x + this.megaphoneRect.w / 2,
            this.megaphoneRect.y + this.megaphoneRect.h / 2,
            this.effects,
            reduced,
          );
          this.effects.play('megaphone', {
            x: this.megaphoneRect.x + this.megaphoneRect.w / 2,
            y: this.megaphoneRect.y + this.megaphoneRect.h / 2,
          });
          this.vibrate('heavy');
        } else {
          this.juice.addTrauma(outcome.kind === 'peril' ? 0.55 : 0.22, reduced);
          this.effects.play('swipePuff', {
            x: cardCx,
            y: cardCy,
            flipX: outcome.action.side === 'left',
          });
          this.juice.spawnCallout(cardCx, cardCy - 40, outcome.kind === 'peril' ? '糟了！' : '啪！', {
            fill: outcome.kind === 'peril' ? ink.accent : ink.sun,
            stroke: ink.text,
            reducedMotion: reduced,
          });
          this.vibrate(outcome.kind === 'peril' ? 'medium' : 'light');
        }
        // Spawn flying stat orbs from card center to each changed stat vessel
        for (const stat of SWIPE_STATS) {
          const delta = outcome.delta[stat];
          if (!delta) continue;
          const target = this.statRects[stat];
          this.juice.spawnStatOrb(
            cardCx,
            cardCy,
            target.x + target.w / 2,
            target.y + target.h / 2,
            stat,
            delta,
            (arrivedStat, d) => {
              const vis = this.statsVisual[arrivedStat];
              vis.pulse = 1;
              vis.flash = d > 0 ? 'gain' : 'loss';
              vis.flashAlpha = 1;
              const tr = this.statRects[arrivedStat];
              this.effects.play(d > 0 ? 'statUp' : 'statDown', {
                x: tr.x + tr.w / 2,
                y: tr.y + tr.h / 2,
                scale: 0.72,
              });
            },
            reduced,
          );
        }
        break;
      }
      case 'relic_picked':
        this.audio.playCue('item');
        this.effects.play('gold', { x: 375, y: this.logicalHeight * 0.45 });
        this.vibrate('light');
        break;
      case 'relic_used':
        this.audio.playCue('item');
        if (event.action.kind === 'lock_stat') {
          const r = this.statRects[event.action.stat];
          this.juice.triggerHitStop(55, reduced);
          this.juice.addTrauma(0.38, reduced);
          this.effects.play('glue', { x: r.x + r.w / 2, y: r.y + r.h / 2 });
          this.juice.spawnCallout(r.x + r.w / 2, r.y + r.h / 2, '封！', {
            fill: ink.sun,
            stroke: ink.accent,
            reducedMotion: reduced,
          });
          this.vibrate('medium');
        } else {
          this.juice.triggerHitStop(60, reduced);
          this.juice.addTrauma(0.42, reduced);
          this.effects.play('lighter', { x: cardCx, y: cardCy });
          this.juice.triggerLighterBurn(this.cardRect, reduced);
          this.juice.spawnCallout(cardCx, cardCy, '燃！', {
            fill: '#FF7A28',
            stroke: ink.text,
            reducedMotion: reduced,
          });
          this.vibrate('medium');
        }
        break;
      case 'hijack_triggered':
        this.audio.playCue('gain');
        this.juice.triggerHitStop(50, reduced);
        this.juice.addTrauma(0.35, reduced);
        this.effects.play('gold', { x: cardCx, y: cardCy });
        this.juice.spawnCallout(cardCx, cardCy - 56, '奇物破局！', {
          fill: ink.sun,
          stroke: ink.accent,
          reducedMotion: reduced,
        });
        this.vibrate('medium');
        break;
      case 'combo_activated':
        this.audio.playCue('achievement');
        this.audio.duckMusic(0.35, 950);
        this.juice.triggerHitStop(70, reduced);
        this.effects.play('combo', { x: 375, y: this.logicalHeight * 0.4 });
        this.effects.play('confetti', { x: 375, y: this.logicalHeight * 0.35 });
        this.juice.spawnCallout(cardCx, cardCy - 68, '羁绊成！', {
          fill: ink.sun,
          stroke: ink.accent,
          reducedMotion: reduced,
        });
        this.local.comboBanner = { name: event.comboName, elapsed: 0, duration: 2.6 };
        this.juice.addTrauma(0.52, reduced);
        this.vibrate('heavy');
        break;
      case 'victory':
        this.audio.playCue('achievement');
        this.effects.play('confetti', { x: 375, y: this.logicalHeight * 0.35 });
        this.vibrate('heavy');
        break;
      case 'died':
        this.audio.playCue('death');
        this.juice.addTrauma(0.65, reduced);
        this.vibrate('heavy');
        break;
      default:
        break;
    }
  }

  private vibrate(type: 'light' | 'medium' | 'heavy'): void {
    if (!this.local.vibrationEnabled) return;
    const wx = (globalThis as { wx?: WechatRuntimeInput }).wx;
    try {
      wx?.vibrateShort?.({ type });
    } catch {
      /* 忽略宿主震动接口不可用 */
    }
  }

  // -------------------------------------------------------------------------
  // 60fps Animation & Render Loop
  // -------------------------------------------------------------------------

  private scheduleFrame(): void {
    if (this.disposed || this.frameId !== 0) return;
    this.frameId = requestAnimationFrame((now) => {
      this.frameId = 0;
      if (this.disposed) return;
      this.renderFrame(now || Date.now());
      if (this.needsContinuousLoop()) {
        this.scheduleFrame();
      }
    });
  }

  private needsContinuousLoop(): boolean {
    if (!this.visible || this.disposed) return false;
    if (this.dirty) return true;
    if (this.juice.isActive) return true;
    if (this.snapAnim || this.flingAnim) return true;
    if (this.cardMotion.dealProgress < 1) return true;
    if (this.wheel.active) return true;
    if (this.local.comboBanner || this.local.bossBanner) return true;
    if (this.effects.hasActiveEffect(false)) return true;
    for (const scroll of this.scrolls.values()) {
      if (scroll.isActive) return true;
    }
    if (this.state.run) {
      for (const stat of SWIPE_STATS) {
        const vis = this.statsVisual[stat];
        const target = this.state.run.stats[stat];
        if (Math.abs(vis.displayValue - target) > 0.25 || Math.abs(vis.trailValue - target) > 0.25 || vis.pulse > 0.01 || vis.flashAlpha > 0.01) {
          return true;
        }
      }
    }
    // Gentle ambient pulse on home or active game stage (when not reduced motion)
    if (!this.isReducedMotion() && (this.state.screen === 'home' || this.state.screen === 'game')) {
      return true;
    }
    return false;
  }

  private stepSimulation(now: number): void {
    const rawDt = this.lastFrameNow ? Math.max(0, (now - this.lastFrameNow) / 1000) : 0;
    this.lastFrameNow = now;
    const dt = clamp(rawDt, 0, 0.05);
    const reduced = this.isReducedMotion();

    this.juice.step(dt);

    if (!this.juice.isHitStopped) {
      // Card deal-in
      if (this.cardMotion.dealProgress < 1) {
        this.cardMotion.dealProgress = reduced ? 1 : Math.min(1, this.cardMotion.dealProgress + dt / 0.22);
      }

      // Card snap-back return (uses wall-clock rawDt so low-FPS frames still settle on schedule)
      if (this.snapAnim) {
        this.snapAnim.elapsed += Math.min(rawDt, 0.25);
        const t = clamp(this.snapAnim.elapsed / this.snapAnim.duration, 0, 1);
        const remain = 1 - easeOutCubic(t);
        this.cardMotion.offsetX = this.snapAnim.startX * remain;
        this.cardMotion.offsetY = this.snapAnim.startY * remain;
        this.cardMotion.rotationRad = (this.cardMotion.offsetX / 750) * 0.34;
        if (t >= 1) {
          this.cardMotion.offsetX = 0;
          this.cardMotion.offsetY = 0;
          this.cardMotion.rotationRad = 0;
          this.cardMotion.previewSide = null;
          this.snapAnim = null;
        }
      }

      // Parabolic fling-out
      if (this.flingAnim) {
        this.flingAnim.elapsed += dt;
        this.cardMotion.offsetX += this.flingAnim.vx * dt;
        this.cardMotion.offsetY += this.flingAnim.vy * dt;
        this.flingAnim.vy += 1200 * dt;
        this.cardMotion.rotationRad += this.flingAnim.vRot * dt;
        this.cardMotion.alpha = clamp(1 - this.flingAnim.elapsed / this.flingAnim.duration, 0, 1);
        if (this.flingAnim.elapsed >= this.flingAnim.duration) {
          this.flingAnim = null;
          this.cardMotion.flinging = false;
        }
      }

      // Stat vessel smooth spring + delayed trail
      if (this.state.run) {
        for (const stat of SWIPE_STATS) {
          const target = this.state.run.stats[stat];
          const vis = this.statsVisual[stat];
          if (reduced) {
            vis.displayValue = target;
            vis.trailValue = target;
          } else {
            vis.displayValue += (target - vis.displayValue) * Math.min(1, dt * 12);
            if (Math.abs(target - vis.displayValue) < 0.2) vis.displayValue = target;
            vis.trailValue += (target - vis.trailValue) * Math.min(1, dt * 3.5);
            if (Math.abs(target - vis.trailValue) < 0.2) vis.trailValue = target;
          }
          vis.pulse = Math.max(0, vis.pulse - dt * 4.5);
          vis.flashAlpha = Math.max(0, vis.flashAlpha - dt * 3.2);
        }
      }

      // Radial wheel open spring
      if (this.wheel.active) {
        this.wheel.openProgress = reduced ? 1 : Math.min(1, this.wheel.openProgress + dt * 7);
      }

      // Transient banners
      if (this.local.comboBanner) {
        this.local.comboBanner.elapsed += dt;
        if (this.local.comboBanner.elapsed >= this.local.comboBanner.duration) {
          this.local.comboBanner = null;
        }
      }
      if (this.local.bossBanner) {
        this.local.bossBanner.elapsed += dt;
        if (this.local.bossBanner.elapsed >= this.local.bossBanner.duration) {
          this.local.bossBanner = null;
        }
      }
    }

    for (const scroll of this.scrolls.values()) {
      scroll.step(dt);
    }
  }

  private renderFrame(now: number): void {
    this.dirty = false;
    if (this.visible) {
      this.stepSimulation(now);
    }

    const ctx = this.platform.context;
    const scaleX = this.platform.canvas.width / 750;
    const scaleY = this.platform.canvas.height / this.logicalHeight;

    this.hits.clear();

    ctx.save();
    ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);

    // Camera trauma shake
    const cam = this.juice.getCameraOffset(this.isReducedMotion());
    if (cam.x !== 0 || cam.y !== 0 || cam.rot !== 0) {
      ctx.translate(375 + cam.x, this.logicalHeight / 2 + cam.y);
      ctx.rotate(cam.rot);
      ctx.translate(-375, -this.logicalHeight / 2);
    }

    const drawCtx: StageDrawContext = {
      ctx,
      width: 750,
      height: this.logicalHeight,
      safeTop: this.safeTop,
      safeBottom: this.safeBottom,
      cssScale: this.cssScale,
      now,
      reducedMotion: this.isReducedMotion(),
      state: this.state,
      controller: this.controller,
      audio: this.audio,
      platform: this.platform,
      art: this.art,
      homeBackdrop: this.homeBackdrop,
      relicIcons: this.relicIcons,
      hits: this.hits,
      scrolls: this.scrolls,
      statsVisual: this.statsVisual,
      cardMotion: this.cardMotion,
      wheel: this.wheel,
      relicDrag: this.relicDrag,
      local: this.local,
      statRects: this.statRects,
      cardRect: this.cardRect,
      megaphoneRect: this.megaphoneRect,
      relicSlotRects: this.relicSlotRects,
      onMutateLocal: () => this.markDirty(),
      onTriggerAction: (invoke) => this.invokeAction(invoke),
    };

    if (this.state.screen === 'home') {
      drawHomeScreen(drawCtx);
    } else {
      drawGameStage(drawCtx);
    }

    this.cardRect = drawCtx.cardRect;
    this.megaphoneRect = drawCtx.megaphoneRect;

    this.effects.draw(ctx, 750, this.logicalHeight, now, !this.isReducedMotion(), false, 'back');
    drawActiveOverlay(drawCtx);
    this.juice.draw(ctx);
    this.effects.draw(ctx, 750, this.logicalHeight, now, !this.isReducedMotion(), false, 'front');
    this.drawFocusRing(ctx);
    ctx.restore();

    if (this.surfaceNeedsReport) {
      this.surfaceNeedsReport = false;
      this.reportShownSurfaces();
    }

    if (this.platform.kind === 'web') {
      this.syncAccessibility();
    }
  }

  private reportShownSurfaces(): void {
    if (this.state.screen === 'home') {
      this.controller.reportSurfaceShown({ kind: 'home' });
    } else if (this.state.activeCard && !this.state.overlay && !this.state.feedback) {
      this.controller.reportSurfaceShown({ kind: 'first_card', key: this.state.activeCard.key });
    }
    if (this.state.rewardConfigured) {
      for (const offer of this.state.rewardOffers) {
        if (offer.status === 'ready') {
          this.controller.reportSurfaceShown({ kind: 'reward_offer', request: offer.request });
        }
      }
    }
  }

  private drawFocusRing(ctx: CanvasRenderingContext2D): void {
    if (!this.local.focusedId) return;
    const rect = this.hits.getVisibleRect(this.local.focusedId);
    if (!rect) return;
    ctx.save();
    ctx.strokeStyle = ink.focus;
    ctx.lineWidth = 5;
    ctx.strokeRect(rect.x + 2, rect.y + 2, rect.w - 4, rect.h - 4);
    ctx.restore();
  }

  // -------------------------------------------------------------------------
  // Unified Touch / Pointer / Wheel Input Recognizer
  // -------------------------------------------------------------------------

  private toLogical(clientX: number, clientY: number): { x: number; y: number } {
    let offsetX = clientX;
    let offsetY = clientY;
    if (this.platform.kind === 'web') {
      const rect = this.platform.canvas.getBoundingClientRect();
      offsetX = clientX - rect.left;
      offsetY = clientY - rect.top;
    }
    return {
      x: offsetX * this.cssScale,
      y: offsetY * this.cssScale,
    };
  }

  private hasBlockingOverlay(): boolean {
    return Boolean(this.state.overlay || this.local.menuOpen || this.local.rulesOpen || this.local.recapOpen || this.local.ageNoticeOpen);
  }

  private hasModalLayer(): boolean {
    return Boolean(this.state.overlay || this.state.feedback || this.local.menuOpen || this.local.rulesOpen || this.local.recapOpen || this.local.ageNoticeOpen);
  }

  private invokeAction(invoke: () => unknown): void {
    this.audio.unlock();
    this.audio.playCue('tap');
    invoke();
    this.markDirty();
  }

  private handlePointerDown(x: number, y: number, now: number): void {
    this.audio.unlock();
    const hit = this.hits.hitTest(x, y);

    // Check if touching inside an active scroll view first
    let activeScroll: CanvasScrollView | null = null;
    if (hit?.scrollViewId) {
      activeScroll = this.scrolls.get(hit.scrollViewId) ?? null;
    } else {
      for (const scroll of this.scrolls.values()) {
        if (containsPoint(scroll.viewport, x, y) && scroll.maxScroll > 0) {
          activeScroll = scroll;
          break;
        }
      }
    }

    if (hit && !hit.disabled) {
      if (hit.role === 'card' && !this.hasModalLayer() && this.state.activeCard) {
        this.snapAnim = null;
        this.gesture = { kind: 'card', startX: x, startY: y, lastX: x, lastTime: now, vx: 0, crossedSide: null };
        this.markDirty();
        return;
      }
      if (hit.role === 'megaphone' && !this.hasModalLayer() && this.state.activeCard) {
        this.local.pressedId = hit.id;
        this.gesture = { kind: 'megaphone', startX: x, startY: y, startedAt: now, wheelOpened: false };
        this.markDirty();
        return;
      }
      if (hit.role === 'relic' && !this.hasModalLayer() && this.state.activeCard) {
        const relicId = String(hit.data?.relicId ?? '');
        const slotIndex = Number(hit.data?.slotIndex ?? -1);
        this.local.pressedId = hit.id;
        this.gesture = { kind: 'relic', relicId, slotIndex, box: hit, startX: x, startY: y, dragging: false };
        this.markDirty();
        return;
      }
      if (activeScroll) {
        activeScroll.onPointerDown(x, y, now);
        this.local.pressedId = hit.id;
        this.gesture = { kind: 'scroll', scroll: activeScroll, box: hit, startX: x, startY: y };
        this.markDirty();
        return;
      }
      this.local.pressedId = hit.id;
      this.gesture = { kind: 'button', box: hit, startX: x, startY: y };
      this.markDirty();
      return;
    }

    if (activeScroll) {
      activeScroll.onPointerDown(x, y, now);
      this.gesture = { kind: 'scroll', scroll: activeScroll, box: null, startX: x, startY: y };
      this.markDirty();
    }
  }

  private handlePointerMove(x: number, y: number, now: number): void {
    const g = this.gesture;
    if (g.kind === 'none') return;

    if (g.kind === 'card') {
      const dx = x - g.startX;
      const dy = (y - g.startY) * 0.25;
      const dt = Math.max(0.008, (now - g.lastTime) / 1000);
      g.vx = g.vx * 0.45 + ((x - g.lastX) / dt) * 0.55;
      g.lastX = x;
      g.lastTime = now;

      this.cardMotion.offsetX = dx;
      this.cardMotion.offsetY = clamp(dy, -65, 65);
      this.cardMotion.rotationRad = clamp((dx / 750) * 0.36, -0.26, 0.26);

      const threshold = this.cardMotion.thresholdX;
      const side: CardSide | null = Math.abs(dx) >= 16 ? (dx < 0 ? 'left' : 'right') : null;
      this.cardMotion.previewSide = side;

      const crossed: CardSide | null = Math.abs(dx) >= threshold ? (dx < 0 ? 'left' : 'right') : null;
      if (crossed && crossed !== g.crossedSide) {
        this.vibrate('light');
      }
      g.crossedSide = crossed;
      this.markDirty();
      return;
    }

    if (g.kind === 'megaphone') {
      const dist = Math.hypot(x - g.startX, y - g.startY);
      const canUse = Boolean(this.state.activeCard && this.state.activeCard.charge > 0);
      if (!g.wheelOpened && canUse && (dist > 24 || now - g.startedAt > 180)) {
        g.wheelOpened = true;
        this.wheel.active = true;
        this.wheel.originX = g.startX;
        this.wheel.originY = g.startY;
        this.wheel.openProgress = 0;
        this.vibrate('light');
      }
      if (g.wheelOpened) {
        this.wheel.pointerX = x;
        this.wheel.pointerY = y;
        const dx = x - this.wheel.originX;
        const dy = y - this.wheel.originY;
        const prev = this.wheel.hoveredMode;
        if (dy < -32 || Math.hypot(dx, dy) > 48) {
          const angle = Math.atan2(dy, dx);
          if (angle < -Math.PI * 0.64) this.wheel.hoveredMode = 'clearance';
          else if (angle < -Math.PI * 0.36) this.wheel.hoveredMode = 'dance';
          else this.wheel.hoveredMode = 'pitch';
        } else {
          this.wheel.hoveredMode = null;
        }
        if (this.wheel.hoveredMode && this.wheel.hoveredMode !== prev) {
          this.vibrate('light');
        }
      }
      this.markDirty();
      return;
    }

    if (g.kind === 'relic') {
      const dist = Math.hypot(x - g.startX, y - g.startY);
      const card = this.state.activeCard;
      const canDragRelic = Boolean(
        card?.relicActions.some((entry) => entry.enabled && entry.action.relicId === g.relicId),
      );
      if (!g.dragging && canDragRelic && dist > 22) {
        g.dragging = true;
        this.local.pressedId = null;
        this.relicDrag.active = true;
        this.relicDrag.relicId = g.relicId;
        this.relicDrag.slotIndex = g.slotIndex;
      }
      if (g.dragging) {
        this.relicDrag.x = x;
        this.relicDrag.y = y;
        this.relicDrag.targetStat = null;
        this.relicDrag.overCard = false;
        if (g.relicId === 'CARD_MODERN_GLUE') {
          for (const stat of SWIPE_STATS) {
            if (containsPoint(this.statRects[stat], x, y)) {
              this.relicDrag.targetStat = stat;
              break;
            }
          }
        } else if (g.relicId === 'CARD_MODERN_LIGHTER') {
          this.relicDrag.overCard = containsPoint(this.cardRect, x, y);
        }
      }
      this.markDirty();
      return;
    }

    if (g.kind === 'scroll') {
      const moved = g.scroll.onPointerMove(x, y, now);
      if (moved) this.local.pressedId = null;
      this.markDirty();
    }
  }

  private handlePointerUp(x: number, y: number): void {
    const g = this.gesture;
    this.gesture = { kind: 'none' };
    this.local.pressedId = null;

    if (g.kind === 'card') {
      const card = this.state.activeCard;
      const dx = this.cardMotion.offsetX;
      const threshold = this.cardMotion.thresholdX;
      const fastFlick = Math.abs(g.vx) > 900 && Math.abs(dx) > 42;
      if (card && !this.state.busy && (Math.abs(dx) >= threshold || fastFlick)) {
        const side: CardSide = dx < 0 ? 'left' : 'right';
        this.flingCard(side, g.vx);
        this.controller.swipeCard(card.key, side);
      } else {
        // Return smoothly to center (instant under reducedMotion)
        if (this.isReducedMotion() || Math.abs(dx) < 1) {
          this.cardMotion.offsetX = 0;
          this.cardMotion.offsetY = 0;
          this.cardMotion.rotationRad = 0;
          this.cardMotion.previewSide = null;
          this.snapAnim = null;
        } else {
          this.snapAnim = {
            startX: this.cardMotion.offsetX,
            startY: this.cardMotion.offsetY,
            elapsed: 0,
            duration: 0.14,
          };
        }
      }
      this.markDirty();
      return;
    }

    if (g.kind === 'megaphone') {
      const card = this.state.activeCard;
      const mode = this.wheel.hoveredMode;
      this.wheel.active = false;
      this.wheel.hoveredMode = null;
      if (g.wheelOpened) {
        if (card && mode && card.charge > 0 && !this.state.busy) {
          this.controller.openMegaphone(card.key);
          this.controller.useMegaphoneChoice(card.key, mode);
        }
      } else if (card && !this.state.busy) {
        this.invokeAction(() => this.controller.openMegaphone(card.key));
      }
      this.markDirty();
      return;
    }

    if (g.kind === 'relic') {
      const card = this.state.activeCard;
      if (g.dragging) {
        const targetStat = this.relicDrag.targetStat;
        const overCard = this.relicDrag.overCard;
        this.relicDrag.active = false;
        this.relicDrag.targetStat = null;
        this.relicDrag.overCard = false;
        if (card && !this.state.busy) {
          if (g.relicId === 'CARD_MODERN_GLUE' && targetStat) {
            this.controller.useRelic(card.key, { kind: 'lock_stat', relicId: g.relicId, stat: targetStat });
          } else if (g.relicId === 'CARD_MODERN_LIGHTER' && overCard) {
            this.controller.useRelic(card.key, { kind: 'redraw_normal', relicId: g.relicId });
          }
        }
      } else if (g.box.invoke && containsPoint(g.box.rect, x, y)) {
        this.invokeAction(g.box.invoke);
      }
      this.markDirty();
      return;
    }

    if (g.kind === 'scroll') {
      const dragged = g.scroll.onPointerUp();
      if (!dragged && g.box?.invoke && containsPoint(g.box.rect, x, y)) {
        this.invokeAction(g.box.invoke);
      }
      this.markDirty();
      return;
    }

    if (g.kind === 'button') {
      if (g.box.invoke && containsPoint(g.box.rect, x, y)) {
        this.invokeAction(g.box.invoke);
      }
      this.markDirty();
    }
  }

  private flingCard(side: CardSide, vx: number): void {
    if (this.isReducedMotion()) {
      this.cardMotion.offsetX = 0;
      this.cardMotion.offsetY = 0;
      this.cardMotion.rotationRad = 0;
      this.cardMotion.previewSide = null;
      return;
    }
    const dir = side === 'left' ? -1 : 1;
    this.cardMotion.flinging = true;
    this.flingAnim = {
      vx: dir * Math.max(1100, Math.abs(vx)),
      vy: -240,
      vRot: dir * 2.4,
      elapsed: 0,
      duration: 0.24,
    };
  }

  private cancelGesture(): void {
    this.activePointerId = null;
    if (this.gesture.kind === 'scroll') {
      this.gesture.scroll.onPointerCancel();
    }
    this.gesture = { kind: 'none' };
    this.local.pressedId = null;
    this.wheel.active = false;
    this.wheel.hoveredMode = null;
    this.relicDrag.active = false;
    this.relicDrag.targetStat = null;
    this.relicDrag.overCard = false;
    if (Math.abs(this.cardMotion.offsetX) > 0 && !this.flingAnim) {
      this.cardMotion.offsetX = 0;
      this.cardMotion.offsetY = 0;
      this.cardMotion.rotationRad = 0;
      this.cardMotion.previewSide = null;
    }
    this.markDirty();
  }

  private installInput(): void {
    if (this.platform.kind === 'wechat') {
      const wx = (globalThis as { wx?: WechatRuntimeInput }).wx;
      if (!wx) return;
      const pickTouch = (event: RawWechatTouchEvent): RawWechatTouch | null =>
        event.changedTouches?.[0] ?? event.touches?.[0] ?? null;

      const onStart = (event: RawWechatTouchEvent): void => {
        const t = pickTouch(event);
        if (!t) return;
        const cx = t.clientX ?? t.pageX ?? 0;
        const cy = t.clientY ?? t.pageY ?? 0;
        this.activePointerId = t.identifier ?? 0;
        const pt = this.toLogical(cx, cy);
        this.handlePointerDown(pt.x, pt.y, event.timeStamp ?? Date.now());
      };
      const onMove = (event: RawWechatTouchEvent): void => {
        const t = event.changedTouches?.find((p) => (p.identifier ?? 0) === this.activePointerId) ?? pickTouch(event);
        if (!t) return;
        const cx = t.clientX ?? t.pageX ?? 0;
        const cy = t.clientY ?? t.pageY ?? 0;
        const pt = this.toLogical(cx, cy);
        this.handlePointerMove(pt.x, pt.y, event.timeStamp ?? Date.now());
      };
      const onEnd = (event: RawWechatTouchEvent): void => {
        const t = event.changedTouches?.find((p) => (p.identifier ?? 0) === this.activePointerId) ?? pickTouch(event);
        this.activePointerId = null;
        if (!t) {
          this.cancelGesture();
          return;
        }
        const cx = t.clientX ?? t.pageX ?? 0;
        const cy = t.clientY ?? t.pageY ?? 0;
        const pt = this.toLogical(cx, cy);
        this.handlePointerUp(pt.x, pt.y);
      };
      const onCancel = (): void => this.cancelGesture();

      wx.onTouchStart(onStart);
      wx.onTouchMove(onMove);
      wx.onTouchEnd(onEnd);
      wx.onTouchCancel(onCancel);
      this.cleanups.push(() => {
        wx.offTouchStart(onStart);
        wx.offTouchMove(onMove);
        wx.offTouchEnd(onEnd);
        wx.offTouchCancel(onCancel);
      });
      return;
    }

    // Web Pointer + Wheel events
    const canvas = this.platform.canvas;
    const onDown = (event: PointerEvent): void => {
      if (event.button !== 0 || !event.isPrimary) return;
      this.activePointerId = event.pointerId;
      try { canvas.setPointerCapture?.(event.pointerId); } catch { /* ignore */ }
      const pt = this.toLogical(event.clientX, event.clientY);
      this.handlePointerDown(pt.x, pt.y, Date.now());
    };
    const onMove = (event: PointerEvent): void => {
      if (this.activePointerId !== event.pointerId) return;
      const pt = this.toLogical(event.clientX, event.clientY);
      this.handlePointerMove(pt.x, pt.y, Date.now());
    };
    const onUp = (event: PointerEvent): void => {
      if (this.activePointerId !== event.pointerId) return;
      this.activePointerId = null;
      const pt = this.toLogical(event.clientX, event.clientY);
      this.handlePointerUp(pt.x, pt.y);
    };
    const onCancel = (event: PointerEvent): void => {
      if (this.activePointerId === event.pointerId) this.cancelGesture();
    };
    const onWheel = (event: WheelEvent): void => {
      const pt = this.toLogical(event.clientX, event.clientY);
      for (const scroll of this.scrolls.values()) {
        if (containsPoint(scroll.viewport, pt.x, pt.y) && scroll.maxScroll > 0) {
          scroll.onWheel(event.deltaY * this.cssScale);
          event.preventDefault();
          this.markDirty();
          return;
        }
      }
    };
    const onBlur = (): void => {
      this.cancelGesture();
      this.local.focusedId = null;
    };

    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onCancel);
    canvas.addEventListener('lostpointercapture', onCancel);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('blur', onBlur);
    this.cleanups.push(() => {
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onCancel);
      canvas.removeEventListener('lostpointercapture', onCancel);
      canvas.removeEventListener('wheel', onWheel);
      window.removeEventListener('blur', onBlur);
    });
  }

  // -------------------------------------------------------------------------
  // Web Accessibility Bridge & Keyboard Navigation
  // -------------------------------------------------------------------------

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

      // Feedback ribbon: Enter / Space acknowledges immediately
      if (this.state.feedback && !this.state.busy) {
        if (event.key === 'Enter' || event.key === ' ') {
          this.audio.unlock();
          this.controller.ackFeedback(this.state.feedback.outcome.key);
          event.preventDefault();
          return;
        }
      }

      if (event.key === 'Escape') {
        if (this.local.rulesOpen || this.local.recapOpen || this.local.menuOpen || this.local.ageNoticeOpen) {
          this.local.rulesOpen = false;
          this.local.recapOpen = false;
          this.local.menuOpen = false;
          this.local.ageNoticeOpen = false;
          this.markDirty();
          event.preventDefault();
          return;
        }
        if (!this.state.feedback && this.state.overlay) {
          this.controller.closeOverlay();
          event.preventDefault();
        }
        return;
      }

      if (event.key === 'Tab' && this.hasModalLayer() && this.semanticActions) {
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
        const mode: MegaphoneMode | null = event.key === '1'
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
        && !this.hasModalLayer()
        && this.state.activeCard
        && !this.state.busy
        && !this.state.run?.ended
      ) {
        if (event.key === 'ArrowLeft' || event.key === 'a' || event.key === 'A') {
          this.audio.unlock();
          this.flingCard('left', -1200);
          this.controller.swipeCard(this.state.activeCard.key, 'left');
          event.preventDefault();
          return;
        }
        if (event.key === 'ArrowRight' || event.key === 'd' || event.key === 'D') {
          this.audio.unlock();
          this.flingCard('right', 1200);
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
    };

    document.addEventListener('keydown', keydown);
    this.cleanups.push(() => {
      document.removeEventListener('keydown', keydown);
      semantic.replaceChildren();
    });
  }

  private syncAccessibility(): void {
    if (!this.semantic || !this.semanticActions || !this.semanticText) return;
    const isModal = this.hasModalLayer();
    const layerKey = this.state.feedback
      ? `feedback:${this.state.feedback.outcome.key}`
      : `${this.state.screen}:${this.state.overlay ?? (this.local.menuOpen ? 'menu' : 'base')}`;
    const changedLayer = layerKey !== this.previousLayer;
    this.previousLayer = layerKey;

    const labelKey = this.state.feedback ? 'feedback' : (this.state.overlay ?? this.state.screen);
    this.semantic.setAttribute('role', isModal ? 'dialog' : 'group');
    this.semantic.setAttribute('aria-label', `${GAME_NAME} · ${SCREEN_LABELS[labelKey]}`);
    if (isModal) this.semantic.setAttribute('aria-modal', 'true');
    else this.semantic.removeAttribute('aria-modal');

    const narrative = this.hits.texts.join('\n');
    if (this.semanticText.textContent !== narrative) {
      this.semanticText.textContent = narrative;
    }

    const actions = this.hits.getFocusableActions();
    const present = new Map([...this.semanticActions.children].map((el) => [el.id, el]));
    const activeId = document.activeElement?.id;

    for (const action of actions) {
      const domId = `access_${action.id}`;
      let btn = present.get(domId) as HTMLButtonElement | undefined;
      if (!btn) {
        btn = document.createElement('button');
        btn.id = domId;
        btn.addEventListener('focus', () => {
          this.local.focusedId = action.id;
          this.markDirty();
        });
        btn.addEventListener('blur', () => {
          if (this.local.focusedId === action.id) {
            this.local.focusedId = null;
            this.markDirty();
          }
        });
        this.semanticActions.append(btn);
      }
      present.delete(domId);
      btn.disabled = action.disabled;
      btn.textContent = action.label;
      btn.onclick = () => {
        if (action.invoke) this.invokeAction(action.invoke);
      };
    }
    for (const stale of present.values()) stale.remove();

    if (changedLayer) {
      this.semanticActions.querySelector<HTMLElement>('button:not(:disabled)')?.focus({ preventScroll: true });
    } else if (activeId && document.getElementById(activeId)) {
      (document.getElementById(activeId) as HTMLElement).focus({ preventScroll: true });
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.frameId !== 0 && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.frameId);
    }
    this.frameId = 0;
    this.cancelGesture();
    this.juice.clear();
    for (const cleanup of this.cleanups) cleanup();
    this.audio.dispose();
    this.effects.dispose();
    this.homeBackdrop.dispose();
    this.art.dispose();
    this.hits.clear();
    this.scrolls.clear();
  }
}
