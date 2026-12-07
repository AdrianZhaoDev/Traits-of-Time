import atlasData from "../public/fx/data.json";
import type { GamePlatform } from "./platform";

export type EffectLayerTag = "back" | "front";

export type EffectName =
  | "gold"
  | "poof"
  | "confetti"
  | "megaphone"
  | "lighter"
  | "glue"
  | "combo"
  | "boss"
  | "statUp"
  | "statDown"
  | "swipePuff"
  | "envShanbei"
  | "envJiangnan"
  | "envCapital";

export type EffectId =
  | "FX_MING_CANDLE"
  | "FX_COLLECT_BURST"
  | "FX_COMIC_POOF"
  | "FX_ACHIEVE_CONFETTI"
  | "FX_MEGAPHONE_WAVE"
  | "FX_LIGHTER_BURN"
  | "FX_GLUE_SEAL"
  | "FX_COMBO_BURST"
  | "FX_BOSS_WARNING"
  | "FX_STAT_UP"
  | "FX_STAT_DOWN"
  | "FX_SWIPE_PUFF"
  | "FX_ENV_SHANBEI"
  | "FX_ENV_JIANGNAN"
  | "FX_ENV_CAPITAL";

export type EffectRef = EffectName | EffectId | "candle";
export type AmbientRegionId = "R_SHANBEI" | "R_JIANGNAN" | "R_CAPITAL";

export interface EffectHitCue {
  t: number;
  freeze: number;
}

export interface EffectActTiming {
  windup: number;
  recovery: number;
  hits: readonly EffectHitCue[];
}

export interface EffectPlayOptions {
  x?: number;
  y?: number;
  scale?: number;
  rotation?: number;
  flipX?: boolean;
  alpha?: number;
  layer?: EffectLayerTag;
  loop?: boolean;
  onHit?: (hit: EffectHitCue) => void;
}

interface AtlasFrame {
  frame: { x: number; y: number; w: number; h: number };
}

interface AtlasAsset {
  id: string;
  image: string;
  layer?: string;
  fps: number;
  loop?: boolean;
  duration_seconds: number;
  frame_size?: number[];
  pivot?: number[];
  act?: EffectActTiming | null;
  sheet: { frames: AtlasFrame[] };
}

interface LoadedSheet {
  id: EffectId;
  asset: AtlasAsset;
  image: HTMLImageElement | null;
  loaded: boolean;
  loading: Promise<void> | null;
  cancelLoad: (() => void) | null;
}

interface ActiveInstance {
  id: EffectId;
  elapsed: number;
  loop: boolean;
  layer: EffectLayerTag;
  anchor: { x: number; y: number } | null;
  scale: number;
  rotation: number;
  flipX: boolean;
  alpha: number;
  hitCursor: number;
  onHit?: (hit: EffectHitCue) => void;
}

const NAME_TO_ID: Readonly<Record<EffectName | "candle", EffectId>> = {
  candle: "FX_MING_CANDLE",
  gold: "FX_COLLECT_BURST",
  poof: "FX_COMIC_POOF",
  confetti: "FX_ACHIEVE_CONFETTI",
  megaphone: "FX_MEGAPHONE_WAVE",
  lighter: "FX_LIGHTER_BURN",
  glue: "FX_GLUE_SEAL",
  combo: "FX_COMBO_BURST",
  boss: "FX_BOSS_WARNING",
  statUp: "FX_STAT_UP",
  statDown: "FX_STAT_DOWN",
  swipePuff: "FX_SWIPE_PUFF",
  envShanbei: "FX_ENV_SHANBEI",
  envJiangnan: "FX_ENV_JIANGNAN",
  envCapital: "FX_ENV_CAPITAL",
};

const REGION_TO_AMBIENT: Readonly<Record<AmbientRegionId, EffectId>> = {
  R_SHANBEI: "FX_ENV_SHANBEI",
  R_JIANGNAN: "FX_ENV_JIANGNAN",
  R_CAPITAL: "FX_ENV_CAPITAL",
};

const DEFAULT_PRELOAD_IDS: readonly EffectId[] = [
  "FX_COLLECT_BURST",
  "FX_COMIC_POOF",
  "FX_ACHIEVE_CONFETTI",
  "FX_MEGAPHONE_WAVE",
  "FX_LIGHTER_BURN",
  "FX_GLUE_SEAL",
  "FX_COMBO_BURST",
  "FX_BOSS_WARNING",
  "FX_STAT_UP",
  "FX_STAT_DOWN",
  "FX_SWIPE_PUFF",
  "FX_ENV_SHANBEI",
  "FX_ENV_JIANGNAN",
  "FX_ENV_CAPITAL",
];

const DEFAULT_DRAW_SIZES: Readonly<Record<EffectId, readonly [number, number]>> = {
  FX_MING_CANDLE: [101, 137],
  FX_COLLECT_BURST: [202, 194],
  FX_COMIC_POOF: [202, 166],
  FX_ACHIEVE_CONFETTI: [360, 252],
  FX_MEGAPHONE_WAVE: [320, 320],
  FX_LIGHTER_BURN: [280, 300],
  FX_GLUE_SEAL: [220, 220],
  FX_COMBO_BURST: [300, 300],
  FX_BOSS_WARNING: [360, 300],
  FX_STAT_UP: [110, 124],
  FX_STAT_DOWN: [110, 124],
  FX_SWIPE_PUFF: [180, 120],
  FX_ENV_SHANBEI: [750, 562],
  FX_ENV_JIANGNAN: [750, 562],
  FX_ENV_CAPITAL: [750, 562],
};

function resolveEffectId(ref: EffectRef): EffectId | null {
  if (ref in NAME_TO_ID) return NAME_TO_ID[ref as EffectName | "candle"];
  if (ref in DEFAULT_DRAW_SIZES) return ref as EffectId;
  return null;
}

/**
 * PixelFX sprite-sheet & layered VFX player.
 * Supports concurrent one-shots, looping regional ambient FX, scale/rotation/flip,
 * back/front layer separation, and `act` hit-stop / freeze timing hooks.
 */
export class PixelEffects {
  private readonly sheets = new Map<EffectId, LoadedSheet>();
  private readonly active: ActiveInstance[] = [];
  private readonly motionPreference: MediaQueryList | null;
  private readonly unsubscribeVisibility: () => void;
  private initialization: Promise<void> | null = null;
  private ambientRegion: AmbientRegionId | null = null;
  private ambientElapsed = 0;
  private candleElapsed = 0;
  private freezeRemaining = 0;
  private visible = true;
  private disposed = false;
  private lastTime = 0;

  constructor(private readonly platform: GamePlatform) {
    const assets = (atlasData as { assets: AtlasAsset[] }).assets;
    for (const asset of assets) {
      if (asset.id in DEFAULT_DRAW_SIZES) {
        this.sheets.set(asset.id as EffectId, {
          id: asset.id as EffectId,
          asset,
          image: null,
          loaded: false,
          loading: null,
          cancelLoad: null,
        });
      }
    }
    for (const required of ["FX_COLLECT_BURST", "FX_COMIC_POOF", "FX_ACHIEVE_CONFETTI"] as const) {
      if (!this.sheets.has(required)) {
        throw new Error(`缺少像素特效配置：${required}`);
      }
    }
    this.motionPreference = platform.kind === "web" && typeof globalThis.matchMedia === "function"
      ? globalThis.matchMedia("(prefers-reduced-motion: reduce)")
      : null;
    this.unsubscribeVisibility = platform.onVisibility((visible) => {
      this.visible = visible;
      this.lastTime = 0;
    });
  }

  initialize(options: { includeCandle?: boolean } = {}): Promise<void> {
    if (this.disposed) return Promise.resolve();
    const includeCandle = options.includeCandle ?? true;
    if (!this.initialization) {
      const ids: EffectId[] = includeCandle
        ? ["FX_MING_CANDLE", ...DEFAULT_PRELOAD_IDS]
        : [...DEFAULT_PRELOAD_IDS];
      const targets = ids
        .map((id) => this.sheets.get(id))
        .filter((sheet): sheet is LoadedSheet => Boolean(sheet));
      this.initialization = Promise.all(targets.map((sheet) => this.loadSheet(sheet))).then(() => undefined);
    }
    return this.initialization;
  }

  preload(options: { includeCandle?: boolean } = {}): Promise<void> {
    return this.initialize(options);
  }

  hasActiveEffect(showCandle = false): boolean {
    if (this.disposed || !this.visible) return false;
    const reduced = this.motionPreference?.matches ?? false;
    if (reduced) return false;
    if (showCandle) {
      const candle = this.sheets.get("FX_MING_CANDLE");
      if (candle?.loaded && candle.image) return true;
    }
    if (this.ambientRegion) {
      const amb = this.sheets.get(REGION_TO_AMBIENT[this.ambientRegion]);
      if (amb?.loaded && amb.image) return true;
    }
    for (const inst of this.active) {
      const sheet = this.sheets.get(inst.id);
      if (sheet?.loaded && sheet.image) return true;
    }
    return false;
  }

  hasActive(showCandle = false): boolean {
    return this.hasActiveEffect(showCandle);
  }

  getActTiming(ref: EffectRef): EffectActTiming | null {
    const id = resolveEffectId(ref);
    if (!id) return null;
    return this.sheets.get(id)?.asset.act ?? null;
  }

  isFrozen(): boolean {
    return this.freezeRemaining > 0;
  }

  consumeFreeze(dt: number): boolean {
    if (this.freezeRemaining <= 0) return false;
    this.freezeRemaining = Math.max(0, this.freezeRemaining - Math.max(0, dt));
    return this.freezeRemaining > 0;
  }

  setAmbient(region: AmbientRegionId | null): void {
    if (this.ambientRegion === region) return;
    this.ambientRegion = region;
    this.ambientElapsed = 0;
    if (region) {
      const sheet = this.sheets.get(REGION_TO_AMBIENT[region]);
      if (sheet && !sheet.loaded && !sheet.loading) {
        void this.loadSheet(sheet).catch(() => undefined);
      }
    }
  }

  play(ref: EffectRef, anchorOrOptions?: { x?: number; y?: number } & EffectPlayOptions): void {
    if (this.disposed || !this.visible || this.motionPreference?.matches) return;
    const id = resolveEffectId(ref);
    if (!id || id === "FX_MING_CANDLE") return;
    const sheet = this.sheets.get(id);
    if (!sheet) return;
    if (!sheet.loaded && !sheet.loading) {
      void this.loadSheet(sheet).catch(() => undefined);
    }
    const opts = anchorOrOptions ?? {};
    const anchor = typeof opts.x === "number" && typeof opts.y === "number"
      ? { x: opts.x, y: opts.y }
      : null;
    const layer: EffectLayerTag = opts.layer ?? (sheet.asset.layer === "back" ? "back" : "front");
    const loop = opts.loop ?? Boolean(sheet.asset.loop);
    // Cap concurrent instances to keep mobile frame times predictable
    if (this.active.length >= 16) this.active.shift();
    this.active.push({
      id,
      elapsed: 0,
      loop,
      layer,
      anchor,
      scale: opts.scale ?? 1,
      rotation: opts.rotation ?? 0,
      flipX: opts.flipX ?? false,
      alpha: opts.alpha ?? 1,
      hitCursor: 0,
      onHit: opts.onHit,
    });
  }

  stop(ref?: EffectRef): void {
    if (!ref) {
      this.active.length = 0;
      this.ambientRegion = null;
      this.freezeRemaining = 0;
      return;
    }
    const id = resolveEffectId(ref);
    if (!id) return;
    for (let i = this.active.length - 1; i >= 0; i--) {
      if (this.active[i].id === id) this.active.splice(i, 1);
    }
  }

  /** Width/height are logical Canvas units; the host applies DPR before compositing. */
  draw(
    context: CanvasRenderingContext2D,
    width: number,
    height: number,
    now: number,
    active: boolean,
    showCandle = true,
    layerFilter: EffectLayerTag | "all" = "all",
  ): void {
    if (this.disposed || !active || !this.visible) {
      this.lastTime = 0;
      return;
    }
    const dt = this.lastTime ? Math.max(0, Math.min(0.1, (now - this.lastTime) / 1000)) : 0;
    this.lastTime = now;
    const reduced = this.motionPreference?.matches ?? false;
    const scale = width / 750;

    if (this.freezeRemaining > 0) {
      this.freezeRemaining = Math.max(0, this.freezeRemaining - dt);
    }
    const simDt = this.freezeRemaining > 0 ? 0 : dt;

    context.save();
    context.imageSmoothingEnabled = false;

    // 1. Looping regional ambient FX (back layer)
    if (this.ambientRegion && !reduced && (layerFilter === "all" || layerFilter === "back")) {
      const ambId = REGION_TO_AMBIENT[this.ambientRegion];
      const ambSheet = this.sheets.get(ambId);
      if (ambSheet?.loaded && ambSheet.image) {
        this.ambientElapsed = (this.ambientElapsed + simDt) % Math.max(0.1, ambSheet.asset.duration_seconds);
        const frames = ambSheet.asset.sheet.frames;
        const fi = Math.min(frames.length - 1, Math.floor(this.ambientElapsed * ambSheet.asset.fps));
        const frame = frames[fi].frame;
        context.save();
        context.globalAlpha = 0.72;
        context.drawImage(ambSheet.image, frame.x, frame.y, frame.w, frame.h, 0, 0, width, height);
        context.restore();
      }
    }

    // 2. Legacy candle ambient layer (back layer)
    if (showCandle && (layerFilter === "all" || layerFilter === "back")) {
      const candle = this.sheets.get("FX_MING_CANDLE");
      if (candle?.loaded && candle.image) {
        this.candleElapsed = reduced ? 0 : (this.candleElapsed + simDt) % Math.max(0.1, candle.asset.duration_seconds);
        const frames = candle.asset.sheet.frames;
        const fi = Math.min(frames.length - 1, Math.floor(this.candleElapsed * candle.asset.fps));
        const frame = frames[fi].frame;
        const drawW = 101 * scale;
        const drawH = 137 * scale;
        context.drawImage(candle.image, frame.x, frame.y, frame.w, frame.h, 8 * scale, height - 202 * scale - drawH, drawW, drawH);
      }
    }

    // 3. Active one-shots & custom loops
    if (reduced) {
      this.active.length = 0;
    } else {
      for (let i = this.active.length - 1; i >= 0; i--) {
        const inst = this.active[i];
        const sheet = this.sheets.get(inst.id);
        if (!sheet) {
          this.active.splice(i, 1);
          continue;
        }
        const prevElapsed = inst.elapsed;
        inst.elapsed += simDt;

        // Fire act hit/freeze cues when crossing a hit timestamp
        const hits = sheet.asset.act?.hits;
        if (hits && inst.hitCursor < hits.length) {
          while (inst.hitCursor < hits.length && inst.elapsed >= hits[inst.hitCursor].t) {
            const cue = hits[inst.hitCursor++];
            if (prevElapsed <= cue.t && cue.freeze > 0) {
              this.freezeRemaining = Math.max(this.freezeRemaining, cue.freeze);
            }
            inst.onHit?.(cue);
          }
        }

        const dur = Math.max(0.05, sheet.asset.duration_seconds);
        if (inst.elapsed >= dur) {
          if (inst.loop) {
            inst.elapsed %= dur;
            inst.hitCursor = 0;
          } else {
            this.active.splice(i, 1);
            continue;
          }
        }

        if (layerFilter !== "all" && inst.layer !== layerFilter) continue;
        if (!sheet.loaded || !sheet.image) continue;

        const frames = sheet.asset.sheet.frames;
        const fi = Math.min(frames.length - 1, Math.floor(inst.elapsed * sheet.asset.fps));
        const frame = frames[fi].frame;
        const [baseW, baseH] = DEFAULT_DRAW_SIZES[inst.id];
        const drawW = baseW * scale * inst.scale;
        const drawH = baseH * scale * inst.scale;

        const defaultCx = inst.id === "FX_COLLECT_BURST" ? 263 * scale : width / 2;
        const defaultCy = inst.id === "FX_COLLECT_BURST" ? 212 * scale : height / 2;
        const cx = inst.anchor ? inst.anchor.x * scale : defaultCx;
        const cy = inst.anchor ? inst.anchor.y * scale : defaultCy;

        context.save();
        if (inst.alpha < 1) context.globalAlpha = inst.alpha;
        context.translate(cx, cy);
        if (inst.rotation !== 0) context.rotate(inst.rotation);
        if (inst.flipX) context.scale(-1, 1);
        context.drawImage(sheet.image, frame.x, frame.y, frame.w, frame.h, -drawW / 2, -drawH / 2, drawW, drawH);
        context.restore();
      }
    }

    context.restore();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.unsubscribeVisibility();
    this.active.length = 0;
    this.ambientRegion = null;
    this.freezeRemaining = 0;
    for (const sheet of this.sheets.values()) {
      sheet.cancelLoad?.();
      if (sheet.image) {
        sheet.image.onload = null;
        sheet.image.onerror = null;
      }
      sheet.image = null;
      sheet.loaded = false;
      sheet.loading = null;
    }
  }

  private loadSheet(sheet: LoadedSheet): Promise<void> {
    if (sheet.loaded) return Promise.resolve();
    if (sheet.loading) return sheet.loading;
    sheet.loading = new Promise((resolve, reject) => {
      const image = this.platform.createImage();
      sheet.image = image;
      const finish = (): void => {
        image.onload = null;
        image.onerror = null;
        sheet.cancelLoad = null;
      };
      sheet.cancelLoad = () => {
        finish();
        resolve();
      };
      image.onload = () => {
        sheet.loaded = !this.disposed;
        finish();
        resolve();
      };
      image.onerror = () => {
        finish();
        sheet.loading = null;
        reject(new Error(`像素特效图集加载失败：${sheet.asset.image}`));
      };
      image.src = this.platform.asset(sheet.asset.image);
    });
    return sheet.loading;
  }
}
