import { drawMegaphoneGraphic } from '../home-art';
import type { GamePlatform } from '../platform';
import { fonts, ink } from '../ui';
import {
  SWIPE_STAT_LABELS,
  type ActiveCardView,
  type CardSide,
  type ChoiceView,
  type Expression,
  type MegaphoneMode,
  type PortraitKey,
  type VectorRelicIcon,
} from './types';

export interface SwipeDragVisual {
  offsetX: number;
  offsetY: number;
  rotationRad: number;
  thresholdX: number;
  previewSide: CardSide | null;
}

const MAX_PORTRAIT_CACHE = 24;

const VECTOR_ICONS = new Set<string>([
  'tape_measure',
  'radio',
  'rubber_stamp',
  'thermos',
  'carbon_paper',
  'tally_counter',
  'insulated_bag',
  'spare_cell',
  'folding_sign',
  'earplugs',
]);

const PALETTE = {
  skin: '#F8D8B4',
  skinShadow: '#E5B78C',
  cheek: '#EE9B86',
  hatBlue: '#415D78',
  hatBlueLight: '#6A89A7',
  robeSlate: '#586773',
  jade: '#4E826B',
  jadeLight: '#76A690',
  straw: '#EBC66C',
  strawDark: '#C49A3E',
  wood: '#9C6644',
  woodLight: '#C58F66',
  metal: '#8A99A8',
  metalLight: '#C8D3DC',
  indigo: '#5A4A6F',
  crimsonDark: '#8F241B',
  gold: '#E3A72F',
  cyan: '#2C7DA0',
  cyanSoft: '#D7EEF7',
} as const;

export function parseVectorRelicIcon(iconPath: string): VectorRelicIcon | null {
  if (!iconPath.startsWith('vector:')) return null;
  const key = iconPath.slice('vector:'.length);
  return VECTOR_ICONS.has(key) ? (key as VectorRelicIcon) : null;
}

function roundedRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const para of text.split(/\r?\n/)) {
    let line = '';
    for (const ch of para) {
      const next = line + ch;
      if (line && ctx.measureText(next).width > maxWidth) {
        lines.push(line);
        line = ch;
      } else {
        line = next;
      }
    }
    if (line || lines.length === 0) lines.push(line);
  }
  return lines;
}

function isForeshadowGuaranteed(choice: ChoiceView): boolean {
  return Boolean(
    choice.risk?.armed
    && (choice.risk.chancePct === 100 || choice.risk.warning.startsWith('兑现旧承诺就会退场')),
  );
}

/**
 * Resolves active-card expression strictly following §6.3 priority:
 * known danger > card.expression[side/mode] > situational default > card.expression.idle > neutral.
 */
export function resolveActiveCardExpression(
  activeCard: ActiveCardView,
  previewSide: CardSide | null,
  previewMode: MegaphoneMode | null = null,
): Expression {
  const inspected: ChoiceView | null = previewMode
    ? activeCard.megaphone[previewMode].choice
    : previewSide
      ? activeCard[previewSide]
      : null;

  if (inspected) {
    if (inspected.boundary.length > 0 || isForeshadowGuaranteed(inspected)) return 'panic';
    if (inspected.risk?.armed) return 'sweat';
  }

  const expr = activeCard.card.expression;
  if (previewMode && expr?.megaphone?.[previewMode]) return expr.megaphone[previewMode]!;
  if (previewSide && expr?.[previewSide]) return expr[previewSide]!;

  if (previewMode) return 'shout';
  if (previewSide && activeCard.activeHijack?.side === previewSide) return 'smirk';

  return expr?.idle ?? 'neutral';
}

// ---------------------------------------------------------------------------
// Layered Comic Portrait Engine (200x200 coordinate space)
// Shared by ReignsArtRegistry and share.ts《大明奇葩号外》.
// ---------------------------------------------------------------------------

function backdropFillFor(key: PortraitKey, expression: Expression): string {
  if (expression === 'panic') return '#FADAD3';
  if (expression === 'shout') return '#FFE8A3';
  if (expression === 'blank') return '#FFFDF6';
  if (key === 'edict') return ink.sunSoft;
  if (key === 'bandit') return '#F6D6CF';
  if (key === 'doctor') return '#E2EFE8';
  if (key === 'scholar' || key === 'taoist') return '#E4ECF2';
  return '#F7EED7';
}

function drawPortraitBackdrop(ctx: CanvasRenderingContext2D, key: PortraitKey, expression: Expression): void {
  // Outer soft disc
  ctx.fillStyle = backdropFillFor(key, expression);
  ctx.beginPath();
  ctx.arc(100, 100, 84, 0, Math.PI * 2);
  ctx.fill();

  // Subtle comic halftone dots on lower half (omitted in 'blank' to emphasize deadpan whitespace)
  if (expression !== 'blank') {
    ctx.save();
    ctx.beginPath();
    ctx.arc(100, 100, 82, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = expression === 'panic' ? 'rgba(191,53,39,0.12)' : 'rgba(48,40,38,0.06)';
    for (let y = 114; y <= 176; y += 14) {
      for (let x = 28; x <= 172; x += 14) {
        ctx.beginPath();
        ctx.arc(x + ((y / 14) % 2) * 7, y, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  // Disc ring border
  ctx.lineWidth = 3.5;
  ctx.strokeStyle = expression === 'panic' ? ink.accent : ink.text;
  ctx.beginPath();
  ctx.arc(100, 100, 84, 0, Math.PI * 2);
  ctx.stroke();

  // Panic exit corner frame marks (non-color-only cue)
  if (expression === 'panic') {
    ctx.save();
    ctx.strokeStyle = ink.accent;
    ctx.lineWidth = 4;
    const marks: ReadonlyArray<[number, number, number, number, number, number]> = [
      [14, 30, 14, 14, 30, 14],
      [170, 14, 186, 14, 186, 30],
      [14, 170, 14, 186, 30, 186],
      [170, 186, 186, 186, 186, 170],
    ];
    for (const [x1, y1, x2, y2, x3, y3] of marks) {
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.lineTo(x3, y3);
      ctx.stroke();
    }
    ctx.restore();
  }
}

function drawEdictPortrait(ctx: CanvasRenderingContext2D, expression: Expression): void {
  ctx.save();
  if (expression === 'panic') {
    ctx.translate(100, 100);
    ctx.rotate(-0.08);
    ctx.translate(-100, -100);
  } else if (expression === 'smirk') {
    ctx.translate(100, 100);
    ctx.rotate(0.04);
    ctx.translate(-100, -100);
  }

  // Scroll parchment
  ctx.fillStyle = ink.sun;
  ctx.strokeStyle = ink.text;
  ctx.lineWidth = 4;
  roundedRectPath(ctx, 44, 42, 112, 118, 8);
  ctx.fill();
  ctx.stroke();

  // Inner pale scroll paper
  ctx.fillStyle = ink.paper;
  roundedRectPath(ctx, 54, 56, 92, 90, 4);
  ctx.fill();
  ctx.stroke();

  // Top & bottom wooden/vermilion rollers
  ctx.fillStyle = ink.accent;
  roundedRectPath(ctx, 32, 34, 136, 20, 9);
  ctx.fill();
  ctx.stroke();
  roundedRectPath(ctx, 32, 148, 136, 20, 9);
  ctx.fill();
  ctx.stroke();

  // Roller gold end-caps
  ctx.fillStyle = PALETTE.gold;
  ctx.fillRect(36, 38, 10, 12);
  ctx.fillRect(154, 38, 10, 12);
  ctx.fillRect(36, 152, 10, 12);
  ctx.fillRect(154, 152, 10, 12);

  // Brush lines on scroll
  ctx.strokeStyle = ink.text;
  ctx.lineWidth = 3.5;
  ctx.beginPath();
  ctx.moveTo(68, 72);
  ctx.lineTo(132, 72);
  ctx.moveTo(68, 88);
  ctx.lineTo(124, 88);
  ctx.moveTo(68, 104);
  ctx.lineTo(110, 104);
  ctx.stroke();

  // Expressive vermilion official seal stamp
  ctx.fillStyle = ink.accent;
  roundedRectPath(ctx, 108, 106, 30, 30, 4);
  ctx.fill();
  ctx.stroke();
  ctx.strokeStyle = ink.paper;
  ctx.lineWidth = 2.2;
  ctx.strokeRect(113, 111, 20, 20);
  ctx.beginPath();
  ctx.moveTo(123, 111);
  ctx.lineTo(123, 131);
  ctx.moveTo(113, 121);
  ctx.lineTo(133, 121);
  ctx.stroke();
  ctx.restore();

  drawStatusSymbols(ctx, expression, true);
}

function drawRobeAndProps(ctx: CanvasRenderingContext2D, key: PortraitKey): void {
  const robeColor =
    key === 'magistrate' ? ink.accent
    : key === 'patrol' ? '#364A5E'
    : key === 'soldier' ? PALETTE.hatBlue
    : key === 'doctor' ? PALETTE.jade
    : key === 'merchant' ? '#D99B26'
    : key === 'clerk' ? '#C79645'
    : key === 'bandit' ? '#4C413F'
    : key === 'taoist' ? PALETTE.indigo
    : key === 'scholar' ? '#4E6D7D'
    : key === 'craftsman' ? PALETTE.wood
    : key === 'kid' ? '#D66B4F'
    : key === 'beggar' ? '#928574'
    : PALETTE.robeSlate;

  ctx.save();
  ctx.strokeStyle = ink.text;
  ctx.lineWidth = 4;

  // Clip torso neatly inside lower circle so portraits stay crisp in 200x200 frames
  ctx.beginPath();
  ctx.arc(100, 100, 82, 0, Math.PI * 2);
  ctx.clip();

  // Main robe silhouette
  ctx.fillStyle = robeColor;
  ctx.beginPath();
  ctx.moveTo(30, 188);
  ctx.quadraticCurveTo(38, 132, 100, 128);
  ctx.quadraticCurveTo(162, 132, 170, 188);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Ming cross-collar (交领)
  ctx.fillStyle = ink.surface;
  ctx.beginPath();
  ctx.moveTo(76, 128);
  ctx.lineTo(100, 158);
  ctx.lineTo(124, 128);
  ctx.lineTo(114, 124);
  ctx.lineTo(100, 144);
  ctx.lineTo(86, 124);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Character-specific chest/shoulder details
  if (key === 'magistrate') {
    // Rank badge (补子)
    ctx.fillStyle = ink.sun;
    ctx.fillRect(83, 154, 34, 24);
    ctx.strokeRect(83, 154, 34, 24);
    ctx.strokeStyle = ink.accent;
    ctx.lineWidth = 2.5;
    ctx.strokeRect(88, 159, 24, 14);
  } else if (key === 'soldier' || key === 'patrol') {
    // Pauldron armor plates + cross strap
    ctx.fillStyle = key === 'soldier' ? PALETTE.metal : '#2A3642';
    roundedRectPath(ctx, 38, 138, 28, 22, 8);
    ctx.fill();
    ctx.stroke();
    roundedRectPath(ctx, 134, 138, 28, 22, 8);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = ink.sun;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(58, 134);
    ctx.lineTo(132, 184);
    ctx.stroke();
  } else if (key === 'merchant' || key === 'clerk') {
    // Wooden abacus / ledger prop on right shoulder
    ctx.fillStyle = PALETTE.wood;
    roundedRectPath(ctx, 126, 142, 42, 32, 5);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = ink.sun;
    ctx.lineWidth = 2.5;
    for (let y = 150; y <= 166; y += 8) {
      ctx.beginPath();
      ctx.moveTo(132, y);
      ctx.lineTo(162, y);
      ctx.stroke();
    }
  } else if (key === 'doctor') {
    // Medicine pouch strap
    ctx.strokeStyle = PALETTE.woodLight;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(136, 134);
    ctx.lineTo(74, 184);
    ctx.stroke();
    ctx.fillStyle = ink.paper;
    ctx.strokeStyle = ink.text;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(140, 162, 14, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    // Herb leaf mark
    ctx.strokeStyle = PALETTE.jade;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(140, 154);
    ctx.lineTo(140, 170);
    ctx.moveTo(133, 162);
    ctx.lineTo(147, 162);
    ctx.stroke();
  } else if (key === 'craftsman') {
    // Work apron straps
    ctx.fillStyle = PALETTE.woodLight;
    ctx.fillRect(72, 144, 56, 42);
    ctx.strokeRect(72, 144, 56, 42);
  } else if (key === 'beggar') {
    // Patch on robe
    ctx.fillStyle = '#B8A890';
    ctx.fillRect(54, 152, 22, 18);
    ctx.strokeRect(54, 152, 22, 18);
    ctx.beginPath();
    ctx.moveTo(58, 150);
    ctx.lineTo(58, 156);
    ctx.moveTo(72, 166);
    ctx.lineTo(78, 166);
    ctx.stroke();
  } else if (key === 'bandit') {
    // Red neck scarf
    ctx.fillStyle = ink.accent;
    ctx.beginPath();
    ctx.moveTo(70, 132);
    ctx.quadraticCurveTo(100, 154, 130, 132);
    ctx.lineTo(124, 150);
    ctx.quadraticCurveTo(100, 164, 76, 150);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (key === 'taoist') {
    // Wide collar trim
    ctx.strokeStyle = ink.sun;
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(74, 130);
    ctx.lineTo(100, 162);
    ctx.lineTo(126, 130);
    ctx.stroke();
  }

  ctx.restore();
}

function drawHeadBase(ctx: CanvasRenderingContext2D, key: PortraitKey): void {
  ctx.strokeStyle = ink.text;
  ctx.lineWidth = 4;

  // Neck
  ctx.fillStyle = PALETTE.skinShadow;
  roundedRectPath(ctx, 88, 118, 24, 22, 6);
  ctx.fill();
  ctx.stroke();

  // Ears
  ctx.fillStyle = PALETTE.skin;
  ctx.beginPath();
  ctx.arc(64, 96, 8, 0, Math.PI * 2);
  ctx.arc(136, 96, 8, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Head oval (slightly softer/rounder for kid, slightly sharper jaw for others)
  const rx = key === 'kid' ? 34 : 35;
  const ry = key === 'kid' ? 32 : 36;
  ctx.fillStyle = PALETTE.skin;
  ctx.beginPath();
  ctx.ellipse(100, 93, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();

  // Soft jaw shadow crescent
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(100, 93, rx - 1, ry - 1, 0, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = PALETTE.skinShadow;
  ctx.beginPath();
  ctx.ellipse(106, 126, 38, 16, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Head ink outline
  ctx.beginPath();
  ctx.ellipse(100, 93, rx, ry, 0, 0, Math.PI * 2);
  ctx.stroke();

  // Subtle nose tick & cheek blush
  ctx.fillStyle = 'rgba(238,155,134,0.36)';
  ctx.beginPath();
  ctx.ellipse(78, 102, 7, 4, 0, 0, Math.PI * 2);
  ctx.ellipse(122, 102, 7, 4, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = PALETTE.wood;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(100, 94);
  ctx.quadraticCurveTo(103, 99, 99, 101);
  ctx.stroke();

  // Character facial accents that sit cleanly outside eyes/mouth
  if (key === 'bandit') {
    // Small cheek scar
    ctx.strokeStyle = ink.accent;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(116, 100);
    ctx.lineTo(126, 107);
    ctx.stroke();
  }
}

function drawFacialExpression(ctx: CanvasRenderingContext2D, key: PortraitKey, expression: Expression): void {
  ctx.save();
  ctx.strokeStyle = ink.text;
  ctx.fillStyle = ink.text;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const leftEyeX = 85;
  const rightEyeX = 115;
  const eyeY = 91;

  if (expression === 'neutral') {
    // Calm brows
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(76, 80);
    ctx.quadraticCurveTo(85, 78, 93, 80);
    ctx.moveTo(107, 80);
    ctx.quadraticCurveTo(115, 78, 124, 80);
    ctx.stroke();

    // Bright ink eyes with tiny white highlight
    for (const ex of [leftEyeX, rightEyeX]) {
      ctx.fillStyle = ink.text;
      ctx.beginPath();
      ctx.arc(ex, eyeY, 4.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = ink.surface;
      ctx.beginPath();
      ctx.arc(ex - 1.4, eyeY - 1.4, 1.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Relaxed short mouth
    ctx.strokeStyle = ink.text;
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(91, 111);
    ctx.quadraticCurveTo(100, 115, 109, 111);
    ctx.stroke();
  } else if (expression === 'blank') {
    // High deadpan flat brows
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    ctx.moveTo(78, 78);
    ctx.lineTo(92, 78);
    ctx.moveTo(108, 78);
    ctx.lineTo(122, 78);
    ctx.stroke();

    // Twin deadpan small dot eyes
    ctx.fillStyle = ink.text;
    ctx.beginPath();
    ctx.arc(leftEyeX, eyeY + 1, 3, 0, Math.PI * 2);
    ctx.arc(rightEyeX, eyeY + 1, 3, 0, Math.PI * 2);
    ctx.fill();

    // Half-open small oval mouth
    ctx.fillStyle = ink.text;
    ctx.beginPath();
    ctx.ellipse(100, 112, 5.5, 4, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#D96B5E';
    ctx.beginPath();
    ctx.ellipse(100, 113.5, 3, 1.8, 0, 0, Math.PI * 2);
    ctx.fill();
  } else if (expression === 'panic') {
    // High arched panic brows
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(74, 81);
    ctx.quadraticCurveTo(84, 71, 94, 76);
    ctx.moveTo(126, 81);
    ctx.quadraticCurveTo(116, 71, 106, 76);
    ctx.stroke();

    // Wide white sclera + pinprick pupils
    for (const ex of [leftEyeX, rightEyeX]) {
      ctx.fillStyle = ink.surface;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.ellipse(ex, eyeY, 8.2, 9.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = ink.text;
      ctx.beginPath();
      ctx.arc(ex, eyeY + 0.5, 2.3, 0, Math.PI * 2);
      ctx.fill();
    }

    // Wide shocked open wavy mouth
    ctx.fillStyle = PALETTE.crimsonDark;
    ctx.strokeStyle = ink.text;
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(86, 112);
    ctx.quadraticCurveTo(100, 103, 114, 112);
    ctx.quadraticCurveTo(111, 123, 100, 121);
    ctx.quadraticCurveTo(89, 123, 86, 112);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (expression === 'sweat') {
    // Slanted tense brows
    ctx.lineWidth = 3.4;
    ctx.beginPath();
    ctx.moveTo(76, 83);
    ctx.lineTo(94, 78);
    ctx.moveTo(124, 83);
    ctx.lineTo(106, 78);
    ctx.stroke();

    // Uneasy glancing eyes (half-white, side pupils)
    for (const ex of [leftEyeX, rightEyeX]) {
      ctx.fillStyle = ink.surface;
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.ellipse(ex, eyeY + 1, 7, 5.2, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = ink.text;
      ctx.beginPath();
      ctx.arc(ex + 2, eyeY + 1, 2.8, 0, Math.PI * 2);
      ctx.fill();
    }

    // Tight closed wavy worried mouth
    ctx.strokeStyle = ink.text;
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(88, 113);
    ctx.quadraticCurveTo(94, 109, 100, 113);
    ctx.quadraticCurveTo(106, 116, 112, 112);
    ctx.stroke();
  } else if (expression === 'smirk') {
    // Asymmetric brows: left lowered, right cocked high
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(75, 81);
    ctx.lineTo(94, 84);
    ctx.moveTo(106, 80);
    ctx.quadraticCurveTo(116, 72, 126, 78);
    ctx.stroke();

    // Half-lidded sly side-eye
    for (const ex of [leftEyeX, rightEyeX]) {
      ctx.fillStyle = ink.surface;
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.arc(ex, eyeY + 1, 6.2, 0, Math.PI);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = ink.text;
      ctx.beginPath();
      ctx.arc(ex + 1.8, eyeY + 3, 2.7, 0, Math.PI * 2);
      ctx.fill();
    }

    // Asymmetric confident smirk
    ctx.strokeStyle = ink.text;
    ctx.lineWidth = 3.4;
    ctx.beginPath();
    ctx.moveTo(89, 113);
    ctx.quadraticCurveTo(104, 116, 116, 105);
    ctx.stroke();
  } else if (expression === 'shout') {
    // Raised energetic brows
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(74, 77);
    ctx.quadraticCurveTo(84, 71, 94, 78);
    ctx.moveTo(106, 78);
    ctx.quadraticCurveTo(116, 71, 126, 77);
    ctx.stroke();

    // Energetic curved eyes
    for (const ex of [leftEyeX, rightEyeX]) {
      ctx.fillStyle = ink.text;
      ctx.beginPath();
      ctx.arc(ex, eyeY - 1, 4.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = ink.surface;
      ctx.beginPath();
      ctx.arc(ex - 1.5, eyeY - 2.5, 1.8, 0, Math.PI * 2);
      ctx.fill();
    }

    // Big shouting mouth with teeth rim & tongue
    ctx.fillStyle = PALETTE.crimsonDark;
    ctx.strokeStyle = ink.text;
    ctx.lineWidth = 3.4;
    ctx.beginPath();
    ctx.moveTo(85, 106);
    ctx.lineTo(115, 106);
    ctx.quadraticCurveTo(117, 124, 100, 124);
    ctx.quadraticCurveTo(83, 124, 85, 106);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // Upper teeth highlight
    ctx.fillStyle = ink.surface;
    ctx.fillRect(90, 108, 20, 4);
    // Tongue
    ctx.fillStyle = '#EA6A5E';
    ctx.beginPath();
    ctx.ellipse(100, 120, 8, 3.5, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // Character beard / moustache / spectacles overlays that complement all 6 expressions
  if (key === 'magistrate') {
    ctx.strokeStyle = ink.text;
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(80, 106);
    ctx.quadraticCurveTo(92, 101, 100, 105);
    ctx.quadraticCurveTo(108, 101, 120, 106);
    ctx.stroke();
  } else if (key === 'doctor') {
    // Lower chin beard (leaves mouth fully visible for all expressions!)
    ctx.fillStyle = ink.surface;
    ctx.strokeStyle = ink.text;
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(84, 122);
    ctx.quadraticCurveTo(100, 146, 116, 122);
    ctx.quadraticCurveTo(100, 127, 84, 122);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (key === 'scholar') {
    // Transparent round wire spectacles
    ctx.strokeStyle = ink.text;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.arc(leftEyeX, eyeY, 10.5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(rightEyeX, eyeY, 10.5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(leftEyeX + 10.5, eyeY);
    ctx.lineTo(rightEyeX - 10.5, eyeY);
    ctx.stroke();
  }

  ctx.restore();
}

function drawHeadgear(ctx: CanvasRenderingContext2D, key: PortraitKey): void {
  ctx.save();
  ctx.strokeStyle = ink.text;
  ctx.lineWidth = 3.8;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  if (key === 'magistrate') {
    // Ming winged black gauze official cap (乌纱帽)
    ctx.fillStyle = ink.text;
    roundedRectPath(ctx, 26, 52, 148, 10, 5);
    ctx.fill();
    roundedRectPath(ctx, 68, 40, 64, 28, 10);
    ctx.fill();
    ctx.fillStyle = PALETTE.gold;
    ctx.fillRect(72, 62, 56, 5);
  } else if (key === 'clerk') {
    // Melon cap + brush tucked behind ear
    ctx.fillStyle = ink.text;
    ctx.beginPath();
    ctx.arc(100, 66, 35, Math.PI, 0);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = ink.sun;
    ctx.beginPath();
    ctx.arc(100, 32, 6.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    // Brush behind right ear
    ctx.strokeStyle = PALETTE.wood;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(132, 92);
    ctx.lineTo(148, 68);
    ctx.stroke();
    ctx.fillStyle = ink.surface;
    ctx.strokeStyle = ink.text;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(145, 72);
    ctx.lineTo(154, 60);
    ctx.lineTo(152, 74);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (key === 'merchant') {
    // Embroidered merchant round cap with jade jewel
    ctx.fillStyle = '#332C2A';
    ctx.beginPath();
    ctx.arc(100, 66, 36, Math.PI, 0);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = ink.sun;
    roundedRectPath(ctx, 64, 58, 72, 11, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = PALETTE.jadeLight;
    ctx.beginPath();
    ctx.arc(100, 63, 6.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else if (key === 'farmer') {
    // Woven conical straw hat (斗笠)
    ctx.fillStyle = PALETTE.straw;
    ctx.beginPath();
    ctx.moveTo(34, 70);
    ctx.lineTo(100, 28);
    ctx.lineTo(166, 70);
    ctx.quadraticCurveTo(100, 77, 34, 70);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // Straw weave accent lines
    ctx.strokeStyle = PALETTE.strawDark;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(100, 32);
    ctx.lineTo(66, 68);
    ctx.moveTo(100, 32);
    ctx.lineTo(100, 70);
    ctx.moveTo(100, 32);
    ctx.lineTo(134, 68);
    ctx.stroke();
  } else if (key === 'doctor') {
    // Gray hair + topknot with hairpin
    ctx.fillStyle = '#D5D0C5';
    ctx.beginPath();
    ctx.arc(100, 66, 35, Math.PI, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(100, 36, 13, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = PALETTE.jade;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(78, 36);
    ctx.lineTo(122, 36);
    ctx.stroke();
  } else if (key === 'patrol') {
    // Tall Ming bailiff/patrol hat with red tassel
    ctx.fillStyle = ink.text;
    ctx.beginPath();
    ctx.moveTo(56, 66);
    ctx.lineTo(74, 34);
    ctx.lineTo(126, 34);
    ctx.lineTo(144, 66);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = ink.accent;
    ctx.beginPath();
    ctx.arc(100, 32, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    // Red plume trail
    ctx.strokeStyle = ink.accent;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(100, 30);
    ctx.quadraticCurveTo(122, 22, 134, 42);
    ctx.stroke();
  } else if (key === 'soldier') {
    // Ming iron helmet (明盔) with red crest plume
    ctx.fillStyle = PALETTE.metal;
    ctx.beginPath();
    ctx.arc(100, 68, 37, Math.PI, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // Helmet rim + rivet band
    ctx.fillStyle = PALETTE.metalLight;
    roundedRectPath(ctx, 59, 60, 82, 10, 4);
    ctx.fill();
    ctx.stroke();
    // Red plume spire
    ctx.fillStyle = ink.accent;
    ctx.beginPath();
    ctx.moveTo(94, 32);
    ctx.lineTo(100, 18);
    ctx.lineTo(106, 32);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (key === 'kid') {
    // Twin hair buns with red ties
    ctx.fillStyle = ink.text;
    ctx.beginPath();
    ctx.arc(100, 66, 34, Math.PI, 0);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.arc(64, 58, 13, 0, Math.PI * 2);
    ctx.arc(136, 58, 13, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = ink.accent;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(70, 68);
    ctx.lineTo(75, 54);
    ctx.moveTo(130, 68);
    ctx.lineTo(125, 54);
    ctx.stroke();
  } else if (key === 'bandit') {
    // Red knotted bandana with fluttering tail
    ctx.fillStyle = ink.accent;
    ctx.beginPath();
    ctx.arc(100, 68, 36, Math.PI, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(134, 64);
    ctx.lineTo(156, 56);
    ctx.lineTo(148, 72);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (key === 'taoist') {
    // Tall Taoist crown + gold pin
    ctx.fillStyle = ink.text;
    ctx.beginPath();
    ctx.arc(100, 66, 35, Math.PI, 0);
    ctx.closePath();
    ctx.fill();
    roundedRectPath(ctx, 82, 28, 36, 34, 7);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = ink.sun;
    ctx.beginPath();
    ctx.arc(100, 45, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else if (key === 'scholar') {
    // Square Ming Confucian scholar cap (四方平定巾)
    ctx.fillStyle = ink.text;
    roundedRectPath(ctx, 64, 36, 72, 30, 5);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = ink.sunSoft;
    ctx.fillRect(66, 58, 68, 6);
  } else if (key === 'craftsman') {
    // Hair + tied yellow headband + carpenter ruler tucked behind ear
    ctx.fillStyle = ink.text;
    ctx.beginPath();
    ctx.arc(100, 66, 35, Math.PI, 0);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = ink.sun;
    roundedRectPath(ctx, 63, 56, 74, 12, 4);
    ctx.fill();
    ctx.stroke();
    // Wood pencil/ruler behind left ear
    ctx.fillStyle = PALETTE.woodLight;
    ctx.save();
    ctx.translate(60, 74);
    ctx.rotate(-0.45);
    ctx.fillRect(-4, -18, 8, 28);
    ctx.strokeRect(-4, -18, 8, 28);
    ctx.restore();
  } else if (key === 'beggar') {
    // Tousled spiky hair tuft
    ctx.fillStyle = ink.text;
    ctx.beginPath();
    ctx.arc(100, 68, 35, Math.PI, 0);
    ctx.lineTo(132, 54);
    ctx.lineTo(120, 42);
    ctx.lineTo(108, 52);
    ctx.lineTo(96, 38);
    ctx.lineTo(84, 52);
    ctx.lineTo(70, 46);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  ctx.restore();
}

function drawStatusSymbols(ctx: CanvasRenderingContext2D, expression: Expression, isEdict = false): void {
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (expression === 'sweat') {
    // Crisp cartoon sweat drop (readable without color thanks to bold outline + white highlight)
    const sx = isEdict ? 156 : 148;
    const sy = isEdict ? 64 : 74;
    ctx.fillStyle = PALETTE.cyanSoft;
    ctx.strokeStyle = ink.text;
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(sx, sy - 16);
    ctx.bezierCurveTo(sx + 13, sy + 2, sx + 12, sy + 16, sx, sy + 16);
    ctx.bezierCurveTo(sx - 12, sy + 16, sx - 13, sy + 2, sx, sy - 16);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = ink.surface;
    ctx.beginPath();
    ctx.arc(sx - 3, sy + 5, 3, 0, Math.PI * 2);
    ctx.fill();
  } else if (expression === 'panic') {
    // Comic shock rays around upper head
    ctx.strokeStyle = ink.accent;
    ctx.lineWidth = 3.8;
    const rays: ReadonlyArray<[number, number, number, number]> = [
      [34, 48, 48, 58],
      [26, 74, 44, 78],
      [166, 48, 152, 58],
      [174, 74, 156, 78],
      [100, 14, 100, 26],
    ];
    for (const [x1, y1, x2, y2] of rays) {
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
  } else if (expression === 'shout') {
    // Outer 3-ring acoustic sound waves
    ctx.strokeStyle = ink.accent;
    ctx.lineWidth = 3.6;
    for (let i = 0; i < 3; i++) {
      const r = 16 + i * 11;
      ctx.beginPath();
      ctx.arc(146, 98, r, -0.58, 0.58);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(54, 98, r, Math.PI - 0.58, Math.PI + 0.58);
      ctx.stroke();
    }
  } else if (expression === 'smirk') {
    // Comic 4-point gleam sparkle
    const gx = 152;
    const gy = 58;
    ctx.fillStyle = ink.sun;
    ctx.strokeStyle = ink.text;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(gx, gy - 13);
    ctx.quadraticCurveTo(gx + 2, gy - 2, gx + 13, gy);
    ctx.quadraticCurveTo(gx + 2, gy + 2, gx, gy + 13);
    ctx.quadraticCurveTo(gx - 2, gy + 2, gx - 13, gy);
    ctx.quadraticCurveTo(gx - 2, gy - 2, gx, gy - 13);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (expression === 'blank') {
    // Subtle deadpan pause dots above temple
    ctx.fillStyle = ink.text;
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.arc(146 + i * 9, 52, 2.6, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  ctx.restore();
}

/** Shared layered comic portrait renderer (200x200 space). */
export function drawPortrait(ctx: CanvasRenderingContext2D, key: PortraitKey, expression: Expression = 'neutral'): void {
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  drawPortraitBackdrop(ctx, key, expression);

  if (key === 'edict') {
    drawEdictPortrait(ctx, expression);
    ctx.restore();
    return;
  }

  drawRobeAndProps(ctx, key);

  // Subtle head posture shift by expression (panic recoils slightly, smirk tilts chin up)
  ctx.save();
  if (expression === 'panic') {
    ctx.translate(100, 96);
    ctx.rotate(-0.06);
    ctx.translate(-100, -96);
  } else if (expression === 'smirk') {
    ctx.translate(100, 96);
    ctx.rotate(0.05);
    ctx.translate(-100, -98);
  } else if (expression === 'shout') {
    ctx.translate(0, -2);
  }

  drawHeadBase(ctx, key);
  drawHeadgear(ctx, key);
  drawFacialExpression(ctx, key, expression);
  ctx.restore();

  drawStatusSymbols(ctx, expression, false);
  ctx.restore();
}

// ---------------------------------------------------------------------------
// 10 Hand-Drawn Vector Relic Icons (128x128 coordinate space)
// ---------------------------------------------------------------------------

export function drawVectorRelicIcon(ctx: CanvasRenderingContext2D, icon: VectorRelicIcon): void {
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // Consistent comic badge tile backdrop
  ctx.fillStyle = ink.paper;
  ctx.strokeStyle = ink.text;
  ctx.lineWidth = 4;
  roundedRectPath(ctx, 6, 6, 116, 116, 20);
  ctx.fill();
  ctx.stroke();

  // Warm sun circle highlight
  ctx.fillStyle = ink.sunSoft;
  ctx.beginPath();
  ctx.arc(64, 64, 44, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = ink.text;
  ctx.lineWidth = 4;

  switch (icon) {
    case 'tape_measure': {
      // Extended curved metal tape strip
      ctx.fillStyle = ink.sun;
      roundedRectPath(ctx, 56, 76, 52, 18, 4);
      ctx.fill();
      ctx.stroke();
      // Hook end
      ctx.fillStyle = PALETTE.metal;
      ctx.fillRect(104, 74, 8, 24);
      ctx.strokeRect(104, 74, 8, 24);
      // Tick marks on tape
      ctx.lineWidth = 2.6;
      for (let x = 66; x <= 98; x += 8) {
        ctx.beginPath();
        ctx.moveTo(x, 77);
        ctx.lineTo(x, x % 16 === 2 ? 86 : 83);
        ctx.stroke();
      }
      // Yellow/black case body
      ctx.lineWidth = 4;
      ctx.fillStyle = PALETTE.gold;
      roundedRectPath(ctx, 20, 26, 66, 66, 18);
      ctx.fill();
      ctx.stroke();
      // Black rubber grip & center hub
      ctx.fillStyle = ink.text;
      ctx.beginPath();
      ctx.arc(53, 59, 21, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = ink.accent;
      ctx.beginPath();
      ctx.arc(53, 59, 10, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'radio': {
      // Slanted antenna
      ctx.strokeStyle = PALETTE.metal;
      ctx.lineWidth = 4.5;
      ctx.beginPath();
      ctx.moveTo(34, 42);
      ctx.lineTo(94, 18);
      ctx.stroke();
      ctx.fillStyle = ink.accent;
      ctx.strokeStyle = ink.text;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(96, 18, 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // Radio boxy body
      ctx.lineWidth = 4;
      ctx.fillStyle = PALETTE.hatBlue;
      roundedRectPath(ctx, 18, 42, 92, 62, 12);
      ctx.fill();
      ctx.stroke();
      // Frequency dial bar
      ctx.fillStyle = ink.surface;
      roundedRectPath(ctx, 28, 52, 72, 16, 4);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = ink.accent;
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.moveTo(68, 53);
      ctx.lineTo(68, 67);
      ctx.stroke();
      // Speaker grille dots
      ctx.fillStyle = ink.text;
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 4; c++) {
          ctx.beginPath();
          ctx.arc(32 + c * 9, 77 + r * 8, 2.3, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      // Tuning knob
      ctx.fillStyle = ink.sun;
      ctx.strokeStyle = ink.text;
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.arc(88, 86, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      break;
    }
    case 'rubber_stamp': {
      // Stamp ink impression at bottom
      ctx.fillStyle = ink.accent;
      roundedRectPath(ctx, 26, 94, 76, 12, 5);
      ctx.fill();
      // Wooden handle knob + neck
      ctx.fillStyle = PALETTE.wood;
      ctx.beginPath();
      ctx.arc(64, 34, 17, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      roundedRectPath(ctx, 54, 46, 20, 26, 6);
      ctx.fill();
      ctx.stroke();
      // Stamp wooden base + red rubber pad
      ctx.fillStyle = PALETTE.woodLight;
      roundedRectPath(ctx, 26, 68, 76, 18, 6);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = ink.accent;
      roundedRectPath(ctx, 30, 84, 68, 10, 3);
      ctx.fill();
      ctx.stroke();
      break;
    }
    case 'thermos': {
      // Steam wisps
      ctx.strokeStyle = ink.muted;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(54, 24);
      ctx.quadraticCurveTo(49, 17, 55, 12);
      ctx.moveTo(74, 24);
      ctx.quadraticCurveTo(79, 17, 73, 12);
      ctx.stroke();
      // Cap cup
      ctx.strokeStyle = ink.text;
      ctx.lineWidth = 4;
      ctx.fillStyle = PALETTE.metalLight;
      roundedRectPath(ctx, 44, 26, 40, 18, 7);
      ctx.fill();
      ctx.stroke();
      // Flask body
      ctx.fillStyle = ink.accent;
      roundedRectPath(ctx, 38, 44, 52, 64, 14);
      ctx.fill();
      ctx.stroke();
      // Cream insulated middle band
      ctx.fillStyle = ink.surface;
      ctx.fillRect(40, 62, 48, 22);
      ctx.strokeRect(40, 62, 48, 22);
      // Warm stripe
      ctx.fillStyle = ink.sun;
      ctx.fillRect(40, 69, 48, 8);
      break;
    }
    case 'carbon_paper': {
      // Bottom white copy sheet
      ctx.fillStyle = ink.surface;
      roundedRectPath(ctx, 40, 34, 64, 74, 6);
      ctx.fill();
      ctx.stroke();
      // Blue copy lines on bottom sheet
      ctx.strokeStyle = PALETTE.cyan;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(52, 68);
      ctx.lineTo(92, 68);
      ctx.moveTo(52, 82);
      ctx.lineTo(92, 82);
      ctx.moveTo(52, 96);
      ctx.lineTo(80, 96);
      ctx.stroke();
      // Top dark indigo carbon sheet
      ctx.strokeStyle = ink.text;
      ctx.lineWidth = 4;
      ctx.fillStyle = '#334E73';
      roundedRectPath(ctx, 22, 20, 62, 72, 6);
      ctx.fill();
      ctx.stroke();
      // White chalk header lines
      ctx.strokeStyle = ink.sun;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(34, 38);
      ctx.lineTo(72, 38);
      ctx.moveTo(34, 52);
      ctx.lineTo(66, 52);
      ctx.stroke();
      break;
    }
    case 'tally_counter': {
      // Top metal finger ring
      ctx.strokeStyle = PALETTE.metal;
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.arc(64, 28, 12, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = ink.text;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(64, 28, 15, 0, Math.PI * 2);
      ctx.stroke();
      // Side clicker thumb lever
      ctx.fillStyle = ink.accent;
      roundedRectPath(ctx, 92, 52, 16, 22, 5);
      ctx.fill();
      ctx.stroke();
      // Chrome circular counter body
      ctx.lineWidth = 4;
      ctx.fillStyle = PALETTE.metalLight;
      ctx.beginPath();
      ctx.arc(62, 72, 34, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // 4-digit black counter screen
      ctx.fillStyle = ink.text;
      roundedRectPath(ctx, 36, 61, 52, 22, 5);
      ctx.fill();
      ctx.fillStyle = ink.sun;
      ctx.font = `bold 15px ${fonts.title}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('0042', 62, 73);
      break;
    }
    case 'insulated_bag': {
      // Top carry handle arch
      ctx.strokeStyle = ink.text;
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.arc(64, 42, 18, Math.PI, 0);
      ctx.stroke();
      // Insulated box body
      ctx.lineWidth = 4;
      ctx.fillStyle = PALETTE.cyan;
      roundedRectPath(ctx, 22, 40, 84, 64, 12);
      ctx.fill();
      ctx.stroke();
      // Lid zipper seam
      ctx.fillStyle = '#4B9FC2';
      roundedRectPath(ctx, 22, 40, 84, 20, 10);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = ink.sun;
      ctx.fillRect(58, 56, 12, 9);
      ctx.strokeRect(58, 56, 12, 9);
      // Frost/cool snowflake emblem on front
      ctx.strokeStyle = ink.surface;
      ctx.lineWidth = 3.5;
      const cx = 64;
      const cy = 82;
      for (let i = 0; i < 3; i++) {
        const a = (i * Math.PI) / 3;
        ctx.beginPath();
        ctx.moveTo(cx - Math.cos(a) * 14, cy - Math.sin(a) * 14);
        ctx.lineTo(cx + Math.cos(a) * 14, cy + Math.sin(a) * 14);
        ctx.stroke();
      }
      break;
    }
    case 'spare_cell': {
      // Positive metal terminal cap
      ctx.fillStyle = PALETTE.metalLight;
      roundedRectPath(ctx, 49, 18, 30, 12, 4);
      ctx.fill();
      ctx.stroke();
      // Cylindrical battery jacket
      ctx.fillStyle = ink.accent;
      roundedRectPath(ctx, 34, 28, 60, 80, 10);
      ctx.fill();
      ctx.stroke();
      // Lower gold sleeve
      ctx.fillStyle = ink.sun;
      roundedRectPath(ctx, 36, 72, 56, 34, 8);
      ctx.fill();
      ctx.stroke();
      // Bold + sign and lightning bolt
      ctx.strokeStyle = ink.paper;
      ctx.lineWidth = 4.5;
      ctx.beginPath();
      ctx.moveTo(64, 38);
      ctx.lineTo(64, 56);
      ctx.moveTo(55, 47);
      ctx.lineTo(73, 47);
      ctx.stroke();
      ctx.fillStyle = ink.text;
      ctx.beginPath();
      ctx.moveTo(67, 76);
      ctx.lineTo(54, 90);
      ctx.lineTo(63, 90);
      ctx.lineTo(59, 103);
      ctx.lineTo(74, 87);
      ctx.lineTo(65, 87);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'folding_sign': {
      // Back A-frame leg
      ctx.strokeStyle = ink.text;
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(86, 28);
      ctx.lineTo(106, 104);
      ctx.stroke();
      // Front tilted yellow A-frame board
      ctx.lineWidth = 4;
      ctx.fillStyle = ink.sun;
      ctx.beginPath();
      ctx.moveTo(36, 26);
      ctx.lineTo(88, 26);
      ctx.lineTo(96, 104);
      ctx.lineTo(24, 104);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      // White plate + bold number
      ctx.fillStyle = ink.surface;
      ctx.fillRect(36, 40, 48, 38);
      ctx.strokeRect(36, 40, 48, 38);
      ctx.fillStyle = ink.accent;
      ctx.font = `bold 28px ${fonts.title}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('01', 60, 60);
      break;
    }
    case 'earplugs': {
      // Connecting curved cord
      ctx.strokeStyle = ink.text;
      ctx.lineWidth = 4.5;
      ctx.beginPath();
      ctx.moveTo(42, 76);
      ctx.bezierCurveTo(36, 112, 92, 112, 86, 76);
      ctx.stroke();
      // Left & right ergonomic foam earplugs
      for (const [cx, rot] of [[42, -0.3], [86, 0.3]] as const) {
        ctx.save();
        ctx.translate(cx, 56);
        ctx.rotate(rot);
        ctx.fillStyle = '#F28C28';
        ctx.strokeStyle = ink.text;
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(-13, 16);
        ctx.quadraticCurveTo(-15, -18, 0, -22);
        ctx.quadraticCurveTo(15, -18, 13, 16);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        // Inner soft highlight
        ctx.fillStyle = ink.sun;
        ctx.beginPath();
        ctx.ellipse(-4, -4, 3.5, 9, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      // Subtle muted sound wave slash at top center
      ctx.strokeStyle = ink.accent;
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.moveTo(56, 22);
      ctx.lineTo(72, 36);
      ctx.moveTo(72, 22);
      ctx.lineTo(56, 36);
      ctx.stroke();
      break;
    }
  }

  ctx.restore();
}

// ---------------------------------------------------------------------------
// Art Registry with LRU 24-entry portrait cache + vector relic icons
// ---------------------------------------------------------------------------

export class ReignsArtRegistry {
  private readonly portraits = new Map<string, HTMLCanvasElement>();
  private readonly vectorRelics = new Map<VectorRelicIcon, HTMLCanvasElement>();
  private readonly images = new Map<string, { img: HTMLImageElement; ready: boolean }>();
  private readonly megaphoneIcon: HTMLCanvasElement;
  private disposed = false;

  constructor(private readonly platform: GamePlatform, private readonly onAssetReady: () => void) {
    this.megaphoneIcon = platform.createCanvas();
    this.megaphoneIcon.width = 160;
    this.megaphoneIcon.height = 94;
    const ctx = this.megaphoneIcon.getContext('2d');
    if (ctx) {
      ctx.scale(0.5, 0.5);
      drawMegaphoneGraphic(ctx);
    }
  }

  getMegaphoneCanvas(): HTMLCanvasElement {
    return this.megaphoneIcon;
  }

  getPortraitCanvas(key: PortraitKey, expression: Expression = 'neutral'): HTMLCanvasElement {
    const cacheKey = `${key}:${expression}`;
    const existing = this.portraits.get(cacheKey);
    if (existing) {
      // Refresh LRU recency
      this.portraits.delete(cacheKey);
      this.portraits.set(cacheKey, existing);
      return existing;
    }
    if (this.portraits.size >= MAX_PORTRAIT_CACHE) {
      const oldestKey = this.portraits.keys().next().value;
      if (oldestKey !== undefined) {
        const evicted = this.portraits.get(oldestKey);
        if (evicted) evicted.width = evicted.height = 0;
        this.portraits.delete(oldestKey);
      }
    }
    const canvas = this.platform.createCanvas();
    canvas.width = 200;
    canvas.height = 200;
    const ctx = canvas.getContext('2d');
    if (ctx) drawPortrait(ctx, key, expression);
    this.portraits.set(cacheKey, canvas);
    return canvas;
  }

  getVectorRelicCanvas(icon: VectorRelicIcon): HTMLCanvasElement {
    const existing = this.vectorRelics.get(icon);
    if (existing) return existing;
    const canvas = this.platform.createCanvas();
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    if (ctx) drawVectorRelicIcon(ctx, icon);
    this.vectorRelics.set(icon, canvas);
    return canvas;
  }

  getItemImage(assetPath: string): HTMLImageElement | null {
    const existing = this.images.get(assetPath);
    if (existing) {
      return existing.ready ? existing.img : null;
    }
    const img = this.platform.createImage();
    const entry = { img, ready: false };
    this.images.set(assetPath, entry);
    img.onload = () => {
      img.onload = null;
      img.onerror = null;
      if (this.disposed || this.images.get(assetPath) !== entry) return;
      entry.ready = true;
      this.onAssetReady();
    };
    img.onerror = () => {
      img.onload = null;
      img.onerror = null;
    };
    img.src = this.platform.asset(assetPath);
    return entry.ready ? img : null;
  }

  drawRelicIcon(ctx: CanvasRenderingContext2D, iconPath: string, x: number, y: number, size: number): void {
    const vec = parseVectorRelicIcon(iconPath);
    if (vec) {
      ctx.drawImage(this.getVectorRelicCanvas(vec), x, y, size, size);
      return;
    }
    const img = this.getItemImage(iconPath);
    if (img) {
      ctx.drawImage(img, x, y, size, size);
    }
  }

  /**
   * Draws a pixel-art portrait sprite from art/portraits/<key>.png (if present)
   * with crisp nearest-neighbor scaling, slicing the 4-frame expression strip
   * (neutral=0, smirk=1, sweat=2, panic=3, blank=0, shout=3), or falling back
   * to the vector portrait.
   */
  drawPortraitToRect(
    ctx: CanvasRenderingContext2D,
    key: PortraitKey,
    expression: Expression,
    x: number,
    y: number,
    w: number,
    h: number,
  ): void {
    const pixelImg = this.getItemImage(`art/portraits/${key}.png`);
    if (pixelImg && pixelImg.width > 0 && pixelImg.height > 0) {
      ctx.save();
      ctx.imageSmoothingEnabled = false;
      if (pixelImg.width >= pixelImg.height * 4) {
        const frameW = Math.floor(pixelImg.width / 4);
        const col = expression === 'smirk'
          ? 1
          : expression === 'sweat'
            ? 2
            : expression === 'panic' || expression === 'shout'
              ? 3
              : 0;
        ctx.drawImage(pixelImg, col * frameW, 0, frameW, pixelImg.height, x, y, w, h);
      } else {
        ctx.drawImage(pixelImg, x, y, w, h);
      }
      ctx.restore();
      return;
    }
    const fallback = this.getPortraitCanvas(key, expression);
    ctx.drawImage(fallback, x, y, w, h);
  }

  /**
   * Draws a relic sticker icon, preferring art/relics/<relicId>.png pixel sprite
   * when present, then falling back to the legacy item PNG or vector icon.
   */
  drawRelicSprite(
    ctx: CanvasRenderingContext2D,
    relicId: string,
    fallbackIconPath: string,
    x: number,
    y: number,
    size: number,
  ): void {
    const pixelImg = this.getItemImage(`art/relics/${relicId}.png`);
    if (pixelImg && pixelImg.width > 0 && pixelImg.height > 0) {
      ctx.save();
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(pixelImg, x, y, size, size);
      ctx.restore();
      return;
    }
    this.drawRelicIcon(ctx, fallbackIconPath, x, y, size);
  }

  /** Loads a regional Ming pixel-painted backdrop from art/bg/<regionId>.png. */
  getRegionBackground(regionId: string): HTMLImageElement | null {
    return this.getItemImage(`art/bg/${regionId}.png`);
  }

  /** Loads optional tileable paper grain overlay from art/bg/paper_grain.png. */
  getPaperGrain(): HTMLImageElement | null {
    return this.getItemImage('art/bg/paper_grain.png');
  }

  /** Draws the 3-frame pixel megaphone sprite (idle=0, charging=1, blast=2). Returns true if drawn. */
  drawMegaphoneSprite(
    ctx: CanvasRenderingContext2D,
    state: 'idle' | 'charging' | 'blast',
    x: number,
    y: number,
    size: number,
  ): boolean {
    const img = this.getItemImage('art/ui/megaphone.png');
    if (!img || img.width <= 0 || img.height <= 0) return false;
    const frameW = img.width >= img.height * 3 ? Math.floor(img.width / 3) : img.width;
    const col = state === 'blast' ? 2 : state === 'charging' ? 1 : 0;
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(img, col * frameW, 0, frameW, img.height, x, y, size, size);
    ctx.restore();
    return true;
  }

  /** Draws the 4-frame stat pixel icon (physique=0, silver=1, network=2, authority=3). */
  drawStatIconSprite(
    ctx: CanvasRenderingContext2D,
    stat: 'physique' | 'silver' | 'network' | 'authority',
    x: number,
    y: number,
    size: number,
  ): boolean {
    const img = this.getItemImage('art/ui/stats.png');
    if (!img || img.width <= 0 || img.height <= 0) return false;
    const frameW = img.width >= img.height * 4 ? Math.floor(img.width / 4) : img.width;
    const col = stat === 'physique' ? 0 : stat === 'silver' ? 1 : stat === 'network' ? 2 : 3;
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(img, col * frameW, 0, frameW, img.height, x, y, size, size);
    ctx.restore();
    return true;
  }

  /** Loads the pixel CADPA 12+ compliance badge image. */
  getCadpaBadge(): HTMLImageElement | null {
    return this.getItemImage('art/ui/cadpa_12.png');
  }

  /** Loads the Ming woodblock pixel card-back image. */
  getCardBackImage(): HTMLImageElement | null {
    return this.getItemImage('art/ui/card_back.png');
  }

  /** Release cached offscreen portraits on low-memory warnings; they regenerate lazily. */
  trimMemory(): void {
    for (const canvas of this.portraits.values()) {
      canvas.width = canvas.height = 0;
    }
    this.portraits.clear();
  }

  dispose(): void {
    this.disposed = true;
    for (const canvas of this.portraits.values()) {
      canvas.width = canvas.height = 0;
    }
    this.portraits.clear();
    for (const canvas of this.vectorRelics.values()) {
      canvas.width = canvas.height = 0;
    }
    this.vectorRelics.clear();
    this.megaphoneIcon.width = this.megaphoneIcon.height = 0;
    for (const entry of this.images.values()) {
      entry.img.onload = null;
      entry.img.onerror = null;
    }
    this.images.clear();
  }
}

// ---------------------------------------------------------------------------
// Active Swipe Card Drawing
// ---------------------------------------------------------------------------

function formatChoiceCaution(choice: ChoiceView): { text: string; danger: boolean } | null {
  if (choice.boundary.length > 0) {
    const edges = choice.boundary.map((e) => `${SWIPE_STAT_LABELS[e.stat]}${e.edge === 'min' ? '归零' : '爆满'}`).join('、');
    return { text: `⚠ 触边预警：${edges}`, danger: true };
  }
  if (choice.risk?.armed) {
    if (isForeshadowGuaranteed(choice)) {
      return { text: `⚠ ${choice.risk.warning}`, danger: true };
    }
    if (choice.risk.chancePct !== undefined) {
      return { text: `⚠ 风险 ${choice.risk.chancePct}% · ${choice.risk.warning}`, danger: true };
    }
    return { text: `⚠ 风险已武装 · ${choice.risk.warning}`, danger: true };
  }
  if (choice.protectedBy) {
    return { text: '🛡 防疫手册将自动护持一次', danger: false };
  }
  if (choice.risk) {
    return { text: `线索：${choice.risk.warning}`, danger: false };
  }
  return null;
}

export function drawActiveSwipeCard(
  ctx: CanvasRenderingContext2D,
  box: { left: number; top: number; width: number; height: number },
  activeCard: ActiveCardView,
  drag: SwipeDragVisual,
  cssScale: number,
  art: ReignsArtRegistry,
  relicIcons: ReadonlyMap<string, string>,
): void {
  const px = (cssPx: number): number => Math.ceil(cssPx * cssScale);
  const marginX = px(10);
  const cardW = Math.max(px(180), box.width - marginX * 2);
  const cardH = Math.max(px(200), box.height - px(12));
  const baseX = box.left + (box.width - cardW) / 2;
  const baseY = box.top + (box.height - cardH) / 2;
  const radius = px(14);

  ctx.save();

  // Backing deck card for stack depth
  ctx.fillStyle = ink.sunSoft;
  ctx.strokeStyle = ink.text;
  ctx.lineWidth = px(1.5);
  roundedRectPath(ctx, baseX + px(5), baseY + px(7), cardW, cardH, radius);
  ctx.fill();
  ctx.stroke();

  // Active card transform
  const cx = baseX + cardW / 2 + drag.offsetX;
  const cy = baseY + cardH / 2 + drag.offsetY;
  ctx.translate(cx, cy);
  ctx.rotate(drag.rotationRad);
  ctx.translate(-cardW / 2, -cardH / 2);

  // Hard comic drop shadow
  ctx.fillStyle = ink.text;
  roundedRectPath(ctx, px(4), px(6), cardW, cardH, radius);
  ctx.fill();

  const isGolden = activeCard.isGolden;
  const hasHijack = activeCard.activeHijack !== null;
  const isBoss = Boolean(activeCard.card.isBoss);
  const previewSide = drag.previewSide;
  const expression = resolveActiveCardExpression(activeCard, previewSide, null);
  const isDangerPreview = expression === 'panic';

  ctx.fillStyle = isGolden ? '#FFF7D6' : hasHijack ? ink.sunSoft : ink.surface;
  ctx.strokeStyle = isDangerPreview ? ink.accent : isGolden ? '#C88A14' : ink.text;
  ctx.lineWidth = px(isGolden || isDangerPreview ? 3 : 2.5);
  roundedRectPath(ctx, 0, 0, cardW, cardH, radius);
  ctx.fill();
  ctx.stroke();

  if (isGolden) {
    ctx.strokeStyle = ink.sun;
    ctx.lineWidth = px(2);
    roundedRectPath(ctx, px(4), px(4), cardW - px(8), cardH - px(8), Math.max(4, radius - px(3)));
    ctx.stroke();
  }

  // Top header pill: speaker + year/boss/arc tag
  const pad = px(12);
  const pillH = px(28);
  ctx.fillStyle = isBoss ? ink.accent : isGolden ? '#F7C948' : ink.sun;
  ctx.strokeStyle = ink.text;
  ctx.lineWidth = px(1.5);
  roundedRectPath(ctx, pad, pad, cardW - pad * 2, pillH, px(8));
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = isBoss ? ink.accentInk : ink.text;
  ctx.font = `bold ${px(13)}px ${fonts.title}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  const badgeText = activeCard.card.yearLabel
    ? `${activeCard.card.yearLabel} · ${activeCard.card.speakerName}`
    : activeCard.card.speakerName;
  ctx.fillText(badgeText, pad + px(10), pad + pillH / 2, cardW * 0.58);

  let rightBadge = '';
  if (hasHijack) rightBadge = `✨ ${activeCard.activeHijack!.relicName}介入`;
  else if (isGolden) rightBadge = '★ 羁绊金卡';
  else if (activeCard.card.arc) rightBadge = `短剧 ${activeCard.card.arc.beat}/${activeCard.card.arc.length}`;
  else if (isBoss) rightBadge = '★ 史事节点';

  if (rightBadge) {
    ctx.textAlign = 'right';
    ctx.fillStyle = isBoss ? ink.sun : ink.accent;
    ctx.font = `bold ${px(12)}px ${fonts.title}`;
    ctx.fillText(rightBadge, cardW - pad - px(10), pad + pillH / 2, cardW * 0.42);
  }

  // Compute exact prompt height first (>= 16 CSS px!) so prompt never clips on Turn 1 or 320px screens
  const promptSize = px(16);
  const promptLineH = px(22);
  ctx.font = `normal ${promptSize}px ${fonts.body}`;
  const lines = wrapText(ctx, activeCard.card.prompt, cardW - pad * 2);
  const promptBlockH = Math.max(px(46), lines.length * promptLineH + px(8));

  const headerBottom = pad + pillH + px(6);
  const bottomReserve = pad + promptBlockH + px(4);
  const portraitAreaH = Math.max(px(76), cardH - headerBottom - bottomReserve);
  const portraitSize = Math.min(cardW * 0.56, portraitAreaH, px(168));
  const portraitX = (cardW - portraitSize) / 2;
  const portraitY = headerBottom + (portraitAreaH - portraitSize) / 2;

  const portraitCanvas = art.getPortraitCanvas(activeCard.card.portraitKey, expression);
  ctx.drawImage(portraitCanvas, portraitX, portraitY, portraitSize, portraitSize);

  // Corner badge for hijacking relic (supports both PNG & vector:* icons)
  if (activeCard.activeHijack) {
    const iconPath = relicIcons.get(activeCard.activeHijack.relicId);
    if (iconPath) {
      const s = px(42);
      const bx = portraitX + portraitSize - s * 0.72;
      const by = portraitY + portraitSize - s * 0.95;
      ctx.fillStyle = ink.paper;
      ctx.strokeStyle = ink.text;
      ctx.lineWidth = px(1.5);
      roundedRectPath(ctx, bx, by, s, s, px(8));
      ctx.fill();
      ctx.stroke();
      art.drawRelicIcon(ctx, iconPath, bx + px(2), by + px(2), s - px(4));
    }
  }

  // Prompt text block
  const promptTop = headerBottom + portraitAreaH + px(2);
  ctx.fillStyle = ink.text;
  ctx.font = `normal ${promptSize}px ${fonts.body}`;
  ctx.textBaseline = 'top';
  ctx.textAlign = 'center';
  const totalTextH = lines.length * promptLineH;
  const startY = promptTop + Math.max(0, (cardH - pad - promptTop - totalTextH) / 2);
  for (let i = 0; i < lines.length; i++) {
    ctx.fillText(lines[i]!, cardW / 2, startY + i * promptLineH);
  }

  // Drag / hover choice preview stamp overlay
  const absX = Math.abs(drag.offsetX);
  const dragRatio = Math.min(1, Math.max(0, (absX - px(8)) / Math.max(1, drag.thresholdX * 0.72)));
  const activePreviewSide = absX > px(8) ? (drag.offsetX < 0 ? 'left' : 'right') : previewSide;
  const alpha = absX > px(8) ? dragRatio : previewSide ? 0.96 : 0;

  if (alpha > 0.02 && activePreviewSide) {
    const choice = activePreviewSide === 'left' ? activeCard.left : activeCard.right;
    const isHijackedSide = activeCard.activeHijack?.side === activePreviewSide;
    const caution = formatChoiceCaution(choice);

    ctx.save();
    ctx.globalAlpha = alpha;
    const stampW = cardW - pad * 2;
    const stampH = caution ? px(66) : px(46);
    // Anchor preview stamp below the portrait area so comic facial expressions stay visible.
    const stampY = Math.max(headerBottom + portraitAreaH - px(4), cardH - pad - stampH);
    ctx.fillStyle = caution?.danger ? ink.accent : isHijackedSide ? ink.sun : ink.text;
    ctx.strokeStyle = caution?.danger ? ink.sun : isHijackedSide ? ink.accent : ink.sun;
    ctx.lineWidth = px(2);
    roundedRectPath(ctx, pad, stampY, stampW, stampH, px(10));
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = caution?.danger ? ink.accentInk : isHijackedSide ? ink.text : ink.paper;
    ctx.font = `bold ${px(16)}px ${fonts.title}`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = activePreviewSide === 'left' ? 'left' : 'right';
    const stampLabel = activePreviewSide === 'left' ? `◀ ${choice.label}` : `${choice.label} ▶`;
    const labelY = caution ? stampY + px(22) : stampY + stampH / 2;
    ctx.fillText(
      stampLabel,
      activePreviewSide === 'left' ? pad + px(12) : cardW - pad - px(12),
      labelY,
      stampW - px(24),
    );

    if (caution) {
      ctx.font = `bold ${px(12)}px ${fonts.body}`;
      ctx.fillStyle = caution.danger ? ink.sun : isHijackedSide ? ink.accent : ink.sunSoft;
      ctx.fillText(
        caution.text,
        activePreviewSide === 'left' ? pad + px(12) : cardW - pad - px(12),
        stampY + px(48),
        stampW - px(24),
      );
    }
    ctx.restore();
  }

  ctx.restore();
}
