import type { GamePlatform } from '../platform';
import { fonts, ink } from '../ui';
import { drawPortrait } from './art';
import { SWIPE_STATS, SWIPE_STAT_LABELS, type ReignsBulletinModel } from './types';

const WIDTH = 750;
const HEIGHT = 600;
const INSET = 38;
const INNER_WIDTH = WIDTH - INSET * 2;

function roundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, width: number, maxLines: number): string[] | null {
  const lines: string[] = [];
  let line = '';
  for (const character of text) {
    if (character === '\n' || (line !== '' && ctx.measureText(line + character).width > width)) {
      if (lines.length + 1 >= maxLines) return null;
      lines.push(line);
      line = '';
    }
    if (character !== '\n') line += character;
  }
  lines.push(line);
  return lines;
}

function truncateWrapped(ctx: CanvasRenderingContext2D, text: string, width: number, maxLines: number): string[] {
  const lines: string[] = [];
  let line = '';
  const chars = [...text];
  for (let index = 0; index < chars.length; index++) {
    const ch = chars[index]!;
    if (ch === '\n') {
      if (lines.length + 1 >= maxLines) {
        let trimmed = line;
        while (trimmed.length > 0 && ctx.measureText(`${trimmed}…`).width > width) trimmed = trimmed.slice(0, -1);
        lines.push(`${trimmed}…`);
        return lines;
      }
      lines.push(line);
      line = '';
      continue;
    }
    if (line !== '' && ctx.measureText(line + ch).width > width) {
      if (lines.length + 1 >= maxLines) {
        let trimmed = line;
        while (trimmed.length > 0 && ctx.measureText(`${trimmed}…`).width > width) trimmed = trimmed.slice(0, -1);
        lines.push(`${trimmed}…`);
        return lines;
      }
      lines.push(line);
      line = ch;
    } else {
      line += ch;
    }
  }
  lines.push(line);
  return lines;
}

function safeWeight(weight: number | 'normal' | 'bold'): 'normal' | 'bold' {
  if (weight === 'normal' || weight === 'bold') return weight;
  return weight >= 700 ? 'bold' : 'normal';
}

function fitWrapped(
  ctx: CanvasRenderingContext2D,
  text: string,
  width: number,
  height: number,
  maxLines: number,
  maxSize: number,
  minSize: number,
  weight: number | 'normal' | 'bold' = 'normal',
): { lines: string[]; size: number; step: number } {
  const normalized = text.trim().replace(/\r\n?/g, '\n');
  const fontWeight = safeWeight(weight);
  const family = fontWeight === 'bold' ? fonts.title : fonts.body;
  for (let size = maxSize; size >= minSize; size -= 2) {
    const step = Math.ceil(size * 1.24);
    const allowedLines = Math.min(maxLines, Math.floor(height / step));
    if (allowedLines < 1) continue;
    ctx.font = `${fontWeight} ${size}px ${family}`;
    const lines = wrapText(ctx, normalized, width, allowedLines);
    if (lines) return { lines, size, step };
  }
  // Safe fallback for unexpectedly wide device system fonts so sharing never crashes on mobile.
  const step = Math.ceil(minSize * 1.24);
  const allowedLines = Math.max(1, Math.min(maxLines, Math.floor(height / step)));
  ctx.font = `${fontWeight} ${minSize}px ${family}`;
  return { lines: truncateWrapped(ctx, normalized, width, allowedLines), size: minSize, step };
}

function drawFittedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  width: number,
  height: number,
  maxLines: number,
  maxSize: number,
  minSize: number,
  weight: number | 'normal' | 'bold' = 'normal',
  align: CanvasTextAlign = 'left',
  centerVertical = false,
): number {
  const fitted = fitWrapped(ctx, text, width, height, maxLines, maxSize, minSize, weight);
  const fontWeight = safeWeight(weight);
  const family = fontWeight === 'bold' ? fonts.title : fonts.body;
  ctx.font = `${fontWeight} ${fitted.size}px ${family}`;
  ctx.textAlign = align;
  ctx.textBaseline = 'top';
  const totalHeight = fitted.lines.length * fitted.step;
  const startY = centerVertical ? y + Math.max(0, Math.floor((height - totalHeight) / 2)) : y;
  const drawX = align === 'center' ? x + width / 2 : align === 'right' ? x + width : x;
  fitted.lines.forEach((line, index) => {
    ctx.fillText(line, drawX, startY + index * fitted.step);
  });
  return totalHeight;
}

/**
 * Renders the 750x600 《大明奇葩号外》 broadside share card strictly from ReignsBulletinModel.
 * Margins on all 4 sides are >= 36px (INSET = 38px). Shares drawPortrait with art.ts.
 */
export function drawReignsReportCard(platform: GamePlatform, board: ReignsBulletinModel): HTMLCanvasElement {
  const canvas = platform.createCanvas();
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法绘制《大明奇葩号外》分享图。');

  const isVictory = board.stamp.kind === 'victory';

  // 1. Warm broadside paper base
  ctx.fillStyle = ink.paper;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  // Subtle corner broadside ticks strictly outside or on margin boundary (>= 36px)
  ctx.strokeStyle = ink.line;
  ctx.lineWidth = 2;
  ctx.strokeRect(INSET - 2, INSET - 2, INNER_WIDTH + 4, HEIGHT - INSET * 2 + 4);

  // 2. Masthead band (y = 38..92)
  ctx.fillStyle = isVictory ? ink.sun : ink.sunSoft;
  ctx.strokeStyle = ink.text;
  ctx.lineWidth = 3;
  roundedRect(ctx, INSET, INSET, INNER_WIDTH, 54, 8);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = ink.text;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.font = `bold 36px ${fonts.title}`;
  ctx.fillText(board.masthead, INSET + 14, INSET + 28);

  // Issue edition badge (distinguishes victory vs exit in both wording and framing)
  const editionText = `${board.finalYear}年 · ${isVictory ? '通关特刊' : '退场号外'}`;
  ctx.font = `bold 21px ${fonts.title}`;
  const editionW = Math.ceil(ctx.measureText(editionText).width) + 22;
  const editionX = WIDTH - INSET - 12 - editionW;
  ctx.fillStyle = isVictory ? ink.text : ink.accent;
  roundedRect(ctx, editionX, INSET + 10, editionW, 34, 6);
  ctx.fill();
  ctx.fillStyle = isVictory ? ink.sun : ink.accentInk;
  ctx.textAlign = 'center';
  ctx.fillText(editionText, editionX + editionW / 2, INSET + 28);

  // Double broadside rule below masthead
  ctx.fillStyle = ink.text;
  ctx.fillRect(INSET, 98, INNER_WIDTH, 3);
  ctx.fillStyle = ink.accent;
  ctx.fillRect(INSET, 103, INNER_WIDTH, 1.5);

  // 3. Middle Split: Left 200px comic portrait + Right Stamp & Epitaph (y = 112..324)
  const portraitX = INSET;
  const portraitY = 114;
  const portraitSize = 200;

  // Hard comic shadow + portrait box
  ctx.fillStyle = ink.text;
  roundedRect(ctx, portraitX + 4, portraitY + 5, portraitSize, portraitSize, 12);
  ctx.fill();
  ctx.fillStyle = ink.surface;
  ctx.strokeStyle = ink.text;
  ctx.lineWidth = 3;
  roundedRect(ctx, portraitX, portraitY, portraitSize, portraitSize, 12);
  ctx.fill();
  ctx.stroke();

  // Shared layered comic portrait from art.ts (native 200x200 space)
  ctx.save();
  roundedRect(ctx, portraitX + 2, portraitY + 2, portraitSize - 4, portraitSize - 4, 10);
  ctx.clip();
  ctx.translate(portraitX, portraitY);
  drawPortrait(ctx, board.avatar.key, board.avatar.expression);
  ctx.restore();

  // Right column (x = 256, width = 456)
  const rightX = INSET + portraitSize + 18;
  const rightW = WIDTH - INSET - rightX;

  // 3a. Big Stamp block (y = 112..216, height = 104, max 2 lines, 34-46px)
  const stampY = 112;
  const stampH = 104;
  ctx.fillStyle = ink.text;
  roundedRect(ctx, rightX + 3, stampY + 4, rightW, stampH, 10);
  ctx.fill();

  ctx.fillStyle = isVictory ? ink.sun : ink.accent;
  ctx.strokeStyle = isVictory ? ink.accent : ink.text;
  ctx.lineWidth = 3.5;
  roundedRect(ctx, rightX, stampY, rightW, stampH, 10);
  ctx.fill();
  ctx.stroke();

  // Inner seal hairline
  ctx.strokeStyle = isVictory ? ink.text : 'rgba(255,249,233,0.55)';
  ctx.lineWidth = 1.5;
  roundedRect(ctx, rightX + 5, stampY + 5, rightW - 10, stampH - 10, 6);
  ctx.stroke();

  // Stamp kind eyebrow label
  ctx.fillStyle = isVictory ? ink.accent : ink.sun;
  ctx.font = `bold 16px ${fonts.title}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(isVictory ? '★ 逆袭通关印' : '✕ 当场退场印', rightX + 14, stampY + 10);

  // Stamp headline (34-46px, strictly <= 2 lines)
  ctx.fillStyle = isVictory ? ink.text : ink.accentInk;
  drawFittedText(
    ctx,
    board.stamp.text,
    rightX + 14,
    stampY + 28,
    rightW - 28,
    stampH - 34,
    2,
    42,
    34,
    900,
    'left',
    true,
  );

  // 3b. Standalone Epitaph (y = 224..326, height = 102, >= 26px, <= 3 lines)
  const epitaphY = 224;
  const epitaphH = 102;
  ctx.fillStyle = isVictory ? ink.sun : ink.accent;
  roundedRect(ctx, rightX, epitaphY + 4, 6, epitaphH - 8, 3);
  ctx.fill();

  ctx.fillStyle = ink.text;
  drawFittedText(
    ctx,
    board.epitaph,
    rightX + 16,
    epitaphY,
    rightW - 16,
    epitaphH,
    3,
    30,
    26,
    600,
    'left',
    true,
  );

  // 4. Identity & Turns strip (y = 334..374, full width)
  const metaY = 334;
  const metaH = 40;
  ctx.fillStyle = ink.surface;
  ctx.strokeStyle = ink.text;
  ctx.lineWidth = 2;
  roundedRect(ctx, INSET, metaY, INNER_WIDTH, metaH, 8);
  ctx.fill();
  ctx.stroke();

  const turnsText = `撑到第 ${board.turnsSurvived} 幕`;
  ctx.font = `bold 22px ${fonts.title}`;
  const turnsW = Math.ceil(ctx.measureText(turnsText).width) + 20;
  ctx.fillStyle = isVictory ? ink.text : ink.accent;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText(turnsText, WIDTH - INSET - 14, metaY + metaH / 2 + 1);

  ctx.fillStyle = ink.text;
  const idMaxW = INNER_WIDTH - turnsW - 28;
  const identityLine = `身份：${board.identityTitle}`;
  drawFittedText(ctx, identityLine, INSET + 14, metaY + 6, idMaxW, metaH - 12, 1, 22, 16, 700, 'left', true);

  // 5. Four Stats Row (y = 384..450) using shared SWIPE_STATS & SWIPE_STAT_LABELS
  const statsY = 384;
  const statsH = 66;
  const statGap = 10;
  const colW = Math.floor((INNER_WIDTH - statGap * 3) / 4);

  SWIPE_STATS.forEach((stat, index) => {
    const x = INSET + index * (colW + statGap);
    const w = index === 3 ? INNER_WIDTH - (colW + statGap) * 3 : colW;
    const value = board.finalStats[stat];
    const atEdge = value <= 0 || value >= 100;

    ctx.fillStyle = atEdge ? '#FDE7E3' : ink.surface;
    ctx.strokeStyle = atEdge ? ink.accent : ink.line;
    ctx.lineWidth = atEdge ? 2.5 : 1.5;
    roundedRect(ctx, x, statsY, w, statsH, 8);
    ctx.fill();
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = atEdge ? ink.accent : ink.muted;
    ctx.font = `bold 18px ${fonts.body}`;
    ctx.fillText(SWIPE_STAT_LABELS[stat], x + 12, statsY + 8);

    if (atEdge) {
      ctx.textAlign = 'right';
      ctx.font = `bold 15px ${fonts.title}`;
      ctx.fillText(value <= 0 ? '归零' : '爆满', x + w - 10, statsY + 10);
    }

    ctx.textAlign = 'left';
    ctx.fillStyle = atEdge ? ink.accent : ink.text;
    ctx.font = `bold 30px ${fonts.title}`;
    ctx.fillText(String(value), x + 12, statsY + 30);
  });

  // 6. Relics shortNames row (y = 458..512, height = 54, wraps cleanly for 0..4 items)
  const relicY = 458;
  const relicH = 54;
  const relicText = board.relicNames.length > 0
    ? `随身奇物：${board.relicNames.join(' · ')}`
    : '随身奇物：仅凭一把大喇叭';
  ctx.fillStyle = ink.muted;
  drawFittedText(ctx, relicText, INSET + 2, relicY, INNER_WIDTH - 4, relicH, 2, 22, 18, 700, 'left', true);

  // 7. Challenge Big Banner (y = 518..562, bottom margin = 38px >= 36px)
  const challengeY = 518;
  const challengeH = HEIGHT - INSET - challengeY;
  ctx.fillStyle = ink.text;
  ctx.strokeStyle = ink.sun;
  ctx.lineWidth = 3;
  roundedRect(ctx, INSET, challengeY, INNER_WIDTH, challengeH, 8);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = ink.sun;
  drawFittedText(
    ctx,
    board.challengeLine,
    INSET + 14,
    challengeY + 4,
    INNER_WIDTH - 28,
    challengeH - 8,
    1,
    26,
    20,
    900,
    'center',
    true,
  );

  return canvas;
}
