import { drawMegaphoneGraphic } from '../home';
import type { GamePlatform } from '../platform';
import { fonts, ink } from '../ui';
import type { ActiveCardView } from './types';

export interface SwipeDragVisual {
  offsetX: number;
  offsetY: number;
  rotationRad: number;
  thresholdX: number;
  flyingSide: 'left' | 'right' | 'megaphone' | null;
}

const PALETTE = {
  skin: '#F7D7B5',
  hatBlue: '#486581',
  robeSlate: '#5A6772',
  jade: '#5C8D76',
  straw: '#E9C46A',
  wood: '#9C6644',
} as const;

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

function drawPortrait(ctx: CanvasRenderingContext2D, key: string): void {
  // Draws a clean 200x200 comic bust in A「爆笑开播」ink & flat fill style.
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.strokeStyle = ink.text;
  ctx.lineWidth = 4;

  // Soft sunny backdrop circle
  ctx.fillStyle = key === 'edict' ? ink.sunSoft : key === 'bandit' ? '#F6D6CF' : ink.paper;
  ctx.beginPath();
  ctx.arc(100, 100, 82, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = ink.line;
  ctx.stroke();

  ctx.strokeStyle = ink.text;
  ctx.lineWidth = 4;

  if (key === 'edict') {
    // Official scroll / crisis notice
    ctx.fillStyle = ink.sun;
    roundedRectPath(ctx, 44, 42, 112, 116, 10);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = ink.accent;
    roundedRectPath(ctx, 36, 36, 128, 20, 8);
    ctx.fill();
    ctx.stroke();
    roundedRectPath(ctx, 36, 144, 128, 20, 8);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(64, 78);
    ctx.lineTo(136, 78);
    ctx.moveTo(64, 100);
    ctx.lineTo(126, 100);
    ctx.moveTo(64, 122);
    ctx.lineTo(114, 122);
    ctx.stroke();
    ctx.fillStyle = ink.accent;
    ctx.fillRect(114, 108, 22, 22);
    ctx.strokeRect(114, 108, 22, 22);
    ctx.restore();
    return;
  }

  // Shoulders / robe
  const robeColor =
    key === 'magistrate' ? ink.accent
    : key === 'patrol' || key === 'soldier' ? PALETTE.hatBlue
    : key === 'doctor' ? PALETTE.jade
    : key === 'merchant' || key === 'clerk' ? ink.sun
    : key === 'bandit' ? '#584B49'
    : key === 'taoist' ? '#6D597A'
    : key === 'scholar' ? '#4F6D7A'
    : key === 'craftsman' ? PALETTE.wood
    : key === 'beggar' ? '#9B8F7E'
    : PALETTE.robeSlate;

  ctx.fillStyle = robeColor;
  ctx.beginPath();
  ctx.moveTo(40, 174);
  ctx.quadraticCurveTo(46, 126, 100, 126);
  ctx.quadraticCurveTo(154, 126, 160, 174);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Collar V-line
  ctx.fillStyle = ink.surface;
  ctx.beginPath();
  ctx.moveTo(82, 128);
  ctx.lineTo(100, 152);
  ctx.lineTo(118, 128);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Head
  ctx.fillStyle = PALETTE.skin;
  ctx.beginPath();
  ctx.arc(100, 92, 34, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Character-specific headgear & expression
  if (key === 'magistrate') {
    // Official winged black cap
    ctx.fillStyle = ink.text;
    roundedRectPath(ctx, 68, 46, 64, 24, 8);
    ctx.fill();
    roundedRectPath(ctx, 32, 54, 136, 9, 4);
    ctx.fill();
    // Frown eyebrows & moustache
    ctx.beginPath();
    ctx.moveTo(80, 82);
    ctx.lineTo(94, 87);
    ctx.moveTo(120, 82);
    ctx.lineTo(106, 87);
    ctx.stroke();
    ctx.fillStyle = ink.text;
    ctx.beginPath();
    ctx.arc(88, 92, 3.5, 0, Math.PI * 2);
    ctx.arc(112, 92, 3.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(84, 110);
    ctx.quadraticCurveTo(100, 102, 116, 110);
    ctx.stroke();
  } else if (key === 'clerk' || key === 'merchant') {
    // Round melon cap + crafty grin
    ctx.fillStyle = ink.text;
    ctx.beginPath();
    ctx.arc(100, 62, 32, Math.PI, 0);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = ink.sun;
    ctx.beginPath();
    ctx.arc(100, 34, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(87, 90, 5, Math.PI, 0);
    ctx.arc(113, 90, 5, Math.PI, 0);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(88, 107);
    ctx.quadraticCurveTo(104, 115, 116, 103);
    ctx.stroke();
    // Tiny abacus / coin prop
    ctx.fillStyle = PALETTE.wood;
    ctx.fillRect(128, 132, 36, 26);
    ctx.strokeRect(128, 132, 36, 26);
  } else if (key === 'farmer') {
    // Straw conical hat
    ctx.fillStyle = PALETTE.straw;
    ctx.beginPath();
    ctx.moveTo(42, 70);
    ctx.lineTo(100, 32);
    ctx.lineTo(158, 70);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = ink.text;
    ctx.beginPath();
    ctx.arc(88, 92, 3, 0, Math.PI * 2);
    ctx.arc(112, 92, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(90, 109);
    ctx.quadraticCurveTo(100, 104, 110, 109);
    ctx.stroke();
  } else if (key === 'doctor') {
    // Topknot + white beard
    ctx.fillStyle = ink.surface;
    ctx.beginPath();
    ctx.arc(100, 56, 14, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(82, 110);
    ctx.quadraticCurveTo(100, 142, 118, 110);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = ink.text;
    ctx.beginPath();
    ctx.arc(88, 90, 3.2, 0, Math.PI * 2);
    ctx.arc(112, 90, 3.2, 0, Math.PI * 2);
    ctx.fill();
  } else if (key === 'patrol' || key === 'soldier') {
    // Helmet / guard cap
    ctx.fillStyle = key === 'soldier' ? '#7D8B99' : ink.text;
    ctx.beginPath();
    ctx.arc(100, 66, 36, Math.PI, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = ink.accent;
    ctx.fillRect(96, 24, 8, 14);
    ctx.strokeRect(96, 24, 8, 14);
    ctx.fillStyle = ink.text;
    ctx.beginPath();
    ctx.arc(87, 92, 3.5, 0, Math.PI * 2);
    ctx.arc(113, 92, 3.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(88, 109);
    ctx.lineTo(112, 109);
    ctx.stroke();
  } else if (key === 'kid') {
    // Twin buns
    ctx.fillStyle = ink.text;
    ctx.beginPath();
    ctx.arc(68, 64, 12, 0, Math.PI * 2);
    ctx.arc(132, 64, 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(88, 92, 4, 0, Math.PI * 2);
    ctx.arc(112, 92, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(100, 105, 8, 0, Math.PI);
    ctx.stroke();
  } else if (key === 'bandit') {
    // Bandana + sneaky scar eyebrow
    ctx.fillStyle = ink.accent;
    ctx.beginPath();
    ctx.arc(100, 68, 35, Math.PI, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = ink.text;
    ctx.beginPath();
    ctx.moveTo(78, 84);
    ctx.lineTo(95, 89);
    ctx.moveTo(122, 84);
    ctx.lineTo(105, 89);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(88, 93, 3.5, 0, Math.PI * 2);
    ctx.arc(112, 93, 3.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(86, 111);
    ctx.lineTo(114, 106);
    ctx.stroke();
  } else if (key === 'taoist') {
    // Tall Taoist crown + raised eyebrow
    ctx.fillStyle = ink.text;
    roundedRectPath(ctx, 84, 34, 32, 30, 6);
    ctx.fill();
    ctx.fillStyle = ink.sun;
    ctx.beginPath();
    ctx.arc(100, 49, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = ink.text;
    ctx.beginPath();
    ctx.arc(88, 92, 3.2, 0, Math.PI * 2);
    ctx.arc(112, 92, 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(88, 109);
    ctx.quadraticCurveTo(100, 118, 112, 109);
    ctx.stroke();
  } else if (key === 'scholar') {
    // Square Confucian scholar cap (方巾) + spectacles
    ctx.fillStyle = ink.text;
    roundedRectPath(ctx, 68, 42, 64, 24, 5);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = ink.sunSoft;
    ctx.fillRect(68, 60, 64, 6);
    ctx.strokeStyle = ink.text;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(87, 92, 9, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(113, 92, 9, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(96, 92);
    ctx.lineTo(104, 92);
    ctx.stroke();
    ctx.fillStyle = ink.text;
    ctx.beginPath();
    ctx.arc(87, 92, 2.8, 0, Math.PI * 2);
    ctx.arc(113, 92, 2.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(90, 110);
    ctx.quadraticCurveTo(100, 115, 110, 110);
    ctx.stroke();
  } else if (key === 'craftsman') {
    // Cloth headband + determined brow + pencil/ruler behind ear
    ctx.fillStyle = ink.text;
    ctx.beginPath();
    ctx.arc(100, 66, 35, Math.PI, 0);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = ink.sun;
    roundedRectPath(ctx, 64, 58, 72, 12, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = ink.text;
    ctx.beginPath();
    ctx.arc(88, 92, 3.8, 0, Math.PI * 2);
    ctx.arc(112, 92, 3.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(80, 82);
    ctx.lineTo(95, 84);
    ctx.moveTo(120, 82);
    ctx.lineTo(105, 84);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(100, 106, 9, 0.1 * Math.PI, 0.9 * Math.PI);
    ctx.stroke();
  } else if (key === 'beggar') {
    // Messy hair tuft + patched grin
    ctx.fillStyle = ink.text;
    ctx.beginPath();
    ctx.arc(100, 68, 35, Math.PI, 0);
    ctx.lineTo(128, 56);
    ctx.lineTo(116, 46);
    ctx.lineTo(100, 54);
    ctx.lineTo(84, 46);
    ctx.lineTo(72, 58);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = ink.text;
    ctx.beginPath();
    ctx.arc(88, 92, 3.8, 0, Math.PI * 2);
    ctx.arc(112, 92, 3.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(100, 104, 11, 0.05 * Math.PI, 0.95 * Math.PI);
    ctx.stroke();
  } else {
    // Protagonist / default traveler with bright eyes & megaphone aura
    ctx.fillStyle = ink.text;
    ctx.beginPath();
    ctx.arc(100, 68, 35, Math.PI, 0);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = ink.text;
    ctx.beginPath();
    ctx.arc(88, 92, 4, 0, Math.PI * 2);
    ctx.arc(112, 92, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(100, 104, 10, 0.1 * Math.PI, 0.9 * Math.PI);
    ctx.stroke();
  }

  ctx.restore();
}

export class ReignsArtRegistry {
  private readonly portraits = new Map<string, HTMLCanvasElement>();
  private readonly images = new Map<string, HTMLImageElement>();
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

  getPortraitCanvas(key: string): HTMLCanvasElement {
    const existing = this.portraits.get(key);
    if (existing) return existing;
    const canvas = this.platform.createCanvas();
    canvas.width = 200;
    canvas.height = 200;
    const ctx = canvas.getContext('2d');
    if (ctx) drawPortrait(ctx, key);
    this.portraits.set(key, canvas);
    return canvas;
  }

  getItemImage(assetPath: string): HTMLImageElement | null {
    const existing = this.images.get(assetPath);
    if (existing) return existing.complete && existing.naturalWidth > 0 ? existing : null;
    const img = this.platform.createImage();
    this.images.set(assetPath, img);
    img.onload = () => {
      if (!this.disposed) this.onAssetReady();
    };
    img.src = this.platform.asset(assetPath);
    return null;
  }

  dispose(): void {
    this.disposed = true;
    for (const canvas of this.portraits.values()) {
      canvas.width = canvas.height = 0;
    }
    this.portraits.clear();
    this.megaphoneIcon.width = this.megaphoneIcon.height = 0;
    for (const img of this.images.values()) {
      img.onload = null;
      img.onerror = null;
    }
    this.images.clear();
  }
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
  const marginX = px(12);
  const cardW = Math.max(px(180), box.width - marginX * 2);
  const cardH = Math.max(px(220), box.height - px(16));
  const baseX = box.left + (box.width - cardW) / 2;
  const baseY = box.top + (box.height - cardH) / 2;
  const radius = px(14);

  ctx.save();

  // Backing deck cards (static stack feel)
  ctx.fillStyle = ink.sunSoft;
  ctx.strokeStyle = ink.text;
  ctx.lineWidth = px(1.5);
  roundedRectPath(ctx, baseX + px(6), baseY + px(8), cardW, cardH, radius);
  ctx.fill();
  ctx.stroke();

  // Foreground active card with transform
  const cx = baseX + cardW / 2 + drag.offsetX;
  const cy = baseY + cardH / 2 + drag.offsetY;
  ctx.translate(cx, cy);
  ctx.rotate(drag.rotationRad);
  ctx.translate(-cardW / 2, -cardH / 2);

  // Hard comic shadow
  ctx.fillStyle = ink.text;
  roundedRectPath(ctx, px(4), px(6), cardW, cardH, radius);
  ctx.fill();

  // Card body surface
  const isGolden = activeCard.isGolden || Boolean(activeCard.card.isGolden);
  const isHighlighted = activeCard.megaphoneActive || activeCard.activeHijack !== null || isGolden;
  ctx.fillStyle = activeCard.megaphoneActive
    ? '#FFF3D6'
    : isGolden
      ? '#FFF7D6'
      : activeCard.activeHijack
        ? ink.sunSoft
        : ink.surface;
  ctx.strokeStyle = activeCard.megaphoneActive ? ink.accent : isGolden ? '#C88A14' : ink.text;
  ctx.lineWidth = px(activeCard.megaphoneActive || isGolden ? 3 : 2.5);
  roundedRectPath(ctx, 0, 0, cardW, cardH, radius);
  ctx.fill();
  ctx.stroke();
  if (isGolden && !activeCard.megaphoneActive) {
    ctx.strokeStyle = ink.sun;
    ctx.lineWidth = px(2);
    roundedRectPath(ctx, px(4), px(4), cardW - px(8), cardH - px(8), Math.max(4, radius - px(3)));
    ctx.stroke();
  }

  // Top header pill: speaker + year/boss tag
  const pad = px(14);
  const pillH = px(28);
  ctx.fillStyle = activeCard.card.isBoss ? ink.accent : isGolden ? '#F7C948' : ink.sun;
  ctx.strokeStyle = ink.text;
  ctx.lineWidth = px(1.5);
  roundedRectPath(ctx, pad, pad, cardW - pad * 2, pillH, px(8));
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = activeCard.card.isBoss ? ink.accentInk : ink.text;
  ctx.font = `700 ${px(13)}px ${fonts.title}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  const badgeText = activeCard.card.yearLabel
    ? `${activeCard.card.yearLabel} · ${activeCard.card.speakerName}`
    : activeCard.card.speakerName;
  ctx.fillText(badgeText, pad + px(10), pad + pillH / 2);

  if (activeCard.megaphoneActive || activeCard.activeHijack || isGolden) {
    ctx.textAlign = 'right';
    ctx.fillStyle = activeCard.card.isBoss ? ink.sun : ink.accent;
    ctx.font = `800 ${px(12)}px ${fonts.title}`;
    const rightBadge = activeCard.megaphoneActive
      ? '📢 大喇叭接管'
      : activeCard.activeHijack
        ? activeCard.activeHijack.consumesCharge
          ? `✨ 介入·耗1${activeCard.activeHijack.chargeLabel ?? '次'}`
          : '✨ 词条介入'
        : '★ 羁绊金卡';
    ctx.fillText(rightBadge, cardW - pad - px(10), pad + pillH / 2);
  }

  // Portrait area
  const headerBottom = pad + pillH + px(8);
  const textReserve = px(92);
  const portraitAreaH = Math.max(px(84), cardH - headerBottom - textReserve - pad);
  const portraitSize = Math.min(cardW * 0.56, portraitAreaH);
  const portraitX = (cardW - portraitSize) / 2;
  const portraitY = headerBottom + (portraitAreaH - portraitSize) / 2;
  const portraitCanvas = art.getPortraitCanvas(activeCard.card.portraitKey);
  ctx.drawImage(portraitCanvas, portraitX, portraitY, portraitSize, portraitSize);

  // Small corner badge for hijacking relic or active megaphone
  if (activeCard.megaphoneActive) {
    const icon = art.getMegaphoneCanvas();
    const bw = px(64);
    const bh = px(38);
    ctx.drawImage(icon, portraitX + portraitSize - bw * 0.7, portraitY + portraitSize - bh, bw, bh);
  } else if (activeCard.activeHijack) {
    const iconPath = relicIcons.get(activeCard.activeHijack.relicId);
    const itemImg = iconPath ? art.getItemImage(iconPath) : null;
    if (itemImg) {
      const s = px(44);
      ctx.fillStyle = ink.paper;
      ctx.strokeStyle = ink.text;
      ctx.lineWidth = px(1.5);
      roundedRectPath(ctx, portraitX + portraitSize - s * 0.75, portraitY + portraitSize - s, s, s, px(8));
      ctx.fill();
      ctx.stroke();
      ctx.drawImage(itemImg, portraitX + portraitSize - s * 0.75 + px(3), portraitY + portraitSize - s + px(3), s - px(6), s - px(6));
    }
  }

  // Prompt text (natural Chinese, >= 16 CSS px)
  const promptTop = headerBottom + portraitAreaH + px(6);
  const promptSize = px(16);
  const promptLineH = px(23);
  ctx.fillStyle = ink.text;
  ctx.font = `600 ${promptSize}px ${fonts.body}`;
  ctx.textBaseline = 'top';
  ctx.textAlign = 'center';
  const lines = wrapText(ctx, activeCard.card.prompt, cardW - pad * 2);
  const totalTextH = lines.length * promptLineH;
  const startY = promptTop + Math.max(0, (textReserve - totalTextH) / 2);
  for (let i = 0; i < lines.length; i++) {
    ctx.fillText(lines[i]!, cardW / 2, startY + i * promptLineH);
  }

  // Drag choice stamp overlay (revealed dynamically as card tilts left or right)
  const absX = Math.abs(drag.offsetX);
  const revealRatio = Math.min(1, Math.max(0, (absX - px(10)) / Math.max(1, drag.thresholdX * 0.75)));
  if (revealRatio > 0.02 && drag.flyingSide !== 'megaphone') {
    const side = drag.offsetX < 0 ? 'left' : 'right';
    const choice = side === 'left' ? activeCard.left : activeCard.right;
    const isHijackedSide = activeCard.activeHijack?.side === side;
    ctx.save();
    ctx.globalAlpha = revealRatio;
    const stampW = cardW - pad * 2;
    const stampH = px(48);
    const stampY = headerBottom + px(8);
    ctx.fillStyle = isHijackedSide ? ink.sun : ink.text;
    ctx.strokeStyle = isHijackedSide ? ink.accent : ink.sun;
    ctx.lineWidth = px(2);
    roundedRectPath(ctx, pad, stampY, stampW, stampH, px(10));
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = isHijackedSide ? ink.text : ink.paper;
    ctx.font = `800 ${px(16)}px ${fonts.title}`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = side === 'left' ? 'left' : 'right';
    const stampLabel = side === 'left' ? `◀ ${choice.label}` : `${choice.label} ▶`;
    ctx.fillText(
      stampLabel,
      side === 'left' ? pad + px(14) : cardW - pad - px(14),
      stampY + stampH / 2,
      stampW - px(28),
    );
    ctx.restore();
  } else if (!isHighlighted || absX <= px(10)) {
    // Subtle corner directional hints while idle so players always know left/right swipe actions
    ctx.save();
    ctx.globalAlpha = 0.7;
    ctx.font = `600 ${px(12)}px ${fonts.body}`;
    ctx.textBaseline = 'bottom';
    ctx.fillStyle = ink.muted;
    ctx.textAlign = 'left';
    ctx.fillText(`◀ ${activeCard.left.label}`, pad, cardH - px(10), cardW * 0.45);
    ctx.textAlign = 'right';
    ctx.fillText(`${activeCard.right.label} ▶`, cardW - pad, cardH - px(10), cardW * 0.45);
    ctx.restore();
  }

  ctx.restore();
}
