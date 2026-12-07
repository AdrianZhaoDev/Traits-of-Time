import { fonts, ink } from '../../ui';
import type { ReignsArtRegistry } from '../art';
import { SWIPE_STAT_LABELS, type ChoiceImpact, type RegionId, type SwipeStat } from '../types';
import type { StageHitRegistry } from './hit';
import { canvasFont, clamp, drawWrappedText, roundedRectPath, type Rect } from './math';
import type { StatVisualState } from './state';

export const REGION_META: Record<RegionId, { name: string; tint: string; sky: string; accent: string }> = {
  R_SHANBEI: { name: '陕北', tint: '#F6E8CC', sky: '#EBD3A7', accent: '#B85D2B' },
  R_JIANGNAN: { name: '江南', tint: '#ECF3EB', sky: '#D2E4D9', accent: '#2D6A5F' },
  R_CAPITAL: { name: '京师', tint: '#F8ECE6', sky: '#E8CFC7', accent: '#A62C22' },
};

export const STAT_COLORS: Record<SwipeStat, { liquid: string; dark: string; icon: string }> = {
  physique: { liquid: '#D95338', dark: '#9C2D1B', icon: '♥' },
  silver: { liquid: '#E0A11B', dark: '#A67108', icon: '¥' },
  network: { liquid: '#2D8A6E', dark: '#1C5E4A', icon: '❖' },
  authority: { liquid: '#3F6599', dark: '#27436B', icon: '印' },
};

/** Draws warm comic paper with subtle halftone dots and optional regional Ming silhouettes. */
export function drawRegionalBackdrop(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  region: RegionId | null,
  art: ReignsArtRegistry,
): void {
  const meta = region ? REGION_META[region] : null;
  ctx.fillStyle = meta ? meta.tint : ink.paper;
  ctx.fillRect(0, 0, width, height);

  // Try pixel-art regional backdrop from art/bg/<regionId>.png
  if (region) {
    const bgImg = art.getRegionBackground(region);
    if (bgImg && bgImg.width > 0 && bgImg.height > 0) {
      ctx.save();
      ctx.globalAlpha = 0.34;
      ctx.imageSmoothingEnabled = false;
      const scale = Math.max(width / bgImg.width, height / bgImg.height);
      const dw = bgImg.width * scale;
      const dh = bgImg.height * scale;
      ctx.drawImage(bgImg, (width - dw) / 2, (height - dh) / 2, dw, dh);
      ctx.restore();
    } else {
      // Procedural layered Ming regional silhouette
      ctx.save();
      const skyGrad = ctx.createLinearGradient(0, 0, 0, height * 0.42);
      skyGrad.addColorStop(0, meta!.sky);
      skyGrad.addColorStop(1, 'rgba(255,249,233,0)');
      ctx.fillStyle = skyGrad;
      ctx.fillRect(0, 0, width, height * 0.42);

      ctx.fillStyle = meta!.accent;
      ctx.globalAlpha = 0.08;
      const horizonY = height * 0.68;
      ctx.beginPath();
      ctx.moveTo(0, height);
      if (region === 'R_SHANBEI') {
        // Loess plateau ridges + beacon tower silhouette
        ctx.lineTo(0, horizonY + 10);
        ctx.quadraticCurveTo(140, horizonY - 52, 290, horizonY - 12);
        ctx.quadraticCurveTo(460, horizonY - 68, 620, horizonY - 18);
        ctx.lineTo(width, horizonY - 36);
        ctx.lineTo(width, height);
        ctx.closePath();
        ctx.fill();
        ctx.fillRect(535, horizonY - 96, 48, 64);
        ctx.fillRect(528, horizonY - 104, 62, 12);
      } else if (region === 'R_JIANGNAN') {
        // Arched stone bridge + upturned eaves
        ctx.lineTo(0, horizonY + 16);
        ctx.quadraticCurveTo(180, horizonY - 46, 375, horizonY + 16);
        ctx.quadraticCurveTo(560, horizonY - 38, width, horizonY + 12);
        ctx.lineTo(width, height);
        ctx.closePath();
        ctx.fill();
        // Curved tile roof left
        ctx.beginPath();
        ctx.moveTo(42, horizonY - 30);
        ctx.quadraticCurveTo(130, horizonY - 68, 220, horizonY - 30);
        ctx.lineTo(205, horizonY + 20);
        ctx.lineTo(58, horizonY + 20);
        ctx.closePath();
        ctx.fill();
      } else {
        // Capital palace tiered eaves & wall silhouette
        ctx.lineTo(0, horizonY);
        ctx.lineTo(110, horizonY);
        ctx.lineTo(130, horizonY - 58);
        ctx.lineTo(270, horizonY - 58);
        ctx.lineTo(295, horizonY - 92);
        ctx.lineTo(455, horizonY - 92);
        ctx.lineTo(480, horizonY - 58);
        ctx.lineTo(620, horizonY - 58);
        ctx.lineTo(640, horizonY);
        ctx.lineTo(width, horizonY);
        ctx.lineTo(width, height);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }
  }

  // Subtle paper grain texture + comic halftone corner dots
  const grain = art.getPaperGrain();
  if (grain && grain.width > 0 && grain.height > 0) {
    ctx.save();
    ctx.globalAlpha = 0.16;
    ctx.imageSmoothingEnabled = false;
    for (let gy = 0; gy < height; gy += grain.height * 2) {
      for (let gx = 0; gx < width; gx += grain.width * 2) {
        ctx.drawImage(grain, gx, gy, grain.width * 2, grain.height * 2);
      }
    }
    ctx.restore();
  }
  ctx.save();
  ctx.fillStyle = ink.text;
  ctx.globalAlpha = 0.035;
  for (let y = 24; y < height; y += 36) {
    for (let x = (y % 72 === 0 ? 18 : 36); x < width; x += 36) {
      ctx.beginPath();
      ctx.arc(x, y, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

export interface ComicButtonOptions {
  id: string;
  label: string;
  rect: Rect;
  fill?: string;
  color?: string;
  border?: string;
  primary?: boolean;
  disabled?: boolean;
  pressed?: boolean;
  fontSize?: number;
  radius?: number;
  zIndex?: number;
  clipRect?: Rect;
  scrollViewId?: string;
  contentTop?: number;
  invoke: () => unknown;
}

/** Draws a tactile comic button with hard ink shadow and registers its hit box. */
export function drawComicButton(
  ctx: CanvasRenderingContext2D,
  hits: StageHitRegistry,
  opts: ComicButtonOptions,
): void {
  const { id, label, rect, primary = false, disabled = false, pressed = false } = opts;
  const radius = opts.radius ?? (primary ? 18 : 14);
  const shadowX = primary ? 5 : 3;
  const shadowY = primary ? 7 : 4;
  const pressOffset = pressed && !disabled ? 3 : 0;

  const faceX = rect.x + pressOffset;
  const faceY = rect.y + pressOffset;
  const faceW = rect.w - (primary ? shadowX : 0);
  const faceH = rect.h - (primary ? shadowY : 0);

  ctx.save();
  if (!disabled) {
    ctx.fillStyle = ink.text;
    roundedRectPath(ctx, rect.x + shadowX, rect.y + shadowY, faceW, faceH, radius);
    ctx.fill();
  }

  ctx.fillStyle = disabled
    ? ink.disabled
    : opts.fill ?? (primary ? ink.sun : ink.surface);
  ctx.strokeStyle = disabled ? ink.muted : opts.border ?? ink.text;
  ctx.lineWidth = primary ? 3.5 : 2.5;
  roundedRectPath(ctx, faceX, faceY, faceW, faceH, radius);
  ctx.fill();
  ctx.stroke();

  const fontSize = opts.fontSize ?? (primary ? 30 : 24);
  ctx.fillStyle = disabled ? ink.muted : opts.color ?? ink.text;
  ctx.font = canvasFont('bold', fontSize, fonts.title);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, faceX + faceW / 2, faceY + faceH / 2 + 1, faceW - 18);
  ctx.restore();

  hits.register({
    id,
    rect: { ...rect },
    clipRect: opts.clipRect ? { ...opts.clipRect } : undefined,
    label,
    disabled,
    primary,
    pressed,
    zIndex: opts.zIndex ?? 10,
    role: 'button',
    scrollViewId: opts.scrollViewId,
    contentTop: opts.contentTop,
    invoke: opts.invoke,
  });
}

/** Draws a single stylized comic Stat Vessel gauge with spring liquid, damage trail, preview dot/value, and 502 Glue tape. */
export function drawStatVessel(
  ctx: CanvasRenderingContext2D,
  rect: Rect,
  stat: SwipeStat,
  actualValue: number,
  visual: StatVisualState,
  options: {
    lockedRemaining: number;
    impact: ChoiceImpact | null;
    isDropTarget: boolean;
    now: number;
    reducedMotion: boolean;
    px: (css: number) => number;
  },
): void {
  const { lockedRemaining, impact, isDropTarget, now, reducedMotion, px } = options;
  const colors = STAT_COLORS[stat];
  const danger = actualValue <= 15 || actualValue >= 85;
  const pulseScale = danger && !reducedMotion
    ? 1 + Math.sin(now * 0.009) * 0.035
    : 1 + visual.pulse * 0.08;

  ctx.save();
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2;
  ctx.translate(cx, cy);
  ctx.scale(pulseScale, pulseScale);
  ctx.translate(-cx, -cy);

  const radius = px(10);

  // Drop target halo (when dragging 502 Glue)
  if (isDropTarget) {
    ctx.fillStyle = 'rgba(255, 218, 88, 0.45)';
    roundedRectPath(ctx, rect.x - 6, rect.y - 6, rect.w + 12, rect.h + 12, radius + 4);
    ctx.fill();
  }

  // Hard comic shadow
  ctx.fillStyle = ink.text;
  roundedRectPath(ctx, rect.x + 3, rect.y + 4, rect.w, rect.h, radius);
  ctx.fill();

  // Vessel frame
  ctx.fillStyle = danger ? '#FDE6E1' : ink.surface;
  ctx.strokeStyle = isDropTarget ? ink.accent : danger ? ink.accent : ink.text;
  ctx.lineWidth = isDropTarget ? 4 : danger ? 3.5 : 2.5;
  roundedRectPath(ctx, rect.x, rect.y, rect.w, rect.h, radius);
  ctx.fill();
  ctx.stroke();

  // Inner liquid tank
  const pad = 6;
  const tankX = rect.x + pad;
  const tankY = rect.y + pad;
  const tankW = rect.w - pad * 2;
  const tankH = rect.h - pad * 2;
  const fillRatio = clamp(visual.displayValue / 100, 0, 1);
  const trailRatio = clamp(visual.trailValue / 100, 0, 1);

  ctx.save();
  roundedRectPath(ctx, tankX, tankY, tankW, tankH, Math.max(4, radius - 4));
  ctx.clip();

  // Empty vessel backing
  ctx.fillStyle = '#EFE6D2';
  ctx.fillRect(tankX, tankY, tankW, tankH);

  // Delayed damage/gain trail
  if (Math.abs(trailRatio - fillRatio) > 0.005) {
    const topRatio = Math.max(trailRatio, fillRatio);
    const trailH = tankH * topRatio;
    ctx.fillStyle = trailRatio > fillRatio ? 'rgba(191,53,39,0.45)' : 'rgba(255,255,255,0.8)';
    ctx.fillRect(tankX, tankY + tankH - trailH, tankW, trailH);
  }

  // Spring-interpolated liquid
  const liqH = tankH * fillRatio;
  const liqTop = tankY + tankH - liqH;
  ctx.fillStyle = danger ? ink.accent : colors.liquid;
  ctx.fillRect(tankX, liqTop, tankW, liqH);

  // Top meniscus shimmer
  if (liqH > 4) {
    ctx.fillStyle = 'rgba(255,255,255,0.34)';
    ctx.fillRect(tankX, liqTop, tankW, 5);
  }

  // Danger boundary ticks at 15% and 85%
  ctx.strokeStyle = 'rgba(48,40,38,0.22)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(tankX, tankY + tankH * 0.15);
  ctx.lineTo(tankX + tankW, tankY + tankH * 0.15);
  ctx.moveTo(tankX, tankY + tankH * 0.85);
  ctx.lineTo(tankX + tankW, tankY + tankH * 0.85);
  ctx.stroke();

  // Flash overlay on orb arrival
  if (visual.flashAlpha > 0.02) {
    ctx.fillStyle = visual.flash === 'gain'
      ? `rgba(255,255,255,${visual.flashAlpha * 0.65})`
      : `rgba(191,53,39,${visual.flashAlpha * 0.45})`;
    ctx.fillRect(tankX, tankY, tankW, tankH);
  }
  ctx.restore();

  // Label + Numeric readout inside vessel (high contrast pill)
  const labelText = SWIPE_STAT_LABELS[stat];
  const labelSize = Math.max(20, px(11));
  ctx.font = canvasFont('bold', labelSize, fonts.title);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.lineWidth = 5;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = ink.paper;
  ctx.strokeText(labelText, cx, rect.y + 8);
  ctx.fillStyle = danger ? ink.accent : ink.text;
  ctx.fillText(labelText, cx, rect.y + 8);

  const valSize = Math.max(24, px(13));
  ctx.font = canvasFont('bold', valSize, fonts.title);
  ctx.textBaseline = 'bottom';
  ctx.strokeText(String(Math.round(visual.displayValue)), cx, rect.y + rect.h - 7);
  ctx.fillStyle = ink.text;
  ctx.fillText(String(Math.round(visual.displayValue)), cx, rect.y + rect.h - 7);

  // 502 Glue diagonal adhesive seal tape when stat is locked
  if (lockedRemaining > 0) {
    ctx.save();
    roundedRectPath(ctx, rect.x, rect.y, rect.w, rect.h, radius);
    ctx.clip();
    ctx.translate(cx, cy);
    ctx.rotate(-0.34);
    ctx.fillStyle = 'rgba(255, 240, 172, 0.86)';
    ctx.strokeStyle = ink.text;
    ctx.lineWidth = 2;
    ctx.fillRect(-rect.w * 0.8, -13, rect.w * 1.6, 26);
    ctx.strokeRect(-rect.w * 0.8, -13, rect.w * 1.6, 26);
    ctx.fillStyle = ink.accent;
    ctx.font = canvasFont('bold', 18, fonts.title);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`502封×${lockedRemaining}`, 0, 1);
    ctx.restore();
  }

  // Real-time choice preview indicator dot / exact delta badge on top edge
  if (impact) {
    if (impact.kind === 'exact') {
      const delta = impact.delta[stat];
      if (delta !== undefined && delta !== 0) {
        const badgeText = `${delta > 0 ? '+' : ''}${delta}`;
        const bw = 54;
        const bh = 26;
        const bx = cx - bw / 2;
        const by = rect.y - bh * 0.55;
        ctx.fillStyle = delta > 0 ? '#2E8B57' : ink.accent;
        ctx.strokeStyle = ink.paper;
        ctx.lineWidth = 2.5;
        roundedRectPath(ctx, bx, by, bw, bh, 12);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = ink.paper;
        ctx.font = canvasFont('bold', 18, fonts.title);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(badgeText, cx, by + bh / 2 + 1);
      }
    } else {
      const mark = impact.marks[stat];
      if (mark) {
        const dotR = mark.size === 'large' ? 11 : 7.5;
        const dotY = rect.y - 2;
        ctx.fillStyle = mark.size === 'hidden'
          ? ink.muted
          : mark.direction === 'up'
            ? '#2E8B57'
            : ink.accent;
        ctx.strokeStyle = ink.paper;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(cx, dotY, dotR, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        if (mark.size === 'hidden') {
          ctx.fillStyle = ink.paper;
          ctx.font = canvasFont('bold', 14, fonts.title);
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('?', cx, dotY + 1);
        }
      }
    }
  }

  ctx.restore();
}

/** Draws the official-style CADPA 12+ graphic badge on Home screen. */
export function drawCadpaBadge(
  ctx: CanvasRenderingContext2D,
  hits: StageHitRegistry,
  x: number,
  y: number,
  w: number,
  h: number,
  invoke: () => void,
  art?: ReignsArtRegistry,
): void {
  const badgeImg = art?.getCadpaBadge();
  ctx.save();
  if (badgeImg && badgeImg.width > 0 && badgeImg.height > 0) {
    const aspect = badgeImg.width / badgeImg.height;
    const drawH = h;
    const drawW = Math.min(w, Math.round(drawH * aspect));
    const dx = x + Math.round((w - drawW) / 2);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(badgeImg, dx, y, drawW, drawH);
  } else {
    ctx.fillStyle = ink.text;
    roundedRectPath(ctx, x + 2, y + 3, w, h, 10);
    ctx.fill();

    ctx.fillStyle = '#2B79B9';
    ctx.strokeStyle = ink.text;
    ctx.lineWidth = 2.5;
    roundedRectPath(ctx, x, y, w, h, 10);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#FFFFFF';
    ctx.font = canvasFont('bold', Math.round(h * 0.44), fonts.title);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('12+', x + w / 2, y + h * 0.4);

    ctx.fillStyle = '#FFE478';
    ctx.font = canvasFont('bold', Math.max(12, Math.round(h * 0.22)), fonts.body);
    ctx.fillText('CADPA适龄', x + w / 2, y + h * 0.78);
  }
  ctx.restore();

  hits.register({
    id: 'homeAgeNoticeBtn',
    rect: { x, y, w, h },
    label: 'CADPA 12+ 适龄提示与隐私说明',
    disabled: false,
    zIndex: 12,
    role: 'button',
    invoke,
  });
}

/** Draws a comic modal dialog container with dark backdrop veil. */
export function drawModalShell(
  ctx: CanvasRenderingContext2D,
  hits: StageHitRegistry,
  width: number,
  height: number,
  panelRect: Rect,
  title: string,
  options: {
    subtitle?: string;
    headerFill?: string;
    headerColor?: string;
    onBackdrop?: () => void;
    closeBtnId?: string;
    onClose?: () => void;
    zBase?: number;
  } = {},
): Rect {
  const zBase = options.zBase ?? 50;

  // Veil backdrop
  ctx.save();
  ctx.fillStyle = ink.veil;
  ctx.fillRect(0, 0, width, height);
  ctx.restore();

  hits.register({
    id: '__modalBackdrop',
    rect: { x: 0, y: 0, w: width, h: height },
    label: '关闭弹窗',
    disabled: !options.onBackdrop,
    zIndex: zBase,
    role: 'backdrop',
    invoke: options.onBackdrop,
  });

  // Panel shadow + body
  ctx.save();
  ctx.fillStyle = ink.text;
  roundedRectPath(ctx, panelRect.x + 8, panelRect.y + 10, panelRect.w, panelRect.h, 22);
  ctx.fill();

  ctx.fillStyle = ink.paper;
  ctx.strokeStyle = ink.text;
  ctx.lineWidth = 4;
  roundedRectPath(ctx, panelRect.x, panelRect.y, panelRect.w, panelRect.h, 22);
  ctx.fill();
  ctx.stroke();

  // Header band (tall enough so close button is always >= 44 CSS px!)
  const closeH = 92;
  const headerH = Math.max(options.subtitle ? 104 : 96, closeH + 12);
  ctx.save();
  roundedRectPath(ctx, panelRect.x + 2, panelRect.y + 2, panelRect.w - 4, panelRect.h - 4, 20);
  ctx.clip();
  ctx.fillStyle = options.headerFill ?? ink.sun;
  ctx.fillRect(panelRect.x, panelRect.y, panelRect.w, headerH);
  ctx.fillStyle = ink.text;
  ctx.fillRect(panelRect.x, panelRect.y + headerH - 3, panelRect.w, 3);
  ctx.restore();

  ctx.fillStyle = options.headerColor ?? ink.text;
  ctx.font = canvasFont('bold', 32, fonts.title);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  const titleMaxW = panelRect.w - (options.closeBtnId ? 136 : 48);
  ctx.fillText(title, panelRect.x + 24, panelRect.y + (options.subtitle ? 16 : 30), titleMaxW);
  hits.addText(title);

  if (options.subtitle) {
    ctx.fillStyle = options.headerColor ?? ink.muted;
    ctx.font = canvasFont('normal', 20, fonts.body);
    ctx.fillText(options.subtitle, panelRect.x + 24, panelRect.y + 58, titleMaxW);
    hits.addText(options.subtitle);
  }
  ctx.restore();

  if (options.closeBtnId && options.onClose) {
    drawComicButton(ctx, hits, {
      id: options.closeBtnId,
      label: '✕',
      rect: { x: panelRect.x + panelRect.w - 108, y: panelRect.y + Math.floor((headerH - closeH) / 2), w: 92, h: closeH },
      fill: ink.surface,
      fontSize: 28,
      radius: 14,
      zIndex: zBase + 5,
      invoke: options.onClose,
    });
  }

  return {
    x: panelRect.x + 22,
    y: panelRect.y + headerH + 16,
    w: panelRect.w - 44,
    h: panelRect.h - headerH - 32,
  };
}

export function drawWrappedLabel(
  ctx: CanvasRenderingContext2D,
  hits: StageHitRegistry,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  options: { align?: CanvasTextAlign; maxLines?: number } = {},
): number {
  hits.addText(text);
  return drawWrappedText(ctx, text, x, y, maxWidth, lineHeight, options);
}
