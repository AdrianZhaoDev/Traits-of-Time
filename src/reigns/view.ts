import type { AudioChannel, GameAudio } from '../audio';
import { GAME_NAME, HOME_TITLE } from '../brand';
import type { GamePlatform } from '../platform';
import { Ui, fonts, ink, type Style, type UiScene } from '../ui';
import { parseVectorRelicIcon } from './art';
import { megaphoneInterval, relicSlotLimit, reviveKey } from './engine';
import {
  MEGAPHONE_MODES,
  SWIPE_STATS,
  SWIPE_STAT_LABELS,
  type ChoiceView,
  type ComboDef,
  type DeathDef,
  type Expression,
  type MegaphoneMode,
  type PortraitKey,
  type RegionId,
  type RelicDef,
  type RewardOffer,
  type SwipeAppSnapshot,
  type SwipeControllerPort,
  type SwipeOverlay,
  type SwipeStat,
  type TalentDef,
  type TalentView,
  type VectorRelicIcon,
} from './types';

const [titleStart, titleMiddle, titleFinale] = HOME_TITLE.split('\n') as [string, string, string];

const REGION_LABEL: Readonly<Record<RegionId, string>> = {
  R_SHANBEI: '陕北灾区',
  R_CAPITAL: '京师直隶',
  R_JIANGNAN: '江南水乡',
};

const MODE_BADGE: Readonly<Record<MegaphoneMode, string>> = {
  clearance: '🏷 清仓',
  dance: '🎵 领拍',
  pitch: '📋 画饼',
};

const EDGE_HINT: Readonly<Record<NonNullable<DeathDef['triggerEdge']>, string>> = {
  min: '跌至 0 时触发',
  max: '涨至 100 时触发',
  card: '特定抉择翻车触发',
  victory: '撑过第 30 幕达成',
};

type CodexTab = 'deaths' | 'relics' | 'talents' | 'combos';

export type CustomCanvasSlot =
  | { kind: 'vectorRelic'; id: string; icon: VectorRelicIcon }
  | { kind: 'portrait'; id: string; portraitKey: PortraitKey; expression: Expression };

function hasOwn(record: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

function comboMatchesRelics(combo: ComboDef, held: ReadonlySet<string>): boolean {
  if (!combo.requireRelics.every((id) => held.has(id))) return false;
  if (combo.requireAnyRelic && combo.requireAnyRelic.length > 0) {
    return combo.requireAnyRelic.some((id) => held.has(id));
  }
  return true;
}

function formatSigned(value: number): string {
  return value > 0 ? `+${value}` : String(value);
}

function formatImpactLine(choice: ChoiceView): string {
  const parts: string[] = [];
  if (choice.impact.kind === 'exact') {
    for (const stat of SWIPE_STATS) {
      const val = choice.impact.delta[stat];
      if (val) parts.push(`${SWIPE_STAT_LABELS[stat]}${formatSigned(val)}`);
    }
  } else {
    for (const stat of SWIPE_STATS) {
      const mark = choice.impact.marks[stat];
      if (!mark) continue;
      const arrow = mark.direction === 'up'
        ? mark.size === 'large' ? '↑↑' : mark.size === 'hidden' ? '↑?' : '↑'
        : mark.size === 'large' ? '↓↓' : mark.size === 'hidden' ? '↓?' : '↓';
      parts.push(`${SWIPE_STAT_LABELS[stat]}${arrow}`);
    }
  }
  return parts.length > 0 ? parts.join(' · ') : '四维平稳';
}

function formatChoiceWarning(choice: ChoiceView): { text: string; danger: boolean } | null {
  if (choice.boundary.length > 0) {
    const labels = choice.boundary
      .map((edge) => `${SWIPE_STAT_LABELS[edge.stat]}${edge.edge === 'min' ? '归零' : '爆满'}`)
      .join('、');
    return { text: `⚠ 预计触边：${labels}`, danger: true };
  }
  if (choice.risk?.armed) {
    const pct = choice.risk.chancePct !== undefined ? `（${choice.risk.chancePct}%）` : '';
    return { text: `⚠ 风险已触发${pct}：${choice.risk.warning}`, danger: true };
  }
  if (choice.protectedBy) {
    return { text: '🛡 防疫手册将自动护持一次体魄归零', danger: false };
  }
  if (choice.risk) {
    return { text: `提示：${choice.risk.warning}`, danger: false };
  }
  return null;
}

function actionLabelForOutcome(snapshot: SwipeAppSnapshot): string {
  const outcome = snapshot.feedback?.outcome;
  if (!outcome) return '';
  if (outcome.action.side === 'megaphone') {
    const modeName = snapshot.content.megaphone.modes[outcome.action.mode]?.name ?? '大喇叭';
    return `📢 喊话 · ${modeName}`;
  }
  return outcome.action.side === 'left' ? '◀ 左滑抉择' : '右滑抉择 ▶';
}

export class SwipeViewBuilder {
  private codexTab: CodexTab = 'deaths';
  private showAgeNotice = false;
  private baseSlots: CustomCanvasSlot[] = [];
  private overlaySlots: CustomCanvasSlot[] = [];

  constructor(
    private readonly controller: SwipeControllerPort,
    private readonly audio: GameAudio,
    private readonly platform: GamePlatform,
    private readonly invalidate: () => void,
  ) {}

  getCustomSlots(layer: 'base' | 'overlay'): readonly CustomCanvasSlot[] {
    return layer === 'base' ? this.baseSlots : this.overlaySlots;
  }

  private relicIconNode(
    ui: Ui,
    slots: CustomCanvasSlot[],
    slotId: string,
    iconPath: string,
    size: number,
    style: Style = {},
  ): string {
    const vec = parseVectorRelicIcon(iconPath);
    if (vec) {
      slots.push({ kind: 'vectorRelic', id: slotId, icon: vec });
      return ui.view('', { width: size, height: size, backgroundColor: ink.clear, ...style }, slotId);
    }
    return ui.image(this.platform.asset(iconPath), size, size, style);
  }

  base(snapshot: SwipeAppSnapshot, height: number, safeTop: number, safeBottom: number): UiScene {
    this.baseSlots = [];
    const ui = new Ui(this.platform.getViewport().width);
    const available = Math.max(0, height - safeTop - safeBottom);
    const content = snapshot.screen === 'home'
      ? this.home(ui, snapshot, available)
      : this.game(ui, snapshot, available);
    return ui.finish(
      ui.view(content, {
        width: 750,
        height: available,
        position: 'absolute',
        left: 0,
        top: safeTop,
        backgroundColor: ink.paper,
      }),
      height,
    );
  }

  /** Dedicated Result Retention Layer when snapshot.feedback !== null (§6.2). */
  feedback(snapshot: SwipeAppSnapshot, height: number, safeTop: number, safeBottom: number): UiScene {
    this.overlaySlots = [];
    const ui = new Ui(this.platform.getViewport().width);
    const fb = snapshot.feedback;
    if (!fb) return ui.finish('', height, true);

    const { outcome, next } = fb;
    const inner = this.modalContentWidth(ui);
    const isPeril = outcome.kind === 'peril';
    const isHighlight = outcome.kind === 'highlight';
    const badgeLabel = isPeril
      ? '⚠ 危局触发'
      : isHighlight
        ? outcome.action.side === 'megaphone' ? '📢 喇叭反杀' : '★ 高光时刻'
        : '本幕结果';

    const headerHeight = ui.px(44);
    const badgeW = ui.px(110);
    const header = {
      height: headerHeight,
      xml: ui.row(
        ui.text(`第 ${outcome.turn} 幕 · ${outcome.speakerName}`, inner - badgeW - ui.px(8), {
          fontFamily: fonts.title,
          fontSize: ui.px(19),
          lineHeight: ui.px(26),
          fontWeight: '800',
          color: isPeril ? ink.accent : ink.text,
        })
          + ui.view(
            ui.text(badgeLabel, badgeW - ui.px(8), {
              fontSize: ui.px(12),
              lineHeight: ui.px(18),
              fontWeight: '800',
              textAlign: 'center',
              color: isPeril ? ink.accentInk : ink.text,
            }),
            {
              width: badgeW,
              height: ui.px(28),
              marginLeft: ui.px(8),
              justifyContent: 'center',
              alignItems: 'center',
              backgroundColor: isPeril ? ink.accent : isHighlight ? ink.sun : ink.sunSoft,
              borderWidth: ui.px(1.5),
              borderColor: ink.text,
              borderRadius: ui.px(6),
            },
          ),
        inner,
        { height: headerHeight },
      ),
    };

    const portraitSize = ui.px(ui.viewportWidth <= 340 ? 96 : 114);
    this.overlaySlots.push({
      kind: 'portrait',
      id: 'feedbackPortrait',
      portraitKey: outcome.portraitKey,
      expression: outcome.expression,
    });

    const sideTextW = inner - portraitSize - ui.px(12);
    const topBlock = ui.row(
      ui.view('', {
        width: portraitSize,
        height: portraitSize,
        borderWidth: ui.px(2),
        borderColor: isPeril ? ink.accent : ink.text,
        borderRadius: ui.px(10),
        backgroundColor: ink.paper,
      }, 'feedbackPortrait')
        + ui.view(
          ui.text(actionLabelForOutcome(snapshot), sideTextW, {
            fontSize: ui.px(13),
            lineHeight: ui.px(19),
            fontWeight: '700',
            color: isPeril ? ink.accent : ink.muted,
          })
            + ui.text(outcome.resultText, sideTextW, {
              fontSize: ui.px(16),
              lineHeight: ui.px(24),
              fontWeight: '700',
              color: ink.text,
              marginTop: ui.px(4),
            }),
          { width: sideTextW, marginLeft: ui.px(12) },
        ),
      inner,
      { alignItems: 'center', marginBottom: ui.px(12) },
    );

    // 4-Stat Net Change strip (always uses SWIPE_STAT_LABELS & actual net delta)
    const gap = ui.px(6);
    const colW = Math.floor((inner - gap * 3) / 4);
    const statRow = ui.row(
      SWIPE_STATS.map((stat, idx) => {
        const w = idx === 3 ? inner - (colW + gap) * 3 : colW;
        const delta = outcome.delta[stat] ?? 0;
        const after = outcome.statsAfter[stat];
        const edgeHit = after <= 0 || after >= 100;
        const deltaStr = delta === 0 ? '±0' : formatSigned(delta);
        const deltaColor = edgeHit || delta < 0 ? ink.accent : delta > 0 ? '#1E6F43' : ink.muted;
        return ui.view(
          ui.text(SWIPE_STAT_LABELS[stat], w - ui.px(8), {
            fontSize: ui.px(12),
            lineHeight: ui.px(17),
            color: edgeHit ? ink.accent : ink.muted,
            textAlign: 'center',
            fontWeight: '700',
          })
            + ui.text(deltaStr, w - ui.px(8), {
              fontSize: ui.px(16),
              lineHeight: ui.px(22),
              fontWeight: '900',
              color: deltaColor,
              textAlign: 'center',
            })
            + ui.text(`→ ${after}`, w - ui.px(8), {
              fontSize: ui.px(12),
              lineHeight: ui.px(16),
              color: edgeHit ? ink.accent : ink.text,
              fontWeight: edgeHit ? '800' : '600',
              textAlign: 'center',
            }),
          {
            width: w,
            paddingTop: ui.px(6),
            paddingBottom: ui.px(6),
            marginLeft: idx === 0 ? 0 : gap,
            backgroundColor: edgeHit ? '#FDE7E3' : delta !== 0 ? ink.sunSoft : ink.paper,
            borderWidth: ui.px(edgeHit ? 2 : 1),
            borderColor: edgeHit ? ink.accent : delta !== 0 ? ink.text : ink.line,
            borderRadius: ui.px(8),
            alignItems: 'center',
          },
        );
      }).join(''),
      inner,
      { marginBottom: ui.px(10) },
    );

    // Factual notes (relic protection, recharge, stat lock, combo) kept separate from resultText
    const notesBlock = outcome.notes.length > 0
      ? ui.view(
          outcome.notes.map((note, idx) =>
            ui.text(`• ${note}`, inner - ui.px(20), {
              fontSize: ui.px(14),
              lineHeight: ui.px(21),
              fontWeight: '600',
              color: ink.text,
              marginTop: idx === 0 ? 0 : ui.px(4),
            }),
          ).join(''),
          {
            width: inner,
            padding: ui.px(10),
            backgroundColor: ink.paper,
            borderWidth: 1,
            borderColor: ink.line,
            borderRadius: ui.px(8),
            marginBottom: ui.px(8),
          },
        )
      : '';

    const nextLabel =
      next === 'draft' ? '下一幕 · 挑补给 ▶'
      : next === 'revive' ? '下一幕 · 绝境喊停 ▶'
      : next === 'ending' ? '查看奇葩号外 ▶'
      : '下一幕 ▶';

    const primaryH = ui.px(54);
    const footer = ui.button(
      'ackFeedbackBtn',
      nextLabel,
      inner,
      () => this.controller.ackFeedback(outcome.key),
      {
        primary: true,
        height: primaryH,
        fontSize: ui.px(18),
        disabled: snapshot.busy,
      },
    );

    return this.modal(ui, 'feedback', header, topBlock + statRow + notesBlock, footer, primaryH, height, safeTop, safeBottom, false, ui.px(520));
  }

  overlay(snapshot: SwipeAppSnapshot, height: number, safeTop: number, safeBottom: number): UiScene {
    this.overlaySlots = [];
    const ui = new Ui(this.platform.getViewport().width);
    const name = snapshot.overlay;
    if (!name) return ui.finish('', height, true);

    if (name === 'relicDetail') {
      return this.relicDetailModal(ui, snapshot, height, safeTop, safeBottom);
    }

    const draft = snapshot.draft;
    const draftHeading = draft
      ? draft.state.picksLeft === 2
        ? `第 ${draft.state.turn} 幕补给 · 连拿两件`
        : draft.state.picksMade === 1
          ? `第 ${draft.state.turn} 幕补给 · 再拿一件`
          : `第 ${draft.state.turn} 幕补给 · 拿一件继续`
      : '奇物补给';

    const ending = snapshot.run?.ended ?? snapshot.legacyEnding?.summary ?? null;
    const headings: Record<Exclude<SwipeOverlay, 'relicDetail'>, string> = {
      relicDraft: draftHeading,
      megaphone: '大喇叭 · 三路喊话',
      codex: '图鉴与工坊',
      sound: '声音设置',
      restart: '确认开启新局',
      saveFailure: '本机存档未确认',
      revivePrompt: '绝境危机 · 时空喊停',
      ending: ending?.victory ? '大明奇葩号外 · 通关特刊' : '大明奇葩号外',
    };

    const canClose =
      name !== 'relicDraft'
      && name !== 'saveFailure'
      && name !== 'revivePrompt'
      && name !== 'ending';
    const inner = this.modalContentWidth(ui);
    const header = this.modalHeader(ui, headings[name], inner, canClose, snapshot.busy);
    const notice = this.noticeText(ui, snapshot, inner);
    const gap = ui.px(8);
    const buttonHeight = ui.px(46);
    const primaryHeight = ui.px(54);

    let body = '';
    let footer = '';
    let footerHeight = buttonHeight;

    if (name === 'megaphone') {
      const built = this.megaphoneBody(ui, snapshot, inner, buttonHeight);
      body = built.body;
      footer = built.footer;
      footerHeight = built.footerHeight;
    } else if (name === 'relicDraft') {
      const built = this.draftBody(ui, snapshot, inner, buttonHeight, gap);
      body = built.body;
      footer = built.footer;
      footerHeight = built.footerHeight;
    } else if (name === 'codex') {
      body = this.codexBody(ui, snapshot, inner);
      footer = ui.button('closeCodex', '返回', inner, () => this.controller.closeOverlay(), { height: buttonHeight });
    } else if (name === 'sound') {
      body = this.soundBody(ui, inner);
      footer = ui.button('closeSound', '返回', inner, () => this.controller.closeOverlay(), { height: buttonHeight });
    } else if (name === 'restart') {
      body = ui.text(
        snapshot.saveStatus === 'incompatible'
          ? '旧局与当前版本不兼容。图鉴与声望均已保留；确认后才会覆盖本机当前局。'
          : snapshot.saveStatus === 'damaged'
            ? '检测到本机旧档已损坏；确认后将覆盖旧档开新局，图鉴与声望保留。'
            : '确认放弃当前正在进行的穿越并重新开局吗？已解锁图鉴、奇物与改装均保留。',
        inner,
        { fontSize: ui.px(16), lineHeight: ui.px(24), marginBottom: ui.px(12) },
      );
      const half = Math.floor((inner - gap) / 2);
      footer = ui.row(
        ui.button('cancelRestart', '先不重开', half, () => this.controller.closeOverlay(), {
          height: buttonHeight,
          disabled: snapshot.busy,
        })
          + ui.view(
            ui.button('confirmRestart', '确认开新局', inner - half - gap, () => this.controller.confirmRestart(), {
              primary: true,
              height: primaryHeight,
              disabled: snapshot.busy,
            }),
            { marginLeft: gap },
          ),
        inner,
      );
      footerHeight = primaryHeight;
    } else if (name === 'saveFailure') {
      body = ui.text(
        snapshot.notice || '本地存储写入未通过回读确认，为保护进度已暂停推进。请重试读取或返回首页。',
        inner,
        { fontSize: ui.px(16), lineHeight: ui.px(24), color: ink.accent },
      );
      const half = Math.floor((inner - gap) / 2);
      footer = ui.row(
        ui.button('retrySave', '重试读取', half, () => this.controller.retryStorage(), {
          primary: true,
          height: primaryHeight,
        })
          + ui.view(
            ui.button('saveFailHome', '回首页', inner - half - gap, () => this.controller.goHome(), {
              height: buttonHeight,
            }),
            { marginLeft: gap },
          ),
        inner,
      );
      footerHeight = primaryHeight;
    } else if (name === 'revivePrompt') {
      const built = this.reviveBody(ui, snapshot, inner, primaryHeight, buttonHeight, gap);
      body = built.body;
      footer = built.footer;
      footerHeight = built.footerHeight;
    } else if (name === 'ending') {
      body = this.endingBody(ui, snapshot, inner);
      const half = Math.floor((inner - gap) / 2);
      const canRestart = !snapshot.readOnlyReason;
      const topRow = snapshot.canShare
        ? ui.row(
            ui.button(
              'endingShareBtn',
              '晒号外挑战',
              half,
              () => {
                void this.controller.shareEndingReport();
              },
              {
                primary: true,
                height: primaryHeight,
                fontSize: ui.px(16),
                disabled: snapshot.busy,
              },
            )
              + ui.view(
                ui.button('endingRestart', '再来一局', inner - half - gap, () => this.controller.startNewRun(), {
                  height: primaryHeight,
                  fontSize: ui.px(16),
                  fill: ink.sunSoft,
                  border: ink.text,
                  disabled: snapshot.busy || !canRestart,
                }),
                { marginLeft: gap },
              ),
            inner,
          )
        : ui.button('endingRestart', '带喇叭再来一局', inner, () => this.controller.startNewRun(), {
            primary: true,
            height: primaryHeight,
            disabled: snapshot.busy || !canRestart,
          });
      footer = ui.view(
        topRow
          + ui.row(
            ui.button('endingCodex', '图鉴与工坊', half, () => this.controller.openOverlay('codex'), {
              height: buttonHeight,
              disabled: snapshot.busy,
            })
              + ui.view(
                ui.button('endingHome', '回首页', inner - half - gap, () => this.controller.goHome(), {
                  height: buttonHeight,
                  disabled: snapshot.busy,
                }),
                { marginLeft: gap },
              ),
            inner,
            { marginTop: gap },
          ),
        { width: inner },
      );
      footerHeight = primaryHeight + gap + buttonHeight;
    }

    const maxPanelHeight = name === 'restart' || name === 'saveFailure' ? ui.px(380) : undefined;
    const modalName = name === 'codex' ? `codex_${this.codexTab}` : name;
    return this.modal(ui, modalName, header, notice + body, footer, footerHeight, height, safeTop, safeBottom, false, maxPanelHeight);
  }

  // -------------------------------------------------------------------------
  // Home Screen (First-15-Second Funnel §6.1)
  // -------------------------------------------------------------------------

  private home(ui: Ui, snapshot: SwipeAppSnapshot, height: number): string {
    const gutter = ui.px(ui.viewportWidth <= 340 ? 18 : 24);
    const width = 750 - gutter * 2;
    const compact = height * ui.viewportWidth / 750 < 700;
    const topPadding = ui.px(compact ? 12 : 18);
    const headerHeight = ui.px(24);
    const heroGap = ui.px(compact ? 10 : 16);
    const titleGap = ui.px(4);
    const startSize = ui.px(Math.min(56, Math.max(40, ui.viewportWidth * 0.128)));
    const middleSize = ui.px(Math.min(34, Math.max(26, ui.viewportWidth * 0.078)));
    const finaleSize = ui.px(Math.min(58, Math.max(42, ui.viewportWidth * 0.132)));
    const startLine = Math.ceil(startSize * 1.12);
    const middleLine = Math.ceil(middleSize * 1.12);
    const finaleLine = Math.ceil(finaleSize * 1.12);
    const primaryHeight = ui.px(58);
    const utilityHeight = ui.px(46);
    const gap = ui.px(10);

    const run = snapshot.run;
    const hasResume = snapshot.saveStatus === 'ready' && run !== null;
    const hasActiveResume = hasResume && !run.ended && !snapshot.readOnlyReason;
    const hasEndedResume = hasResume && Boolean(run.ended);
    const needsRetry = snapshot.saveStatus === 'unavailable';
    const hasDamaged = snapshot.saveStatus === 'damaged' || snapshot.saveStatus === 'incompatible';
    const illustrationHeight = ui.px(compact ? 86 : 138);

    const headerLeft = Math.floor(width / 2);
    const header = ui.row(
      ui.text('明末穿越 · 大喇叭滑卡', headerLeft, {
        fontSize: ui.px(13),
        lineHeight: ui.px(20),
        color: ink.text,
        fontWeight: '700',
      })
        + ui.text('30 幕 · 三路喊话 · 奇物构筑', width - headerLeft, {
          fontSize: ui.px(12),
          lineHeight: ui.px(20),
          color: ink.muted,
          textAlign: 'right',
        }),
      width,
      { height: headerHeight },
    );

    const title =
      ui.text(titleStart, width, {
        fontFamily: fonts.title,
        fontWeight: '900',
        fontSize: startSize,
        lineHeight: startLine,
        height: startLine,
      })
      + ui.text(titleMiddle, width, {
        fontFamily: fonts.title,
        fontWeight: '900',
        fontSize: middleSize,
        lineHeight: middleLine,
        height: middleLine,
        marginTop: titleGap,
      })
      + ui.text(titleFinale, width, {
        fontFamily: fonts.title,
        fontWeight: '900',
        fontSize: finaleSize,
        lineHeight: finaleLine,
        height: finaleLine,
        marginTop: titleGap,
        color: ink.accent,
        textShadow: `${ui.px(2)}px ${ui.px(3)}px 0px ${ink.sun}`,
      });

    const illustration = ui.view('', {
      width,
      height: illustrationHeight,
      marginTop: ui.px(6),
      backgroundColor: ink.clear,
    }, 'homeIllustration');

    const intro = ui.text('手拎大喇叭、兜揣现代奇物，左右滑卡端水撑过第 30 幕！', width, {
      fontSize: ui.px(16),
      lineHeight: ui.px(23),
      marginTop: ui.px(6),
    });

    const notice = snapshot.notice
      ? ui.text(snapshot.notice, width, {
          fontSize: ui.px(14),
          lineHeight: ui.px(21),
          color: ink.accent,
          fontWeight: '600',
          marginTop: ui.px(8),
        })
      : '';

    let challengeBanner = '';
    if (snapshot.pendingChallenge && !snapshot.readOnlyReason) {
      const invite = snapshot.pendingChallenge;
      const matchedId = snapshot.content.identities.find((entry) => entry.id === invite.identityId);
      const pad = ui.px(10);
      const innerW = width - pad * 2 - ui.px(4);
      const acceptW = Math.floor((innerW - gap) * 0.68);
      const dismissW = innerW - acceptW - gap;
      challengeBanner = ui.view(
        ui.text('📨 收到同身份命运挑战', innerW, {
          fontSize: ui.px(15),
          lineHeight: ui.px(22),
          fontWeight: '800',
          color: ink.accent,
        })
          + ui.text(
            `身份：${matchedId ? matchedId.name : invite.identityId} · 种子 #${invite.seed}（10默认奇物·无改装）`,
            innerW,
            {
              fontSize: ui.px(13),
              lineHeight: ui.px(19),
              color: ink.text,
              marginTop: ui.px(3),
            },
          )
          + ui.row(
            ui.button(
              'challengeAcceptBtn',
              '接受同身份挑战',
              acceptW,
              () => this.controller.startChallengeRun(invite),
              {
                primary: true,
                height: ui.px(44),
                fontSize: ui.px(14),
                disabled: snapshot.busy,
              },
            )
              + ui.view(
                ui.button('challengeDismissBtn', '忽略', dismissW, () => this.controller.dismissChallenge(), {
                  height: ui.px(44),
                  fontSize: ui.px(14),
                  disabled: snapshot.busy,
                }),
                { marginLeft: gap },
              ),
            innerW,
            { height: ui.px(44), marginTop: ui.px(8) },
          ),
        {
          width,
          padding: pad,
          marginTop: ui.px(10),
          backgroundColor: ink.sunSoft,
          borderWidth: ui.px(2),
          borderColor: ink.accent,
          borderRadius: ui.px(10),
        },
      );
    }

    const primaryLabel = snapshot.readOnlyReason
      ? hasEndedResume ? '查看本局号外' : '只读模式（仅看图鉴）'
      : needsRetry
        ? '重新读取本机存档'
        : hasActiveResume
          ? `继续穿越（第 ${run!.turn}/${run!.totalTurns} 幕）`
          : hasEndedResume
            ? '查看本局号外'
            : hasDamaged
              ? '带喇叭穿越（开新局）'
              : '带喇叭穿越';

    const primaryDisabled = snapshot.busy || (Boolean(snapshot.readOnlyReason) && !needsRetry && !hasEndedResume);
    const primaryAction = ui.button(
      'homePrimary',
      primaryLabel,
      width,
      () => {
        if (needsRetry) this.controller.retryStorage();
        else if (hasActiveResume || hasEndedResume) this.controller.continueRun();
        else this.controller.startNewRun();
      },
      {
        primary: true,
        height: primaryHeight,
        fontSize: ui.px(20),
        disabled: primaryDisabled,
        marginTop: ui.px(14),
      },
    );

    const secondaryStartBtn = !snapshot.readOnlyReason && (hasActiveResume || hasEndedResume)
      ? ui.button(
          'homeRestart',
          hasEndedResume ? '带喇叭穿越（再开一局）' : '重新开局（覆盖当前档）',
          width,
          () => this.controller.requestRestart(),
          {
            height: utilityHeight,
            marginTop: gap,
            disabled: snapshot.busy,
          },
        )
      : '';

    const legacyBtn = snapshot.legacyEnding
      ? ui.button(
          'homeLegacyEnding',
          '回看旧档结局（只读）',
          width,
          () => this.controller.openLegacyEnding(),
          {
            height: utilityHeight,
            marginTop: gap,
            fill: ink.sunSoft,
            border: ink.accent,
            disabled: snapshot.busy,
          },
        )
      : '';

    const half = Math.floor((width - gap) / 2);
    const utilityRow = ui.row(
      ui.button('homeCodex', '图鉴与工坊', half, () => this.controller.openOverlay('codex'), {
        height: utilityHeight,
        disabled: snapshot.busy,
      })
        + ui.view(
          ui.button('homeSound', '声音设置', width - half - gap, () => this.controller.openOverlay('sound'), {
            height: utilityHeight,
            disabled: snapshot.busy,
          }),
          { marginLeft: gap },
        ),
      width,
      { height: utilityHeight, marginTop: gap },
    );

    const realDeaths = snapshot.content.deaths.filter((d) => d.triggerEdge !== 'victory');
    const unlockedDeathSet = new Set(snapshot.codex.unlockedDeaths);
    const unlockedRealDeathCount = realDeaths.filter((d) => unlockedDeathSet.has(d.id)).length;
    const unlockedRelicSet = new Set([
      ...snapshot.codex.unlockedRelics,
      ...snapshot.content.relics.filter((r) => r.unlockCost === 0).map((r) => r.id),
    ]);
    const codexLine = `奇物 ${unlockedRelicSet.size}/${snapshot.content.relics.length} · 退场 ${unlockedRealDeathCount}/${realDeaths.length} · 改装 ${snapshot.codex.unlockedTalentIds.length}/${snapshot.content.manifest.talents.length} · 声望 ${snapshot.codex.reputation}`;
    const ageNoticeToggle = ui.button(
      'homeAgeNoticeBtn',
      this.showAgeNotice ? 'CADPA 适龄提示 12+（收起说明）' : 'CADPA 适龄提示 12+（点击查看说明）',
      width,
      () => {
        this.showAgeNotice = !this.showAgeNotice;
        this.invalidate();
      },
      {
        height: ui.px(36),
        fontSize: ui.px(12),
        fill: ink.paper,
        border: ink.line,
        color: ink.muted,
        marginTop: ui.px(10),
        disabled: snapshot.busy,
      },
    );
    const ageNoticeCard = this.showAgeNotice
      ? ui.view(
          ui.text(
            '1. 本游戏为单机休闲策略文字滑卡游戏，适用于年满 12 周岁及以上的用户，建议未成年人在家长监护下使用。\n2. 本游戏为架空市井轻喜剧演义，不含真实历史还原、血腥暴力或实名付费充值内容。\n3. 游戏中无开放式社交聊天及实名消费系统，请合理安排游戏时间。',
            width - ui.px(16),
            {
              fontSize: ui.px(12),
              lineHeight: ui.px(18),
              color: ink.text,
            },
          ),
          {
            width,
            padding: ui.px(8),
            marginTop: ui.px(6),
            backgroundColor: ink.surface,
            borderWidth: 1,
            borderColor: ink.line,
            borderRadius: ui.px(8),
          },
        )
      : '';
    const healthAdvisory =
      ui.text(
        '抵制不良游戏，拒绝盗版游戏。注意自我保护，谨防受骗上当。适度游戏益脑，沉迷游戏伤身。合理安排时间，享受健康生活。',
        width,
        {
          fontSize: ui.px(11),
          lineHeight: ui.px(17),
          color: ink.muted,
          textAlign: 'center',
          marginTop: ui.px(8),
        },
      )
      + ui.text('本作品为明末架空市井轻喜剧演义，非真实历史还原。', width, {
        fontSize: ui.px(11),
        lineHeight: ui.px(16),
        color: ink.muted,
        textAlign: 'center',
        marginTop: ui.px(3),
      });

    const footerInfo =
      ui.text(codexLine, width, {
        fontSize: ui.px(13),
        lineHeight: ui.px(20),
        color: ink.muted,
        textAlign: 'center',
        marginTop: ui.px(10),
      })
      + ui.text(
        snapshot.readOnlyReason
          ? snapshot.readOnlyReason
          : hasDamaged
            ? '图鉴与声望已保留；新开局前会再次确认。'
            : '单局进度存在本机；清除小游戏/站点数据后无法恢复。',
        width,
        {
          fontSize: ui.px(12),
          lineHeight: ui.px(19),
          color: hasDamaged || snapshot.readOnlyReason ? ink.accent : ink.muted,
          textAlign: 'center',
          marginTop: ui.px(4),
        },
      )
      + ageNoticeToggle
      + ageNoticeCard
      + healthAdvisory;

    const content = ui.view(
      ui.gap(topPadding)
        + header
        + ui.gap(heroGap)
        + title
        + illustration
        + intro
        + notice
        + challengeBanner
        + primaryAction
        + secondaryStartBtn
        + legacyBtn
        + utilityRow
        + footerInfo
        + ui.gap(ui.px(14)),
      { width, minHeight: height },
    );

    return (
      ui.view('', { position: 'absolute', left: 0, top: 0, width: 750, height: ui.px(6), backgroundColor: ink.sun })
      + ui.scroll(content, width, height, 'homeScroll', { marginLeft: gutter })
    );
  }

  // -------------------------------------------------------------------------
  // Main Game Screen (Card Table + HUD + Build Bar + L/R Buttons)
  // -------------------------------------------------------------------------

  private game(ui: Ui, snapshot: SwipeAppSnapshot, height: number): string {
    const run = snapshot.run;
    if (!run) {
      // Legacy ending viewer sits on screen='game' with run===null and overlay='ending'
      return ui.view('', { width: 750, height, backgroundColor: ink.paper });
    }

    const gutter = ui.px(12);
    const width = 750 - gutter * 2;
    const compact = height * ui.viewportWidth / 750 < 690;
    const narrow = ui.viewportWidth <= 340;
    const topPad = ui.px(compact ? 6 : 10);
    const bottomPad = ui.px(compact ? 6 : 10);

    const identity = snapshot.identity;
    const activeCard = snapshot.activeCard;
    const activeComboSet = new Set(run.activeCombos);
    const activeCombos = snapshot.content.combos.filter((combo) => activeComboSet.has(combo.id));

    // 0. Top 1-line Identity / Year / Turn strip (§6.1)
    const topStripH = ui.px(22);
    const leftMetaW = Math.floor(width * 0.66);
    const idLabel = identity ? `${identity.name}` : '';
    const challengeTag = run.challengeSource ? ' [挑战]' : '';
    const topStrip = ui.row(
      ui.text(`${idLabel}${challengeTag} · ${run.year}年 · 第 ${run.turn}/${run.totalTurns} 幕`, leftMetaW, {
        fontSize: ui.px(13),
        lineHeight: ui.px(20),
        fontWeight: '800',
        color: ink.text,
        whiteSpace: 'nowrap',
      })
        + ui.text(
          `${REGION_LABEL[run.region]}${activeCombos.length > 0 ? ` · ★${activeCombos.length}羁绊` : ''}`,
          width - leftMetaW,
          {
            fontSize: ui.px(12),
            lineHeight: ui.px(20),
            fontWeight: '700',
            color: activeCombos.length > 0 ? ink.accent : ink.muted,
            textAlign: 'right',
            whiteSpace: 'nowrap',
          },
        ),
      width,
      { height: topStripH, marginBottom: ui.px(4) },
    );

    // 1. Top 4-Stat HUD (SWIPE_STATS & SWIPE_STAT_LABELS; low/high danger <=12 / >=88 with non-color cues)
    const statGap = ui.px(6);
    const colW = Math.floor((width - statGap * 3) / 4);
    const hudHeight = ui.px(compact ? 66 : 74);
    const statColumns = SWIPE_STATS.map((stat, idx) => {
      const colWidth = idx === 3 ? width - (colW + statGap) * 3 : colW;
      const value = run.stats[stat];
      const lowDanger = value <= 12;
      const highDanger = value >= 88;
      const danger = lowDanger || highDanger;
      const locked = run.statLock?.stat === stat;
      const barW = Math.max(ui.px(24), colWidth - ui.px(10));
      const fillW = Math.round((Math.max(0, Math.min(100, value)) / 100) * barW);
      const valueText = locked
        ? `🔒${value}`
        : lowDanger
          ? `↓${value}`
          : highDanger
            ? `↑${value}`
            : String(value);
      return ui.view(
        ui.view('', { width: barW, height: ui.px(16) }, `statDot_${stat}`)
          + ui.row(
            ui.text(SWIPE_STAT_LABELS[stat], Math.floor(barW * 0.52), {
              fontSize: ui.px(narrow ? 12 : 13),
              lineHeight: ui.px(18),
              fontWeight: '700',
              color: locked ? ink.focus : danger ? ink.accent : ink.text,
              whiteSpace: 'nowrap',
            })
              + ui.text(valueText, barW - Math.floor(barW * 0.52), {
                fontSize: ui.px(narrow ? 12 : 13),
                lineHeight: ui.px(18),
                fontWeight: '800',
                textAlign: 'right',
                color: locked ? ink.focus : danger ? ink.accent : ink.text,
                whiteSpace: 'nowrap',
              }),
            barW,
          )
          + ui.view(
            ui.view('', {
              width: fillW,
              height: ui.px(7),
              backgroundColor: locked ? ink.focus : danger ? ink.accent : ink.text,
              borderRadius: ui.px(3),
            }),
            {
              width: barW,
              height: ui.px(9),
              marginTop: ui.px(3),
              backgroundColor: ink.paper,
              borderWidth: 1,
              borderColor: locked ? ink.focus : danger ? ink.accent : ink.text,
              borderRadius: ui.px(5),
              justifyContent: 'center',
              paddingLeft: 1,
            },
          ),
        {
          width: colWidth,
          height: hudHeight,
          marginLeft: idx === 0 ? 0 : statGap,
          padding: ui.px(4),
          backgroundColor: locked ? '#EAF5F9' : danger ? '#FDE7E3' : ink.surface,
          borderWidth: ui.px(danger || locked ? 2 : 1.5),
          borderColor: locked ? ink.focus : danger ? ink.accent : ink.line,
          borderRadius: ui.px(8),
          alignItems: 'center',
        },
        `statCol_${stat}`,
      );
    }).join('');
    const hudRow = ui.row(statColumns, width, { height: hudHeight });

    // 2. Build Bar: Megaphone Entry + 3 or 4 Relic Slots (all >= 44 CSS px tall)
    const slotCount = relicSlotLimit(run, snapshot.content);
    const barGap = ui.px(slotCount >= 4 ? 5 : 7);
    const barHeight = ui.px(compact ? 46 : 50);
    const megaW = Math.floor(width * (slotCount >= 4 ? 0.28 : 0.32));
    const singleSlotW = Math.floor((width - megaW - barGap * slotCount) / slotCount);
    const charge = activeCard?.charge ?? run.megaphoneCharge;
    const chargeMax = activeCard?.chargeMax ?? snapshot.content.megaphone.maxCharge;
    const megaHasCharge = charge > 0;
    const megaLabel = narrow
      ? `📢${charge}/${chargeMax}`
      : `📢 喇叭 ${charge}/${chargeMax}`;

    const megaBtn = ui.button(
      'megaphoneBtn',
      megaLabel,
      megaW,
      () => {
        if (activeCard) this.controller.openMegaphone(activeCard.key);
      },
      {
        height: barHeight,
        fontSize: ui.px(narrow ? 12 : 13),
        fill: megaHasCharge ? ink.sun : ink.surface,
        color: megaHasCharge ? ink.text : ink.muted,
        border: megaHasCharge ? ink.text : ink.line,
        disabled: snapshot.busy || !activeCard || Boolean(snapshot.feedback),
      },
    );

    const relicMap = new Map(snapshot.content.relics.map((item) => [item.id, item]));
    const comboRelicIds = new Set<string>();
    for (const combo of activeCombos) {
      for (const id of combo.requireRelics) comboRelicIds.add(id);
      if (combo.requireAnyRelic) {
        for (const id of combo.requireAnyRelic) {
          if (run.relics.includes(id)) comboRelicIds.add(id);
        }
      }
    }
    const readyActionRelicIds = new Set(
      (activeCard?.relicActions ?? []).filter((a) => a.enabled).map((a) => a.action.relicId),
    );
    const draftTurns = snapshot.content.manifest.relic_draft_turns;
    const slotUnlockTurns: number[] = slotCount >= 4 && draftTurns.length > 0
      ? [draftTurns[0]!, ...draftTurns]
      : [...draftTurns];

    const relicSlots = Array.from({ length: slotCount }, (_, slotIdx) => {
      const relicId = run.relics[slotIdx];
      const relic = relicId ? relicMap.get(relicId) : undefined;
      const slotW = slotIdx === slotCount - 1
        ? width - megaW - barGap * slotCount - singleSlotW * (slotCount - 1)
        : singleSlotW;
      const isHijacking = activeCard?.activeHijack?.relicId === relicId;
      const inCombo = relicId ? comboRelicIds.has(relicId) : false;
      const hasReadySkill = relicId ? readyActionRelicIds.has(relicId) : false;

      if (!relic) {
        const unlockTurn = slotUnlockTurns[slotIdx];
        const hint = unlockTurn ? `${unlockTurn}幕补给` : '待补给';
        return ui.view(
          ui.text(hint, slotW - ui.px(6), {
            fontSize: ui.px(11),
            lineHeight: ui.px(16),
            color: ink.muted,
            textAlign: 'center',
            whiteSpace: 'nowrap',
          }),
          {
            width: slotW,
            height: barHeight,
            marginLeft: barGap,
            borderWidth: 1,
            borderColor: ink.line,
            borderRadius: ui.px(8),
            backgroundColor: ink.paper,
            justifyContent: 'center',
            alignItems: 'center',
          },
        );
      }

      const showIcon = slotCount < 4 || !narrow;
      const imgSize = ui.px(slotCount >= 4 ? 22 : compact ? 24 : 28);
      const labelW = showIcon ? Math.max(ui.px(26), slotW - imgSize - ui.px(10)) : slotW - ui.px(8);
      const chargeSuffix =
        relic.passiveHooks?.charges && hasOwn(run.relicCharges, relic.id)
          ? `·${run.relicCharges[relic.id]}`
          : '';
      const shortName = `${hasReadySkill ? '●' : ''}${relic.shortName}${chargeSuffix}`;
      const innerContent = showIcon
        ? ui.row(
            this.relicIconNode(ui, this.baseSlots, `slotVec_${slotIdx}`, relic.icon, imgSize)
              + ui.text(shortName, labelW, {
                fontSize: ui.px(slotCount >= 4 ? 11 : 12),
                lineHeight: ui.px(16),
                fontWeight: '700',
                marginLeft: ui.px(3),
                color: hasReadySkill ? ink.accent : ink.text,
                whiteSpace: 'nowrap',
              }),
            slotW - ui.px(6),
          )
        : ui.text(shortName, labelW, {
            fontSize: ui.px(11),
            lineHeight: ui.px(16),
            fontWeight: '700',
            textAlign: 'center',
            color: hasReadySkill ? ink.accent : ink.text,
            whiteSpace: 'nowrap',
          });

      return ui.view(
        ui.control(
          `relicSlot_${slotIdx}`,
          `${relic.name} 详情`,
          innerContent,
          {
            width: slotW,
            height: barHeight,
            paddingLeft: ui.px(3),
            paddingRight: ui.px(3),
            justifyContent: 'center',
            alignItems: 'center',
            borderWidth: ui.px(isHijacking || inCombo || hasReadySkill ? 2 : 1.5),
            borderColor: isHijacking ? ink.accent : hasReadySkill ? ink.focus : inCombo ? '#C88A14' : ink.text,
            backgroundColor: isHijacking ? ink.sunSoft : inCombo ? '#FFF7D6' : ink.surface,
            borderRadius: ui.px(8),
          },
          () => this.controller.openRelicDetail(relic.id),
          { disabled: snapshot.busy || Boolean(snapshot.feedback) },
        ),
        { marginLeft: barGap },
      );
    }).join('');

    const buildRow = ui.row(megaBtn + relicSlots, width, {
      height: barHeight,
      marginTop: ui.px(compact ? 5 : 8),
    });

    // 3. Direct L / R Choice Buttons Row (§6.1: drag & tap buttons route to identical swipeCard(key, side))
    const choiceGap = ui.px(8);
    const choiceH = ui.px(46);
    const choiceW = Math.floor((width - choiceGap) / 2);
    const fitChoiceFont = (label: string): number => {
      const len = [...label].length;
      if (narrow && len >= 10) return ui.px(11);
      if (narrow || len >= 11) return ui.px(12);
      return ui.px(14);
    };
    const leftChoiceLabel = activeCard
      ? `◀ ${activeCard.activeHijack?.side === 'left' ? '✨' : ''}${activeCard.left.boundary.length || activeCard.left.risk?.armed ? '⚠' : ''}${activeCard.left.label}`
      : '';
    const rightChoiceLabel = activeCard
      ? `${activeCard.activeHijack?.side === 'right' ? '✨' : ''}${activeCard.right.boundary.length || activeCard.right.risk?.armed ? '⚠' : ''}${activeCard.right.label} ▶`
      : '';
    const choiceRow = activeCard
      ? ui.row(
          ui.button(
            'choiceLeftBtn',
            leftChoiceLabel,
            choiceW,
            () => this.controller.swipeCard(activeCard.key, 'left'),
            {
              height: choiceH,
              fontSize: fitChoiceFont(leftChoiceLabel),
              fill: activeCard.activeHijack?.side === 'left' ? ink.sunSoft : ink.surface,
              border: activeCard.left.boundary.length > 0 ? ink.accent : ink.text,
              disabled: snapshot.busy || Boolean(snapshot.feedback),
            },
          )
            + ui.view(
              ui.button(
                'choiceRightBtn',
                rightChoiceLabel,
                width - choiceW - choiceGap,
                () => this.controller.swipeCard(activeCard.key, 'right'),
                {
                  height: choiceH,
                  fontSize: fitChoiceFont(rightChoiceLabel),
                  fill: activeCard.activeHijack?.side === 'right' ? ink.sunSoft : ink.surface,
                  border: activeCard.right.boundary.length > 0 ? ink.accent : ink.text,
                  disabled: snapshot.busy || Boolean(snapshot.feedback),
                },
              ),
              { marginLeft: choiceGap },
            ),
          width,
          { height: choiceH, marginTop: ui.px(4) },
        )
      : ui.gap(choiceH + ui.px(4));

    // 4. Context Banner (hijack / statLock / static lastOutcome recap / default hint — never steals feedback layer)
    const bannerH = ui.px(compact ? 38 : 42);
    const lockBanner = run.statLock
      ? `🔒 502 锁定中：${SWIPE_STAT_LABELS[run.statLock.stat]}保持不变（余 ${run.statLock.remaining} 幕）`
      : null;
    const prevRecap = run.lastOutcome
      ? `上幕：${run.lastOutcome.resultText}`
      : null;
    const bannerText =
      (activeCard?.activeHijack ? `✨ ${activeCard.activeHijack.banner}` : null)
      ?? lockBanner
      ?? prevRecap
      ?? '左右滑卡或点下方按钮抉择 · 点「📢喇叭」展开三路喊话';
    const bannerHighlight = Boolean(activeCard?.activeHijack || run.statLock);
    const bannerBox = ui.view(
      ui.text(bannerText, width - ui.px(14), {
        fontSize: ui.px(12),
        lineHeight: ui.px(17),
        fontWeight: bannerHighlight ? '700' : '500',
        color: run.statLock ? ink.focus : bannerHighlight ? ink.accent : ink.muted,
        textAlign: 'center',
      }),
      {
        width,
        height: bannerH,
        marginTop: ui.px(4),
        backgroundColor: bannerHighlight ? ink.sunSoft : ink.surface,
        borderWidth: 1,
        borderColor: run.statLock ? ink.focus : bannerHighlight ? ink.accent : ink.line,
        borderRadius: ui.px(8),
        justifyContent: 'center',
        alignItems: 'center',
        paddingLeft: ui.px(6),
        paddingRight: ui.px(6),
      },
    );

    // 5. Bottom Utility Footer (all >= 44 CSS px)
    const utilH = ui.px(44);
    const utilGap = ui.px(6);
    const utilBtnW = Math.floor((width - utilGap * 3) / 4);
    const utilRow = ui.row(
      ui.button('gameCodex', '图鉴工坊', utilBtnW, () => this.controller.openOverlay('codex'), {
        height: utilH,
        fontSize: ui.px(13),
        disabled: snapshot.busy || Boolean(snapshot.feedback),
      })
        + ui.view(
          ui.button('gameSound', '声音', utilBtnW, () => this.controller.openOverlay('sound'), {
            height: utilH,
            fontSize: ui.px(13),
            disabled: snapshot.busy || Boolean(snapshot.feedback),
          }),
          { marginLeft: utilGap },
        )
        + ui.view(
          ui.button('gameRestart', '重开', utilBtnW, () => this.controller.requestRestart(), {
            height: utilH,
            fontSize: ui.px(13),
            disabled: snapshot.busy || Boolean(snapshot.feedback),
          }),
          { marginLeft: utilGap },
        )
        + ui.view(
          ui.button('gameHome', '首页', width - utilBtnW * 3 - utilGap * 3, () => this.controller.goHome(), {
            height: utilH,
            fontSize: ui.px(13),
            disabled: snapshot.busy || Boolean(snapshot.feedback),
          }),
          { marginLeft: utilGap },
        ),
      width,
      { height: utilH, marginTop: ui.px(5) },
    );

    // 6. Card Stage occupies remaining height cleanly; falls back to scroll on ultra-short viewports
    const fixedH =
      topPad
      + topStripH + ui.px(4)
      + hudHeight
      + ui.px(compact ? 5 : 8) + barHeight
      + ui.px(4)
      + choiceH + ui.px(4)
      + bannerH + ui.px(4)
      + utilH + ui.px(5)
      + bottomPad;
    const spareH = height - fixedH;
    const stageH = Math.max(ui.px(210), spareH);

    const body =
      ui.gap(topPad)
      + topStrip
      + hudRow
      + buildRow
      + ui.view('', { width, height: stageH, marginTop: ui.px(4), backgroundColor: ink.clear }, 'cardStage')
      + choiceRow
      + bannerBox
      + utilRow
      + ui.gap(bottomPad);

    if (spareH < ui.px(210)) {
      return ui.scroll(body, width, height, 'gameScroll', { marginLeft: gutter });
    }
    return ui.view(body, { width, height, marginLeft: gutter });
  }

  // -------------------------------------------------------------------------
  // Megaphone 3-Mode Overlay + Emergency Recharge Offer
  // -------------------------------------------------------------------------

  private megaphoneBody(
    ui: Ui,
    snapshot: SwipeAppSnapshot,
    inner: number,
    buttonHeight: number,
  ): { body: string; footer: string; footerHeight: number } {
    const activeCard = snapshot.activeCard;
    const run = snapshot.run;
    if (!activeCard || !run) {
      return {
        body: ui.text('当前没有可喊话的卡牌。', inner, { color: ink.muted }),
        footer: ui.button('closeMegaphone', '返回', inner, () => this.controller.closeOverlay(), { height: buttonHeight }),
        footerHeight: buttonHeight,
      };
    }

    const charge = activeCard.charge;
    const chargeMax = activeCard.chargeMax;
    const interval = megaphoneInterval(run, snapshot.content);
    const hasCharge = charge > 0;
    const rechargeOffer = snapshot.rewardOffers.find((o) => o.request.placement === 'megaphone_recharge');

    let body = ui.view(
      ui.text(
        hasCharge
          ? `当前电量 ${charge}/${chargeMax}（充电进度 ${run.megaphoneChargeProgress}/${interval}）· 选一种喊话破局耗 1 电，取消不耗电`
          : `当前电量已空（0/${chargeMax}，充电进度 ${run.megaphoneChargeProgress}/${interval}）· 可收起继续左右滑卡`,
        inner - ui.px(18),
        {
          fontSize: ui.px(14),
          lineHeight: ui.px(21),
          fontWeight: '700',
          color: hasCharge ? ink.text : ink.accent,
        },
      ),
      {
        width: inner,
        padding: ui.px(9),
        marginBottom: ui.px(10),
        backgroundColor: hasCharge ? ink.sunSoft : '#FDE7E3',
        borderWidth: 1.5,
        borderColor: hasCharge ? ink.text : ink.accent,
        borderRadius: ui.px(8),
      },
    );

    const pad = ui.px(10);
    const cardInnerW = inner - pad * 2 - ui.px(4);

    for (const mode of MEGAPHONE_MODES) {
      const modeConfig = snapshot.content.megaphone.modes[mode];
      const entry = activeCard.megaphone[mode];
      const caution = formatChoiceWarning(entry.choice);
      const impactLine = formatImpactLine(entry.choice);

      const content =
        ui.row(
          ui.text(`${MODE_BADGE[mode]} · ${modeConfig.name}`, Math.floor(cardInnerW * 0.56), {
            fontSize: ui.px(15),
            lineHeight: ui.px(21),
            fontWeight: '800',
            color: ink.accent,
          })
            + ui.text(hasCharge ? `▶ ${entry.choice.label}` : '需 1 格电', cardInnerW - Math.floor(cardInnerW * 0.56), {
              fontSize: ui.px(13),
              lineHeight: ui.px(21),
              fontWeight: '800',
              textAlign: 'right',
              color: hasCharge ? ink.text : ink.muted,
            }),
          cardInnerW,
        )
        + ui.text(`“${entry.line}”`, cardInnerW, {
          fontSize: ui.px(16),
          lineHeight: ui.px(23),
          fontWeight: '700',
          color: ink.text,
          marginTop: ui.px(4),
        })
        + ui.text(`预计影响：${impactLine}`, cardInnerW, {
          fontSize: ui.px(13),
          lineHeight: ui.px(19),
          fontWeight: '700',
          color: ink.muted,
          marginTop: ui.px(4),
        })
        + (caution
          ? ui.text(caution.text, cardInnerW, {
              fontSize: ui.px(13),
              lineHeight: ui.px(19),
              fontWeight: '700',
              color: caution.danger ? ink.accent : ink.focus,
              marginTop: ui.px(3),
            })
          : '');

      body += ui.control(
        `megaMode_${mode}`,
        `${modeConfig.name}：${entry.choice.label}`,
        content,
        {
          width: inner,
          minHeight: ui.px(56),
          padding: pad,
          marginBottom: ui.px(10),
          borderWidth: ui.px(2),
          borderColor: hasCharge ? ink.text : ink.line,
          borderRadius: ui.px(10),
          backgroundColor: !hasCharge || snapshot.busy ? ink.disabled : ink.surface,
        },
        () => this.controller.useMegaphoneChoice(activeCard.key, mode),
        { disabled: !hasCharge || snapshot.busy },
      );
    }

    // Emergency Recharge Video Offer (§8.2)
    if (rechargeOffer) {
      if (rechargeOffer.status === 'ready') {
        body += ui.button(
          'megaRechargeVideoBtn',
          '看视频 · 紧急换电 +1（本局限1次）',
          inner,
          () => {
            void this.controller.watchReward(rechargeOffer.request);
          },
          {
            primary: true,
            height: ui.px(50),
            fontSize: ui.px(15),
            marginTop: ui.px(4),
            disabled: snapshot.busy,
          },
        );
      } else if (rechargeOffer.status === 'no_inventory' && snapshot.rewardConfigured) {
        body += ui.text(rechargeOffer.reason ?? '暂时没有可看的视频，不影响正常游玩。', inner, {
          fontSize: ui.px(13),
          lineHeight: ui.px(20),
          color: ink.muted,
          textAlign: 'center',
          marginTop: ui.px(6),
        });
      } else if (rechargeOffer.status === 'claimed') {
        body += ui.text('本局已使用过紧急换电。', inner, {
          fontSize: ui.px(13),
          lineHeight: ui.px(20),
          color: ink.muted,
          textAlign: 'center',
          marginTop: ui.px(6),
        });
      }
    }

    return {
      body,
      footer: ui.button('closeMegaphone', '收起喇叭（不耗电）', inner, () => this.controller.closeOverlay(), {
        height: buttonHeight,
        disabled: snapshot.busy,
      }),
      footerHeight: buttonHeight,
    };
  }

  // -------------------------------------------------------------------------
  // Relic Draft Overlay (Pick 1/2 + Free Reroll + Video Reroll / Take All)
  // -------------------------------------------------------------------------

  private draftBody(
    ui: Ui,
    snapshot: SwipeAppSnapshot,
    inner: number,
    buttonHeight: number,
    gap: number,
  ): { body: string; footer: string; footerHeight: number } {
    const draft = snapshot.draft;
    const run = snapshot.run;
    if (!draft || !run) {
      return { body: '', footer: '', footerHeight: 0 };
    }

    const { offers, picksLeft, picksMade } = draft.state;
    const heldRelics = run.relics;
    const activeComboSet = new Set(run.activeCombos);
    const relics = new Map(snapshot.content.relics.map((item) => [item.id, item]));

    let body = ui.text(
      picksLeft === 2
        ? '开机双口袋生效：从以下 3 件奇物中依次选 2 件带入本局！'
        : picksMade === 1
          ? '请再选 1 件奇物装进背包继续推演：'
          : '选 1 件现代奇物装进背包，可介入对应事件并凑齐双奇物羁绊：',
      inner,
      {
        color: ink.muted,
        fontSize: ui.px(14),
        lineHeight: ui.px(21),
        marginBottom: ui.px(10),
      },
    );

    for (const relicId of offers) {
      const relic = relics.get(relicId);
      if (!relic) continue;
      const hypothetical = new Set([...heldRelics, relic.id]);
      const readyCombos = snapshot.content.combos
        .filter((combo) => !activeComboSet.has(combo.id) && !combo.minMegaphoneUses && comboMatchesRelics(combo, hypothetical))
        .map((combo) => combo.name);
      body += this.relicOfferCard(ui, draft.key, relic, inner, snapshot.busy, readyCombos);
    }

    // Secondary footer controls: Free Reroll (from TAL_A_DRAFT_REFRESH) & Video Offers (reroll / take_all)
    const rerollOffer = snapshot.rewardOffers.find(
      (o) => o.request.placement === 'draft_offer' && o.request.option === 'reroll',
    );
    const takeAllOffer = snapshot.rewardOffers.find(
      (o) => o.request.placement === 'draft_offer' && o.request.option === 'take_all',
    );

    const rows: string[] = [];
    let footerHeight = 0;

    if (draft.canFreeReroll) {
      rows.push(
        ui.button(
          'draftFreeRerollBtn',
          '免费换一批（剩余 1 次）',
          inner,
          () => this.controller.rerollDraftForFree(draft.key),
          {
            height: buttonHeight,
            fontSize: ui.px(14),
            fill: ink.sunSoft,
            border: ink.text,
            disabled: snapshot.busy,
          },
        ),
      );
      footerHeight += buttonHeight;
    }

    const readyVideoBtns: Array<{ id: string; label: string; offer: RewardOffer }> = [];
    if (rerollOffer?.status === 'ready') {
      readyVideoBtns.push({ id: 'draftVideoRerollBtn', label: '看视频 · 换一批', offer: rerollOffer });
    }
    if (takeAllOffer?.status === 'ready') {
      readyVideoBtns.push({ id: 'draftVideoTakeAllBtn', label: '看视频 · 三件全都要', offer: takeAllOffer });
    }

    if (readyVideoBtns.length === 2) {
      const half = Math.floor((inner - gap) / 2);
      const first = readyVideoBtns[0]!;
      const second = readyVideoBtns[1]!;
      rows.push(
        ui.row(
          ui.button(
            first.id,
            first.label,
            half,
            () => {
              void this.controller.watchReward(first.offer.request);
            },
            {
              height: buttonHeight,
              fontSize: ui.px(13),
              fill: ink.sunSoft,
              border: ink.accent,
              disabled: snapshot.busy,
            },
          )
            + ui.view(
              ui.button(
                second.id,
                second.label,
                inner - half - gap,
                () => {
                  void this.controller.watchReward(second.offer.request);
                },
                {
                  primary: true,
                  height: buttonHeight,
                  fontSize: ui.px(13),
                  disabled: snapshot.busy,
                },
              ),
              { marginLeft: gap },
            ),
          inner,
          { marginTop: rows.length > 0 ? gap : 0 },
        ),
      );
      footerHeight += (rows.length > 1 ? gap : 0) + buttonHeight;
    } else if (readyVideoBtns.length === 1) {
      const only = readyVideoBtns[0]!;
      rows.push(
        ui.button(
          only.id,
          only.label,
          inner,
          () => {
            void this.controller.watchReward(only.offer.request);
          },
          {
            primary: only.id === 'draftVideoTakeAllBtn',
            height: buttonHeight,
            fontSize: ui.px(14),
            fill: ink.sunSoft,
            border: ink.accent,
            marginTop: rows.length > 0 ? gap : 0,
            disabled: snapshot.busy,
          },
        ),
      );
      footerHeight += (rows.length > 1 ? gap : 0) + buttonHeight;
    } else {
      const noInvReason = snapshot.rewardConfigured
        ? (rerollOffer?.status === 'no_inventory' && rerollOffer.reason)
          || (takeAllOffer?.status === 'no_inventory' && takeAllOffer.reason)
          || (rerollOffer?.status === 'claimed' ? '本轮已使用视频刷新，请直接挑选上方奇物。' : null)
        : (rerollOffer?.status === 'claimed' ? '本轮已使用视频刷新，请直接挑选上方奇物。' : null);
      const hintText = noInvReason ?? '点击上方任意奇物即可带入本局。';
      const hintH = ui.px(24);
      rows.push(
        ui.text(hintText, inner, {
          color: ink.muted,
          fontSize: ui.px(13),
          lineHeight: ui.px(19),
          textAlign: 'center',
          marginTop: rows.length > 0 ? ui.px(6) : 0,
        }),
      );
      footerHeight += (rows.length > 1 ? ui.px(6) : 0) + hintH;
    }

    return {
      body,
      footer: ui.view(rows.join(''), { width: inner }),
      footerHeight,
    };
  }

  private relicOfferCard(
    ui: Ui,
    draftKey: string,
    relic: RelicDef,
    inner: number,
    busy: boolean,
    readyCombos: readonly string[],
  ): string {
    const pad = ui.px(10);
    const border = ui.px(2);
    const imgSize = ui.px(50);
    const gap = ui.px(10);
    const textW = inner - 2 * (pad + border) - imgSize - gap;
    const comboHint = readyCombos.length > 0
      ? ui.text(`★ 选中即激活羁绊：${readyCombos.join('、')}`, textW, {
          fontSize: ui.px(13),
          lineHeight: ui.px(19),
          fontWeight: '800',
          color: ink.accent,
          marginTop: ui.px(4),
        })
      : '';
    return ui.control(
      `draft_${relic.id}`,
      `选择 ${relic.name}`,
      ui.row(
        this.relicIconNode(ui, this.overlaySlots, `draftVec_${relic.id}`, relic.icon, imgSize)
          + ui.view(
            ui.text(`${relic.name}（${relic.rarity}）`, textW, {
              fontSize: ui.px(16),
              lineHeight: ui.px(22),
              fontWeight: '800',
            })
              + ui.text(relic.summary, textW, {
                fontSize: ui.px(14),
                lineHeight: ui.px(20),
                color: ink.muted,
                marginTop: ui.px(3),
              })
              + comboHint,
            { width: textW, marginLeft: gap },
          ),
        inner - 2 * (pad + border),
      ),
      {
        width: inner,
        minHeight: ui.px(56),
        padding: pad,
        marginBottom: ui.px(10),
        borderWidth: border,
        borderColor: readyCombos.length > 0 ? '#C88A14' : ink.text,
        borderRadius: ui.px(10),
        backgroundColor: busy ? ink.disabled : readyCombos.length > 0 ? '#FFF7D6' : ink.surface,
      },
      () => this.controller.pickDraftRelic(draftKey, relic.id),
      { disabled: busy },
    );
  }

  // -------------------------------------------------------------------------
  // Relic Detail Modal + Active Relic Skills (502 Lock Stat / Lighter Redraw)
  // -------------------------------------------------------------------------

  private relicDetailModal(
    ui: Ui,
    snapshot: SwipeAppSnapshot,
    height: number,
    safeTop: number,
    safeBottom: number,
  ): UiScene {
    const relic = snapshot.content.relics.find((item) => item.id === snapshot.selectedRelicDetailId);
    if (!relic) return ui.finish('', height, true);
    const width = this.modalContentWidth(ui);
    const header = this.modalHeader(ui, '随身奇物详情', width, true, snapshot.busy);
    const run = snapshot.run;
    const activeCard = snapshot.activeCard;

    const chargeMeta = relic.passiveHooks?.charges;
    const chargeLine =
      chargeMeta && run && hasOwn(run.relicCharges, relic.id)
        ? ui.text(`当前余量：${run.relicCharges[relic.id]} / ${chargeMeta.max} ${chargeMeta.label}`, width, {
            fontSize: ui.px(14),
            lineHeight: ui.px(21),
            fontWeight: '700',
            color: ink.accent,
            marginTop: ui.px(10),
          })
        : '';

    // Active skill controls (502 lock_stat / Lighter redraw_normal)
    let activeSkillSection = '';
    if (snapshot.screen === 'game' && activeCard) {
      const actions = activeCard.relicActions.filter((entry) => entry.action.relicId === relic.id);
      const redrawEntry = actions.find((entry) => entry.action.kind === 'redraw_normal');
      const lockEntries = actions.filter((entry) => entry.action.kind === 'lock_stat');

      if (redrawEntry) {
        activeSkillSection += ui.view(
          ui.text('主动技能 · 烧牌重抽', width - ui.px(20), {
            fontSize: ui.px(15),
            lineHeight: ui.px(21),
            fontWeight: '800',
            color: ink.text,
            marginBottom: ui.px(6),
          })
            + ui.button(
              `useRelic_redraw_${relic.id}`,
              redrawEntry.enabled ? '🔥 烧掉当前牌重抽（耗 1 燃料）' : '当前无法烧牌',
              width - ui.px(20),
              () => this.controller.useRelic(activeCard.key, redrawEntry.action),
              {
                primary: redrawEntry.enabled,
                height: ui.px(48),
                fontSize: ui.px(14),
                disabled: !redrawEntry.enabled || snapshot.busy,
              },
            )
            + (!redrawEntry.enabled && redrawEntry.reason
              ? ui.text(redrawEntry.reason, width - ui.px(20), {
                  fontSize: ui.px(13),
                  lineHeight: ui.px(19),
                  color: ink.accent,
                  marginTop: ui.px(6),
                })
              : ''),
          {
            width,
            padding: ui.px(10),
            marginTop: ui.px(12),
            backgroundColor: ink.sunSoft,
            borderWidth: ui.px(1.5),
            borderColor: ink.text,
            borderRadius: ui.px(10),
          },
        );
      }

      if (lockEntries.length > 0) {
        const boxW = width - ui.px(20);
        const gap = ui.px(8);
        const half = Math.floor((boxW - gap) / 2);
        const firstDisabledReason = lockEntries.find((e) => !e.enabled && e.reason)?.reason ?? null;
        const row1 = lockEntries.slice(0, 2);
        const row2 = lockEntries.slice(2, 4);
        const renderLockRow = (entries: typeof lockEntries, topMargin: number) => ui.row(
          entries.map((entry, idx) => {
            const stat = entry.action.kind === 'lock_stat' ? entry.action.stat : 'physique';
            const btnW = idx === 1 ? boxW - half - gap : half;
            return ui.view(
              ui.button(
                `useRelic_lock_${stat}`,
                `🔒 锁${SWIPE_STAT_LABELS[stat]}`,
                btnW,
                () => this.controller.useRelic(activeCard.key, entry.action),
                {
                  primary: entry.enabled,
                  height: ui.px(46),
                  fontSize: ui.px(14),
                  disabled: !entry.enabled || snapshot.busy,
                },
              ),
              { marginLeft: idx === 0 ? 0 : gap },
            );
          }).join(''),
          boxW,
          { marginTop: topMargin },
        );

        activeSkillSection += ui.view(
          ui.text('主动技能 · 502 锁住一项指标（2 次结算归零）', boxW, {
            fontSize: ui.px(14),
            lineHeight: ui.px(21),
            fontWeight: '800',
            color: ink.text,
          })
            + renderLockRow(row1, ui.px(8))
            + (row2.length > 0 ? renderLockRow(row2, gap) : '')
            + (firstDisabledReason
              ? ui.text(firstDisabledReason, boxW, {
                  fontSize: ui.px(13),
                  lineHeight: ui.px(19),
                  color: ink.accent,
                  marginTop: ui.px(6),
                })
              : ''),
          {
            width,
            padding: ui.px(10),
            marginTop: ui.px(12),
            backgroundColor: ink.sunSoft,
            borderWidth: ui.px(1.5),
            borderColor: ink.text,
            borderRadius: ui.px(10),
          },
        );
      }
    }

    const relatedCombos = snapshot.content.combos.filter(
      (combo) =>
        combo.requireRelics.includes(relic.id)
        || (combo.requireAnyRelic ? combo.requireAnyRelic.includes(relic.id) : false),
    );
    const comboLines = relatedCombos.length > 0
      ? ui.text(
          `关联羁绊：${relatedCombos.map((c) => `${c.name}（${c.summary}）`).join('；')}`,
          width,
          {
            fontSize: ui.px(13),
            lineHeight: ui.px(20),
            color: ink.muted,
            marginTop: ui.px(12),
          },
        )
      : '';

    const body =
      ui.row(
        this.relicIconNode(ui, this.overlaySlots, `detailVec_${relic.id}`, relic.icon, ui.px(68))
          + ui.view(
            ui.text(`${relic.name} · ${relic.rarity}`, width - ui.px(80), {
              fontSize: ui.px(18),
              lineHeight: ui.px(25),
              fontWeight: '800',
            })
              + ui.text(`短名：${relic.shortName}`, width - ui.px(80), {
                fontSize: ui.px(13),
                lineHeight: ui.px(19),
                color: ink.muted,
                marginTop: ui.px(3),
              }),
            { width: width - ui.px(80), marginLeft: ui.px(12) },
          ),
        width,
        { marginBottom: ui.px(10) },
      )
      + ui.text(relic.summary, width, {
        fontSize: ui.px(16),
        lineHeight: ui.px(24),
        color: ink.text,
      })
      + chargeLine
      + activeSkillSection
      + comboLines;

    return this.modal(
      ui,
      'relicDetail',
      header,
      body,
      ui.button('closeRelicDetail', '收起详情', width, () => this.controller.closeOverlay(), { height: ui.px(46) }),
      ui.px(46),
      height,
      safeTop,
      safeBottom,
      true,
    );
  }

  // -------------------------------------------------------------------------
  // Revive Prompt Overlay
  // -------------------------------------------------------------------------

  private reviveBody(
    ui: Ui,
    snapshot: SwipeAppSnapshot,
    inner: number,
    primaryHeight: number,
    buttonHeight: number,
    gap: number,
  ): { body: string; footer: string; footerHeight: number } {
    const run = snapshot.run;
    const pending = run?.pendingRevive;
    const reviveOffer = snapshot.rewardOffers.find((o) => o.request.placement === 'revive');
    const key = reviveOffer?.request.key ?? (run ? reviveKey(run) : '');

    const body =
      ui.text(pending ? pending.deathName : '险象环生', inner, {
        fontSize: ui.px(20),
        lineHeight: ui.px(28),
        fontWeight: '800',
        color: ink.accent,
        marginBottom: ui.px(8),
      })
      + (pending
        ? ui.view(
            ui.text(pending.epitaph, inner - ui.px(20), {
              fontSize: ui.px(16),
              lineHeight: ui.px(24),
            }),
            {
              width: inner,
              padding: ui.px(10),
              backgroundColor: ink.sunSoft,
              borderWidth: 1.5,
              borderColor: ink.text,
              borderRadius: ui.px(8),
              marginBottom: ui.px(12),
            },
          )
        : '')
      + ui.text(
        '发动【大喇叭时空喊停】可将触边指标拉回安全区（25/75）、补充 1 格喇叭电量并跳过本幕危机继续撑过第 30 幕（每局限 1 次）。',
        inner,
        { fontSize: ui.px(15), lineHeight: ui.px(23), color: ink.text },
      )
      + (reviveOffer?.status === 'no_inventory' && snapshot.rewardConfigured
        ? ui.view(
            ui.text(reviveOffer.reason ?? '暂时没有可看的视频，可直接认领退场号外。', inner - ui.px(20), {
              fontSize: ui.px(14),
              lineHeight: ui.px(20),
              color: ink.muted,
              fontWeight: '600',
            }),
            {
              width: inner,
              padding: ui.px(10),
              marginTop: ui.px(12),
              backgroundColor: ink.paper,
              borderWidth: 1,
              borderColor: ink.line,
              borderRadius: ui.px(8),
            },
          )
        : '');

    if (reviveOffer?.status === 'ready') {
      return {
        body,
        footer: ui.view(
          ui.button(
            'reviveWatchBtn',
            '看视频 · 时空喊停复活',
            inner,
            () => {
              void this.controller.watchReward(reviveOffer.request);
            },
            {
              primary: true,
              height: primaryHeight,
              disabled: snapshot.busy,
            },
          )
            + ui.button('reviveDeclineBtn', '认领退场号外', inner, () => this.controller.declineRevive(key), {
              height: buttonHeight,
              marginTop: gap,
              disabled: snapshot.busy,
            }),
          { width: inner },
        ),
        footerHeight: primaryHeight + gap + buttonHeight,
      };
    }

    return {
      body,
      footer: ui.button('reviveDeclineBtn', '认领退场号外', inner, () => this.controller.declineRevive(key), {
        primary: true,
        height: primaryHeight,
        disabled: snapshot.busy,
      }),
      footerHeight: primaryHeight,
    };
  }

  // -------------------------------------------------------------------------
  // Codex & Workshop (4 Tabs: 退场图鉴 / 奇物工坊 / 大喇叭改装 / 羁绊称号)
  // -------------------------------------------------------------------------

  private codexBody(ui: Ui, snapshot: SwipeAppSnapshot, width: number): string {
    const gap = ui.px(6);
    const tabW = Math.floor((width - gap * 3) / 4);
    const tabH = ui.px(44);
    const tabs: ReadonlyArray<{ id: CodexTab; label: string }> = [
      { id: 'deaths', label: '图鉴' },
      { id: 'relics', label: '奇物' },
      { id: 'talents', label: '改装' },
      { id: 'combos', label: '羁绊' },
    ];
    const tabRow = ui.row(
      tabs
        .map((tab, idx) => {
          const active = this.codexTab === tab.id;
          const w = idx === 3 ? width - tabW * 3 - gap * 3 : tabW;
          return ui.view(
            ui.button(
              `codexTab_${tab.id}`,
              tab.label,
              w,
              () => {
                this.codexTab = tab.id;
                this.invalidate();
              },
              {
                height: tabH,
                fontSize: ui.px(14),
                fill: active ? ink.sun : ink.surface,
                color: ink.text,
                border: active ? ink.accent : ink.text,
              },
            ),
            { marginLeft: idx === 0 ? 0 : gap },
          );
        })
        .join(''),
      width,
      { height: tabH, marginBottom: ui.px(10) },
    );

    const summary = ui.text(
      `完成 ${snapshot.codex.runsCompleted} 局 · 通关 ${snapshot.codex.victories} 次 · 最高第 ${snapshot.codex.bestTurns} 幕 · 可用声望 ${snapshot.codex.reputation}`,
      width,
      { fontSize: ui.px(13), lineHeight: ui.px(20), color: ink.muted, marginBottom: ui.px(10) },
    );

    if (this.codexTab === 'relics') {
      return tabRow + summary + this.codexRelicsBody(ui, snapshot, width);
    }
    if (this.codexTab === 'talents') {
      return tabRow + summary + this.codexTalentsBody(ui, snapshot, width);
    }
    if (this.codexTab === 'combos') {
      return tabRow + summary + this.codexCombosBody(ui, snapshot, width);
    }

    const unlocked = new Set(snapshot.codex.unlockedDeaths);
    const realDeaths = snapshot.content.deaths.filter((d) => d.triggerEdge !== 'victory');
    const victoryEntry = snapshot.content.deaths.find((d) => d.triggerEdge === 'victory');
    const unlockedRealCount = realDeaths.filter((d) => unlocked.has(d.id)).length;

    let body =
      tabRow
      + summary
      + ui.text(
        `退场图鉴：${unlockedRealCount} / ${realDeaths.length}`
          + (victoryEntry ? ` · 通关结局：${unlocked.has(victoryEntry.id) ? '已达成' : '未达成'}` : ''),
        width,
        {
          fontSize: ui.px(16),
          fontWeight: '800',
          marginBottom: ui.px(10),
        },
      );

    for (const death of snapshot.content.deaths) {
      const seen = unlocked.has(death.id);
      const hint = death.triggerEdge ? EDGE_HINT[death.triggerEdge] : '特定事件触发';
      body += ui.view(
        ui.text(seen ? `${death.triggerEdge === 'victory' ? '★ ' : ''}${death.name}` : `？？？ · ${hint}`, width, {
          fontSize: ui.px(16),
          lineHeight: ui.px(23),
          fontWeight: '700',
          color: seen ? (death.triggerEdge === 'victory' ? ink.accent : ink.text) : ink.muted,
        })
          + (seen
            ? ui.text(death.epitaph, width, {
                fontSize: ui.px(14),
                lineHeight: ui.px(21),
                marginTop: ui.px(3),
              })
            : ''),
        {
          width,
          paddingBottom: ui.px(10),
          marginBottom: ui.px(10),
          borderBottomWidth: 1,
          borderColor: ink.line,
        },
      );
    }
    return body;
  }

  private codexRelicsBody(ui: Ui, snapshot: SwipeAppSnapshot, width: number): string {
    const unlockedSet = new Set(snapshot.codex.unlockedRelics);
    const unlockedCount = snapshot.content.relics.filter(
      (r) => r.unlockCost === 0 || unlockedSet.has(r.id),
    ).length;
    let body = ui.text(`现代奇物工坊：${unlockedCount} / ${snapshot.content.relics.length}（解锁后下局加入补给池）`, width, {
      fontSize: ui.px(15),
      lineHeight: ui.px(22),
      fontWeight: '800',
      marginBottom: ui.px(10),
    });

    const imgSize = ui.px(46);
    const pad = ui.px(10);
    const gap = ui.px(10);
    const innerW = width - pad * 2 - ui.px(4);
    const textW = innerW - imgSize - gap;

    for (const relic of snapshot.content.relics) {
      const isUnlocked = relic.unlockCost === 0 || unlockedSet.has(relic.id);
      const canAfford = snapshot.codex.reputation >= relic.unlockCost;
      const actionArea = isUnlocked
        ? ui.text(relic.unlockCost === 0 ? '默认自带 · 可在补给池中抽到' : '已解锁 · 下局起加入补给池', innerW, {
            fontSize: ui.px(13),
            lineHeight: ui.px(19),
            color: ink.muted,
            fontWeight: '700',
            marginTop: ui.px(6),
          })
        : ui.button(
            `unlockRelic_${relic.id}`,
            canAfford ? `消耗 ${relic.unlockCost} 声望解锁` : `需 ${relic.unlockCost} 声望（当前 ${snapshot.codex.reputation}）`,
            innerW,
            () => this.controller.unlockRelic(relic.id),
            {
              primary: canAfford,
              height: ui.px(44),
              fontSize: ui.px(14),
              marginTop: ui.px(8),
              disabled: !canAfford || snapshot.busy || Boolean(snapshot.readOnlyReason),
            },
          );

      body += ui.view(
        ui.row(
          this.relicIconNode(ui, this.overlaySlots, `codexVec_${relic.id}`, relic.icon, imgSize)
            + ui.view(
              ui.text(`${relic.name}（${relic.rarity}）`, textW, {
                fontSize: ui.px(15),
                lineHeight: ui.px(21),
                fontWeight: '800',
              })
                + ui.text(relic.summary, textW, {
                  fontSize: ui.px(13),
                  lineHeight: ui.px(19),
                  color: ink.muted,
                  marginTop: ui.px(3),
                }),
              { width: textW, marginLeft: gap },
            ),
          innerW,
        )
          + actionArea,
        {
          width,
          padding: pad,
          marginBottom: ui.px(10),
          borderWidth: ui.px(1.5),
          borderColor: isUnlocked ? ink.line : ink.text,
          borderRadius: ui.px(10),
          backgroundColor: isUnlocked ? ink.surface : ink.paper,
        },
      );
    }
    return body;
  }

  private codexTalentsBody(ui: Ui, snapshot: SwipeAppSnapshot, width: number): string {
    const talentDefs = snapshot.content.manifest.talents;
    const defMap = new Map<string, TalentDef>(talentDefs.map((t) => [t.id, t]));
    const viewMap = new Map<string, TalentView>(snapshot.talents.map((t) => [t.id, t]));
    const ownedCount = snapshot.talents.filter((t) => t.status === 'owned').length;

    let body = ui.text(
      `穿越天赋与大喇叭改装：${ownedCount} / ${talentDefs.length}（购买后对下局生效，不改本局规则）`,
      width,
      {
        fontSize: ui.px(15),
        lineHeight: ui.px(22),
        fontWeight: '800',
        marginBottom: ui.px(10),
      },
    );

    const pad = ui.px(10);
    const innerW = width - pad * 2 - ui.px(4);

    for (const talent of talentDefs) {
      const state = viewMap.get(talent.id);
      const status = state?.status ?? 'read_only';
      const reqNames = talent.requires.map((reqId) => defMap.get(reqId)?.name ?? reqId);
      const missingNames = (state?.missing ?? []).map((reqId) => defMap.get(reqId)?.name ?? reqId);
      const reqLine = reqNames.length > 0 ? `前置改装：${reqNames.join(' + ')}` : '前置改装：无';

      let actionArea = '';
      if (status === 'owned') {
        actionArea = ui.text('★ 已安装 · 后续开局自动生效', innerW, {
          fontSize: ui.px(13),
          lineHeight: ui.px(19),
          fontWeight: '800',
          color: ink.accent,
          marginTop: ui.px(6),
        });
      } else {
        const btnLabel =
          status === 'ready'
            ? `消耗 ${talent.cost} 声望改装`
            : status === 'locked'
              ? `需先完成前置：${missingNames.join('、')}`
              : status === 'unaffordable'
                ? `需 ${talent.cost} 声望（还差 ${Math.max(0, talent.cost - snapshot.codex.reputation)}）`
                : '当前为只读模式';
        actionArea = ui.button(
          `buyTalent_${talent.id}`,
          btnLabel,
          innerW,
          () => this.controller.buyTalent(talent.id),
          {
            primary: status === 'ready',
            height: ui.px(44),
            fontSize: ui.px(14),
            marginTop: ui.px(8),
            disabled: status !== 'ready' || snapshot.busy,
          },
        );
      }

      body += ui.view(
        ui.row(
          ui.text(`${status === 'owned' ? '★ ' : ''}${talent.name}`, Math.floor(innerW * 0.68), {
            fontSize: ui.px(16),
            lineHeight: ui.px(22),
            fontWeight: '800',
            color: status === 'owned' ? ink.accent : ink.text,
          })
            + ui.text(`${talent.cost} 声望`, innerW - Math.floor(innerW * 0.68), {
              fontSize: ui.px(14),
              lineHeight: ui.px(22),
              fontWeight: '800',
              textAlign: 'right',
              color: status === 'owned' ? ink.muted : ink.accent,
            }),
          innerW,
        )
          + ui.text(talent.summary, innerW, {
            fontSize: ui.px(14),
            lineHeight: ui.px(20),
            color: ink.text,
            marginTop: ui.px(4),
          })
          + ui.text(reqLine, innerW, {
            fontSize: ui.px(12),
            lineHeight: ui.px(18),
            color: status === 'locked' ? ink.accent : ink.muted,
            marginTop: ui.px(3),
          })
          + actionArea,
        {
          width,
          padding: pad,
          marginBottom: ui.px(10),
          borderWidth: ui.px(status === 'owned' || status === 'ready' ? 2 : 1.5),
          borderColor: status === 'owned' ? '#C88A14' : status === 'ready' ? ink.text : ink.line,
          borderRadius: ui.px(10),
          backgroundColor: status === 'owned' ? '#FFF7D6' : status === 'ready' ? ink.surface : ink.paper,
        },
      );
    }

    return body;
  }

  private codexCombosBody(ui: Ui, snapshot: SwipeAppSnapshot, width: number): string {
    const relicShortMap = new Map(snapshot.content.relics.map((r) => [r.id, r.shortName]));
    const unlockedCombos = new Set(snapshot.codex.unlockedCombos);
    const unlockedTitles = new Set(snapshot.codex.unlockedTitles);

    let body = ui.text(`双奇物羁绊：${unlockedCombos.size} / ${snapshot.content.combos.length}`, width, {
      fontSize: ui.px(16),
      fontWeight: '800',
      marginBottom: ui.px(10),
    });

    for (const combo of snapshot.content.combos) {
      const seen = unlockedCombos.has(combo.id);
      const reqParts: string[] = combo.requireRelics.map((id) => relicShortMap.get(id) ?? id);
      if (combo.requireAnyRelic && combo.requireAnyRelic.length > 0) {
        reqParts.push(combo.requireAnyRelic.map((id) => relicShortMap.get(id) ?? id).join(' / '));
      }
      if (combo.minMegaphoneUses) {
        reqParts.push(`喊话≥${combo.minMegaphoneUses}次`);
      }
      body += ui.view(
        ui.text(`${seen ? '★ ' : '○ '}${combo.name}${seen ? '（已发现）' : ''}`, width - ui.px(20), {
          fontSize: ui.px(15),
          lineHeight: ui.px(22),
          fontWeight: '800',
          color: seen ? ink.accent : ink.text,
        })
          + ui.text(`配方：${reqParts.join(' + ')}`, width - ui.px(20), {
            fontSize: ui.px(13),
            lineHeight: ui.px(19),
            color: ink.muted,
            marginTop: ui.px(3),
          })
          + ui.text(combo.summary, width - ui.px(20), {
            fontSize: ui.px(13),
            lineHeight: ui.px(19),
            marginTop: ui.px(3),
          }),
        {
          width,
          padding: ui.px(10),
          marginBottom: ui.px(10),
          borderWidth: ui.px(1.5),
          borderColor: seen ? '#C88A14' : ink.line,
          borderRadius: ui.px(10),
          backgroundColor: seen ? '#FFF7D6' : ink.surface,
        },
      );
    }

    body += ui.text(`逆袭称号录：${unlockedTitles.size} / ${snapshot.content.titles.length}`, width, {
      fontSize: ui.px(16),
      fontWeight: '800',
      marginTop: ui.px(8),
      marginBottom: ui.px(10),
    });

    for (const title of snapshot.content.titles) {
      const seen = unlockedTitles.has(title.id);
      body += ui.view(
        ui.text(seen ? `《${title.name}》` : `？？？ · ${title.hint}`, width, {
          fontSize: ui.px(15),
          lineHeight: ui.px(22),
          fontWeight: '700',
          color: seen ? ink.text : ink.muted,
        })
          + (seen
            ? ui.text(title.description, width, {
                fontSize: ui.px(13),
                lineHeight: ui.px(19),
                color: ink.muted,
                marginTop: ui.px(3),
              })
            : ''),
        {
          width,
          paddingBottom: ui.px(10),
          marginBottom: ui.px(10),
          borderBottomWidth: 1,
          borderColor: ink.line,
        },
      );
    }
    return body;
  }

  // -------------------------------------------------------------------------
  // Ending Overlay (Shared ReignsBulletinModel + Double Reputation Offer)
  // -------------------------------------------------------------------------

  private endingBody(ui: Ui, snapshot: SwipeAppSnapshot, width: number): string {
    const ended = snapshot.run?.ended ?? snapshot.legacyEnding?.summary ?? null;
    const board = snapshot.endingReport;
    if (!ended) return '';

    const comboMap = new Map(snapshot.content.combos.map((item) => [item.id, item.name]));
    const relicShortNames = board
      ? board.relicNames
      : ended.relicIds.map((id) => snapshot.content.relics.find((r) => r.id === id)?.shortName ?? id);
    const relicText = relicShortNames.length > 0 ? relicShortNames.join(' · ') : '仅凭一把大喇叭';

    // Bulletin Hero Card (mirrors share.ts《大明奇葩号外》using same ReignsBulletinModel)
    const avatarSize = ui.px(ui.viewportWidth <= 340 ? 84 : 96);
    if (board) {
      this.overlaySlots.push({
        kind: 'portrait',
        id: 'endingAvatar',
        portraitKey: board.avatar.key,
        expression: board.avatar.expression,
      });
    }
    const rightW = board ? width - ui.px(24) - avatarSize - ui.px(10) : width - ui.px(20);
    const stampHeader =
      ui.text(
        (ended.victory ? '★ 逆袭通关' : '✕ 退场印') + (ended.isNewDeath ? ' · 新图鉴！' : ''),
        rightW,
        {
          fontSize: ui.px(13),
          lineHeight: ui.px(18),
          fontWeight: '800',
          color: ended.victory ? '#9C6610' : ink.accent,
        },
      )
      + ui.text(board ? board.stamp.text : ended.deathName, rightW, {
        fontFamily: fonts.title,
        fontSize: ui.px(20),
        lineHeight: ui.px(27),
        fontWeight: '900',
        color: ended.victory ? ink.text : ink.accent,
        marginTop: ui.px(2),
      })
      + ui.text(`${ended.identityTitle} · 撑到第 ${ended.turnsSurvived} 幕（${ended.finalYear}年）`, rightW, {
        fontSize: ui.px(13),
        lineHeight: ui.px(19),
        color: ink.muted,
        marginTop: ui.px(4),
      });

    const heroCard = ui.view(
      (board
        ? ui.row(
            ui.view('', {
              width: avatarSize,
              height: avatarSize,
              borderWidth: ui.px(2),
              borderColor: ink.text,
              borderRadius: ui.px(10),
              backgroundColor: ink.surface,
            }, 'endingAvatar')
              + ui.view(stampHeader, { width: rightW, marginLeft: ui.px(10) }),
            width - ui.px(20),
            { alignItems: 'center' },
          )
        : stampHeader)
        + ui.text(board ? board.epitaph : ended.epitaph, width - ui.px(20), {
          fontSize: ui.px(16),
          lineHeight: ui.px(24),
          fontWeight: '600',
          color: ink.text,
          marginTop: ui.px(10),
        }),
      {
        width,
        padding: ui.px(10),
        backgroundColor: ended.victory ? '#FFF7D6' : ink.sunSoft,
        borderWidth: ui.px(2),
        borderColor: ended.victory ? '#C88A14' : ink.text,
        borderRadius: ui.px(10),
        marginBottom: ui.px(12),
      },
    );

    const comboRow = ended.activeCombos.length > 0
      ? this.summaryRow(ui, '激活羁绊', ended.activeCombos.map((id) => comboMap.get(id) ?? id).join(' · '), width)
      : '';
    const newTitleSet = new Set(ended.newTitleIds);
    const titleRow = ended.earnedTitles.length > 0
      ? this.summaryRow(
          ui,
          '本局称号',
          ended.earnedTitles.map((t) => `${newTitleSet.has(t.id) ? '【新】' : ''}《${t.name}》`).join(' '),
          width,
        )
      : '';

    const statsSummary = SWIPE_STATS.map((s) => `${SWIPE_STAT_LABELS[s]} ${ended.finalStats[s]}`).join(' / ');

    // Next Workshop Goal hint (reads live prices from content & codex, never hardcoded)
    const unlockedRelics = new Set(snapshot.codex.unlockedRelics);
    const nextCosts: number[] = [];
    for (const relic of snapshot.content.relics) {
      if (relic.unlockCost > 0 && !unlockedRelics.has(relic.id)) nextCosts.push(relic.unlockCost);
    }
    for (const tv of snapshot.talents) {
      if (tv.status === 'ready' || tv.status === 'unaffordable') {
        const def = snapshot.content.manifest.talents.find((t) => t.id === tv.id);
        if (def) nextCosts.push(def.cost);
      }
    }
    const minNextCost = nextCosts.length > 0 ? Math.min(...nextCosts) : null;
    const goalHint = minNextCost === null
      ? '工坊奇物与改装已全部集齐！'
      : snapshot.codex.reputation >= minNextCost
        ? `当前可用声望 ${snapshot.codex.reputation}，已可在图鉴工坊解锁新项目！`
        : `当前可用声望 ${snapshot.codex.reputation}，距下一项工坊解锁还差 ${minNextCost - snapshot.codex.reputation} 点。`;

    // Double Reputation Reward Offer (§8.2)
    const doubleOffer = snapshot.rewardOffers.find((o) => o.request.placement === 'double_reputation');
    let doubleRepBlock = '';
    if (doubleOffer) {
      if (doubleOffer.status === 'ready') {
        doubleRepBlock = ui.button(
          'endingDoubleRepBtn',
          `看视频 · 这期号外双倍声望（再得 +${ended.reputationEarned}）`,
          width,
          () => {
            void this.controller.watchReward(doubleOffer.request);
          },
          {
            primary: true,
            height: ui.px(48),
            fontSize: ui.px(14),
            marginTop: ui.px(10),
            disabled: snapshot.busy,
          },
        );
      } else if (doubleOffer.status === 'claimed') {
        doubleRepBlock = ui.text(`★ 已领取本局双倍声望（额外 +${ended.reputationEarned}）`, width, {
          fontSize: ui.px(13),
          lineHeight: ui.px(20),
          fontWeight: '800',
          color: ink.accent,
          textAlign: 'center',
          marginTop: ui.px(10),
        });
      } else if (doubleOffer.status === 'no_inventory' && snapshot.rewardConfigured) {
        doubleRepBlock = ui.text(doubleOffer.reason ?? '暂时没有可看的视频，不影响正常游玩。', width, {
          fontSize: ui.px(13),
          lineHeight: ui.px(19),
          color: ink.muted,
          textAlign: 'center',
          marginTop: ui.px(8),
        });
      }
    }

    return (
      heroCard
      + this.summaryRow(ui, '随身奇物', relicText, width)
      + comboRow
      + titleRow
      + this.summaryRow(ui, '本局声望', `+${ended.reputationEarned}`, width)
      + this.summaryRow(ui, '终局四维', statsSummary, width)
      + ui.text(goalHint, width, {
        fontSize: ui.px(13),
        lineHeight: ui.px(19),
        color: minNextCost !== null && snapshot.codex.reputation >= minNextCost ? ink.accent : ink.muted,
        fontWeight: '700',
        marginTop: ui.px(10),
      })
      + doubleRepBlock
    );
  }

  // -------------------------------------------------------------------------
  // Sound Settings & Shared Modal Primitives
  // -------------------------------------------------------------------------

  private soundBody(ui: Ui, width: number): string {
    const settings = this.audio.getSettings();
    const channels: readonly [AudioChannel, string][] = [
      ['music', '音乐'],
      ['effects', '音效'],
      ['ambience', '地区环境音'],
    ];
    const gap = ui.px(8);
    const buttonWidth = ui.px(74);
    const buttonHeight = ui.px(44);
    let body = '';

    for (const [channel, label] of channels) {
      const value = settings[channel];
      const half = Math.floor(width * 0.6);
      body +=
        ui.row(
          ui.text(label, half, { fontWeight: '700' })
            + ui.text(`${Math.round(value * 100)}%`, width - half, { textAlign: 'right', color: ink.muted }),
          width,
          { marginBottom: gap },
        )
        + ui.row(
          ui.button(
            `volumeDown_${channel}`,
            '减小',
            buttonWidth,
            () => {
              this.audio.setVolume(channel, value - 0.1);
              this.invalidate();
            },
            { height: buttonHeight, disabled: value <= 0 },
          )
            + ui.view(
              ui.button(
                `volumeToggle_${channel}`,
                value > 0 ? '静音' : '恢复',
                width - buttonWidth * 2 - gap * 2,
                () => {
                  this.audio.toggleMute(channel);
                  this.invalidate();
                },
                { height: buttonHeight },
              ),
              { marginLeft: gap },
            )
            + ui.view(
              ui.button(
                `volumeUp_${channel}`,
                '增大',
                buttonWidth,
                () => {
                  this.audio.setVolume(channel, value + 0.1);
                  this.invalidate();
                },
                { height: buttonHeight, disabled: value >= 1 },
              ),
              { marginLeft: gap },
            ),
          width,
          { marginBottom: ui.px(16) },
        );
    }

    body += ui.button(
      'muteAll',
      channels.every(([ch]) => settings[ch] === 0) ? '恢复全部声音' : '全部静音',
      width,
      () => {
        this.audio.toggleMute();
        this.invalidate();
      },
      { height: ui.px(48) },
    );
    return body;
  }

  private summaryRow(ui: Ui, label: string, value: string, width: number): string {
    const labelW = Math.floor(width * 0.3);
    return ui.row(
      ui.text(label, labelW, { color: ink.muted, fontSize: ui.px(14) })
        + ui.text(value, width - labelW, { textAlign: 'right', fontWeight: '700', fontSize: ui.px(14) }),
      width,
      { paddingTop: ui.px(8), paddingBottom: ui.px(8), borderBottomWidth: 1, borderColor: ink.line },
    );
  }

  private noticeText(ui: Ui, snapshot: SwipeAppSnapshot, width: number): string {
    return snapshot.notice
      ? ui.text(snapshot.notice, width, {
          fontSize: ui.px(14),
          lineHeight: ui.px(21),
          color: ink.accent,
          marginBottom: ui.px(10),
        })
      : '';
  }

  private modalContentWidth(ui: Ui): number {
    return 750 - 2 * (ui.px(12) + ui.px(14) + ui.px(2));
  }

  private modalHeader(
    ui: Ui,
    title: string,
    width: number,
    close: boolean,
    busy: boolean,
  ): { xml: string; height: number } {
    const buttonWidth = ui.px(60);
    const gap = ui.px(8);
    const textWidth = close ? width - buttonWidth - gap : width;
    const height = ui.px(46);
    return {
      height,
      xml: ui.row(
        ui.text(title, textWidth, {
          fontFamily: fonts.title,
          fontSize: ui.px(20),
          lineHeight: ui.px(28),
          fontWeight: '800',
          color: ink.accent,
        })
          + (close
            ? ui.view(
                ui.button('closeOverlay', '返回', buttonWidth, () => this.controller.closeOverlay(), {
                  height: ui.px(44),
                  fontSize: ui.px(14),
                  disabled: busy,
                }),
                { marginLeft: gap },
              )
            : ''),
        width,
        { height },
      ),
    };
  }

  private modal(
    ui: Ui,
    name: string,
    header: { xml: string; height: number },
    body: string,
    footer: string,
    footerHeight: number,
    height: number,
    safeTop: number,
    safeBottom: number,
    dismiss = false,
    maxPanelHeight?: number,
  ): UiScene {
    const margin = ui.px(12);
    const padding = ui.px(14);
    const border = ui.px(2);
    const gap = ui.px(10);
    const width = this.modalContentWidth(ui);
    const panelHeight = Math.min(maxPanelHeight ?? ui.px(740), height - safeTop - safeBottom - 2 * margin);
    const bodyHeight = panelHeight - 2 * (padding + border) - header.height - 2 * gap - footerHeight;
    const content =
      bodyHeight >= ui.px(80)
        ? header.xml
          + ui.gap(gap)
          + ui.scroll(body + ui.gap(ui.px(8)), width, bodyHeight, 'panel_' + name)
          + ui.view(footer, { width, height: footerHeight, marginTop: gap })
        : ui.scroll(
            header.xml + ui.gap(gap) + body + ui.gap(gap) + footer + ui.gap(gap),
            width,
            Math.max(ui.px(44), panelHeight - 2 * (padding + border)),
            'panel_' + name,
          );

    const backdrop = dismiss
      ? ui.control(
          'dismissOverlay',
          '关闭弹层',
          '',
          { width: 750, height, borderWidth: 0, borderRadius: 0, backgroundColor: ink.veil },
          () => this.controller.closeOverlay(),
        )
      : ui.view('', { width: 750, height, backgroundColor: ink.veil });

    const top = safeTop + (height - safeTop - safeBottom - panelHeight) / 2;
    const shadow = ui.view('', {
      position: 'absolute',
      left: margin + ui.px(3),
      top: top + ui.px(4),
      width: 750 - 2 * margin,
      height: panelHeight,
      borderRadius: ui.px(12),
      backgroundColor: ink.text,
    });
    const panel = ui.view(
      content,
      {
        position: 'absolute',
        left: margin,
        top,
        width: 750 - 2 * margin,
        height: panelHeight,
        padding,
        backgroundColor: ink.surface,
        borderWidth: border,
        borderColor: ink.text,
        borderRadius: ui.px(12),
      },
      'modal',
    );
    return ui.finish(backdrop + shadow + panel, height, true);
  }
}

export const GAME_LABEL = GAME_NAME;
export const STYLE_MAP: Readonly<Record<string, Style>> = {};
