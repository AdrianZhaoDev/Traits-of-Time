import type { AudioChannel } from '../../audio';
import { fonts, ink } from '../../ui';
import { reviveKey } from '../engine';
import { drawReignsReportCard } from '../share';
import {
  MEGAPHONE_MODES,
  SWIPE_STATS,
  SWIPE_STAT_LABELS,
  type MegaphoneMode,
  type RewardOffer,
} from '../types';
import { drawComicButton, drawModalShell, drawWrappedLabel } from './draw-helpers';
import { canvasFont, clamp, roundedRectPath, type Rect } from './math';
import { CanvasScrollView } from './scroll';
import type { CodexTab, StageDrawContext } from './state';

const MODE_META: Record<MegaphoneMode, { name: string; desc: string; color: string }> = {
  clearance: { name: '清仓大甩卖', desc: '稳住银粮与摊子', color: '#E0A11B' },
  dance: { name: '广场舞领拍', desc: '拉拢街坊与人脉', color: '#2D8A6E' },
  pitch: { name: '成功学画饼', desc: '拉满排面与官威', color: '#BF3527' },
};

const CODEX_TABS: Array<{ id: CodexTab; label: string }> = [
  { id: 'relics', label: '奇物' },
  { id: 'talents', label: '改装' },
  { id: 'deaths', label: '结局' },
  { id: 'combos', label: '羁绊' },
  { id: 'titles', label: '称号' },
];

let cachedEndingBoardKey = '';
let cachedEndingCanvas: HTMLCanvasElement | null = null;

function getScroll(dc: StageDrawContext, id: string): CanvasScrollView {
  let scroll = dc.scrolls.get(id);
  if (!scroll) {
    scroll = new CanvasScrollView(id);
    dc.scrolls.set(id, scroll);
  }
  return scroll;
}

function findOffer(offers: RewardOffer[], placement: RewardOffer['request']['placement'], option?: 'reroll' | 'take_all'): RewardOffer | undefined {
  return offers.find((o) => {
    if (o.request.placement !== placement) return false;
    if (o.request.placement === 'draft_offer' && option) {
      return o.request.option === option;
    }
    return true;
  });
}

export function drawActiveOverlay(dc: StageDrawContext): void {
  const { state, local } = dc;

  // Controller overlays take precedence
  switch (state.overlay) {
    case 'megaphone':
      drawMegaphoneOverlay(dc);
      return;
    case 'relicDraft':
      drawRelicDraftOverlay(dc);
      return;
    case 'relicDetail':
      drawRelicDetailOverlay(dc);
      return;
    case 'codex':
      drawCodexOverlay(dc);
      return;
    case 'sound':
      drawSoundOverlay(dc);
      return;
    case 'restart':
      drawRestartOverlay(dc);
      return;
    case 'revivePrompt':
      drawReviveOverlay(dc);
      return;
    case 'saveFailure':
      drawSaveFailureOverlay(dc);
      return;
    case 'ending':
      drawEndingOverlay(dc);
      return;
    default:
      break;
  }

  // Local non-controller sheets/drawers
  if (local.rulesOpen) {
    drawRulesOverlay(dc);
  } else if (local.recapOpen) {
    drawRecapOverlay(dc);
  } else if (local.menuOpen) {
    drawMenuDrawer(dc);
  }
}

function drawMenuDrawer(dc: StageDrawContext): void {
  const { ctx, width, height, safeTop, safeBottom, cssScale, controller, hits, local, state } = dc;
  const minTap = Math.max(88, Math.ceil(46 * cssScale));
  const drawerW = Math.min(440, width - 80);
  const drawerRect: Rect = {
    x: width - drawerW,
    y: safeTop,
    w: drawerW,
    h: Math.max(300, height - safeTop - safeBottom),
  };

  ctx.save();
  ctx.fillStyle = ink.veil;
  ctx.fillRect(0, 0, width, height);
  ctx.restore();

  hits.register({
    id: '__menuBackdrop',
    rect: { x: 0, y: 0, w: width, h: height },
    label: '关闭菜单',
    disabled: false,
    zIndex: 50,
    role: 'backdrop',
    invoke: () => {
      local.menuOpen = false;
      dc.onMutateLocal();
    },
  });

  ctx.save();
  ctx.fillStyle = ink.paper;
  ctx.strokeStyle = ink.text;
  ctx.lineWidth = 4;
  ctx.fillRect(drawerRect.x, drawerRect.y, drawerRect.w, drawerRect.h);
  ctx.beginPath();
  ctx.moveTo(drawerRect.x, drawerRect.y);
  ctx.lineTo(drawerRect.x, drawerRect.y + drawerRect.h);
  ctx.stroke();

  ctx.fillStyle = ink.sun;
  ctx.fillRect(drawerRect.x + 2, drawerRect.y, drawerRect.w - 2, 102);
  ctx.fillStyle = ink.text;
  ctx.fillRect(drawerRect.x, drawerRect.y + 102, drawerRect.w, 3);
  ctx.font = canvasFont('bold', 30, fonts.title);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('行囊菜单', drawerRect.x + 24, drawerRect.y + 52);
  ctx.restore();

  drawComicButton(ctx, hits, {
    id: 'closeMenu',
    label: '✕',
    rect: { x: width - 108, y: drawerRect.y + 6, w: 92, h: 92 },
    fill: ink.surface,
    zIndex: 55,
    invoke: () => {
      local.menuOpen = false;
      dc.onMutateLocal();
    },
  });

  const scroll = getScroll(dc, 'menuScroll');
  const vp: Rect = { x: drawerRect.x + 18, y: drawerRect.y + 116, w: drawerRect.w - 36, h: drawerRect.h - 130 };
  ctx.save();
  ctx.beginPath();
  ctx.rect(vp.x, vp.y, vp.w, vp.h);
  ctx.clip();

  let y = vp.y - scroll.scrollTop;
  const items: Array<{ id: string; label: string; fill?: string; color?: string; invoke: () => void }> = [
    {
      id: 'gameCodex',
      label: `图鉴与工坊（声望 ${state.codex.reputation}）`,
      fill: ink.sunSoft,
      invoke: () => {
        local.menuOpen = false;
        controller.openOverlay('codex');
      },
    },
    {
      id: 'gameSound',
      label: '声音与震动设置',
      invoke: () => {
        local.menuOpen = false;
        controller.openOverlay('sound');
      },
    },
    {
      id: 'gameRules',
      label: '玩法速览（四维 / 喇叭 / 奇物）',
      invoke: () => {
        local.menuOpen = false;
        local.rulesOpen = true;
        dc.onMutateLocal();
      },
    },
    {
      id: 'gameRestart',
      label: '重新开启新一局',
      fill: '#FDE4DF',
      color: ink.accent,
      invoke: () => {
        local.menuOpen = false;
        controller.requestRestart();
      },
    },
    {
      id: 'gameHome',
      label: '暂存并返回首页',
      invoke: () => {
        local.menuOpen = false;
        controller.goHome();
      },
    },
  ];

  for (const item of items) {
    drawComicButton(ctx, hits, {
      id: item.id,
      label: item.label,
      rect: { x: vp.x, y, w: vp.w, h: minTap },
      fill: item.fill ?? ink.surface,
      color: item.color ?? ink.text,
      fontSize: 24,
      zIndex: 55,
      clipRect: vp,
      scrollViewId: 'menuScroll',
      contentTop: y - (vp.y - scroll.scrollTop),
      invoke: item.invoke,
    });
    y += minTap + 14;
  }

  scroll.setMetrics(vp, y - (vp.y - scroll.scrollTop));
  scroll.drawScrollbar(ctx);
  ctx.restore();
}

function drawRulesOverlay(dc: StageDrawContext): void {
  const { ctx, width, height, safeTop, safeBottom, local, hits } = dc;
  const panelH = Math.min(height - safeTop - safeBottom - 40, 780);
  const panelRect: Rect = { x: 28, y: Math.max(safeTop + 16, (height - panelH) / 2), w: width - 56, h: panelH };
  const body = drawModalShell(ctx, hits, width, height, panelRect, '玩法速览', {
    subtitle: '30秒看懂四维边界、大喇叭与奇物拖放',
    closeBtnId: 'closeRules',
    onClose: () => {
      local.rulesOpen = false;
      dc.onMutateLocal();
    },
    onBackdrop: () => {
      local.rulesOpen = false;
      dc.onMutateLocal();
    },
  });

  const scroll = getScroll(dc, 'rulesScroll');
  ctx.save();
  ctx.beginPath();
  ctx.rect(body.x, body.y, body.w, body.h);
  ctx.clip();

  const cards = [
    {
      title: '1. 四维双边界（0 或 100 即退场）',
      text: '左右滑动卡牌（或轻点卡牌左/右半区、按 A/D/方向键）应对明末奇事。体魄、银粮、人脉、官威任一项归零或爆满都会当场触发奇葩退场！',
    },
    {
      title: '2. 物理大喇叭三路喊话',
      text: '按住左下角大喇叭向上划出扇形轮盘，或轻点打开三路喊话（清仓/领拍/画饼），消耗 1 格电量强行改写当前牌局走向！',
    },
    {
      title: '3. 随身奇物介入与主动拖放',
      text: '第 2/6/14 幕可抽取现代奇物。奇物可自动劫持牌面选项；持有【502胶水】可拖到顶部四维槽封锁数值，持有【打火机】可拖到卡牌上烧掉重抽！',
    },
    {
      title: '4. 羁绊组合与 30 幕逆袭通关',
      text: '凑齐特定奇物组合可激活强力羁绊并注入专属金卡，撑过 30 幕即可登上《大明奇葩号外》通关特刊！',
    },
  ];

  let y = body.y - scroll.scrollTop;
  for (const c of cards) {
    ctx.fillStyle = ink.surface;
    ctx.strokeStyle = ink.text;
    ctx.lineWidth = 2.5;
    roundedRectPath(ctx, body.x, y, body.w, 138, 16);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = ink.accent;
    ctx.font = canvasFont('bold', 24, fonts.title);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(c.title, body.x + 16, y + 14, body.w - 32);
    hits.addText(c.title);

    ctx.fillStyle = ink.text;
    ctx.font = canvasFont('normal', 20, fonts.body);
    drawWrappedLabel(ctx, hits, c.text, body.x + 16, y + 48, body.w - 32, 27, { maxLines: 3 });
    y += 152;
  }

  scroll.setMetrics(body, y - (body.y - scroll.scrollTop));
  scroll.drawScrollbar(ctx);
  ctx.restore();
}

function drawRecapOverlay(dc: StageDrawContext): void {
  const { ctx, width, height, safeTop, safeBottom, state, local, hits } = dc;
  const recent = state.recentOutcomes.length > 0
    ? [...state.recentOutcomes].reverse()
    : state.run?.lastOutcome
      ? [{
          turn: state.run.lastOutcome.turn,
          speakerName: state.run.lastOutcome.speakerName,
          choiceLabel: '',
          resultText: state.run.lastOutcome.resultText,
          delta: state.run.lastOutcome.delta,
        }]
      : [];
  if (recent.length === 0) {
    local.recapOpen = false;
    return;
  }
  const panelH = Math.min(height - safeTop - safeBottom - 48, 620);
  const panelRect: Rect = { x: 30, y: Math.max(safeTop + 18, (height - panelH) / 2), w: width - 60, h: panelH };
  const body = drawModalShell(ctx, hits, width, height, panelRect, `近 ${recent.length} 幕回顾`, {
    subtitle: `最新：第 ${recent[0]!.turn} 幕 · ${recent[0]!.speakerName}`,
    closeBtnId: 'closeRecap',
    onClose: () => {
      local.recapOpen = false;
      dc.onMutateLocal();
    },
    onBackdrop: () => {
      local.recapOpen = false;
      dc.onMutateLocal();
    },
  });

  const scroll = getScroll(dc, 'recapScroll');
  ctx.save();
  ctx.beginPath();
  ctx.rect(body.x, body.y, body.w, body.h);
  ctx.clip();

  let y = body.y - scroll.scrollTop;
  for (const item of recent) {
    const deltas = SWIPE_STATS.filter((s) => Boolean(item.delta[s]))
      .map((s) => `${SWIPE_STAT_LABELS[s]}${(item.delta[s]! > 0 ? '+' : '') + item.delta[s]}`)
      .join(' · ');
    const cardH = deltas ? 156 : 126;
    ctx.fillStyle = ink.surface;
    ctx.strokeStyle = ink.text;
    ctx.lineWidth = 2.5;
    roundedRectPath(ctx, body.x, y, body.w, cardH, 14);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = ink.accent;
    ctx.font = canvasFont('bold', 21, fonts.title);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    const title = item.choiceLabel
      ? `第 ${item.turn} 幕 · ${item.speakerName}（${item.choiceLabel}）`
      : `第 ${item.turn} 幕 · ${item.speakerName}`;
    ctx.fillText(title, body.x + 14, y + 12, body.w - 28);
    hits.addText(title);

    ctx.fillStyle = ink.text;
    ctx.font = canvasFont('normal', 21, fonts.body);
    const used = drawWrappedLabel(ctx, hits, item.resultText, body.x + 14, y + 44, body.w - 28, 28, { maxLines: 2 });
    if (deltas) {
      ctx.fillStyle = ink.muted;
      ctx.font = canvasFont('bold', 19, fonts.title);
      ctx.fillText(deltas, body.x + 14, y + 50 + used, body.w - 28);
      hits.addText(deltas);
    }
    y += cardH + 12;
  }

  scroll.setMetrics(body, y - (body.y - scroll.scrollTop));
  scroll.drawScrollbar(ctx);
  ctx.restore();
}

function drawMegaphoneOverlay(dc: StageDrawContext): void {
  const { ctx, width, height, safeTop, safeBottom, cssScale, state, controller, hits } = dc;
  const card = state.activeCard;
  if (!card) return;
  const minTap = Math.max(88, Math.ceil(46 * cssScale));
  const panelH = Math.min(height - safeTop - safeBottom - 32, 760);
  const panelRect: Rect = { x: 28, y: Math.max(safeTop + 14, (height - panelH) / 2), w: width - 56, h: panelH };
  const body = drawModalShell(ctx, hits, width, height, panelRect, '大喇叭三路喊话', {
    subtitle: `当前电量 ${card.charge}/${card.chargeMax} · 消耗 1 格电量改写本幕`,
    headerFill: ink.sun,
    closeBtnId: 'closeMegaphone',
    onClose: () => controller.closeOverlay(),
    onBackdrop: () => controller.closeOverlay(),
  });

  const scroll = getScroll(dc, 'megaphoneScroll');
  ctx.save();
  ctx.beginPath();
  ctx.rect(body.x, body.y, body.w, body.h);
  ctx.clip();

  let y = body.y - scroll.scrollTop;
  for (const mode of MEGAPHONE_MODES) {
    const entry = card.megaphone[mode];
    const meta = MODE_META[mode];
    const boxH = Math.max(minTap + 68, 152);
    const disabled = card.charge <= 0 || state.busy;

    ctx.fillStyle = ink.surface;
    ctx.strokeStyle = disabled ? ink.line : meta.color;
    ctx.lineWidth = 3;
    roundedRectPath(ctx, body.x, y, body.w, boxH, 16);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = meta.color;
    ctx.font = canvasFont('bold', 24, fonts.title);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(`${meta.name} · ${meta.desc}`, body.x + 16, y + 12, body.w - 32);

    ctx.fillStyle = ink.text;
    ctx.font = canvasFont('normal', 20, fonts.body);
    drawWrappedLabel(ctx, hits, `“${entry.line}”`, body.x + 16, y + 44, body.w - 32, 26, { maxLines: 1 });

    drawComicButton(ctx, hits, {
      id: `megaMode_${mode}`,
      label: disabled ? '电量不足' : `喊这句：${entry.choice.label}`,
      rect: { x: body.x + 14, y: y + boxH - minTap - 10, w: body.w - 28, h: minTap },
      fill: disabled ? ink.disabled : meta.color,
      color: disabled ? ink.muted : ink.paper,
      disabled,
      fontSize: 23,
      zIndex: 55,
      clipRect: body,
      scrollViewId: 'megaphoneScroll',
      contentTop: y + boxH - minTap - 10 - (body.y - scroll.scrollTop),
      invoke: () => controller.useMegaphoneChoice(card.key, mode),
    });

    y += boxH + 14;
  }

  // Optional emergency video recharge ONLY if configured & offered
  const rechargeOffer = findOffer(state.rewardOffers, 'megaphone_recharge');
  if (rechargeOffer && state.rewardConfigured) {
    if (rechargeOffer.status === 'ready') {
      drawComicButton(ctx, hits, {
        id: 'megaphoneRechargeBtn',
        label: '看激励视频紧急充 1 格电',
        rect: { x: body.x, y, w: body.w, h: minTap },
        fill: ink.accent,
        color: ink.accentInk,
        primary: true,
        disabled: state.busy,
        zIndex: 55,
        clipRect: body,
        scrollViewId: 'megaphoneScroll',
        contentTop: y - (body.y - scroll.scrollTop),
        invoke: () => controller.watchReward(rechargeOffer.request),
      });
      y += minTap + 12;
    } else if (rechargeOffer.reason) {
      ctx.fillStyle = ink.muted;
      ctx.font = canvasFont('normal', 20, fonts.body);
      y += drawWrappedLabel(ctx, hits, rechargeOffer.reason, body.x, y, body.w, 28) + 12;
    }
  }

  scroll.setMetrics(body, y - (body.y - scroll.scrollTop));
  scroll.drawScrollbar(ctx);
  ctx.restore();
}

function drawRelicDraftOverlay(dc: StageDrawContext): void {
  const { ctx, width, height, safeTop, safeBottom, cssScale, state, controller, hits, art, relicIcons } = dc;
  const draft = state.draft;
  if (!draft) return;
  const minTap = Math.max(88, Math.ceil(46 * cssScale));
  const panelH = Math.min(height - safeTop - safeBottom - 28, 860);
  const panelRect: Rect = { x: 24, y: Math.max(safeTop + 12, (height - panelH) / 2), w: width - 48, h: panelH };
  const body = drawModalShell(ctx, hits, width, height, panelRect, `第 ${draft.state.turn} 幕 · 奇物补给`, {
    subtitle: `还可挑选 ${draft.state.picksLeft} 件现代奇物带在身上`,
    headerFill: ink.sun,
  });

  const scroll = getScroll(dc, 'draftScroll');
  ctx.save();
  ctx.beginPath();
  ctx.rect(body.x, body.y, body.w, body.h);
  ctx.clip();

  let y = body.y - scroll.scrollTop;

  for (const relicId of draft.state.offers) {
    const relic = state.content.relics.find((r) => r.id === relicId);
    if (!relic) continue;
    const cardH = Math.max(minTap + 78, 166);

    ctx.fillStyle = ink.surface;
    ctx.strokeStyle = ink.text;
    ctx.lineWidth = 3;
    roundedRectPath(ctx, body.x, y, body.w, cardH, 18);
    ctx.fill();
    ctx.stroke();

    const iconSize = 84;
    const iconPath = relicIcons.get(relic.id);
    if (iconPath) {
      art.drawRelicSprite(ctx, relic.id, iconPath, body.x + 14, y + 14, iconSize);
    }

    ctx.fillStyle = ink.text;
    ctx.font = canvasFont('bold', 25, fonts.title);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(`${relic.name} [${relic.rarity}]`, body.x + 112, y + 14, body.w - 126);

    ctx.fillStyle = ink.muted;
    ctx.font = canvasFont('normal', 19, fonts.body);
    drawWrappedLabel(ctx, hits, relic.summary, body.x + 112, y + 46, body.w - 126, 25, { maxLines: 2 });

    const btnY = y + cardH - minTap - 10;
    drawComicButton(ctx, hits, {
      id: `draft_${relic.id}`,
      label: `收入行囊 · ${relic.shortName}`,
      rect: { x: body.x + 14, y: btnY, w: body.w - 28, h: minTap },
      fill: ink.sun,
      primary: true,
      disabled: state.busy,
      fontSize: 24,
      zIndex: 55,
      clipRect: body,
      scrollViewId: 'draftScroll',
      contentTop: btnY - (body.y - scroll.scrollTop),
      invoke: () => controller.pickDraftRelic(draft.key, relic.id),
    });

    y += cardH + 14;
  }

  // Free reroll button if talent unlocked
  if (draft.canFreeReroll) {
    drawComicButton(ctx, hits, {
      id: 'draftFreeRerollBtn',
      label: '免费刷新这一轮补给',
      rect: { x: body.x, y, w: body.w, h: minTap },
      fill: ink.sunSoft,
      disabled: state.busy,
      fontSize: 24,
      zIndex: 55,
      clipRect: body,
      scrollViewId: 'draftScroll',
      contentTop: y - (body.y - scroll.scrollTop),
      invoke: () => controller.rerollDraftForFree(draft.key),
    });
    y += minTap + 12;
  }

  // Video offers ONLY shown when rewardConfigured is true!
  if (state.rewardConfigured) {
    const rerollOffer = findOffer(state.rewardOffers, 'draft_offer', 'reroll');
    const takeAllOffer = findOffer(state.rewardOffers, 'draft_offer', 'take_all');

    if (rerollOffer?.status === 'ready') {
      drawComicButton(ctx, hits, {
        id: 'draftVideoRerollBtn',
        label: '看视频换一批补给',
        rect: { x: body.x, y, w: body.w, h: minTap },
        fill: ink.surface,
        disabled: state.busy,
        fontSize: 23,
        zIndex: 55,
        clipRect: body,
        scrollViewId: 'draftScroll',
        contentTop: y - (body.y - scroll.scrollTop),
        invoke: () => controller.watchReward(rerollOffer.request),
      });
      y += minTap + 12;
    }

    if (takeAllOffer?.status === 'ready') {
      drawComicButton(ctx, hits, {
        id: 'draftVideoTakeAllBtn',
        label: '看视频本轮奇物一次全领',
        rect: { x: body.x, y, w: body.w, h: minTap },
        fill: ink.accent,
        color: ink.accentInk,
        primary: true,
        disabled: state.busy,
        fontSize: 24,
        zIndex: 55,
        clipRect: body,
        scrollViewId: 'draftScroll',
        contentTop: y - (body.y - scroll.scrollTop),
        invoke: () => controller.watchReward(takeAllOffer.request),
      });
      y += minTap + 12;
    }
  }

  scroll.setMetrics(body, y - (body.y - scroll.scrollTop));
  scroll.drawScrollbar(ctx);
  ctx.restore();
}

function drawRelicDetailOverlay(dc: StageDrawContext): void {
  const { ctx, width, height, safeTop, safeBottom, cssScale, state, controller, hits, art, relicIcons } = dc;
  const relicId = state.selectedRelicDetailId;
  const relic = state.content.relics.find((r) => r.id === relicId);
  if (!relic) return;

  const minTap = Math.max(88, Math.ceil(46 * cssScale));
  const panelH = Math.min(height - safeTop - safeBottom - 40, 680);
  const panelRect: Rect = { x: 30, y: Math.max(safeTop + 16, (height - panelH) / 2), w: width - 60, h: panelH };
  const body = drawModalShell(ctx, hits, width, height, panelRect, `${relic.name} [${relic.rarity}]`, {
    subtitle: '随身奇物详情 · 也可直接从底栏长按拖放发动',
    closeBtnId: 'closeRelicDetail',
    onClose: () => controller.closeOverlay(),
    onBackdrop: () => controller.closeOverlay(),
  });

  const scroll = getScroll(dc, 'relicDetailScroll');
  ctx.save();
  ctx.beginPath();
  ctx.rect(body.x, body.y, body.w, body.h);
  ctx.clip();

  let y = body.y - scroll.scrollTop;
  const iconPath = relicIcons.get(relic.id);
  if (iconPath) {
    art.drawRelicSprite(ctx, relic.id, iconPath, body.x, y, 96);
  }
  ctx.fillStyle = ink.text;
  ctx.font = canvasFont('normal', 23, fonts.body);
  const descH = drawWrappedLabel(ctx, hits, relic.summary, body.x + 114, y + 6, body.w - 114, 32);
  y += Math.max(108, descH + 22);

  // Active relic actions (502 Glue / Lighter)
  const card = state.activeCard;
  const actions = card?.relicActions.filter((entry) => entry.action.relicId === relic.id) ?? [];
  for (const entry of actions) {
    const act = entry.action;
    const btnId = act.kind === 'lock_stat'
      ? `useRelic_lock_${act.stat}`
      : `useRelic_redraw_${act.relicId}`;
    const btnLabel = act.kind === 'lock_stat'
      ? `封锁【${SWIPE_STAT_LABELS[act.stat]}】2 幕${entry.reason ? `（${entry.reason}）` : ''}`
      : `烧掉当前牌重抽${entry.reason ? `（${entry.reason}）` : ''}`;

    drawComicButton(ctx, hits, {
      id: btnId,
      label: btnLabel,
      rect: { x: body.x, y, w: body.w, h: minTap },
      fill: entry.enabled ? ink.sun : ink.disabled,
      primary: entry.enabled,
      disabled: !entry.enabled || state.busy,
      fontSize: 23,
      zIndex: 55,
      clipRect: body,
      scrollViewId: 'relicDetailScroll',
      contentTop: y - (body.y - scroll.scrollTop),
      invoke: () => {
        if (card) controller.useRelic(card.key, act);
      },
    });
    y += minTap + 12;
  }

  scroll.setMetrics(body, y - (body.y - scroll.scrollTop));
  scroll.drawScrollbar(ctx);
  ctx.restore();
}

function drawCodexOverlay(dc: StageDrawContext): void {
  const { ctx, width, height, safeTop, safeBottom, cssScale, state, controller, hits, local, art, relicIcons } = dc;
  const minTap = Math.max(88, Math.ceil(46 * cssScale));
  const panelH = Math.min(height - safeTop - safeBottom - 24, height - 32);
  const panelRect: Rect = { x: 20, y: Math.max(safeTop + 10, (height - panelH) / 2), w: width - 40, h: panelH };
  const body = drawModalShell(ctx, hits, width, height, panelRect, '图鉴与工坊', {
    subtitle: `声望 ${state.codex.reputation} · 已完成 ${state.codex.runsCompleted} 局 · 通关 ${state.codex.victories} 次`,
    closeBtnId: 'closeCodex',
    onClose: () => controller.closeOverlay(),
    onBackdrop: () => controller.closeOverlay(),
  });

  // Tab bar
  const tabGap = 8;
  const tabW = Math.floor((body.w - tabGap * (CODEX_TABS.length - 1)) / CODEX_TABS.length);
  const tabH = Math.max(minTap, 82);
  CODEX_TABS.forEach((tab, idx) => {
    const tx = body.x + idx * (tabW + tabGap);
    const tw = idx === CODEX_TABS.length - 1 ? body.w - (tabW + tabGap) * (CODEX_TABS.length - 1) : tabW;
    const active = local.codexTab === tab.id;
    drawComicButton(ctx, hits, {
      id: `codexTab_${tab.id}`,
      label: tab.label,
      rect: { x: tx, y: body.y, w: tw, h: tabH },
      fill: active ? ink.sun : ink.surface,
      border: active ? ink.accent : ink.text,
      fontSize: 22,
      zIndex: 55,
      invoke: () => {
        local.codexTab = tab.id;
        dc.scrolls.get('codexScroll')?.reset();
        dc.onMutateLocal();
      },
    });
  });

  const listVp: Rect = {
    x: body.x,
    y: body.y + tabH + 14,
    w: body.w,
    h: Math.max(120, body.h - tabH - 14),
  };
  const scroll = getScroll(dc, 'codexScroll');

  ctx.save();
  ctx.beginPath();
  ctx.rect(listVp.x, listVp.y, listVp.w, listVp.h);
  ctx.clip();

  let y = listVp.y - scroll.scrollTop;

  if (local.codexTab === 'relics') {
    for (const relic of state.content.relics) {
      const unlocked = state.codex.unlockedRelics.includes(relic.id);
      const canBuy = !unlocked && state.codex.reputation >= relic.unlockCost && !state.readOnlyReason;
      const rowH = unlocked ? 124 : Math.max(minTap + 88, 178);

      ctx.fillStyle = unlocked ? ink.surface : '#F4ECE0';
      ctx.strokeStyle = unlocked ? ink.text : ink.line;
      ctx.lineWidth = 2.5;
      roundedRectPath(ctx, listVp.x, y, listVp.w, rowH, 16);
      ctx.fill();
      ctx.stroke();

      const iconPath = relicIcons.get(relic.id);
      if (iconPath) {
        ctx.save();
        if (!unlocked) ctx.globalAlpha = 0.45;
        art.drawRelicSprite(ctx, relic.id, iconPath, listVp.x + 14, y + 18, 76);
        ctx.restore();
      }

      ctx.fillStyle = ink.text;
      ctx.font = canvasFont('bold', 24, fonts.title);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(`${relic.name} [${relic.rarity}]${unlocked ? ' · 已解锁' : ''}`, listVp.x + 104, y + 14, listVp.w - 118);

      ctx.fillStyle = ink.muted;
      ctx.font = canvasFont('normal', 19, fonts.body);
      drawWrappedLabel(ctx, hits, relic.summary, listVp.x + 104, y + 48, listVp.w - 118, 25, { maxLines: 2 });

      if (!unlocked) {
        const btnY = y + rowH - minTap - 10;
        drawComicButton(ctx, hits, {
          id: `unlockRelic_${relic.id}`,
          label: `消耗 ${relic.unlockCost} 声望解锁`,
          rect: { x: listVp.x + 14, y: btnY, w: listVp.w - 28, h: minTap },
          fill: canBuy ? ink.sun : ink.disabled,
          disabled: !canBuy,
          fontSize: 22,
          zIndex: 55,
          clipRect: listVp,
          scrollViewId: 'codexScroll',
          contentTop: btnY - (listVp.y - scroll.scrollTop),
          invoke: () => controller.unlockRelic(relic.id),
        });
      }
      y += rowH + 12;
    }
  } else if (local.codexTab === 'talents') {
    for (const talent of state.content.manifest.talents) {
      const view = state.talents.find((t) => t.id === talent.id);
      const status = view?.status ?? 'locked';
      const rowH = Math.max(minTap + 82, 172);

      ctx.fillStyle = status === 'owned' ? '#ECF7EE' : ink.surface;
      ctx.strokeStyle = status === 'owned' ? '#2E8B57' : ink.text;
      ctx.lineWidth = 2.5;
      roundedRectPath(ctx, listVp.x, y, listVp.w, rowH, 16);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = ink.text;
      ctx.font = canvasFont('bold', 24, fonts.title);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(talent.name, listVp.x + 16, y + 14, listVp.w - 32);

      ctx.fillStyle = ink.muted;
      ctx.font = canvasFont('normal', 19, fonts.body);
      drawWrappedLabel(ctx, hits, talent.summary, listVp.x + 16, y + 46, listVp.w - 32, 24, { maxLines: 2 });

      const btnY = y + rowH - minTap - 10;
      const btnLabel = status === 'owned'
        ? '已改装（下局生效）'
        : status === 'ready'
          ? `花费 ${talent.cost} 声望改装`
          : status === 'unaffordable'
            ? `声望不足（需 ${talent.cost}）`
            : status === 'read_only'
              ? '只读模式不可改装'
              : '需先完成前置改装';

      drawComicButton(ctx, hits, {
        id: `buyTalent_${talent.id}`,
        label: btnLabel,
        rect: { x: listVp.x + 14, y: btnY, w: listVp.w - 28, h: minTap },
        fill: status === 'ready' ? ink.sun : ink.disabled,
        primary: status === 'ready',
        disabled: status !== 'ready',
        fontSize: 22,
        zIndex: 55,
        clipRect: listVp,
        scrollViewId: 'codexScroll',
        contentTop: btnY - (listVp.y - scroll.scrollTop),
        invoke: () => controller.buyTalent(talent.id),
      });
      y += rowH + 12;
    }
  } else if (local.codexTab === 'deaths') {
    for (const death of state.content.deaths) {
      const seen = state.codex.unlockedDeaths.includes(death.id);
      const rowH = 104;
      ctx.fillStyle = seen ? ink.surface : '#F2ECE2';
      ctx.strokeStyle = seen ? ink.text : ink.line;
      ctx.lineWidth = 2;
      roundedRectPath(ctx, listVp.x, y, listVp.w, rowH, 14);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = seen ? ink.accent : ink.muted;
      ctx.font = canvasFont('bold', 23, fonts.title);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(seen ? death.name : '？？？ · 未收录结局', listVp.x + 16, y + 14, listVp.w - 32);

      ctx.fillStyle = ink.muted;
      ctx.font = canvasFont('normal', 19, fonts.body);
      drawWrappedLabel(ctx, hits, seen ? death.epitaph : '在明末闯荡中触发对应边界或事件解锁', listVp.x + 16, y + 48, listVp.w - 32, 24, { maxLines: 2 });
      y += rowH + 10;
    }
  } else if (local.codexTab === 'combos') {
    for (const combo of state.content.combos) {
      const seen = state.codex.unlockedCombos.includes(combo.id);
      const rowH = 112;
      ctx.fillStyle = seen ? '#FFF8DF' : '#F2ECE2';
      ctx.strokeStyle = seen ? ink.accent : ink.line;
      ctx.lineWidth = 2.5;
      roundedRectPath(ctx, listVp.x, y, listVp.w, rowH, 14);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = ink.text;
      ctx.font = canvasFont('bold', 23, fonts.title);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(seen ? `★ ${combo.name}` : '★ 未知羁绊', listVp.x + 16, y + 14, listVp.w - 32);

      ctx.fillStyle = ink.muted;
      ctx.font = canvasFont('normal', 19, fonts.body);
      drawWrappedLabel(ctx, hits, combo.summary, listVp.x + 16, y + 48, listVp.w - 32, 25, { maxLines: 2 });
      y += rowH + 10;
    }
  } else {
    for (const title of state.content.titles) {
      const seen = state.codex.unlockedTitles.includes(title.id);
      const rowH = 104;
      ctx.fillStyle = seen ? ink.surface : '#F2ECE2';
      ctx.strokeStyle = seen ? ink.text : ink.line;
      ctx.lineWidth = 2;
      roundedRectPath(ctx, listVp.x, y, listVp.w, rowH, 14);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = seen ? ink.text : ink.muted;
      ctx.font = canvasFont('bold', 23, fonts.title);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(seen ? `🏅 ${title.name}` : `🔒 ${title.name}`, listVp.x + 16, y + 14, listVp.w - 32);

      ctx.fillStyle = ink.muted;
      ctx.font = canvasFont('normal', 19, fonts.body);
      drawWrappedLabel(ctx, hits, seen ? title.description : title.hint, listVp.x + 16, y + 48, listVp.w - 32, 24, { maxLines: 2 });
      y += rowH + 10;
    }
  }

  scroll.setMetrics(listVp, y - (listVp.y - scroll.scrollTop));
  scroll.drawScrollbar(ctx);
  ctx.restore();
}

function drawSoundOverlay(dc: StageDrawContext): void {
  const { ctx, width, height, safeTop, safeBottom, cssScale, audio, controller, hits, local } = dc;
  const minTap = Math.max(88, Math.ceil(46 * cssScale));
  const panelH = Math.min(height - safeTop - safeBottom - 36, 580);
  const panelRect: Rect = { x: 30, y: Math.max(safeTop + 16, (height - panelH) / 2), w: width - 60, h: panelH };
  const body = drawModalShell(ctx, hits, width, height, panelRect, '声音与震动设置', {
    closeBtnId: 'closeSound',
    onClose: () => controller.closeOverlay(),
    onBackdrop: () => controller.closeOverlay(),
  });

  const scroll = getScroll(dc, 'soundScroll');
  ctx.save();
  ctx.beginPath();
  ctx.rect(body.x, body.y, body.w, body.h);
  ctx.clip();

  const channels: Array<{ key: AudioChannel; label: string }> = [
    { key: 'music', label: '背景音乐' },
    { key: 'effects', label: '互动音效' },
    { key: 'ambience', label: '地域氛围' },
  ];
  const settings = audio.getSettings();
  let y = body.y - scroll.scrollTop;

  for (const ch of channels) {
    const pct = Math.round(settings[ch.key] * 100);
    ctx.fillStyle = ink.text;
    ctx.font = canvasFont('bold', 24, fonts.title);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${ch.label}：${pct}%`, body.x + 8, y + minTap / 2);

    const btnW = 112;
    drawComicButton(ctx, hits, {
      id: `sound_${ch.key}_down`,
      label: '－',
      rect: { x: body.x + body.w - btnW * 2 - 14, y, w: btnW, h: minTap },
      zIndex: 55,
      clipRect: body,
      scrollViewId: 'soundScroll',
      contentTop: y - (body.y - scroll.scrollTop),
      invoke: () => {
        audio.setVolume(ch.key, clamp(settings[ch.key] - 0.2, 0, 1));
        dc.onMutateLocal();
      },
    });
    drawComicButton(ctx, hits, {
      id: `sound_${ch.key}_up`,
      label: '＋',
      rect: { x: body.x + body.w - btnW, y, w: btnW, h: minTap },
      fill: ink.sun,
      zIndex: 55,
      clipRect: body,
      scrollViewId: 'soundScroll',
      contentTop: y - (body.y - scroll.scrollTop),
      invoke: () => {
        audio.setVolume(ch.key, clamp(settings[ch.key] + 0.2, 0, 1));
        dc.onMutateLocal();
      },
    });
    y += minTap + 16;
  }

  const vibOn = audio.vibrateEnabled;
  local.vibrationEnabled = vibOn;
  drawComicButton(ctx, hits, {
    id: 'toggleVibrationBtn',
    label: vibOn ? '触感震动：开启' : '触感震动：关闭',
    rect: { x: body.x, y, w: body.w, h: minTap },
    fill: vibOn ? ink.sunSoft : ink.surface,
    zIndex: 55,
    clipRect: body,
    scrollViewId: 'soundScroll',
    contentTop: y - (body.y - scroll.scrollTop),
    invoke: () => {
      audio.setVibrateEnabled(!vibOn);
      local.vibrationEnabled = audio.vibrateEnabled;
      dc.onMutateLocal();
    },
  });
  y += minTap + 16;

  scroll.setMetrics(body, y - (body.y - scroll.scrollTop));
  scroll.drawScrollbar(ctx);
  ctx.restore();
}

function drawRestartOverlay(dc: StageDrawContext): void {
  const { ctx, width, height, safeTop, safeBottom, cssScale, controller, hits } = dc;
  const minTap = Math.max(88, Math.ceil(46 * cssScale));
  const panelH = Math.min(height - safeTop - safeBottom - 40, 380);
  const panelRect: Rect = { x: 40, y: Math.max(safeTop + 20, (height - panelH) / 2), w: width - 80, h: panelH };
  const body = drawModalShell(ctx, hits, width, height, panelRect, '确认开启新局？', {
    headerFill: '#FDE4DF',
    headerColor: ink.accent,
    onBackdrop: () => controller.closeOverlay(),
  });

  ctx.save();
  ctx.fillStyle = ink.text;
  ctx.font = canvasFont('normal', 23, fonts.body);
  drawWrappedLabel(ctx, hits, '当前这一局进度将被替换；已收集的图鉴、声望和工坊改装全部保留，并在新局生效。', body.x, body.y, body.w, 32);
  ctx.restore();

  const btnY = body.y + body.h - minTap;
  const halfW = Math.floor((body.w - 16) / 2);
  drawComicButton(ctx, hits, {
    id: 'cancelRestart',
    label: '先继续玩',
    rect: { x: body.x, y: btnY, w: halfW, h: minTap },
    zIndex: 55,
    invoke: () => controller.closeOverlay(),
  });
  drawComicButton(ctx, hits, {
    id: 'confirmRestart',
    label: '确认重开',
    rect: { x: body.x + halfW + 16, y: btnY, w: body.w - halfW - 16, h: minTap },
    fill: ink.accent,
    color: ink.accentInk,
    primary: true,
    zIndex: 55,
    invoke: () => controller.confirmRestart(),
  });
}

function drawReviveOverlay(dc: StageDrawContext): void {
  const { ctx, width, height, safeTop, safeBottom, cssScale, state, controller, hits } = dc;
  const pending = state.run?.pendingRevive;
  if (!pending) return;

  const minTap = Math.max(88, Math.ceil(46 * cssScale));
  const panelH = Math.min(height - safeTop - safeBottom - 24, 520);
  const panelRect: Rect = { x: 28, y: Math.max(safeTop + 12, (height - panelH) / 2), w: width - 56, h: panelH };
  const body = drawModalShell(ctx, hits, width, height, panelRect, '绝境 · 时空喊停！', {
    subtitle: `触发退场：${pending.deathName}`,
    headerFill: ink.accent,
    headerColor: ink.accentInk,
  });

  const scroll = getScroll(dc, 'reviveScroll');
  ctx.save();
  ctx.beginPath();
  ctx.rect(body.x, body.y, body.w, body.h);
  ctx.clip();

  let y = body.y - scroll.scrollTop;
  ctx.fillStyle = ink.text;
  ctx.font = canvasFont('normal', 23, fonts.body);
  y += drawWrappedLabel(ctx, hits, pending.epitaph, body.x, y, body.w, 32) + 18;

  const reviveOffer = findOffer(state.rewardOffers, 'revive');
  if (reviveOffer && state.rewardConfigured) {
    if (reviveOffer.status === 'ready') {
      drawComicButton(ctx, hits, {
        id: 'reviveWatchBtn',
        label: '看激励视频拉回安全线（限 1 次）',
        rect: { x: body.x, y, w: body.w, h: minTap },
        fill: ink.sun,
        primary: true,
        disabled: state.busy,
        fontSize: 24,
        zIndex: 55,
        clipRect: body,
        scrollViewId: 'reviveScroll',
        contentTop: y - (body.y - scroll.scrollTop),
        invoke: () => controller.watchReward(reviveOffer.request),
      });
      y += minTap + 14;
    } else if (reviveOffer.reason) {
      ctx.fillStyle = ink.muted;
      ctx.font = canvasFont('normal', 20, fonts.body);
      y += drawWrappedLabel(ctx, hits, reviveOffer.reason, body.x, y, body.w, 28) + 14;
    }
  }

  drawComicButton(ctx, hits, {
    id: 'reviveDeclineBtn',
    label: '认领退场 · 印制《大明奇葩号外》',
    rect: { x: body.x, y, w: body.w, h: minTap },
    fill: ink.surface,
    disabled: state.busy,
    fontSize: 23,
    zIndex: 55,
    clipRect: body,
    scrollViewId: 'reviveScroll',
    contentTop: y - (body.y - scroll.scrollTop),
    invoke: () => {
      if (state.run) controller.declineRevive(reviveKey(state.run));
    },
  });
  y += minTap + 12;

  scroll.setMetrics(body, y - (body.y - scroll.scrollTop));
  scroll.drawScrollbar(ctx);
  ctx.restore();
}

function drawSaveFailureOverlay(dc: StageDrawContext): void {
  const { ctx, width, height, safeTop, safeBottom, cssScale, state, controller, hits } = dc;
  const minTap = Math.max(88, Math.ceil(46 * cssScale));
  const panelH = Math.min(height - safeTop - safeBottom - 40, 380);
  const panelRect: Rect = { x: 36, y: Math.max(safeTop + 20, (height - panelH) / 2), w: width - 72, h: panelH };
  const body = drawModalShell(ctx, hits, width, height, panelRect, '本机存档写入未确认', {
    headerFill: ink.accent,
    headerColor: ink.accentInk,
  });

  ctx.save();
  ctx.fillStyle = ink.text;
  ctx.font = canvasFont('normal', 22, fonts.body);
  drawWrappedLabel(ctx, hits, state.notice || '暂时无法写入本机存档，请检查存储空间或权限后重试。', body.x, body.y, body.w, 30);
  ctx.restore();

  const btnY = body.y + body.h - minTap;
  const halfW = Math.floor((body.w - 16) / 2);
  drawComicButton(ctx, hits, {
    id: 'retryStorageBtn',
    label: '重试保存',
    rect: { x: body.x, y: btnY, w: halfW, h: minTap },
    fill: ink.sun,
    primary: true,
    zIndex: 55,
    invoke: () => controller.retryStorage(),
  });
  drawComicButton(ctx, hits, {
    id: 'saveFailureHomeBtn',
    label: '返回首页',
    rect: { x: body.x + halfW + 16, y: btnY, w: body.w - halfW - 16, h: minTap },
    zIndex: 55,
    invoke: () => controller.goHome(),
  });
}

function drawEndingOverlay(dc: StageDrawContext): void {
  const { ctx, width, height, safeTop, safeBottom, cssScale, state, controller, platform, hits } = dc;
  const board = state.endingReport;
  const ended = state.run?.ended;
  if (!board || !ended) return;

  const minTap = Math.max(88, Math.ceil(46 * cssScale));
  const panelH = Math.min(height - safeTop - safeBottom - 20, height - 24);
  const panelRect: Rect = { x: 18, y: Math.max(safeTop + 8, (height - panelH) / 2), w: width - 36, h: panelH };
  const body = drawModalShell(ctx, hits, width, height, panelRect, '大明奇葩号外', {
    subtitle: `${ended.victory ? '通关特刊' : '退场号外'} · 本局声望 +${ended.reputationEarned}`,
    headerFill: ended.victory ? ink.sun : ink.accent,
    headerColor: ended.victory ? ink.text : ink.accentInk,
  });

  // Ensure accessible text contains stamp + epitaph
  hits.addText(board.stamp.text);
  hits.addText(board.epitaph);

  const scroll = getScroll(dc, 'endingScroll');
  ctx.save();
  ctx.beginPath();
  ctx.rect(body.x, body.y, body.w, body.h);
  ctx.clip();

  let y = body.y - scroll.scrollTop;

  // Render cached 750x600 broadside preview inside the ending view
  const key = `${board.stamp.id}:${board.finalYear}:${board.turnsSurvived}:${board.identityTitle}:${board.relicNames.join(',')}`;
  if (cachedEndingBoardKey !== key || !cachedEndingCanvas) {
    cachedEndingBoardKey = key;
    cachedEndingCanvas = drawReignsReportCard(platform, board);
  }
  const previewW = body.w;
  const previewH = Math.round((previewW * 600) / 750);
  ctx.save();
  ctx.strokeStyle = ink.text;
  ctx.lineWidth = 3;
  ctx.drawImage(cachedEndingCanvas, body.x, y, previewW, previewH);
  ctx.strokeRect(body.x, y, previewW, previewH);
  ctx.restore();
  y += previewH + 16;

  // Share button
  if (state.canShare) {
    drawComicButton(ctx, hits, {
      id: 'endingShareBtn',
      label: '分享号外 · 发起同身份挑战',
      rect: { x: body.x, y, w: body.w, h: minTap },
      fill: ink.sun,
      primary: true,
      disabled: state.busy,
      fontSize: 25,
      zIndex: 55,
      clipRect: body,
      scrollViewId: 'endingScroll',
      contentTop: y - (body.y - scroll.scrollTop),
      invoke: () => controller.shareEndingReport(),
    });
    y += minTap + 12;
  }

  // Optional double reputation video button
  const doubleOffer = findOffer(state.rewardOffers, 'double_reputation');
  if (doubleOffer?.status === 'ready' && state.rewardConfigured) {
    drawComicButton(ctx, hits, {
      id: 'endingDoubleRepBtn',
      label: `看视频双倍领取声望（+${ended.reputationEarned}）`,
      rect: { x: body.x, y, w: body.w, h: minTap },
      fill: ink.accent,
      color: ink.accentInk,
      primary: true,
      disabled: state.busy,
      fontSize: 24,
      zIndex: 55,
      clipRect: body,
      scrollViewId: 'endingScroll',
      contentTop: y - (body.y - scroll.scrollTop),
      invoke: () => controller.watchReward(doubleOffer.request),
    });
    y += minTap + 12;
  }

  // Bottom row: New Run + Home
  const halfW = Math.floor((body.w - 14) / 2);
  drawComicButton(ctx, hits, {
    id: 'endingNewRunBtn',
    label: '再闯一局',
    rect: { x: body.x, y, w: halfW, h: minTap },
    fill: ink.sunSoft,
    disabled: Boolean(state.readOnlyReason) || state.busy,
    fontSize: 24,
    zIndex: 55,
    clipRect: body,
    scrollViewId: 'endingScroll',
    contentTop: y - (body.y - scroll.scrollTop),
    invoke: () => controller.startNewRun(),
  });
  drawComicButton(ctx, hits, {
    id: 'endingHome',
    label: '返回首页',
    rect: { x: body.x + halfW + 14, y, w: body.w - halfW - 14, h: minTap },
    fill: ink.surface,
    disabled: state.busy,
    fontSize: 24,
    zIndex: 55,
    clipRect: body,
    scrollViewId: 'endingScroll',
    contentTop: y - (body.y - scroll.scrollTop),
    invoke: () => controller.goHome(),
  });
  y += minTap + 16;

  scroll.setMetrics(body, y - (body.y - scroll.scrollTop));
  scroll.drawScrollbar(ctx);
  ctx.restore();
}
