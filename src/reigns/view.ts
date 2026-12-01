import type { AudioChannel, GameAudio } from '../audio';
import { GAME_NAME, HOME_TITLE } from '../brand';
import type { GamePlatform } from '../platform';
import { Ui, fonts, ink, type Style, type UiScene } from '../ui';
import type {
  ComboDef,
  DeathDef,
  RegionId,
  RelicDef,
  SwipeAppSnapshot,
  SwipeControllerPort,
  SwipeOverlay,
  SwipeStat,
} from './types';

const [titleStart, titleMiddle, titleFinale] = HOME_TITLE.split('\n') as [string, string, string];

const STAT_META: ReadonlyArray<{ key: SwipeStat; label: string; short: string }> = [
  { key: 'physique', label: '体魄', short: '体' },
  { key: 'silver', label: '银粮', short: '粮' },
  { key: 'network', label: '人脉', short: '脉' },
  { key: 'authority', label: '官威', short: '威' },
];

const REGION_LABEL: Readonly<Record<RegionId, string>> = {
  R_SHANBEI: '陕北灾区',
  R_CAPITAL: '京师直隶',
  R_JIANGNAN: '江南水乡',
};

const RELIC_SHORT_NAME: Readonly<Record<string, string>> = {
  CARD_MODERN_CORN: '玉米良种',
  CARD_MODERN_GLUE: '502军刀',
  CARD_MODERN_FLASHLIGHT: '强光手电',
  CARD_NATIVE_BOWL: '粗陶破碗',
  CARD_MODERN_CALCULATOR: '计算器',
  CARD_MODERN_ANTIBIOTIC: '抗生素',
  CARD_MODERN_LIGHTER: '打火机',
  CARD_NATIVE_BOOK: '蒙书杆秤',
};

type CodexTab = 'deaths' | 'relics' | 'combos';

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

function formatStatValue(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

const EDGE_HINT: Readonly<Record<NonNullable<DeathDef['triggerEdge']>, string>> = {
  min: '跌至 0 时触发',
  max: '涨至 100 时触发',
  card: '特定抉择翻车触发',
  victory: '撑过第 30 幕达成',
};

export class SwipeViewBuilder {
  private codexTab: CodexTab = 'deaths';

  constructor(
    private readonly controller: SwipeControllerPort,
    private readonly audio: GameAudio,
    private readonly platform: GamePlatform,
    private readonly invalidate: () => void,
  ) {}

  base(snapshot: SwipeAppSnapshot, height: number, safeTop: number, safeBottom: number): UiScene {
    const ui = new Ui(this.platform.getViewport().width);
    const available = Math.max(0, height - safeTop - safeBottom);
    const content =
      snapshot.screen === 'home'
        ? this.home(ui, snapshot, available)
        : snapshot.screen === 'identity'
          ? this.identity(ui, snapshot, available)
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

  overlay(snapshot: SwipeAppSnapshot, height: number, safeTop: number, safeBottom: number): UiScene {
    const ui = new Ui(this.platform.getViewport().width);
    const name = snapshot.overlay;
    if (!name) return ui.finish('', height, true);

    if (name === 'relicDetail') {
      return this.relicDetailModal(ui, snapshot, height, safeTop, safeBottom);
    }

    const draftCount = snapshot.run?.draftOffers?.length ?? 0;
    const draftHeading =
      snapshot.run && snapshot.run.turn > 0
        ? draftCount >= 3
          ? '奇遇补给 · 三选一'
          : draftCount === 2
            ? '奇遇补给 · 二选一'
            : '行囊拾遗 · 带上末件奇物'
        : '挑选开局现代奇物';

    const headings: Record<Exclude<SwipeOverlay, 'relicDetail'>, string> = {
      relicDraft: draftHeading,
      codex: '图鉴与奇物工坊',
      sound: '声音设置',
      restart: '确认重新开局',
      saveFailure: '本地存档未确认',
      revivePrompt: '绝境危机 · 时空喊停',
      ending: snapshot.run?.ended?.victory ? '熬过甲申 · 逆袭战报' : '此生落幕 · 墓志铭',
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
    const buttonHeight = ui.px(48);
    const primaryHeight = ui.px(56);

    let body = '';
    let footer = '';
    let footerHeight = buttonHeight;

    if (name === 'relicDraft') {
      const offers = snapshot.run?.draftOffers ?? [];
      const heldRelics = snapshot.run?.relics ?? [];
      const activeComboSet = new Set(snapshot.run?.activeCombos ?? []);
      const relics = new Map(snapshot.content.relics.map((item) => [item.id, item]));
      body = ui.text('选定 1 件词条上桌，自动介入对应事件并可凑齐双词条羁绊：', inner, {
        color: ink.muted,
        fontSize: ui.px(14),
        lineHeight: ui.px(21),
        marginBottom: ui.px(12),
      });
      for (const relicId of offers) {
        const relic = relics.get(relicId);
        if (!relic) continue;
        const hypothetical = new Set([...heldRelics, relic.id]);
        const readyCombos = snapshot.content.combos
          .filter((combo) => !activeComboSet.has(combo.id) && !combo.minMegaphoneUses && comboMatchesRelics(combo, hypothetical))
          .map((combo) => combo.name);
        body += this.relicOfferCard(ui, relic, inner, snapshot.busy, readyCombos);
      }
      const canReroll =
        snapshot.rewardReady
        && Boolean(snapshot.run)
        && !snapshot.run!.draftRerolledThisOffer
        && !snapshot.readOnlyReason
        && offers.length > 0;
      if (canReroll) {
        footer = ui.button(
          'draftRerollBtn',
          '看视频 · 换一批奇物（本轮限1次）',
          inner,
          () => {
            void this.controller.watchDraftRerollReward();
          },
          {
            height: buttonHeight,
            fontSize: ui.px(14),
            fill: ink.sunSoft,
            border: ink.accent,
            disabled: snapshot.busy,
          },
        );
        footerHeight = buttonHeight;
      } else {
        footer = ui.text(
          snapshot.run?.draftRerolledThisOffer
            ? '本轮已刷新候选，请选择 1 件奇物带入本局。'
            : offers.length <= 1
              ? '点击上方奇物立即带入本局。'
              : '点击上方任意词条立即带入本局。',
          inner,
          {
            color: ink.muted,
            fontSize: ui.px(13),
            textAlign: 'center',
          },
        );
        footerHeight = ui.px(28);
      }
    } else if (name === 'codex') {
      body = this.codexBody(ui, snapshot, inner);
      footer = ui.button('closeCodex', '返回', inner, () => this.controller.closeOverlay(), { height: buttonHeight });
    } else if (name === 'sound') {
      body = this.soundBody(ui, inner);
      footer = ui.button('closeSound', '返回', inner, () => this.controller.closeOverlay(), { height: buttonHeight });
    } else if (name === 'restart') {
      body = ui.text(
        snapshot.saveStatus === 'damaged' || snapshot.saveStatus === 'incompatible'
          ? '检测到旧档损坏或不兼容；确认重开将覆盖本机旧进度，但图鉴与声望保留。'
          : '确认放弃当前正在进行的人生并重新抽取身份吗？已完成图鉴保留。',
        inner,
        { marginBottom: ui.px(12) },
      );
      const half = Math.floor((inner - gap) / 2);
      footer = ui.row(
        ui.button('cancelRestart', '继续这局', half, () => this.controller.closeOverlay(), {
          height: buttonHeight,
          disabled: snapshot.busy,
        })
          + ui.view(
            ui.button('confirmRestart', '确认重开', inner - half - gap, () => this.controller.confirmRestart(), {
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
        snapshot.notice || '本地存储写入未通过回读确认，为保护进度已暂停推进。请重试或返回首页。',
        inner,
        { color: ink.accent },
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
      const pending = snapshot.run?.pendingRevive;
      body =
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
          '发动【大喇叭时空喊停】可将濒危指标拉回安全区（25/75）并补充 1 格喇叭电量，继续撑过甲申！（每局限 1 次）',
          inner,
          { fontSize: ui.px(15), lineHeight: ui.px(23), color: ink.text },
        );
      footer = ui.view(
        ui.button(
          'reviveWatchBtn',
          '看视频 · 时空喊停复活',
          inner,
          () => {
            void this.controller.watchReviveReward();
          },
          {
            primary: true,
            height: primaryHeight,
            disabled: snapshot.busy || !snapshot.rewardReady || Boolean(snapshot.readOnlyReason),
          },
        )
          + ui.button('reviveDeclineBtn', '直接结算墓志铭', inner, () => this.controller.declineRevive(), {
            height: buttonHeight,
            marginTop: gap,
            disabled: snapshot.busy,
          }),
        { width: inner },
      );
      footerHeight = primaryHeight + gap + buttonHeight;
    } else if (name === 'ending') {
      body = this.endingBody(ui, snapshot, inner);
      const half = Math.floor((inner - gap) / 2);
      const topRow = snapshot.canShare
        ? ui.row(
            ui.button(
              'endingShareBtn',
              '晒战报挑战',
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
                  disabled: snapshot.busy || Boolean(snapshot.readOnlyReason),
                }),
                { marginLeft: gap },
              ),
            inner,
          )
        : ui.button('endingRestart', '再来一局', inner, () => this.controller.startNewRun(), {
            primary: true,
            height: primaryHeight,
            disabled: snapshot.busy || Boolean(snapshot.readOnlyReason),
          });
      footer = ui.view(
        topRow
          + ui.row(
            ui.button('endingCodex', '图鉴与工坊', half, () => this.controller.openOverlay('codex'), {
              height: buttonHeight,
            })
              + ui.view(
                ui.button('endingHome', '回首页', inner - half - gap, () => this.controller.goHome(), {
                  height: buttonHeight,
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

    return this.modal(ui, name, header, notice + body, footer, footerHeight, height, safeTop, safeBottom, false);
  }

  private home(ui: Ui, snapshot: SwipeAppSnapshot, height: number): string {
    const gutter = ui.px(ui.viewportWidth <= 340 ? 20 : 24);
    const width = 750 - gutter * 2;
    const compact = height * ui.viewportWidth / 750 < 700;
    const topPadding = ui.px(compact ? 14 : 20);
    const headerHeight = ui.px(24);
    const heroGap = ui.px(compact ? 12 : 20);
    const titleGap = ui.px(4);
    const startSize = ui.px(Math.min(58, Math.max(41, ui.viewportWidth * 0.13)));
    const middleSize = ui.px(Math.min(36, Math.max(28, ui.viewportWidth * 0.08)));
    const finaleSize = ui.px(Math.min(60, Math.max(43, ui.viewportWidth * 0.136)));
    const startLine = Math.ceil(startSize * 1.13);
    const middleLine = Math.ceil(middleSize * 1.13);
    const finaleLine = Math.ceil(finaleSize * 1.13);
    const primaryHeight = ui.px(60);
    const utilityHeight = ui.px(48);
    const gap = ui.px(10);

    const hasResume = !snapshot.readOnlyReason && snapshot.saveStatus === 'ready' && snapshot.run !== null;
    const needsRetry = snapshot.saveStatus === 'unavailable';
    const hasDamaged = snapshot.saveStatus === 'damaged' || snapshot.saveStatus === 'incompatible';
    const illustrationHeight = ui.px(compact ? 92 : 148);

    const headerLeft = Math.floor(width / 2);
    const header = ui.row(
      ui.text('王权滑卡 × 词条构筑', headerLeft, {
        fontSize: ui.px(13),
        lineHeight: ui.px(20),
        color: ink.text,
        fontWeight: '700',
      })
        + ui.text('明末 · 荒诞 · 大喇叭', width - headerLeft, {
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

    const intro = ui.text('左手拎大喇叭，兜里揣三件现代奇物，\n左右滑卡端水活过崇祯十七年！', width, {
      fontSize: ui.px(15),
      lineHeight: ui.px(23),
      marginTop: ui.px(8),
    });

    const notice = snapshot.notice ? ui.text(snapshot.notice, width, {
      fontSize: ui.px(14),
      lineHeight: ui.px(21),
      color: ink.accent,
      marginTop: ui.px(8),
    }) : '';

    let challengeBanner = '';
    if (snapshot.pendingChallenge && !snapshot.readOnlyReason) {
      const invite = snapshot.pendingChallenge;
      const matchedId = invite.identityId
        ? snapshot.content.identities.find((entry) => entry.id === invite.identityId)
        : undefined;
      const pad = ui.px(10);
      const innerW = width - pad * 2 - ui.px(4);
      const acceptW = Math.floor((innerW - gap) * 0.68);
      const dismissW = innerW - acceptW - gap;
      challengeBanner = ui.view(
        ui.text('📨 好友发来同局命运挑战！', innerW, {
          fontSize: ui.px(15),
          lineHeight: ui.px(22),
          fontWeight: '800',
          color: ink.accent,
        })
          + ui.text(
            `命运种子 #${invite.seed}` + (matchedId ? ` · 身份：${matchedId.name}` : ' · 同源开局'),
            innerW,
            {
              fontSize: ui.px(13),
              lineHeight: ui.px(20),
              color: ink.text,
              marginTop: ui.px(4),
            },
          )
          + ui.row(
            ui.button(
              'challengeAcceptBtn',
              '接受同局挑战',
              acceptW,
              () => this.controller.startChallengeRun(invite.seed, invite.identityId),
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
          marginTop: ui.px(12),
          backgroundColor: ink.sunSoft,
          borderWidth: ui.px(2),
          borderColor: ink.accent,
          borderRadius: ui.px(10),
        },
      );
    }

    const primaryLabel = snapshot.readOnlyReason
      ? '只读模式（仅看图鉴）'
      : needsRetry
        ? '重新读取本机存档'
        : hasResume
          ? `继续第 ${snapshot.run!.turn}/${snapshot.run!.totalTurns} 幕`
          : '带喇叭穿越（开始一局）';

    const primaryAction = ui.button(
      'homePrimary',
      primaryLabel,
      width,
      () => {
        if (needsRetry) this.controller.retryStorage();
        else if (hasResume) this.controller.continueRun();
        else this.controller.startNewRun();
      },
      {
        primary: true,
        height: primaryHeight,
        fontSize: ui.px(19),
        disabled: snapshot.busy || (Boolean(snapshot.readOnlyReason) && !needsRetry),
        marginTop: ui.px(16),
      },
    );

    const restartBtn =
      !snapshot.readOnlyReason && (hasResume || hasDamaged)
        ? ui.button('homeRestart', '重新开局（覆盖当前档）', width, () => this.controller.requestRestart(), {
            height: utilityHeight,
            marginTop: gap,
            disabled: snapshot.busy,
          })
        : '';

    const half = Math.floor((width - gap) / 2);
    const utilityRow = ui.row(
      ui.button('homeCodex', '图鉴与工坊', half, () => this.controller.openOverlay('codex'), {
        height: utilityHeight,
      })
        + ui.view(
          ui.button('homeSound', '声音设置', width - half - gap, () => this.controller.openOverlay('sound'), {
            height: utilityHeight,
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
    const codexLine = `奇物 ${unlockedRelicSet.size}/${snapshot.content.relics.length} · 死因 ${unlockedRealDeathCount}/${realDeaths.length} · 称号 ${snapshot.codex.unlockedTitles.length}/${snapshot.content.titles.length} · 声望 ${snapshot.codex.reputation}`;
    const footerInfo =
      ui.text(codexLine, width, {
        fontSize: ui.px(13),
        lineHeight: ui.px(20),
        color: ink.muted,
        textAlign: 'center',
        marginTop: ui.px(12),
      })
      + ui.text(
        snapshot.readOnlyReason
          ? snapshot.readOnlyReason
          : hasDamaged
            ? '旧档版本不兼容或已损坏，重开前会再次确认。'
            : '单局轻量进度保存在本机；清除站点/小游戏数据无法恢复。',
        width,
        {
          fontSize: ui.px(13),
          lineHeight: ui.px(20),
          color: hasDamaged || snapshot.readOnlyReason ? ink.accent : ink.muted,
          textAlign: 'center',
          marginTop: ui.px(8),
        },
      );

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
        + restartBtn
        + utilityRow
        + footerInfo
        + ui.gap(ui.px(16)),
      { width, minHeight: height },
    );

    return (
      ui.view('', { position: 'absolute', left: 0, top: 0, width: 750, height: ui.px(6), backgroundColor: ink.sun })
      + ui.scroll(content, width, height, 'homeScroll', { marginLeft: gutter })
    );
  }

  private identity(ui: Ui, snapshot: SwipeAppSnapshot, height: number): string {
    const gutter = ui.px(22);
    const width = 750 - gutter * 2;
    const id = snapshot.rolledIdentity;
    if (!id) return this.home(ui, snapshot, height);

    const pad = ui.px(16);
    const inner = width - pad * 2 - ui.px(4);
    const gap = ui.px(10);

    const card = ui.view(
      ui.text(`${id.startYear} 年 · ${id.startAge} 岁 · ${REGION_LABEL[id.region]}`, inner, {
        fontSize: ui.px(14),
        color: ink.accent,
        fontWeight: '700',
      })
        + ui.text(id.name, inner, {
          fontFamily: fonts.title,
          fontSize: ui.px(26),
          lineHeight: ui.px(34),
          fontWeight: '900',
          marginTop: ui.px(6),
        })
        + ui.text(id.intro, inner, {
          fontSize: ui.px(16),
          lineHeight: ui.px(24),
          marginTop: ui.px(10),
        })
        + ui.view(
          STAT_META.map((item) =>
            ui.row(
              ui.text(item.label, Math.floor(inner * 0.45), { color: ink.muted })
                + ui.text(`${id.initialStats[item.key]} / 100`, inner - Math.floor(inner * 0.45), {
                  textAlign: 'right',
                  fontWeight: '700',
                }),
              inner,
              { paddingTop: ui.px(8), paddingBottom: ui.px(8), borderBottomWidth: 1, borderColor: ink.line },
            ),
          ).join(''),
          { width: inner, marginTop: ui.px(14) },
        ),
      {
        width,
        padding: pad,
        backgroundColor: ink.surface,
        borderWidth: ui.px(2),
        borderColor: ink.text,
        borderRadius: ui.px(12),
        marginTop: ui.px(16),
      },
    );

    const content = ui.view(
      ui.gap(ui.px(20))
        + ui.text('身份揭晓', width, {
          fontFamily: fonts.title,
          fontSize: ui.px(24),
          lineHeight: ui.px(32),
          fontWeight: '800',
          color: ink.accent,
        })
        + card
        + ui.text('提示：四项指标跌到 0 或涨到 100 都会当场收场，请谨慎端水！', width, {
          fontSize: ui.px(14),
          lineHeight: ui.px(21),
          color: ink.muted,
          marginTop: ui.px(14),
        })
        + ui.button('confirmIdentity', '挑选开局现代奇物', width, () => this.controller.confirmIdentity(), {
          primary: true,
          height: ui.px(56),
          marginTop: ui.px(20),
          disabled: snapshot.busy,
        })
        + ui.button('identityHome', '返回首页', width, () => this.controller.goHome(), {
          height: ui.px(48),
          marginTop: gap,
          disabled: snapshot.busy,
        })
        + ui.gap(ui.px(20)),
      { width, minHeight: height },
    );

    return ui.scroll(content, width, height, 'identityScroll', { marginLeft: gutter });
  }

  private game(ui: Ui, snapshot: SwipeAppSnapshot, height: number): string {
    const run = snapshot.run;
    if (!run) return this.home(ui, snapshot, height);

    const gutter = ui.px(14);
    const width = 750 - gutter * 2;
    const compact = height * ui.viewportWidth / 750 < 680;
    const topPad = ui.px(compact ? 8 : 12);
    const bottomPad = ui.px(compact ? 8 : 12);

    // 1. Top 4-Stat HUD (bar + value; renderer overlays preview dots above each statCol_*)
    const statGap = ui.px(8);
    const colW = Math.floor((width - statGap * 3) / 4);
    const hudHeight = ui.px(compact ? 64 : 74);
    const statColumns = STAT_META.map((item, idx) => {
      const value = run.stats[item.key];
      const danger = value <= 15 || value >= 85;
      const barW = Math.max(ui.px(24), colW - ui.px(12));
      const fillW = Math.round((Math.max(0, Math.min(100, value)) / 100) * barW);
      return ui.view(
        ui.view('', { width: barW, height: ui.px(14) }, `statDot_${item.key}`)
          + ui.row(
            ui.text(item.label, Math.floor(barW * 0.58), {
              fontSize: ui.px(13),
              lineHeight: ui.px(18),
              fontWeight: '700',
              color: danger ? ink.accent : ink.text,
            })
              + ui.text(formatStatValue(value), barW - Math.floor(barW * 0.58), {
                fontSize: ui.px(13),
                lineHeight: ui.px(18),
                fontWeight: '800',
                textAlign: 'right',
                color: danger ? ink.accent : ink.text,
              }),
            barW,
          )
          + ui.view(
            ui.view('', {
              width: fillW,
              height: ui.px(8),
              backgroundColor: danger ? ink.accent : ink.text,
              borderRadius: ui.px(4),
            }),
            {
              width: barW,
              height: ui.px(10),
              marginTop: ui.px(4),
              backgroundColor: ink.paper,
              borderWidth: 1,
              borderColor: ink.text,
              borderRadius: ui.px(5),
              justifyContent: 'center',
              paddingLeft: 1,
            },
          ),
        {
          width: colW,
          height: hudHeight,
          marginLeft: idx === 0 ? 0 : statGap,
          padding: ui.px(5),
          backgroundColor: ink.surface,
          borderWidth: ui.px(1.5),
          borderColor: danger ? ink.accent : ink.line,
          borderRadius: ui.px(8),
          alignItems: 'center',
        },
        `statCol_${item.key}`,
      );
    }).join('');
    const hudRow = ui.row(statColumns, width, { height: hudHeight });

    // 2. Relic & Megaphone Build Bar (1 Megaphone + 3 Relic Slots, all >= 44 CSS px)
    const barGap = ui.px(8);
    const barHeight = ui.px(compact ? 48 : 54);
    const megaW = Math.floor(width * 0.34);
    const slotW = Math.floor((width - megaW - barGap * 3) / 3);
    const activeCard = snapshot.activeCard;
    const megaActive = activeCard?.megaphoneActive === true;
    const megaReady = run.megaphoneCharge > 0;
    const megaLabel = megaActive
      ? '📢 已举起'
      : `📢 喇叭 ${run.megaphoneCharge}/${snapshot.content.megaphone.maxCharge}`;

    const megaBtn = ui.button(
      'megaphoneBtn',
      megaLabel,
      megaW,
      () => this.controller.activateMegaphone(),
      {
        height: barHeight,
        fontSize: ui.px(13),
        fill: megaActive ? ink.accent : megaReady ? ink.sun : ink.disabled,
        color: megaActive ? ink.accentInk : megaReady ? ink.text : ink.muted,
        border: megaActive ? ink.text : ink.text,
        disabled: snapshot.busy || !activeCard?.canUseMegaphone,
      },
    );

    const relicMap = new Map(snapshot.content.relics.map((item) => [item.id, item]));
    const activeComboSet = new Set(run.activeCombos);
    const activeCombos = snapshot.content.combos.filter((combo) => activeComboSet.has(combo.id));
    const comboRelicIds = new Set<string>();
    for (const combo of activeCombos) {
      for (const id of combo.requireRelics) comboRelicIds.add(id);
      if (combo.requireAnyRelic) {
        for (const id of combo.requireAnyRelic) {
          if (run.relics.includes(id)) comboRelicIds.add(id);
        }
      }
    }

    const relicSlots = [0, 1, 2]
      .map((slotIdx) => {
        const relicId = run.relics[slotIdx];
        const relic = relicId ? relicMap.get(relicId) : undefined;
        const slotWidth = slotIdx === 2 ? width - megaW - barGap * 3 - slotW * 2 : slotW;
        const isHijacking = activeCard?.activeHijack?.relicId === relicId;
        const inCombo = relicId ? comboRelicIds.has(relicId) : false;
        if (!relic) {
          return ui.view(
            ui.text(slotIdx === 1 ? '6幕解锁' : '14幕解锁', slotWidth - ui.px(8), {
              fontSize: ui.px(11),
              lineHeight: ui.px(16),
              color: ink.muted,
              textAlign: 'center',
            }),
            {
              width: slotWidth,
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
        const imgSize = ui.px(compact ? 26 : 30);
        const labelW = Math.max(ui.px(32), slotWidth - imgSize - ui.px(14));
        const baseShort = RELIC_SHORT_NAME[relic.id] ?? relic.name.slice(0, 4);
        const chargeSuffix =
          relic.passiveHooks?.charges && hasOwn(run.relicCharges, relic.id)
            ? `·${run.relicCharges[relic.id]}`
            : '';
        const shortName = `${baseShort}${chargeSuffix}`;
        return ui.view(
          ui.control(
            `relicSlot_${slotIdx}`,
            `${relic.name} 详情`,
            ui.row(
              ui.image(this.platform.asset(relic.icon), imgSize, imgSize)
                + ui.text(shortName, labelW, {
                  fontSize: ui.px(12),
                  lineHeight: ui.px(16),
                  fontWeight: '700',
                  marginLeft: ui.px(4),
                  whiteSpace: 'nowrap',
                }),
              slotWidth - ui.px(8),
            ),
            {
              width: slotWidth,
              height: barHeight,
              paddingLeft: ui.px(4),
              paddingRight: ui.px(4),
              justifyContent: 'center',
              borderWidth: ui.px(isHijacking || inCombo ? 2 : 1.5),
              borderColor: isHijacking ? ink.accent : inCombo ? '#C88A14' : ink.text,
              backgroundColor: isHijacking ? ink.sunSoft : inCombo ? '#FFF7D6' : ink.surface,
              borderRadius: ui.px(8),
            },
            () => this.controller.openRelicDetail(relic.id),
          ),
          { marginLeft: barGap },
        );
      })
      .join('');

    const buildRow = ui.row(megaBtn + relicSlots, width, {
      height: barHeight,
      marginTop: ui.px(compact ? 6 : 10),
    });

    // 3. Optional Megaphone Confirm CTA (shown cleanly when player clicked 大喇叭)
    const megaphoneCtaH = megaActive && activeCard?.megaphoneChoice ? ui.px(54) : 0;
    const megaphoneCta =
      megaActive && activeCard?.megaphoneChoice
        ? ui.button(
            'useMegaphoneBtn',
            `📢 喊话破局：${activeCard.megaphoneChoice.label}`,
            width,
            () => this.controller.useMegaphoneChoice(),
            {
              primary: true,
              height: megaphoneCtaH,
              fontSize: ui.px(15),
              marginTop: ui.px(6),
              disabled: snapshot.busy,
            },
          )
        : '';

    // 4. Bottom Banner & Utility Footer
    const bannerH = ui.px(compact ? 36 : 42);
    const activeComboText = activeCombos.length > 0
      ? `✨ 羁绊生效：${activeCombos.map((c) => c.name).join(' · ')}`
      : null;
    const bannerText =
      (megaActive && activeCard?.megaphoneLine ? `📢 “${activeCard.megaphoneLine}”` : null)
      ?? (activeCard?.activeHijack ? `💡 ${activeCard.activeHijack.banner}` : null)
      ?? run.lastOutcomeToast
      ?? activeComboText
      ?? '左右滑卡做出抉择 · 别让任何指标跌到 0 或爆满 100';
    const bannerHighlight = Boolean(megaActive || activeCard?.activeHijack || activeCard?.isGolden);
    const bannerBox = ui.view(
      ui.text(bannerText, width - ui.px(16), {
        fontSize: ui.px(13),
        lineHeight: ui.px(18),
        fontWeight: bannerHighlight ? '700' : '500',
        color: bannerHighlight ? ink.accent : ink.text,
        textAlign: 'center',
      }),
      {
        width,
        height: bannerH,
        backgroundColor: bannerHighlight ? ink.sunSoft : ink.surface,
        borderWidth: 1,
        borderColor: bannerHighlight ? ink.accent : ink.line,
        borderRadius: ui.px(8),
        justifyContent: 'center',
        alignItems: 'center',
        paddingLeft: ui.px(8),
        paddingRight: ui.px(8),
      },
    );

    const utilH = ui.px(44);
    const utilGap = ui.px(8);
    const btnW = ui.px(66);
    const progressW = width - btnW * 3 - utilGap * 3;
    const progressSub = activeCombos.length > 0
      ? `第 ${Math.max(1, run.turn)}/${run.totalTurns} 幕 · ✨${activeCombos.length}羁绊`
      : `第 ${Math.max(1, run.turn)}/${run.totalTurns} 幕`;
    const progressRow = ui.row(
      ui.view(
        ui.text(`崇祯 ${run.year} 年 · ${REGION_LABEL[run.region]}`, progressW, {
          fontSize: ui.px(12),
          lineHeight: ui.px(16),
          fontWeight: '700',
        })
          + ui.text(progressSub, progressW, {
            fontSize: ui.px(12),
            lineHeight: ui.px(16),
            color: activeCombos.length > 0 ? ink.accent : ink.muted,
          }),
        { width: progressW },
      )
        + ui.view(
          ui.button('gameCodex', '图鉴', btnW, () => this.controller.openOverlay('codex'), {
            height: utilH,
            fontSize: ui.px(13),
          }),
          { marginLeft: utilGap },
        )
        + ui.view(
          ui.button('gameSound', '声音', btnW, () => this.controller.openOverlay('sound'), {
            height: utilH,
            fontSize: ui.px(13),
          }),
          { marginLeft: utilGap },
        )
        + ui.view(
          ui.button('gameRestart', '重开', btnW, () => this.controller.requestRestart(), {
            height: utilH,
            fontSize: ui.px(13),
          }),
          { marginLeft: utilGap },
        ),
      width,
      { height: utilH, marginTop: ui.px(6) },
    );

    // 5. Card Stage occupies remaining vertical height cleanly without scrolling on portrait;
    // ultra-short landscape viewports fall back to whole-page scrolling.
    const fixedH =
      topPad
      + hudHeight
      + ui.px(compact ? 6 : 10)
      + barHeight
      + (megaphoneCtaH ? megaphoneCtaH + ui.px(6) : 0)
      + ui.px(8)
      + bannerH
      + ui.px(6)
      + utilH
      + bottomPad;
    const spareH = height - fixedH;
    const stageH = Math.max(ui.px(230), spareH);
    const body =
      ui.gap(topPad)
      + hudRow
      + buildRow
      + ui.view('', { width, height: stageH, marginTop: ui.px(4), backgroundColor: ink.clear }, 'cardStage')
      + megaphoneCta
      + ui.gap(ui.px(4))
      + bannerBox
      + progressRow
      + ui.gap(bottomPad);

    if (spareH < ui.px(230)) {
      return ui.scroll(body, width, height, 'gameScroll', { marginLeft: gutter });
    }
    return ui.view(body, { width, height, marginLeft: gutter });
  }

  private relicOfferCard(
    ui: Ui,
    relic: RelicDef,
    inner: number,
    busy: boolean,
    readyCombos: readonly string[] = [],
  ): string {
    const pad = ui.px(10);
    const border = ui.px(2);
    const imgSize = ui.px(52);
    const gap = ui.px(10);
    const textW = inner - 2 * (pad + border) - imgSize - gap;
    const comboHint = readyCombos.length > 0
      ? ui.text(`✨ 选中即激活羁绊：${readyCombos.join('、')}`, textW, {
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
        ui.image(this.platform.asset(relic.icon), imgSize, imgSize)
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
                marginTop: ui.px(4),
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
      () => this.controller.pickDraftRelic(relic.id),
      { disabled: busy },
    );
  }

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
    const header = this.modalHeader(ui, '随身奇物详情', width, false, false);
    const run = snapshot.run;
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
            marginTop: ui.px(10),
          },
        )
      : '';
    const body =
      ui.image(this.platform.asset(relic.icon), ui.px(72), ui.px(72), { marginBottom: ui.px(12) })
      + ui.text(`${relic.name} · ${relic.rarity}`, width, {
        fontSize: ui.px(18),
        lineHeight: ui.px(26),
        fontWeight: '800',
        marginBottom: ui.px(8),
      })
      + ui.text(relic.summary, width, {
        fontSize: ui.px(15),
        lineHeight: ui.px(23),
        color: ink.text,
      })
      + chargeLine
      + comboLines;
    return this.modal(
      ui,
      'relicDetail',
      header,
      body,
      ui.button('closeRelicDetail', '收起详情', width, () => this.controller.closeOverlay()),
      ui.px(48),
      height,
      safeTop,
      safeBottom,
      true,
    );
  }

  private codexBody(ui: Ui, snapshot: SwipeAppSnapshot, width: number): string {
    const gap = ui.px(8);
    const tabW = Math.floor((width - gap * 2) / 3);
    const tabH = ui.px(44);
    const tabs: ReadonlyArray<{ id: CodexTab; label: string }> = [
      { id: 'deaths', label: '作死图鉴' },
      { id: 'relics', label: '奇物工坊' },
      { id: 'combos', label: '羁绊称号' },
    ];
    const tabRow = ui.row(
      tabs
        .map((tab, idx) => {
          const active = this.codexTab === tab.id;
          const w = idx === 2 ? width - tabW * 2 - gap * 2 : tabW;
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
      { height: tabH, marginBottom: ui.px(12) },
    );

    const summary = ui.text(
      `累计完成 ${snapshot.codex.runsCompleted} 局 · 通关 ${snapshot.codex.victories} 次 · 最高存活 ${snapshot.codex.bestTurns} 幕 · 可用声望 ${snapshot.codex.reputation}`,
      width,
      { fontSize: ui.px(14), lineHeight: ui.px(22), color: ink.muted, marginBottom: ui.px(12) },
    );

    if (this.codexTab === 'relics') {
      return tabRow + summary + this.codexRelicsBody(ui, snapshot, width);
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
        `作死图鉴：${unlockedRealCount} / ${realDeaths.length}`
          + (victoryEntry ? ` · 通关结局：${unlocked.has(victoryEntry.id) ? '已达成' : '未达成'}` : ''),
        width,
        {
          fontSize: ui.px(16),
          fontWeight: '800',
          marginBottom: ui.px(12),
        },
      );

    for (const death of snapshot.content.deaths) {
      const seen = unlocked.has(death.id);
      const hint = death.triggerEdge ? EDGE_HINT[death.triggerEdge] : '特定事件触发';
      body += ui.view(
        ui.text(seen ? death.name : `？？？ · ${hint}`, width, {
          fontSize: ui.px(16),
          lineHeight: ui.px(24),
          fontWeight: '700',
          color: seen ? ink.text : ink.muted,
        })
          + (seen
            ? ui.text(death.epitaph, width, {
                fontSize: ui.px(14),
                lineHeight: ui.px(21),
                marginTop: ui.px(4),
              })
            : ''),
        {
          width,
          paddingBottom: ui.px(12),
          marginBottom: ui.px(12),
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
    let body = ui.text(`现代与本土奇物库：${unlockedCount} / ${snapshot.content.relics.length}`, width, {
      fontSize: ui.px(16),
      fontWeight: '800',
      marginBottom: ui.px(12),
    });

    const imgSize = ui.px(48);
    const pad = ui.px(10);
    const gap = ui.px(10);
    const innerW = width - pad * 2 - ui.px(4);
    const textW = innerW - imgSize - gap;

    for (const relic of snapshot.content.relics) {
      const isUnlocked = relic.unlockCost === 0 || unlockedSet.has(relic.id);
      const canAfford = snapshot.codex.reputation >= relic.unlockCost;
      const actionArea = isUnlocked
        ? ui.text('已解锁 · 可在开局与补给池中抽到', innerW, {
            fontSize: ui.px(13),
            lineHeight: ui.px(20),
            color: ink.muted,
            fontWeight: '700',
            marginTop: ui.px(8),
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
          ui.image(this.platform.asset(relic.icon), imgSize, imgSize)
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

  private codexCombosBody(ui: Ui, snapshot: SwipeAppSnapshot, width: number): string {
    const relicMap = new Map(snapshot.content.relics.map((r) => [r.id, RELIC_SHORT_NAME[r.id] ?? r.name]));
    const unlockedCombos = new Set(snapshot.codex.unlockedCombos);
    const unlockedTitles = new Set(snapshot.codex.unlockedTitles);

    let body = ui.text(`双词条羁绊：${unlockedCombos.size} / ${snapshot.content.combos.length}`, width, {
      fontSize: ui.px(16),
      fontWeight: '800',
      marginBottom: ui.px(10),
    });

    for (const combo of snapshot.content.combos) {
      const seen = unlockedCombos.has(combo.id);
      const reqParts: string[] = combo.requireRelics.map((id) => relicMap.get(id) ?? id);
      if (combo.requireAnyRelic && combo.requireAnyRelic.length > 0) {
        reqParts.push(combo.requireAnyRelic.map((id) => relicMap.get(id) ?? id).join(' / '));
      }
      if (combo.minMegaphoneUses) {
        reqParts.push(`大喇叭喊话≥${combo.minMegaphoneUses}次`);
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

  private endingBody(ui: Ui, snapshot: SwipeAppSnapshot, width: number): string {
    const ended = snapshot.run?.ended;
    if (!ended) return '';
    const relicMap = new Map(snapshot.content.relics.map((item) => [item.id, item.name]));
    const comboMap = new Map(snapshot.content.combos.map((item) => [item.id, item.name]));
    const relicText = ended.relicIds.length
      ? ended.relicIds.map((id) => relicMap.get(id) ?? id).join(' + ')
      : '仅靠大喇叭';
    const comboRow = ended.activeCombos.length > 0
      ? this.summaryRow(
          ui,
          '激活羁绊',
          ended.activeCombos.map((id) => comboMap.get(id) ?? id).join(' · '),
          width,
        )
      : '';
    const newTitleSet = new Set(ended.newTitleIds);
    const titleRow = ended.earnedTitles.length > 0
      ? this.summaryRow(
          ui,
          '本局称号',
          ended.earnedTitles
            .map((t) => `${newTitleSet.has(t.id) ? '【新】' : ''}《${t.name}》`)
            .join(' '),
          width,
        )
      : '';

    const run = snapshot.run;
    const doubleRepBtn =
      snapshot.rewardReady
      && ended.reputationEarned > 0
      && run
      && !run.doubleReputationClaimed
      && !snapshot.readOnlyReason
        ? ui.button(
            'endingDoubleRepBtn',
            `看视频 · 双倍领取声望（再得 +${ended.reputationEarned}）`,
            width,
            () => {
              void this.controller.watchDoubleReputationReward();
            },
            {
              primary: true,
              height: ui.px(48),
              fontSize: ui.px(14),
              marginTop: ui.px(12),
              disabled: snapshot.busy,
            },
          )
        : run?.doubleReputationClaimed
          ? ui.text(`✨ 已领取本局双倍声望加成（额外 +${ended.reputationEarned}）`, width, {
              fontSize: ui.px(13),
              lineHeight: ui.px(20),
              fontWeight: '700',
              color: ink.accent,
              textAlign: 'center',
              marginTop: ui.px(10),
            })
          : '';

    return (
      ui.text(ended.deathName + (ended.isNewDeath ? ' · 新解锁图鉴！' : ''), width, {
        fontSize: ui.px(20),
        lineHeight: ui.px(28),
        fontWeight: '800',
        color: ended.victory ? ink.text : ink.accent,
        marginBottom: ui.px(8),
      })
      + ui.view(
        ui.text(ended.epitaph, width - ui.px(20), {
          fontSize: ui.px(16),
          lineHeight: ui.px(24),
        }),
        {
          width,
          padding: ui.px(10),
          backgroundColor: ink.sunSoft,
          borderWidth: 1.5,
          borderColor: ink.text,
          borderRadius: ui.px(8),
          marginBottom: ui.px(14),
        },
      )
      + this.summaryRow(ui, '开局身份', ended.identityTitle, width)
      + this.summaryRow(ui, '存活进度', `第 ${ended.turnsSurvived} 幕（${ended.finalYear} 年）`, width)
      + this.summaryRow(ui, '携带奇物', `大喇叭 + ${relicText}`, width)
      + comboRow
      + titleRow
      + this.summaryRow(ui, '获得声望', `+${ended.reputationEarned}`, width)
      + this.summaryRow(
        ui,
        '终局四维',
        `体 ${ended.finalStats.physique} / 粮 ${ended.finalStats.silver} / 脉 ${ended.finalStats.network} / 威 ${ended.finalStats.authority}`,
        width,
      )
      + doubleRepBtn
    );
  }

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
          { marginBottom: ui.px(18) },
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
    const labelW = Math.floor(width * 0.34);
    return ui.row(
      ui.text(label, labelW, { color: ink.muted, fontSize: ui.px(14) })
        + ui.text(value, width - labelW, { textAlign: 'right', fontWeight: '700', fontSize: ui.px(14) }),
      width,
      { paddingTop: ui.px(10), paddingBottom: ui.px(10), borderBottomWidth: 1, borderColor: ink.line },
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
    return 750 - 2 * (ui.px(12) + ui.px(16) + ui.px(2));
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
    const height = ui.px(48);
    return {
      height,
      xml: ui.row(
        ui.text(title, textWidth, {
          fontFamily: fonts.title,
          fontSize: ui.px(22),
          lineHeight: ui.px(30),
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
  ): UiScene {
    const margin = ui.px(12);
    const padding = ui.px(16);
    const border = ui.px(2);
    const gap = ui.px(12);
    const width = this.modalContentWidth(ui);
    const panelHeight = Math.min(ui.px(740), height - safeTop - safeBottom - 2 * margin);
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
