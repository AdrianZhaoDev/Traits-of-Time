import { drawMegaphoneGraphic } from '../../home-art';
import { fonts, ink } from '../../ui';
import { resolveActiveCardExpression } from '../art';
import {
  MEGAPHONE_MODES,
  SWIPE_STATS,
  SWIPE_STAT_LABELS,
  type ActiveCardView,
  type CardSide,
  type ChoiceImpact,
  type ChoiceView,
  type MegaphoneMode,
  type SwipeStat,
} from '../types';
import {
  drawComicButton,
  drawRegionalBackdrop,
  drawStatVessel,
  drawWrappedLabel,
  REGION_META,
} from './draw-helpers';
import { canvasFont, clamp, easeOutBack, easeOutCubic, roundedRectPath, wrapLines, type Rect } from './math';
import type { StageDrawContext } from './state';

const MODE_LABELS: Record<MegaphoneMode, { name: string; tag: string; color: string }> = {
  clearance: { name: '清仓', tag: '稳银粮', color: '#E0A11B' },
  dance: { name: '领拍', tag: '拉人脉', color: '#2D8A6E' },
  pitch: { name: '画饼', tag: '震官威', color: '#BF3527' },
};

function formatChoiceCaution(choice: ChoiceView): { text: string; danger: boolean } | null {
  if (choice.boundary.length > 0) {
    const edges = choice.boundary.map((e) => `${SWIPE_STAT_LABELS[e.stat]}${e.edge === 'min' ? '归零' : '爆满'}`).join('、');
    return { text: `⚠ 触边预警：${edges}`, danger: true };
  }
  if (choice.risk?.armed) {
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

export function drawGameStage(dc: StageDrawContext): void {
  const {
    ctx, width, height, safeTop, safeBottom, cssScale, now, reducedMotion,
    state, controller, hits, art, relicIcons, statsVisual, cardMotion, wheel, relicDrag, local,
  } = dc;
  const run = state.run;
  if (!run) return;

  const px = (css: number): number => Math.ceil(css * cssScale);
  const minTap = Math.max(84, px(45));
  const padX = 24;
  const innerW = width - padX * 2;
  const usableH = Math.max(320, height - safeTop - safeBottom);

  // 0. Regional Ming atmospheric backdrop
  drawRegionalBackdrop(ctx, width, height, run.region, art);

  // Pulsing crimson vignette when any stat is in danger (<= 15 or >= 85)
  const anyDanger = SWIPE_STATS.some((s) => run.stats[s] <= 15 || run.stats[s] >= 85);
  if (anyDanger) {
    const pulse = reducedMotion ? 0.24 : 0.16 + (Math.sin(now * 0.008) * 0.5 + 0.5) * 0.2;
    ctx.save();
    const grad = ctx.createRadialGradient(width / 2, height / 2, width * 0.28, width / 2, height / 2, Math.max(width, height) * 0.62);
    grad.addColorStop(0, 'rgba(191,53,39,0)');
    grad.addColorStop(1, `rgba(191,53,39,${pulse.toFixed(3)})`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }

  // =========================================================================
  // ZONE 1: TOP ZONE (~18% height) — Compact Pill Bar + 4 Stat Vessel Gauges
  // =========================================================================
  const topY = safeTop + 10;
  const pillBarH = Math.max(minTap, 78);

  // Top-right [☰] Menu button (replaces the old 4-button utility footer!)
  const menuW = Math.max(92, minTap);
  drawComicButton(ctx, hits, {
    id: 'gameMenuBtn',
    label: '☰',
    rect: { x: width - padX - menuW, y: topY, w: menuW, h: pillBarH },
    fill: ink.surface,
    fontSize: 32,
    radius: 14,
    pressed: local.pressedId === 'gameMenuBtn',
    invoke: () => {
      local.menuOpen = !local.menuOpen;
      dc.onMutateLocal();
    },
  });

  // Optional compact [上幕] recap pill if lastOutcome exists
  const hasRecap = Boolean(run.lastOutcome);
  const recapW = hasRecap ? 104 : 0;
  if (hasRecap) {
    drawComicButton(ctx, hits, {
      id: 'gameRecapBtn',
      label: '上幕',
      rect: { x: width - padX - menuW - 10 - recapW, y: topY, w: recapW, h: pillBarH },
      fill: ink.sunSoft,
      fontSize: 22,
      radius: 14,
      pressed: local.pressedId === 'gameRecapBtn',
      invoke: () => {
        local.recapOpen = true;
        dc.onMutateLocal();
      },
    });
  }

  // Left info pill: Region + Year + Turn + Identity
  const infoPillW = innerW - menuW - 10 - (hasRecap ? recapW + 10 : 0);
  ctx.save();
  ctx.fillStyle = ink.surface;
  ctx.strokeStyle = ink.text;
  ctx.lineWidth = 2.5;
  roundedRectPath(ctx, padX, topY + 4, infoPillW, pillBarH - 8, 14);
  ctx.fill();
  ctx.stroke();

  const regionName = REGION_META[run.region].name;
  const yearTurn = `${run.year}年 · ${regionName} · ${run.turn}/${run.totalTurns}幕`;
  const idTitle = state.identity?.title ?? '明末闯客';
  ctx.fillStyle = ink.text;
  ctx.font = canvasFont('bold', 22, fonts.title);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(yearTurn, padX + 16, topY + 12, infoPillW - 32);
  ctx.fillStyle = ink.muted;
  ctx.font = canvasFont('normal', 18, fonts.body);
  ctx.fillText(idTitle, padX + 16, topY + 42, infoPillW - 32);
  hits.addText(`${yearTurn} ${idTitle}`);
  ctx.restore();

  // Mid-run WeChat Challenge Toast Banner if pendingChallenge arrives while playing!
  let statsTopY = topY + pillBarH + 12;
  if (state.pendingChallenge) {
    const invite = state.pendingChallenge;
    const toastH = Math.max(minTap, 82);
    ctx.save();
    ctx.fillStyle = ink.sunSoft;
    ctx.strokeStyle = ink.accent;
    ctx.lineWidth = 2.5;
    roundedRectPath(ctx, padX, statsTopY, innerW, toastH, 14);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = ink.accent;
    ctx.font = canvasFont('bold', 21, fonts.title);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('收到同身份挑战', padX + 16, statsTopY + toastH / 2, innerW - 330);
    ctx.restore();

    drawComicButton(ctx, hits, {
      id: 'challengeAcceptBtn',
      label: '接战',
      rect: { x: width - padX - 240, y: statsTopY + 4, w: 112, h: toastH - 8 },
      fill: ink.accent,
      color: ink.accentInk,
      fontSize: 22,
      invoke: () => controller.startChallengeRun(invite),
    });
    drawComicButton(ctx, hits, {
      id: 'challengeDismissBtn',
      label: '忽略',
      rect: { x: width - padX - 118, y: statsTopY + 4, w: 112, h: toastH - 8 },
      fill: ink.surface,
      fontSize: 22,
      invoke: () => controller.dismissChallenge(),
    });
    statsTopY += toastH + 10;
  }

  // Determine real-time impact preview (from card tilt OR radial megaphone wheel hover)
  let previewImpact: ChoiceImpact | null = null;
  if (state.activeCard && !state.feedback) {
    if (wheel.active && wheel.hoveredMode) {
      previewImpact = state.activeCard.megaphone[wheel.hoveredMode].choice.impact;
    } else if (cardMotion.previewSide) {
      previewImpact = state.activeCard[cardMotion.previewSide].impact;
    }
  }

  // 4 Stat Vessel Gauges
  const vesselH = clamp(Math.round(usableH * 0.095), 88, 126);
  const vesselGap = 14;
  const vesselW = Math.floor((innerW - vesselGap * 3) / 4);
  SWIPE_STATS.forEach((stat, idx) => {
    const vx = padX + idx * (vesselW + vesselGap);
    const vw = idx === 3 ? innerW - (vesselW + vesselGap) * 3 : vesselW;
    const rect: Rect = { x: vx, y: statsTopY, w: vw, h: vesselH };
    dc.statRects[stat] = rect;
    drawStatVessel(ctx, rect, stat, run.stats[stat], statsVisual[stat], {
      lockedRemaining: run.statLock?.stat === stat ? run.statLock.remaining : 0,
      impact: previewImpact,
      isDropTarget: relicDrag.active && relicDrag.targetStat === stat,
      now,
      reducedMotion,
      px,
    });
  });

  // =========================================================================
  // ZONE 3 GEOMETRY FIRST (Bottom Tactile Toy Dock ~22-24% height)
  // =========================================================================
  const dockH = clamp(Math.round(usableH * 0.21), 178, 248);
  const dockY = height - safeBottom - dockH - 12;

  // =========================================================================
  // ZONE 2: CENTER CARD STAGE (~58% height)
  // =========================================================================
  const stageTop = statsTopY + vesselH + 16;
  const stageBottom = dockY - 14;
  const stageH = Math.max(240, stageBottom - stageTop);
  const stageRect: Rect = { x: padX + 18, y: stageTop, w: innerW - 36, h: stageH };
  dc.cardRect = stageRect;

  // Register cardStage hit area
  hits.register({
    id: 'cardStage',
    rect: stageRect,
    label: state.activeCard ? `${state.activeCard.card.speakerName}：${state.activeCard.card.prompt}` : '卡牌舞台',
    disabled: !state.activeCard || Boolean(state.feedback) || state.busy,
    zIndex: 5,
    role: 'card',
  });

  // Draw active card stack + hero swipe card
  if (state.activeCard) {
    drawCardDeckAndHero(dc, stageRect, state.activeCard, px);
  } else if (!state.feedback) {
    // Clean resting deck back while transitioning
    drawCardBack(ctx, stageRect.x + 12, stageRect.y + 8, stageRect.w - 24, stageRect.h - 16, 20);
  }

  // Turn 1 interactive FTUE ghost-hand hint (non-blocking!)
  if (
    state.codex.runsCompleted === 0
    && run.turn === 1
    && state.activeCard
    && !state.feedback
    && !state.overlay
    && !cardMotion.previewSide
    && !wheel.active
  ) {
    drawFtueHint(ctx, stageRect, now, reducedMotion);
  }

  // Non-blocking Inline Comic Result Ribbon when feedback is present
  if (state.feedback) {
    drawInlineFeedbackRibbon(dc, stageRect, minTap, px);
  }

  // =========================================================================
  // ZONE 3: BOTTOM TACTILE TOY DOCK — Physical Megaphone + Sticker Relic Belt
  // =========================================================================
  drawTactileToyDock(dc, { x: padX, y: dockY, w: innerW, h: dockH }, minTap, px);

  // Passive Hijack Golden Spark Arc from Relic Sticker -> Hijacked Card Side!
  if (state.activeCard?.activeHijack && !state.feedback && !state.overlay) {
    const hijackIdx = run.relics.indexOf(state.activeCard.activeHijack.relicId);
    const slotRect = hijackIdx >= 0 ? dc.relicSlotRects[hijackIdx] : null;
    if (slotRect) {
      drawHijackSparkLink(
        ctx,
        slotRect.x + slotRect.w / 2,
        slotRect.y + 10,
        state.activeCard.activeHijack.side === 'left' ? stageRect.x + 48 : stageRect.x + stageRect.w - 48,
        stageRect.y + stageRect.h - 36,
        now,
        reducedMotion,
      );
    }
  }

  // Radial 3-Mode Megaphone Wheel (when holding/dragging up from megaphone)
  if (wheel.active && state.activeCard) {
    drawRadialMegaphoneWheel(dc, state.activeCard);
  }

  // Dragged Relic Ghost Sticker (502 Glue / Lighter)
  if (relicDrag.active) {
    drawDraggedRelicGhost(dc);
  }

  // Celebratory Combo / Boss Entrance Banner (non-blocking transient flair)
  if (local.comboBanner) {
    drawTransientBanner(ctx, width, stageTop + 18, `★ 羁绊激活：${local.comboBanner.name}（+1电·金卡入池）`, ink.sun, ink.accent);
  } else if (local.bossBanner) {
    drawTransientBanner(ctx, width, stageTop + 18, `★ 史事节点：${local.bossBanner.title}`, ink.accent, ink.sun);
  }
}

function drawCardBack(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  art?: StageDrawContext['art'],
): void {
  ctx.save();
  ctx.fillStyle = '#EFE1BA';
  ctx.strokeStyle = ink.text;
  ctx.lineWidth = 2.5;
  roundedRectPath(ctx, x, y, w, h, r);
  ctx.fill();
  const cardBack = art?.getCardBackImage();
  if (cardBack && cardBack.width > 0 && cardBack.height > 0) {
    ctx.save();
    roundedRectPath(ctx, x + 3, y + 3, w - 6, h - 6, Math.max(6, r - 3));
    ctx.clip();
    ctx.imageSmoothingEnabled = false;
    ctx.globalAlpha = 0.85;
    ctx.drawImage(cardBack, x + 3, y + 3, w - 6, h - 6);
    ctx.restore();
  } else {
    ctx.strokeStyle = 'rgba(48,40,38,0.16)';
    ctx.lineWidth = 2;
    roundedRectPath(ctx, x + 12, y + 12, w - 24, h - 24, Math.max(8, r - 6));
    ctx.stroke();
  }
  ctx.strokeStyle = ink.text;
  ctx.lineWidth = 2.5;
  roundedRectPath(ctx, x, y, w, h, r);
  ctx.stroke();
  ctx.restore();
}

function drawCardDeckAndHero(
  dc: StageDrawContext,
  stageRect: Rect,
  activeCard: ActiveCardView,
  px: (css: number) => number,
): void {
  const { ctx, art, relicIcons, cardMotion, wheel, relicDrag, hits, now, reducedMotion } = dc;
  const cardW = Math.min(620, stageRect.w - 12);
  const cardH = Math.min(680, stageRect.h - 14);
  const baseX = stageRect.x + (stageRect.w - cardW) / 2;
  const baseY = stageRect.y + (stageRect.h - cardH) / 2;
  const radius = 24;

  // Drag lift factor (0..1) raises the 2 stacked card backs smoothly
  const lift = clamp(Math.abs(cardMotion.offsetX) / Math.max(1, cardMotion.thresholdX), 0, 1);

  // Stack card #2 (deepest)
  drawCardBack(ctx, baseX + 12 - lift * 4, baseY + 18 - lift * 6, cardW, cardH, radius, art);
  // Stack card #1 (middle)
  drawCardBack(ctx, baseX + 6 - lift * 3, baseY + 10 - lift * 5, cardW, cardH, radius, art);

  // Deal-in entrance scale & slight slide
  const dealT = reducedMotion ? 1 : easeOutBack(clamp(cardMotion.dealProgress, 0, 1));
  const enterScale = 0.88 + 0.12 * dealT;
  const enterY = (1 - easeOutCubic(clamp(cardMotion.dealProgress, 0, 1))) * 34;

  const cx = baseX + cardW / 2 + cardMotion.offsetX;
  const cy = baseY + cardH / 2 + cardMotion.offsetY + enterY;

  ctx.save();
  ctx.globalAlpha = clamp(cardMotion.alpha, 0, 1);
  // Pivot rotation slightly below card center for tactile Reigns feel
  const pivotY = cy + cardH * 0.22;
  ctx.translate(cx, pivotY);
  ctx.rotate(cardMotion.rotationRad);
  ctx.scale(cardMotion.scale * enterScale, cardMotion.scale * enterScale);
  ctx.translate(-cardW / 2, -(cardH / 2 + cardH * 0.22));

  // Lighter drag flame rim glow!
  if (relicDrag.active && relicDrag.overCard) {
    const flicker = 0.7 + Math.sin(now * 0.025) * 0.3;
    ctx.save();
    ctx.fillStyle = `rgba(255, 118, 36, ${(0.42 * flicker).toFixed(2)})`;
    roundedRectPath(ctx, -10, -10, cardW + 20, cardH + 20, radius + 8);
    ctx.fill();
    ctx.restore();
  }

  // Hard comic drop shadow
  ctx.fillStyle = ink.text;
  roundedRectPath(ctx, 8, 10, cardW, cardH, radius);
  ctx.fill();

  const isGolden = activeCard.isGolden;
  const hasHijack = activeCard.activeHijack !== null;
  const isBoss = Boolean(activeCard.card.isBoss);
  const previewSide: CardSide | null = cardMotion.previewSide;
  const previewMode: MegaphoneMode | null = wheel.active ? wheel.hoveredMode : null;
  const expression = resolveActiveCardExpression(activeCard, previewSide, previewMode);
  const isDangerPreview = expression === 'panic';

  ctx.fillStyle = isGolden ? '#FFF6D1' : hasHijack ? '#FFF3C4' : ink.surface;
  ctx.strokeStyle = relicDrag.overCard
    ? '#FF6B24'
    : isDangerPreview
      ? ink.accent
      : isGolden
        ? '#C88A14'
        : ink.text;
  ctx.lineWidth = isGolden || isDangerPreview || relicDrag.overCard ? 5 : 4;
  roundedRectPath(ctx, 0, 0, cardW, cardH, radius);
  ctx.fill();
  ctx.stroke();

  if (isGolden) {
    ctx.strokeStyle = ink.sun;
    ctx.lineWidth = 3;
    roundedRectPath(ctx, 7, 7, cardW - 14, cardH - 14, radius - 5);
    ctx.stroke();
  }

  const pad = 20;
  // Speaker + Year/Boss/Arc header pill
  const pillH = 48;
  ctx.fillStyle = isBoss ? ink.accent : isGolden ? '#F7C948' : ink.sun;
  ctx.strokeStyle = ink.text;
  ctx.lineWidth = 2.5;
  roundedRectPath(ctx, pad, pad, cardW - pad * 2, pillH, 12);
  ctx.fill();
  ctx.stroke();

  const badgeText = activeCard.card.yearLabel
    ? `${activeCard.card.yearLabel} · ${activeCard.card.speakerName}`
    : activeCard.card.speakerName;
  ctx.fillStyle = isBoss ? ink.accentInk : ink.text;
  ctx.font = canvasFont('bold', 24, fonts.title);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(badgeText, pad + 16, pad + pillH / 2 + 1, cardW * 0.56);

  let rightBadge = '';
  if (hasHijack) rightBadge = `✦ ${activeCard.activeHijack!.relicName}介入`;
  else if (isGolden) rightBadge = '★ 羁绊金卡';
  else if (activeCard.card.arc) rightBadge = `短剧 ${activeCard.card.arc.beat}/${activeCard.card.arc.length}`;
  else if (isBoss) rightBadge = '★ 史事节点';

  if (rightBadge) {
    ctx.textAlign = 'right';
    ctx.fillStyle = isBoss ? ink.sun : ink.accent;
    ctx.font = canvasFont('bold', 20, fonts.title);
    ctx.fillText(rightBadge, cardW - pad - 14, pad + pillH / 2 + 1, cardW * 0.42);
  }

  // Prompt height calculation (>= 16 CSS px!)
  const promptSize = Math.max(26, px(16));
  const promptLineH = Math.ceil(promptSize * 1.36);
  ctx.font = canvasFont('normal', promptSize, fonts.body);
  const promptLines = wrapLines(ctx, activeCard.card.prompt, cardW - pad * 2 - 12);
  const promptBlockH = Math.max(76, promptLines.length * promptLineH + 16);

  // Large portrait centerpiece
  const headerBottom = pad + pillH + 12;
  const bottomReserve = pad + promptBlockH + 12;
  const portraitAreaH = Math.max(120, cardH - headerBottom - bottomReserve);
  const portraitSize = Math.min(cardW - pad * 2 - 20, portraitAreaH, 290);
  const portraitX = (cardW - portraitSize) / 2;
  const portraitY = headerBottom + (portraitAreaH - portraitSize) / 2;

  // Portrait comic frame
  ctx.save();
  ctx.fillStyle = '#FFF9E9';
  ctx.strokeStyle = ink.text;
  ctx.lineWidth = 3;
  roundedRectPath(ctx, portraitX - 4, portraitY - 4, portraitSize + 8, portraitSize + 8, 18);
  ctx.fill();
  ctx.stroke();

  roundedRectPath(ctx, portraitX, portraitY, portraitSize, portraitSize, 14);
  ctx.clip();
  art.drawPortraitToRect(ctx, activeCard.card.portraitKey, expression, portraitX, portraitY, portraitSize, portraitSize);
  ctx.restore();

  // Hijack relic stamp on portrait corner
  if (activeCard.activeHijack) {
    const iconPath = relicIcons.get(activeCard.activeHijack.relicId);
    if (iconPath) {
      const s = 66;
      const bx = portraitX + portraitSize - s * 0.78;
      const by = portraitY + portraitSize - s * 0.85;
      ctx.fillStyle = ink.sun;
      ctx.strokeStyle = ink.text;
      ctx.lineWidth = 3;
      roundedRectPath(ctx, bx, by, s, s, 14);
      ctx.fill();
      ctx.stroke();
      art.drawRelicSprite(ctx, activeCard.activeHijack.relicId, iconPath, bx + 6, by + 6, s - 12);
    }
  }

  // Prompt text block
  const promptTop = headerBottom + portraitAreaH + 8;
  ctx.fillStyle = ink.text;
  ctx.font = canvasFont('normal', promptSize, fonts.body);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  const totalTextH = promptLines.length * promptLineH;
  const textStartY = promptTop + Math.max(0, (cardH - pad - promptTop - totalTextH) / 2);
  for (let i = 0; i < promptLines.length; i++) {
    ctx.fillText(promptLines[i]!, cardW / 2, textStartY + i * promptLineH);
  }
  hits.addText(`${activeCard.card.speakerName}：${activeCard.card.prompt}`);

  // Angled comic choice banner sweeping in on top of the card when tilting left/right
  const absX = Math.abs(cardMotion.offsetX);
  const sweepAlpha = absX > 10
    ? clamp((absX - 10) / Math.max(1, cardMotion.thresholdX * 0.65), 0, 1)
    : previewSide
      ? 0.96
      : 0;

  if (sweepAlpha > 0.03 && previewSide) {
    const choice = activeCard[previewSide];
    const isHijackedSide = activeCard.activeHijack?.side === previewSide;
    const caution = formatChoiceCaution(choice);
    const bannerH = caution ? 108 : 74;
    const bannerY = headerBottom + 6;

    ctx.save();
    ctx.globalAlpha = sweepAlpha;
    ctx.translate(cardW / 2, bannerY + bannerH / 2);
    ctx.rotate(previewSide === 'left' ? -0.045 : 0.045);
    ctx.translate(-cardW / 2, -(bannerY + bannerH / 2));

    ctx.fillStyle = caution?.danger ? ink.accent : isHijackedSide ? ink.sun : ink.text;
    ctx.strokeStyle = caution?.danger ? ink.sun : isHijackedSide ? ink.accent : ink.sun;
    ctx.lineWidth = 4;
    roundedRectPath(ctx, pad - 4, bannerY, cardW - pad * 2 + 8, bannerH, 14);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = caution?.danger ? ink.accentInk : isHijackedSide ? ink.text : ink.paper;
    ctx.font = canvasFont('bold', 28, fonts.title);
    ctx.textAlign = previewSide === 'left' ? 'left' : 'right';
    ctx.textBaseline = 'middle';
    const labelStr = previewSide === 'left' ? `◀ ${choice.label}` : `${choice.label} ▶`;
    const labelX = previewSide === 'left' ? pad + 16 : cardW - pad - 16;
    ctx.fillText(labelStr, labelX, caution ? bannerY + 34 : bannerY + bannerH / 2, cardW - pad * 2 - 28);

    if (caution) {
      ctx.font = canvasFont('bold', 20, fonts.body);
      ctx.fillStyle = caution.danger ? ink.sun : isHijackedSide ? ink.accent : ink.sunSoft;
      ctx.fillText(caution.text, labelX, bannerY + 78, cardW - pad * 2 - 28);
    }
    ctx.restore();
  } else if (!dc.state.feedback) {
    // Subtle left/right tap edge hints inside bottom of card
    ctx.save();
    ctx.globalAlpha = 0.52;
    ctx.font = canvasFont('bold', 18, fonts.body);
    ctx.fillStyle = ink.muted;
    ctx.textBaseline = 'bottom';
    ctx.textAlign = 'left';
    ctx.fillText(`◀ ${activeCard.left.label}`, pad + 4, cardH - 8, cardW * 0.44);
    ctx.textAlign = 'right';
    ctx.fillText(`${activeCard.right.label} ▶`, cardW - pad - 4, cardH - 8, cardW * 0.44);
    ctx.restore();
  }

  ctx.restore();
}

function drawFtueHint(ctx: CanvasRenderingContext2D, stageRect: Rect, now: number, reducedMotion: boolean): void {
  const sway = reducedMotion ? 0 : Math.sin(now * 0.004) * 56;
  const cx = stageRect.x + stageRect.w / 2 + sway;
  const cy = stageRect.y + stageRect.h - 22;

  ctx.save();
  ctx.fillStyle = 'rgba(48,40,38,0.88)';
  const pillW = Math.min(stageRect.w - 20, 560);
  const pillH = 44;
  roundedRectPath(ctx, stageRect.x + (stageRect.w - pillW) / 2, stageRect.y - 8, pillW, pillH, 22);
  ctx.fill();
  ctx.fillStyle = ink.sun;
  ctx.font = canvasFont('bold', 20, fonts.body);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('← 左右滑牌或点左右侧 · 四维归零/爆满即退场 · 左下按住喇叭 →', stageRect.x + stageRect.w / 2, stageRect.y + 14, pillW - 24);

  // Ghost swipe indicator dot
  ctx.fillStyle = ink.sun;
  ctx.strokeStyle = ink.text;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(cx, cy, 16, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = ink.text;
  ctx.font = canvasFont('bold', 18, fonts.title);
  ctx.fillText('⇄', cx, cy + 1);
  ctx.restore();
}

function drawInlineFeedbackRibbon(
  dc: StageDrawContext,
  stageRect: Rect,
  minTap: number,
  px: (css: number) => number,
): void {
  const { ctx, state, controller, hits, art, local } = dc;
  const feedback = state.feedback;
  if (!feedback) return;
  const { outcome, next } = feedback;
  const isCeremonial = next !== 'card' || outcome.kind === 'peril' || outcome.kind === 'highlight';

  // Sleek comic result ribbon floating right over the deck (non-blocking feel for standard turns,
  // dramatic framing for boss/draft/revive/ending transitions, always awaiting player ack!)
  const ribbonW = Math.min(670, dc.width - 48);
  const ribbonX = (dc.width - ribbonW) / 2;
  const btnH = Math.max(minTap, 94);
  const ribbonH = Math.min(stageRect.h + 44, isCeremonial ? 420 : 340);
  const ribbonY = Math.max(stageRect.y - 6, stageRect.y + (stageRect.h - ribbonH) / 2);

  ctx.save();
  // Subtle focus dimming only for ceremonial transitions
  if (isCeremonial) {
    ctx.fillStyle = 'rgba(48,40,38,0.42)';
    ctx.fillRect(0, stageRect.y - 16, dc.width, stageRect.h + 32);
  }

  // Hard comic shadow + ribbon card
  ctx.fillStyle = ink.text;
  roundedRectPath(ctx, ribbonX + 7, ribbonY + 9, ribbonW, ribbonH, 22);
  ctx.fill();
  ctx.fillStyle = outcome.kind === 'peril' ? '#FFF0EC' : ink.paper;
  ctx.strokeStyle = outcome.kind === 'peril' ? ink.accent : ink.text;
  ctx.lineWidth = 4;
  roundedRectPath(ctx, ribbonX, ribbonY, ribbonW, ribbonH, 22);
  ctx.fill();
  ctx.stroke();

  // Top badge strip
  const headerH = 54;
  ctx.save();
  roundedRectPath(ctx, ribbonX + 2, ribbonY + 2, ribbonW - 4, ribbonH - 4, 20);
  ctx.clip();
  ctx.fillStyle = outcome.kind === 'peril' ? ink.accent : outcome.kind === 'highlight' ? ink.sun : ink.sunSoft;
  ctx.fillRect(ribbonX, ribbonY, ribbonW, headerH);
  ctx.restore();

  ctx.fillStyle = outcome.kind === 'peril' ? ink.accentInk : ink.text;
  ctx.font = canvasFont('bold', 24, fonts.title);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const headerLabel = outcome.action.side === 'megaphone'
    ? `📢 大喇叭喊话 · ${outcome.speakerName}`
    : `第 ${outcome.turn} 幕结果 · ${outcome.speakerName}`;
  ctx.fillText(headerLabel, ribbonX + 20, ribbonY + headerH / 2 + 1, ribbonW - 40);
  hits.addText(headerLabel);

  // Small expressive portrait on left + outcome text on right
  const portSize = 96;
  const portX = ribbonX + 20;
  const portY = ribbonY + headerH + 16;
  ctx.save();
  ctx.strokeStyle = ink.text;
  ctx.lineWidth = 2.5;
  roundedRectPath(ctx, portX, portY, portSize, portSize, 14);
  ctx.stroke();
  ctx.clip();
  art.drawPortraitToRect(ctx, outcome.portraitKey, outcome.expression, portX, portY, portSize, portSize);
  ctx.restore();

  const textX = portX + portSize + 18;
  const textW = ribbonW - (textX - ribbonX) - 20;
  ctx.fillStyle = ink.text;
  ctx.font = canvasFont('normal', Math.max(24, px(14)), fonts.body);
  const textUsed = drawWrappedLabel(ctx, hits, outcome.resultText, textX, portY, textW, 33, { maxLines: 4 });

  // Delta pills row
  let pillX = textX;
  const pillY = Math.max(portY + portSize + 10, portY + textUsed + 10);
  for (const stat of SWIPE_STATS) {
    const d = outcome.delta[stat];
    if (!d) continue;
    const txt = `${SWIPE_STAT_LABELS[stat]}${d > 0 ? '+' : ''}${d}`;
    ctx.font = canvasFont('bold', 20, fonts.title);
    const pw = Math.ceil(ctx.measureText(txt).width) + 22;
    if (pillX + pw > ribbonX + ribbonW - 18) break;
    ctx.fillStyle = d > 0 ? '#E3F4EA' : '#FDE4DF';
    ctx.strokeStyle = d > 0 ? '#2E8B57' : ink.accent;
    ctx.lineWidth = 2;
    roundedRectPath(ctx, pillX, pillY, pw, 34, 10);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = d > 0 ? '#1F6B41' : ink.accent;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(txt, pillX + pw / 2, pillY + 18);
    hits.addText(txt);
    pillX += pw + 8;
  }

  // Notes line if any
  if (outcome.notes.length > 0) {
    ctx.fillStyle = ink.muted;
    ctx.font = canvasFont('normal', 19, fonts.body);
    drawWrappedLabel(ctx, hits, outcome.notes[0]!, ribbonX + 20, pillY + 42, ribbonW - 40, 24, { maxLines: 1 });
  }
  ctx.restore();

  // Primary acknowledge button
  const nextLabel = next === 'draft'
    ? '前往奇物补给 ▶'
    : next === 'revive'
      ? '绝境时空喊停 ▶'
      : next === 'ending'
        ? '查看《大明奇葩号外》 ▶'
        : '继续下一幕 ▶';

  drawComicButton(ctx, hits, {
    id: 'ackFeedbackBtn',
    label: nextLabel,
    rect: { x: ribbonX + 20, y: ribbonY + ribbonH - btnH - 16, w: ribbonW - 40, h: btnH },
    fill: next === 'revive' ? ink.accent : ink.sun,
    color: next === 'revive' ? ink.accentInk : ink.text,
    primary: true,
    fontSize: 27,
    zIndex: 35,
    pressed: local.pressedId === 'ackFeedbackBtn',
    invoke: () => {
      if (state.feedback?.presentation === 'inline') {
        controller.dismissInlineFeedback(outcome.key);
      } else {
        controller.ackFeedback(outcome.key);
      }
    },
  });
}

function drawTactileToyDock(
  dc: StageDrawContext,
  dockRect: Rect,
  minTap: number,
  px: (css: number) => number,
): void {
  const { ctx, state, controller, hits, art, relicIcons, now, reducedMotion, local } = dc;
  const run = state.run;
  if (!run) return;

  // Dock tray surface
  ctx.save();
  ctx.fillStyle = 'rgba(255, 253, 245, 0.92)';
  ctx.strokeStyle = ink.text;
  ctx.lineWidth = 3.5;
  roundedRectPath(ctx, dockRect.x, dockRect.y, dockRect.w, dockRect.h, 22);
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  // Left: Physical Megaphone Console
  const megaW = Math.round(dockRect.w * 0.34);
  const megaRect: Rect = {
    x: dockRect.x + 12,
    y: dockRect.y + 12,
    w: megaW,
    h: Math.max(minTap, dockRect.h - 24),
  };
  dc.megaphoneRect = megaRect;

  const charge = state.activeCard?.charge ?? run.megaphoneCharge;
  const chargeMax = state.activeCard?.chargeMax ?? 2;
  const ready = charge > 0 && Boolean(state.activeCard) && !state.feedback && !state.busy;
  const breathe = ready && !reducedMotion ? 1 + Math.sin(now * 0.0055) * 0.035 : 1;

  ctx.save();
  const mcx = megaRect.x + megaRect.w / 2;
  const mcy = megaRect.y + megaRect.h / 2;
  ctx.translate(mcx, mcy);
  ctx.scale(breathe, breathe);
  ctx.translate(-mcx, -mcy);

  ctx.fillStyle = ink.text;
  roundedRectPath(ctx, megaRect.x + 4, megaRect.y + 5, megaRect.w, megaRect.h, 18);
  ctx.fill();

  ctx.fillStyle = ready ? ink.sun : ink.disabled;
  ctx.strokeStyle = ready ? ink.accent : ink.muted;
  ctx.lineWidth = ready ? 3.5 : 2.5;
  roundedRectPath(ctx, megaRect.x, megaRect.y, megaRect.w, megaRect.h, 18);
  ctx.fill();
  ctx.stroke();

  // Megaphone pixel sprite (fallback to comic vector)
  const spriteSize = Math.min(megaRect.w - 30, megaRect.h - 62);
  const spriteDrawn = art.drawMegaphoneSprite(
    ctx,
    dc.wheel.active ? 'charging' : 'idle',
    mcx - spriteSize / 2,
    megaRect.y + 8,
    spriteSize,
  );
  if (!spriteDrawn) {
    const iconScale = Math.min((megaRect.w - 28) / 320, (megaRect.h - 68) / 188);
    ctx.save();
    ctx.translate(mcx - (320 * iconScale) / 2, megaRect.y + 10);
    ctx.scale(iconScale, iconScale);
    drawMegaphoneGraphic(ctx);
    ctx.restore();
  }

  // Glowing battery segment LEDs
  const segCount = Math.max(1, chargeMax);
  const segGap = 6;
  const segTotalW = megaRect.w - 32;
  const segW = (segTotalW - segGap * (segCount - 1)) / segCount;
  const segY = megaRect.y + megaRect.h - 52;
  for (let i = 0; i < segCount; i++) {
    const sx = megaRect.x + 16 + i * (segW + segGap);
    ctx.fillStyle = i < charge ? '#2E8B57' : '#C9C0B1';
    ctx.strokeStyle = ink.text;
    ctx.lineWidth = 2;
    roundedRectPath(ctx, sx, segY, segW, 14, 5);
    ctx.fill();
    ctx.stroke();
  }

  ctx.fillStyle = ready ? ink.text : ink.muted;
  ctx.font = canvasFont('bold', Math.max(18, px(11)), fonts.title);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.fillText(ready ? '按住/点喇叭' : `电量 ${charge}/${chargeMax}`, mcx, megaRect.y + megaRect.h - 8);
  ctx.restore();

  hits.register({
    id: 'megaphoneBtn',
    rect: megaRect,
    label: `大喇叭（电量 ${charge}/${chargeMax}）`,
    disabled: !state.activeCard || Boolean(state.feedback) || state.busy,
    primary: ready,
    pressed: local.pressedId === 'megaphoneBtn',
    zIndex: 12,
    role: 'megaphone',
    invoke: () => {
      if (state.activeCard) controller.openMegaphone(state.activeCard.key);
    },
  });

  // Right: Sticker Relic Belt (4 slots)
  const beltX = megaRect.x + megaRect.w + 14;
  const beltW = dockRect.x + dockRect.w - beltX - 12;
  const beltTitleY = dockRect.y + 12;

  ctx.save();
  ctx.fillStyle = ink.muted;
  ctx.font = canvasFont('bold', 19, fonts.title);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText('随身奇物腰带（长按拖放 / 点击详情）', beltX + 4, beltTitleY, beltW - 8);
  ctx.restore();

  const slotCount = Math.max(3, Math.min(4, Math.max(run.relics.length, 4)));
  const slotGap = 10;
  const slotW = Math.floor((beltW - slotGap * (slotCount - 1)) / slotCount);
  const slotY = beltTitleY + 30;
  const slotH = Math.max(minTap, dockRect.h - 54);
  dc.relicSlotRects.length = 0;

  for (let i = 0; i < slotCount; i++) {
    const sx = beltX + i * (slotW + slotGap);
    const sw = i === slotCount - 1 ? beltW - (slotW + slotGap) * (slotCount - 1) : slotW;
    const slotRect: Rect = { x: sx, y: slotY, w: sw, h: slotH };
    dc.relicSlotRects.push(slotRect);

    const relicId = run.relics[i];
    const relicDef = relicId ? state.content.relics.find((r) => r.id === relicId) : null;
    const isHijacking = Boolean(relicId && state.activeCard?.activeHijack?.relicId === relicId);
    const hopY = isHijacking && !reducedMotion ? -Math.abs(Math.sin(now * 0.008)) * 10 : 0;

    ctx.save();
    ctx.translate(0, hopY);
    if (relicDef) {
      ctx.fillStyle = ink.text;
      roundedRectPath(ctx, sx + 3, slotY + 4, sw, slotH, 16);
      ctx.fill();
      ctx.fillStyle = isHijacking ? ink.sun : ink.paper;
      ctx.strokeStyle = isHijacking ? ink.accent : ink.text;
      ctx.lineWidth = isHijacking ? 3.5 : 2.5;
      roundedRectPath(ctx, sx, slotY, sw, slotH, 16);
      ctx.fill();
      ctx.stroke();

      const iconPath = relicIcons.get(relicDef.id);
      const iconSize = Math.min(sw - 18, slotH - 42, 68);
      if (iconPath) {
        art.drawRelicSprite(ctx, relicDef.id, iconPath, sx + (sw - iconSize) / 2, slotY + 8, iconSize);
      }

      // Charge badge if relic has charges
      const charges = run.relicCharges[relicDef.id];
      if (charges !== undefined) {
        ctx.fillStyle = charges > 0 ? ink.accent : ink.muted;
        ctx.beginPath();
        ctx.arc(sx + sw - 16, slotY + 16, 13, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = ink.paper;
        ctx.font = canvasFont('bold', 16, fonts.title);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(charges), sx + sw - 16, slotY + 17);
      }

      ctx.fillStyle = ink.text;
      ctx.font = canvasFont('bold', 17, fonts.body);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(relicDef.shortName, sx + sw / 2, slotY + slotH - 6, sw - 8);
    } else {
      // Empty die-cut sticker placeholder
      ctx.fillStyle = 'rgba(216,200,153,0.22)';
      ctx.strokeStyle = ink.line;
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 5]);
      roundedRectPath(ctx, sx, slotY, sw, slotH, 16);
      ctx.fill();
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = ink.muted;
      ctx.font = canvasFont('normal', 16, fonts.body);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('空位', sx + sw / 2, slotY + slotH / 2);
    }
    ctx.restore();

    if (relicDef) {
      hits.register({
        id: `relicSlot_${i}`,
        rect: slotRect,
        label: `奇物：${relicDef.name}`,
        disabled: Boolean(state.feedback) || state.busy,
        zIndex: 12,
        role: 'relic',
        data: { relicId: relicDef.id, slotIndex: i },
        invoke: () => controller.openRelicDetail(relicDef.id),
      });
    }
  }
}

function drawHijackSparkLink(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  now: number,
  reducedMotion: boolean,
): void {
  const cx = (x1 + x2) / 2;
  const cy = Math.min(y1, y2) - 48;
  ctx.save();
  ctx.strokeStyle = ink.sun;
  ctx.lineWidth = 5;
  ctx.setLineDash([12, 8]);
  ctx.lineDashOffset = reducedMotion ? 0 : -now * 0.06;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.quadraticCurveTo(cx, cy, x2, y2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();
}

function drawRadialMegaphoneWheel(dc: StageDrawContext, activeCard: ActiveCardView): void {
  const { ctx, wheel, width } = dc;
  const t = easeOutBack(clamp(wheel.openProgress, 0, 1));
  const originX = clamp(wheel.originX, 190, width - 190);
  const originY = Math.max(320, wheel.originY);
  const radius = 154 * t;

  ctx.save();
  // Soft focus backdrop
  ctx.fillStyle = 'rgba(48,40,38,0.48)';
  ctx.fillRect(0, 0, dc.width, dc.height);

  // 3 radial slices fanned upward: left (-135deg), center (-90deg), right (-45deg)
  const angles: Record<MegaphoneMode, number> = {
    clearance: -Math.PI * 0.78,
    dance: -Math.PI * 0.5,
    pitch: -Math.PI * 0.22,
  };

  for (const mode of MEGAPHONE_MODES) {
    const angle = angles[mode];
    const bx = originX + Math.cos(angle) * radius;
    const by = originY + Math.sin(angle) * radius;
    const hovered = wheel.hoveredMode === mode;
    const meta = MODE_LABELS[mode];
    const r = hovered ? 66 : 56;

    ctx.save();
    ctx.fillStyle = ink.text;
    ctx.beginPath();
    ctx.arc(bx + 4, by + 5, r, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = hovered ? meta.color : ink.paper;
    ctx.strokeStyle = hovered ? ink.sun : ink.text;
    ctx.lineWidth = hovered ? 5 : 3.5;
    ctx.beginPath();
    ctx.arc(bx, by, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = hovered ? ink.paper : ink.text;
    ctx.font = canvasFont('bold', hovered ? 28 : 24, fonts.title);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(meta.name, bx, by - 10);

    ctx.fillStyle = hovered ? ink.sun : ink.muted;
    ctx.font = canvasFont('bold', 17, fonts.body);
    ctx.fillText(meta.tag, bx, by + 18);
    ctx.restore();
  }

  // Preview speech bubble for hovered mode
  if (wheel.hoveredMode) {
    const preview = activeCard.megaphone[wheel.hoveredMode];
    const bw = Math.min(dc.width - 64, 580);
    const bh = 96;
    const bx = (dc.width - bw) / 2;
    const by = Math.max(dc.safeTop + 140, originY - radius - 146);

    ctx.fillStyle = ink.text;
    roundedRectPath(ctx, bx + 5, by + 6, bw, bh, 18);
    ctx.fill();
    ctx.fillStyle = ink.sun;
    ctx.strokeStyle = ink.text;
    ctx.lineWidth = 3.5;
    roundedRectPath(ctx, bx, by, bw, bh, 18);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = ink.text;
    ctx.font = canvasFont('bold', 24, fonts.title);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`“${preview.line}”`, bx + bw / 2, by + 34, bw - 28);
    ctx.fillStyle = ink.accent;
    ctx.font = canvasFont('bold', 20, fonts.body);
    ctx.fillText(`松手立刻喊话 · ${preview.choice.label}`, bx + bw / 2, by + 70, bw - 28);
  }
  ctx.restore();
}

function drawDraggedRelicGhost(dc: StageDrawContext): void {
  const { ctx, relicDrag, art, relicIcons, state } = dc;
  const relic = state.content.relics.find((r) => r.id === relicDrag.relicId);
  if (!relic) return;
  const size = 92;
  const x = relicDrag.x - size / 2;
  const y = relicDrag.y - size / 2;

  ctx.save();
  ctx.fillStyle = ink.sun;
  ctx.strokeStyle = ink.accent;
  ctx.lineWidth = 4;
  roundedRectPath(ctx, x, y, size, size, 20);
  ctx.fill();
  ctx.stroke();

  const iconPath = relicIcons.get(relic.id);
  if (iconPath) {
    art.drawRelicSprite(ctx, relic.id, iconPath, x + 10, y + 10, size - 20);
  }

  const hint = relicDrag.targetStat
    ? `松手封住【${SWIPE_STAT_LABELS[relicDrag.targetStat]}】`
    : relicDrag.overCard
      ? '松手烧掉当前牌重抽！'
      : relic.id === 'CARD_MODERN_GLUE'
        ? '拖到上方四维槽封锁数值'
        : '拖到中央卡牌上烧掉重抽';

  ctx.fillStyle = ink.text;
  roundedRectPath(ctx, relicDrag.x - 130, y - 42, 260, 34, 10);
  ctx.fill();
  ctx.fillStyle = ink.sun;
  ctx.font = canvasFont('bold', 19, fonts.title);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(hint, relicDrag.x, y - 24, 248);
  ctx.restore();
}

function drawTransientBanner(
  ctx: CanvasRenderingContext2D,
  width: number,
  y: number,
  text: string,
  bg: string,
  fg: string,
): void {
  const bw = Math.min(width - 64, 540);
  const bx = (width - bw) / 2;
  ctx.save();
  ctx.fillStyle = ink.text;
  roundedRectPath(ctx, bx + 4, y + 5, bw, 58, 16);
  ctx.fill();
  ctx.fillStyle = bg;
  ctx.strokeStyle = ink.text;
  ctx.lineWidth = 3.5;
  roundedRectPath(ctx, bx, y, bw, 58, 16);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = fg;
  ctx.font = canvasFont('bold', 26, fonts.title);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, width / 2, y + 30, bw - 28);
  ctx.restore();
}
