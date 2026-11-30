import { GAME_NAME } from '../brand';
import type { GamePlatform } from '../platform';
import { fonts, ink } from '../ui';
import type { SwipeEndingSummary } from './types';

export function encodeReignsChallengeQuery(seed: number, identityId: string): string {
  if (!Number.isSafeInteger(seed) || seed < 0) throw new RangeError('挑战种子必须是非负安全整数。');
  const identity = identityId ? `&identityId=${encodeURIComponent(identityId)}` : '';
  return `sv=2&scene=reigns&seed=${seed}${identity}`;
}

/** WeChat launch queries and URLSearchParams both supply already decoded values. */
export function parseReignsChallengeQuery(query: Record<string, unknown>): { seed: number; identityId?: string } | null {
  if (query.sv !== '2' || query.scene !== 'reigns') return null;
  const { seed: rawSeed, identityId } = query;
  if (typeof rawSeed !== 'string' || !/^(0|[1-9]\d{0,15})$/.test(rawSeed)) return null;
  const seed = Number(rawSeed);
  if (!Number.isSafeInteger(seed)) return null;
  if (identityId === undefined) return { seed };
  if (typeof identityId !== 'string' || identityId.length === 0) return null;
  return { seed, identityId };
}

const WIDTH = 750;
const HEIGHT = 600;
const INSET = 44;
const INNER_WIDTH = WIDTH - INSET * 2;
const STAT_COLUMNS = [
  ['physique', '体魄'], ['silver', '家资'], ['network', '人脉'], ['authority', '权势'],
] as const;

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

function drawWrapped(
  ctx: CanvasRenderingContext2D, text: string, x: number, y: number, width: number, height: number,
  maxSize: number, minSize: number, weight = 400,
): number {
  const normalized = text.trim().replace(/\r\n?/g, '\n');
  const family = weight >= 800 ? fonts.title : fonts.body;
  for (let size = maxSize; size >= minSize; size -= 2) {
    const step = Math.ceil(size * 1.25);
    if (step > height) continue;
    ctx.font = `${weight} ${size}px ${family}`;
    const lines = wrapText(ctx, normalized, width, Math.floor(height / step));
    if (!lines) continue;
    lines.forEach((line, index) => ctx.fillText(line, x, y + index * step));
    return lines.length * step;
  }
  // The bitmap has no scroll area. Fail explicitly rather than clipping an ending or shrinking it to unreadable text.
  throw new Error('战报文字超出分享图的可读范围。');
}

export function drawReignsReportCard(platform: GamePlatform, summary: SwipeEndingSummary, relicNames: string[]): HTMLCanvasElement {
  const canvas = platform.createCanvas();
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法绘制战报分享图。');

  const primaryTitle = summary.earnedTitles[0];
  const comboCount = summary.activeCombos.length;
  const headingY = primaryTitle ? 17 : 35;
  const reportLabel = comboCount > 0 ? `本局战报 · 羁绊：${comboCount} 项` : '本局战报';

  ctx.fillStyle = ink.paper;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  ctx.fillStyle = ink.sun;
  ctx.fillRect(0, 0, WIDTH, 100);
  ctx.fillStyle = ink.text;
  ctx.fillRect(0, 100, WIDTH, 4);
  ctx.textBaseline = 'top';
  ctx.font = `800 28px ${fonts.title}`;
  ctx.fillText(GAME_NAME, INSET, headingY);
  const reportWidth = INNER_WIDTH - Math.ceil(ctx.measureText(GAME_NAME).width) - 16;
  ctx.font = `700 24px ${fonts.body}`;
  ctx.textAlign = 'right';
  ctx.fillText(reportLabel, WIDTH - INSET, headingY + 3, reportWidth);
  ctx.textAlign = 'left';
  if (primaryTitle) {
    const label = `称号：${primaryTitle.name}`;
    ctx.font = `700 26px ${fonts.body}`;
    const badgeWidth = Math.min(INNER_WIDTH, Math.ceil(ctx.measureText(label).width) + 24);
    ctx.fillStyle = ink.accent;
    ctx.fillRect(INSET, 52, badgeWidth, 40);
    ctx.fillStyle = ink.accentInk;
    ctx.fillText(label, INSET + 12, 58, badgeWidth - 24);
  }

  ctx.fillStyle = ink.accent;
  let y = 126 + drawWrapped(ctx, summary.deathName, INSET, 126, INNER_WIDTH, 104, 52, 36, 800) + 10;
  ctx.fillStyle = ink.text;
  y += drawWrapped(ctx, `身份：${summary.identityTitle}`, INSET, y, INNER_WIDTH, 68, 30, 24, 700) + 5;
  ctx.font = `26px ${fonts.body}`;
  ctx.fillText(`第${summary.maxAct}幕 · 存活 ${summary.turnsSurvived} 回合 · ${summary.finalYear} 年`, INSET, y);
  y += 52;
  const epitaphHeight = drawWrapped(ctx, summary.epitaph, INSET + 20, y, INNER_WIDTH - 20, 441 - y, 34, 24);
  ctx.fillStyle = ink.sun;
  ctx.fillRect(INSET, y + 2, 5, epitaphHeight - 4);

  ctx.fillStyle = ink.line;
  ctx.fillRect(INSET, 451, INNER_WIDTH, 2);
  ctx.fillStyle = ink.text;
  const columnWidth = INNER_WIDTH / STAT_COLUMNS.length;
  STAT_COLUMNS.forEach(([stat, label], index) => {
    const x = INSET + index * columnWidth;
    ctx.font = `23px ${fonts.body}`;
    ctx.fillText(label, x, 465);
    ctx.font = `800 34px ${fonts.title}`;
    ctx.fillText(String(summary.finalStats[stat]), x, 491, columnWidth - 12);
  });
  if (relicNames.length > 0) {
    ctx.fillStyle = ink.muted;
    drawWrapped(ctx, `家当：${relicNames.join('、')}`, INSET, 541, INNER_WIDTH, 55, 24, 20);
  }
  return canvas;
}
