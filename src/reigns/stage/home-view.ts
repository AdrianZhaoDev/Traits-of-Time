import { GAME_NAME } from '../../brand';
import { drawMegaphoneGraphic } from '../../home-art';
import { fonts, ink } from '../../ui';
import { unlockedIdentity } from '../engine';
import {
  drawCadpaBadge,
  drawComicButton,
  drawModalShell,
  drawRegionalBackdrop,
  drawWrappedLabel,
} from './draw-helpers';
import { canvasFont, roundedRectPath, type Rect } from './math';
import { CanvasScrollView } from './scroll';
import type { StageDrawContext } from './state';

function getOrCreateScroll(dc: StageDrawContext, id: string): CanvasScrollView {
  let scroll = dc.scrolls.get(id);
  if (!scroll) {
    scroll = new CanvasScrollView(id);
    dc.scrolls.set(id, scroll);
  }
  return scroll;
}

export function drawHomeScreen(dc: StageDrawContext): void {
  const { ctx, width, height, safeTop, safeBottom, cssScale, now, reducedMotion, state, controller, hits, art, local } = dc;
  const px = (css: number): number => Math.ceil(css * cssScale);
  const minTap = Math.max(88, px(46));

  drawRegionalBackdrop(ctx, width, height, state.run?.region ?? 'R_CAPITAL', art);

  const viewportRect: Rect = {
    x: 0,
    y: safeTop,
    w: width,
    h: Math.max(200, height - safeTop - safeBottom),
  };
  const scroll = getOrCreateScroll(dc, 'homeScroll');
  const scrollTop = scroll.scrollTop;

  ctx.save();
  ctx.beginPath();
  ctx.rect(viewportRect.x, viewportRect.y, viewportRect.w, viewportRect.h);
  ctx.clip();

  const padX = 34;
  const innerW = width - padX * 2;
  let y = viewportRect.y + 18 - scrollTop;

  // Compact top bar: Reputation badge + CADPA 12+ badge
  const topH = Math.max(minTap, 88);
  const cadpaW = 122;
  drawCadpaBadge(ctx, hits, width - padX - cadpaW, y, cadpaW, topH, () => {
    local.ageNoticeOpen = !local.ageNoticeOpen;
    dc.onMutateLocal();
  }, art);

  // Reputation & progress pill on left
  ctx.save();
  ctx.fillStyle = ink.surface;
  ctx.strokeStyle = ink.text;
  ctx.lineWidth = 2.5;
  roundedRectPath(ctx, padX, y + 10, innerW - cadpaW - 18, topH - 20, 16);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = ink.text;
  ctx.font = canvasFont('bold', 24, fonts.title);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const statsSummary = `声望 ${state.codex.reputation} · 图鉴 ${state.codex.unlockedDeaths.length}/${state.content.deaths.length} · 通关 ${state.codex.victories}`;
  ctx.fillText(statsSummary, padX + 18, y + topH / 2, innerW - cadpaW - 50);
  hits.addText(statsSummary);
  ctx.restore();

  y += topH + 14;

  // Pending WeChat friend challenge banner
  if (state.pendingChallenge) {
    const invite = state.pendingChallenge;
    const identity = state.content.identities.find((entry) => entry.id === invite.identityId);
    const challengeH = minTap + 96;
    ctx.save();
    ctx.fillStyle = ink.text;
    roundedRectPath(ctx, padX + 5, y + 6, innerW, challengeH, 18);
    ctx.fill();
    ctx.fillStyle = ink.sunSoft;
    ctx.strokeStyle = ink.accent;
    ctx.lineWidth = 3.5;
    roundedRectPath(ctx, padX, y, innerW, challengeH, 18);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = ink.accent;
    ctx.font = canvasFont('bold', 24, fonts.title);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    const bannerTitle = `好友同身份挑战：${identity?.title ?? '随机身份'}`;
    ctx.fillText(bannerTitle, padX + 20, y + 14, innerW - 40);
    hits.addText(bannerTitle);

    ctx.fillStyle = ink.muted;
    ctx.font = canvasFont('normal', 20, fonts.body);
    const bannerSub = '同种子同身份公平对决，不会自动覆盖本机进度';
    ctx.fillText(bannerSub, padX + 20, y + 48, innerW - 40);
    hits.addText(bannerSub);
    ctx.restore();

    const btnY = y + 84;
    const btnGap = 14;
    const acceptW = Math.floor((innerW - 40 - btnGap) * 0.62);
    const dismissW = innerW - 40 - btnGap - acceptW;
    drawComicButton(ctx, hits, {
      id: 'challengeAcceptBtn',
      label: '接受同身份挑战',
      rect: { x: padX + 20, y: btnY, w: acceptW, h: minTap },
      fill: ink.accent,
      color: ink.accentInk,
      primary: true,
      fontSize: 25,
      clipRect: viewportRect,
      scrollViewId: 'homeScroll',
      contentTop: btnY - (viewportRect.y - scrollTop),
      invoke: () => controller.startChallengeRun(invite),
    });
    drawComicButton(ctx, hits, {
      id: 'challengeDismissBtn',
      label: '暂不接战',
      rect: { x: padX + 20 + acceptW + btnGap, y: btnY, w: dismissW, h: minTap },
      fill: ink.surface,
      fontSize: 22,
      clipRect: viewportRect,
      scrollViewId: 'homeScroll',
      contentTop: btnY - (viewportRect.y - scrollTop),
      invoke: () => controller.dismissChallenge(),
    });

    y += challengeH + 18;
  }

  // Hero animated Megaphone emblem + Stacked Comic Title
  const compactLandscape = height < 520;
  const heroH = compactLandscape ? 164 : 256;
  ctx.save();
  ctx.fillStyle = ink.text;
  roundedRectPath(ctx, padX + 6, y + 8, innerW, heroH, 24);
  ctx.fill();
  ctx.fillStyle = ink.surface;
  ctx.strokeStyle = ink.text;
  ctx.lineWidth = 4;
  roundedRectPath(ctx, padX, y, innerW, heroH, 24);
  ctx.fill();
  ctx.stroke();

  // Animated concentric comic shockwaves behind megaphone
  const waveCx = padX + innerW - 134;
  const waveCy = y + heroH * 0.5;
  ctx.save();
  roundedRectPath(ctx, padX + 3, y + 3, innerW - 6, heroH - 6, 20);
  ctx.clip();
  for (let i = 0; i < 3; i++) {
    const phase = reducedMotion ? i * 0.33 : ((now * 0.00055 + i / 3) % 1);
    const radius = 38 + phase * 145;
    ctx.globalAlpha = (1 - phase) * 0.34;
    ctx.strokeStyle = i % 2 === 0 ? ink.accent : ink.sun;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(waveCx, waveCy, radius, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();

  // Breathing Megaphone illustration (pixel sprite preferred)
  const bob = reducedMotion ? 0 : Math.sin(now * 0.0032) * 5;
  const heroSpriteSize = compactLandscape ? 128 : 190;
  const drawnHeroSprite = art.drawMegaphoneSprite(
    ctx,
    Math.sin(now * 0.004) > 0.65 && !reducedMotion ? 'blast' : 'charging',
    padX + innerW - heroSpriteSize - 24,
    y + (heroH - heroSpriteSize) / 2 + bob,
    heroSpriteSize,
  );
  if (!drawnHeroSprite) {
    const megaScale = compactLandscape ? 0.62 : 0.88;
    ctx.save();
    ctx.translate(padX + innerW - 320 * megaScale - 8, y + (heroH - 188 * megaScale) / 2 + bob);
    ctx.scale(megaScale, megaScale);
    drawMegaphoneGraphic(ctx);
    ctx.restore();
  }

  // Stacked comic title on left
  ctx.fillStyle = ink.accent;
  roundedRectPath(ctx, padX + 22, y + 20, 176, 36, 10);
  ctx.fill();
  ctx.fillStyle = ink.accentInk;
  ctx.font = canvasFont('bold', 20, fonts.title);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('崇祯年间 · 30幕', padX + 22 + 88, y + 39);

  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = ink.text;
  ctx.font = canvasFont('bold', compactLandscape ? 38 : 48, fonts.title);
  ctx.fillText('穿越了这次', padX + 22, y + 66);
  ctx.fillStyle = ink.accent;
  ctx.fillText('我带大喇叭逆袭', padX + 22, y + (compactLandscape ? 110 : 122));
  hits.addText(GAME_NAME);

  if (!compactLandscape) {
    ctx.fillStyle = ink.muted;
    ctx.font = canvasFont('normal', 22, fonts.body);
    ctx.fillText('左右滑牌平衡四维 · 按住大喇叭随时喊停', padX + 22, y + 190);
    hits.addText('左右滑牌平衡四维 · 按住大喇叭随时喊停');
  }
  ctx.restore();

  y += heroH + 22;

  // Notice bar if present
  if (state.notice) {
    ctx.save();
    ctx.fillStyle = '#FDEAE5';
    ctx.strokeStyle = ink.accent;
    ctx.lineWidth = 2;
    roundedRectPath(ctx, padX, y, innerW, 56, 12);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = ink.accent;
    ctx.font = canvasFont('bold', 21, fonts.body);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(state.notice, width / 2, y + 29, innerW - 24);
    hits.addText(state.notice);
    ctx.restore();
    y += 68;
  }

  // Primary CTA
  const hasActiveRun = Boolean(state.run && !state.run.ended);
  const hasEndedRun = Boolean(state.run && state.run.ended);
  const primaryH = Math.max(minTap + 16, 108);
  const primaryLabel = hasActiveRun
    ? `继续闯明（第 ${state.run!.turn}/30 幕）`
    : hasEndedRun
      ? '查看上局号外 / 再闯一局'
      : '我要穿越 · 开局闯明';

  drawComicButton(ctx, hits, {
    id: 'homePrimary',
    label: primaryLabel,
    rect: { x: padX, y, w: innerW, h: primaryH },
    fill: ink.sun,
    color: ink.text,
    primary: true,
    fontSize: 32,
    disabled: Boolean(state.readOnlyReason) && !hasActiveRun && !hasEndedRun,
    pressed: local.pressedId === 'homePrimary',
    clipRect: viewportRect,
    scrollViewId: 'homeScroll',
    contentTop: y - (viewportRect.y - scrollTop),
    invoke: () => {
      if (hasActiveRun || hasEndedRun) controller.continueRun();
      else controller.startNewRun();
    },
  });
  y += primaryH + 14;

  if (hasActiveRun || hasEndedRun) {
    drawComicButton(ctx, hits, {
      id: 'homeNewRun',
      label: hasActiveRun ? '重开一局新身份' : '直接开启新一局',
      rect: { x: padX, y, w: innerW, h: minTap },
      fill: ink.surface,
      fontSize: 25,
      disabled: Boolean(state.readOnlyReason),
      pressed: local.pressedId === 'homeNewRun',
      clipRect: viewportRect,
      scrollViewId: 'homeScroll',
      contentTop: y - (viewportRect.y - scrollTop),
      invoke: () => controller.startNewRun(),
    });
    y += minTap + 14;
  }

  // Unlocked Identity Preference Selector (allows choosing newly unlocked identities!)
  const unlockedIdentities = state.content.identities.filter((id) =>
    unlockedIdentity(id.id, state.codex.unlockedTalentIds, state.content),
  );
  if (unlockedIdentities.length > 1) {
    const preferredId = state.codex.preferredIdentityId ?? null;
    const preferred = unlockedIdentities.find((id) => id.id === preferredId) ?? null;
    const idLabel = preferred ? `出战身份：${preferred.title}（点此切换）` : '出战身份：随机抽签（点此切换）';
    drawComicButton(ctx, hits, {
      id: 'homeIdentityPref',
      label: idLabel,
      rect: { x: padX, y, w: innerW, h: Math.max(minTap - 8, 76) },
      fill: preferred ? ink.sunSoft : ink.surface,
      fontSize: 22,
      disabled: Boolean(state.readOnlyReason),
      pressed: local.pressedId === 'homeIdentityPref',
      clipRect: viewportRect,
      scrollViewId: 'homeScroll',
      contentTop: y - (viewportRect.y - scrollTop),
      invoke: () => {
        const idx = preferred ? unlockedIdentities.findIndex((entry) => entry.id === preferred.id) : -1;
        const nextId = idx + 1 < unlockedIdentities.length ? unlockedIdentities[idx + 1]!.id : null;
        controller.setPreferredIdentityId(nextId);
      },
    });
    y += Math.max(minTap - 8, 76) + 14;
  }

  // Compact secondary dock: 图鉴工坊 / 声音 / 规则
  const dockGap = 14;
  const dockW = Math.floor((innerW - dockGap * 2) / 3);
  const dockContentTop = y - (viewportRect.y - scrollTop);
  drawComicButton(ctx, hits, {
    id: 'homeCodex',
    label: '图鉴工坊',
    rect: { x: padX, y, w: dockW, h: minTap },
    fill: ink.surface,
    fontSize: 24,
    pressed: local.pressedId === 'homeCodex',
    clipRect: viewportRect,
    scrollViewId: 'homeScroll',
    contentTop: dockContentTop,
    invoke: () => controller.openOverlay('codex'),
  });
  drawComicButton(ctx, hits, {
    id: 'homeSound',
    label: '声音设置',
    rect: { x: padX + dockW + dockGap, y, w: dockW, h: minTap },
    fill: ink.surface,
    fontSize: 24,
    pressed: local.pressedId === 'homeSound',
    clipRect: viewportRect,
    scrollViewId: 'homeScroll',
    contentTop: dockContentTop,
    invoke: () => controller.openOverlay('sound'),
  });
  drawComicButton(ctx, hits, {
    id: 'homeRules',
    label: '玩法速览',
    rect: { x: padX + (dockW + dockGap) * 2, y, w: innerW - (dockW + dockGap) * 2, h: minTap },
    fill: ink.surface,
    fontSize: 24,
    pressed: local.pressedId === 'homeRules',
    clipRect: viewportRect,
    scrollViewId: 'homeScroll',
    contentTop: dockContentTop,
    invoke: () => {
      local.rulesOpen = true;
      dc.onMutateLocal();
    },
  });
  y += minTap + 20;

  // Health advisory & Privacy notice footer
  ctx.save();
  ctx.fillStyle = ink.muted;
  ctx.font = canvasFont('normal', 18, fonts.body);
  const advisory = '健康游戏忠告：抵制不良游戏，拒绝盗版游戏。注意自我保护，谨防受骗上当。适度游戏益脑，沉迷游戏伤身。合理安排时间，享受健康生活。';
  const advH = drawWrappedLabel(ctx, hits, advisory, padX + 4, y, innerW - 8, 25, { align: 'center' });
  y += advH + 10;
  ctx.font = canvasFont('normal', 17, fonts.body);
  const privacyLine = '纯单机本地存档 · 点击右上角 CADPA 12+ 查看适龄与隐私说明';
  drawWrappedLabel(ctx, hits, privacyLine, padX + 4, y, innerW - 8, 24, { align: 'center' });
  ctx.restore();
  y += 42;

  const totalContentHeight = y - (viewportRect.y - scrollTop);
  scroll.setMetrics(viewportRect, totalContentHeight);
  scroll.drawScrollbar(ctx);
  ctx.restore();

  // Expandable CADPA 12+ Age & Privacy Notice modal
  if (local.ageNoticeOpen) {
    const panelH = Math.min(height - safeTop - safeBottom - 80, 560);
    const panelRect: Rect = {
      x: 34,
      y: Math.max(safeTop + 20, (height - panelH) / 2),
      w: width - 68,
      h: panelH,
    };
    const body = drawModalShell(ctx, hits, width, height, panelRect, '适龄提示与隐私说明', {
      subtitle: 'CADPA 12+ · 轻喜剧历史架空滑卡游戏',
      closeBtnId: 'closeAgeNotice',
      onClose: () => {
        local.ageNoticeOpen = false;
        dc.onMutateLocal();
      },
      onBackdrop: () => {
        local.ageNoticeOpen = false;
        dc.onMutateLocal();
      },
      zBase: 60,
    });
    ctx.save();
    ctx.fillStyle = ink.text;
    ctx.font = canvasFont('normal', 22, fonts.body);
    const lines = [
      '1. 本游戏为以明末社会生活为背景的架空轻喜剧文字滑卡游戏，适合 12 周岁及以上用户，建议未成年人在监护人指导下合理安排游玩时间。',
      '2. 游戏不含真人对战、语音聊天或强制内购；所有游戏进度与图鉴记录仅保存在本机存储中，不收集用户个人敏感信息。',
      '3. 游戏内部分奇物或复活机制在配置正式激励视频广告位后可自愿观看获取，不影响免费通关体验。',
    ];
    let ly = body.y;
    for (const para of lines) {
      ly += drawWrappedLabel(ctx, hits, para, body.x, ly, body.w, 30) + 14;
    }
    ctx.restore();
  }
}
