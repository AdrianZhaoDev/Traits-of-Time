import { sha256Json } from '../game/core/persistence/JsonDigest';
import { canEmergencyRecharge, canRerollDraft, canTakeAllDraftRelics, cardKey, draftKey, endingKey, getDangerStats, isRunSeed, reviveKey, SwipeEngine, unlockedIdentity } from './engine';
import type {
  CardSide, ChoiceAction, CodexReadResult, FeedbackView, InteractionKey, MegaphoneMode, ReignsBulletinModel,
  ReignsChallengeInvite, ReignsContentBundle, ReignsRewardResult, ReignsShareMenuContext, ReignsSharePayload,
  ReignsShareResult, ReignsSocialPort, RelicAction, RewardOffer, RewardRequest, RunReadResult, SaveReadStatus,
  ShownSurface, SwipeAppSnapshot, SwipeControllerPort, SwipeEndingSummary, SwipeOverlay, SwipeRunSnapshot, SwipeStorePort, SwipeUiEvent, TalentId,
} from './types';

type Listener = (snapshot: SwipeAppSnapshot, event: SwipeUiEvent | null) => void;
type RunRequest = { seed?: number; preferredIdentityId?: string | null } | { invite: ReignsChallengeInvite };
type Layer = { overlay: 'codex' | 'sound' | 'megaphone' } | { overlay: 'restart'; request: RunRequest }
  | { overlay: 'relicDetail'; relicId: string };
type PaidReward = { request: RewardRequest; previous: SwipeRunSnapshot; next: SwipeRunSnapshot; amount: number; events: SwipeUiEvent[] };

const SAVE_NOTICE: Record<SaveReadStatus, string> = {
  empty: '', ready: '', damaged: '本机存档已损坏，原档没有被覆盖。',
  incompatible: '旧局不兼容。图鉴与声望保留；确认后才替换本机当前局。',
  unavailable: '暂时无法读取本机存档，请检查存储权限后重试。',
};
const NO_INVENTORY = '暂时没有可看的视频，不影响正常游玩。';
const SHARE_NOTICE: Record<ReignsShareResult, string> = {
  opened: '已调起号外分享。', copied: '已复制同身份挑战链接。', cancelled: '已取消分享。', unavailable: '当前无法导出或分享号外。',
};
let runSequence = 0;

function sameInvite(a: ReignsChallengeInvite | null, b: ReignsChallengeInvite): boolean {
  return a !== null && a.version === b.version && a.contentVersion === b.contentVersion && a.seed === b.seed && a.identityId === b.identityId;
}

function requestId(request: RewardRequest): string {
  return `${request.key}:${request.placement}${request.placement === 'draft_offer' ? `:${request.option}` : ''}`;
}

function rewardFields(request: RewardRequest): Record<string, string> {
  return { placement: request.placement, ...(request.placement === 'draft_offer' && { option: request.option }) };
}

function nodeFor(run: SwipeRunSnapshot): FeedbackView['next'] {
  return run.ended ? 'ending' : run.pendingRevive ? 'revive' : run.draft ? 'draft' : 'card';
}

function physicalEnding(ending: SwipeEndingSummary): SwipeEndingSummary {
  return ending.isNewDeath || ending.newTitleIds.length > 0 ? { ...ending, isNewDeath: false, newTitleIds: [] } : ending;
}

function sameRun(saved: SwipeRunSnapshot | null, expected: SwipeRunSnapshot): boolean {
  if (!saved || saved.runId !== expected.runId) return false;
  const ending = expected.ended && physicalEnding(expected.ended);
  return sha256Json(saved) === sha256Json(ending === expected.ended ? expected : { ...expected, ended: ending });
}

export class SwipeController implements SwipeControllerPort {
  private state: SwipeAppSnapshot;
  private readonly listeners = new Set<Listener>();
  private readonly layers: Layer[] = [];
  private readonly socialUnsubscribes: Array<() => void> = [];
  private readonly shown = new Set<string>();
  private homeReported = false;
  private disposed = false;
  private notifying = false;
  private asyncEpoch = 0;
  private storageBlocked = false;
  private legacyViewing = false;
  private account: CodexReadResult;
  private pendingReward: PaidReward | null = null;
  private shareContextKey: string | null = null;

  constructor(content: ReignsContentBundle, private readonly store: SwipeStorePort, readOnlyReason: string | null = null,
    private readonly social?: ReignsSocialPort) {
    const saved = store.readRun();
    const incoming = social?.getPendingChallenge() ?? null;
    const valid = incoming && this.validInvite(incoming, content);
    if (incoming && !valid) social?.clearPendingChallenge(incoming);
    const restored = this.readAccount(saved, readOnlyReason === null);
    this.account = restored.account;
    this.state = {
      screen: 'home', overlay: null, saveStatus: saved.status, readOnlyReason,
      notice: readOnlyReason ?? this.account.warning ?? (incoming && !valid ? '这条挑战已过期或身份不可用，未更改本机存档。' : SAVE_NOTICE[saved.status]),
      busy: false, canShare: Boolean(social?.canShare), rewardReady: Boolean(social?.rewardReady),
      rewardConfigured: Boolean(social?.rewardConfigured), pendingChallenge: valid ? incoming : null,
      run: restored.run, legacyEnding: saved.legacyEnding, identity: null, activeCard: null, feedback: null, endingReport: null,
      nextPreviewCard: null, dangerStats: [], recentOutcomes: restored.run?.recentOutcomes ?? [],
      draft: null, talents: this.talents(content, readOnlyReason), rewardOffers: [], selectedRelicDetailId: null, codex: this.account.codex, content,
    };
    if (social) {
      this.updateShare();
      this.socialUnsubscribes.push(social.onChallenge(invite => {
        const canNotify = !this.state.busy && !this.storageBlocked && !this.pendingReward && this.state.overlay !== 'restart';
        if (!this.validInvite(invite, content)) {
          social.clearPendingChallenge(invite);
          if (canNotify) this.notify('这条挑战已过期或身份不可用，未更改本机存档。');
          return;
        }
        this.publish({ pendingChallenge: invite, ...(canNotify && { notice: '收到同身份挑战，当前存档不会自动覆盖。' }) });
      }), social.onRewardAvailability(rewardReady => this.publish({ rewardReady })));
    }
  }

  get snapshot(): SwipeAppSnapshot { return this.state; }
  get preferredIdentityId(): string | null { return this.state.codex.preferredIdentityId ?? null; }

  subscribe(listener: Listener): () => void {
    if (this.disposed) return () => {};
    this.listeners.add(listener);
    listener(this.state, null);
    return () => { this.listeners.delete(listener); };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.asyncEpoch++;
    for (const unsubscribe of this.socialUnsubscribes) unsubscribe();
    this.listeners.clear();
    this.pendingReward = null;
    this.social?.setCurrentShare({ kind: 'home' });
    if (this.state.busy) this.state = { ...this.state, busy: false };
  }

  startNewRun(seed?: number, identityId?: string | null): void {
    if (!this.canStart()) return;
    if (seed !== undefined && !isRunSeed(seed)) { this.notify('种子必须为 0 到 4294967295 的整数。'); return; }
    if (identityId != null && !unlockedIdentity(identityId, this.state.codex.unlockedTalentIds, this.state.content)) {
      this.notify('该身份尚未解锁或已不可用。');
      return;
    }
    this.requestRun({ seed, preferredIdentityId: identityId });
  }

  setPreferredIdentityId(identityId: string | null): void {
    if (this.actionBlocked() || this.pendingReward || this.state.feedback || this.state.overlay === 'restart') return;
    if (this.state.readOnlyReason !== null) { this.notify(this.state.readOnlyReason); return; }
    if (this.rememberIdentity(identityId)) this.publish({ codex: this.account.codex, notice: '' });
  }

  startChallengeRun(invite: ReignsChallengeInvite): void {
    if (!this.canStart()) return;
    if (!this.validInvite(invite, this.state.content)) { this.notify('这条挑战已过期或身份不可用，未更改本机存档。'); return; }
    this.requestRun({ invite: { ...invite } });
  }

  dismissChallenge(): void {
    if (this.actionBlocked() || !this.state.pendingChallenge) return;
    this.social?.clearPendingChallenge(this.state.pendingChallenge);
    this.publish({ pendingChallenge: null });
  }

  continueRun(): void {
    if (this.actionBlocked() || this.pendingReward) return;
    const { run, saveStatus, readOnlyReason } = this.state;
    if (!run || saveStatus !== 'ready') { this.notify(SAVE_NOTICE[saveStatus] || '本机没有可继续的存档。'); return; }
    if (readOnlyReason && !run.ended) { this.notify(readOnlyReason); return; }
    this.resetLayers();
    this.publish({ screen: 'game', notice: readOnlyReason ?? this.account.warning ?? '' });
  }

  openLegacyEnding(): void {
    if (this.actionBlocked() || !this.state.legacyEnding || this.state.feedback) return;
    this.resetLayers();
    this.legacyViewing = true;
    this.publish({ screen: 'game', notice: this.account.warning ?? '旧结局仅供回看，不能发起路线 A 同案挑战或领取双倍声望。' });
  }

  openMegaphone(key: InteractionKey): void {
    const run = this.runForOverlay(null);
    if (!run?.currentCardId || cardKey(run) !== key) return;
    this.layers.push({ overlay: 'megaphone' });
    this.publish({ notice: '' });
  }

  swipeCard(key: InteractionKey, side: CardSide): void { this.choose(null, key, { side }); }

  useMegaphoneChoice(key: InteractionKey, mode: MegaphoneMode): void { this.choose('megaphone', key, { side: 'megaphone', mode }); }

  useRelic(key: InteractionKey, action: RelicAction): void {
    const fromDetail = this.state.overlay === 'relicDetail' && this.layers.length === 1 && this.state.selectedRelicDetailId === action.relicId;
    const run = this.runForOverlay(fromDetail ? 'relicDetail' : null);
    if (!run) return;
    this.commit(SwipeEngine.useRelic(run, key, action, this.state.content), [{ kind: 'relic_used', action }, { kind: 'relic_skill', action }]);
  }

  ackFeedback(key: InteractionKey): void {
    const { feedback, run } = this.state;
    if (this.actionBlocked() || !run || feedback?.outcome.key !== key) return;
    const next = this.nodeEvent(run);
    this.publish({ feedback: null }, next ? [next] : []);
  }

  /** 异步动效传入已结算牌的键，避免旧回调关闭后一幕反馈。 */
  dismissInlineFeedback(key?: InteractionKey): void {
    const { feedback } = this.state;
    if (feedback?.presentation === 'inline') this.ackFeedback(key ?? feedback.outcome.key);
  }

  pickDraftRelic(key: InteractionKey, relicId: string): void {
    const run = this.runForOverlay('relicDraft');
    if (!run || key !== draftKey(run)) return;
    this.commit(SwipeEngine.pickDraftRelic(run, relicId, this.state.content), [{ kind: 'relic_picked', relicId }]);
  }

  rerollDraftForFree(key: InteractionKey): void {
    const run = this.runForOverlay('relicDraft');
    if (!run || key !== draftKey(run)) return;
    this.commit(SwipeEngine.rerollDraftOffers(run, this.state.content, 'free'), [{ kind: 'draft_rerolled', source: 'free' }]);
  }

  declineRevive(key: InteractionKey): void {
    const run = this.runForOverlay('revivePrompt');
    if (!run || key !== reviveKey(run)) return;
    this.commit(SwipeEngine.finalizePendingDeath(run, this.state.content));
  }

  reportSurfaceShown(surface: ShownSurface): void {
    const { screen, overlay, busy, run, activeCard, rewardOffers } = this.state;
    if (!this.social || this.disposed || busy || this.storageBlocked) return;
    const elapsed_s = this.elapsed();
    if (surface.kind === 'home') {
      if (screen !== 'home' || overlay !== null || this.homeReported) return;
      this.homeReported = true;
      this.report('reigns_home_ready', { elapsed_s });
    } else if (surface.kind === 'first_card') {
      if (overlay !== null || run?.turn !== 1 || activeCard?.key !== surface.key || this.shown.has(surface.key)) return;
      this.shown.add(surface.key);
      this.report('reigns_first_card_ready', { elapsed_s, identity: run.identityId });
    } else {
      const id = requestId(surface.request);
      const offer = rewardOffers.find(entry => requestId(entry.request) === id);
      if (!offer || offer.status === 'claimed') return;
      if (offer.status === 'no_inventory') this.social.ensureRewardPreloaded?.();
      if (this.shown.has(id)) return;
      this.shown.add(id);
      this.report('reigns_reward_offer', { ...rewardFields(offer.request), status: offer.status });
    }
  }

  async watchReward(request: RewardRequest): Promise<void> {
    const overlay = this.state.overlay;
    const run = this.runForOverlay(overlay);
    const social = this.social;
    const id = requestId(request);
    if (!run || !social?.rewardReady || !this.state.rewardOffers.some(offer => offer.status === 'ready' && requestId(offer.request) === id)) return;
    if (!sameRun(this.store.readRun().run, run)) { this.blockStorage(); return; }
    if (request.placement === 'double_reputation') {
      this.account = this.store.readCodex(run.runId);
      if (!this.account.endingRecorded || this.account.bonusClaimed || this.account.warning) {
        this.publish({ notice: this.account.warning ?? '', codex: this.account.codex });
        return;
      }
    }
    const target = { ...request };
    const fields = rewardFields(target);
    const epoch = ++this.asyncEpoch;
    this.publish({ busy: true, notice: '' });
    if (!this.currentAsync(epoch, run, overlay)) return;
    this.report('reigns_reward_start', { ...fields, status: 'ready' });
    let status: ReignsRewardResult;
    try { status = await social.watchReward(target.placement); } catch { status = 'unavailable'; }
    if (!this.currentAsync(epoch, run, overlay)) return;
    if (status !== 'completed') {
      this.report('reigns_reward_result', { ...fields, status });
      const notice = status === 'cancelled' ? '视频未看完，本次奖励未发放。'
        : status === 'error' ? '未能确认视频播完，本次奖励未发放。' : NO_INVENTORY;
      this.publish({ busy: false, notice });
      return;
    }
    // 回调只接受启动时的对象和目标键；库存变化不作已看完凭证。
    if (!this.offersFor(this.state).some(offer => offer.status !== 'claimed' && requestId(offer.request) === id)) {
      this.report('reigns_reward_result', { ...fields, status: 'unavailable' });
      this.publish({ busy: false });
      return;
    }
    const paid = this.prepareReward(run, target);
    if (!paid) { this.publish({ busy: false }); return; }
    this.pendingReward = paid;
    this.settlePaidReward(paid, false);
  }

  async shareEndingReport(): Promise<void> {
    const { run, overlay, endingReport } = this.state;
    const social = this.social;
    if (this.actionBlocked() || overlay !== 'ending' || !run?.ended || !endingReport || !social?.canShare) return;
    const epoch = ++this.asyncEpoch;
    this.publish({ busy: true, notice: '' });
    if (!this.currentAsync(epoch, run, overlay)) return;
    let status: ReignsShareResult;
    try { status = await social.shareReport(this.sharePayload(run, endingReport)); } catch { status = 'unavailable'; }
    if (!this.currentAsync(epoch, run, overlay)) return;
    this.report('reigns_share_result', { status, victory: Number(run.ended.victory), turns: run.ended.turnsSurvived });
    this.publish({ busy: false, notice: SHARE_NOTICE[status] });
  }

  buyTalent(id: TalentId): void {
    if (this.actionBlocked() || this.state.overlay !== 'codex') return;
    const talent = this.state.content.manifest.talents.find(entry => entry.id === id);
    if (!talent || this.state.talents.find(entry => entry.id === id)?.status !== 'ready') return;
    const { purchased, warning, codex } = this.store.buyTalent(id);
    this.account = { ...this.account, codex, warning };
    this.publish({ codex, notice: warning ?? (purchased ? `已购「${talent.name}」，下局生效。` : '当前未能购买这项改装。') },
      purchased ? [{ kind: 'talent_purchased', talentId: id, cost: talent.cost }] : []);
  }

  unlockRelic(relicId: string): void {
    if (this.actionBlocked() || this.state.readOnlyReason !== null || !['codex', 'relicDetail'].some(layer => layer === this.state.overlay)) return;
    const { codex, content } = this.state;
    const relic = content.relics.find(entry => entry.id === relicId);
    if (!relic || codex.unlockedRelics.includes(relicId)) return;
    if (codex.reputation < relic.unlockCost) { this.notify(`声望不足，解锁需要 ${relic.unlockCost} 点。`); return; }
    const result = this.store.unlockRelic(relicId, relic.unlockCost);
    this.account = { ...this.account, codex: result.codex, warning: result.warning };
    this.publish({ codex: result.codex, notice: result.warning ?? (result.unlocked ? `已解锁「${relic.name}」，下局加入补给。` : '当前未能解锁这件奇物。') },
      result.unlocked ? [{ kind: 'relic_unlocked', relicId, cost: relic.unlockCost }] : []);
  }

  openRelicDetail(relicId: string): void {
    const { overlay, feedback, content, selectedRelicDetailId } = this.state;
    if (this.actionBlocked() || feedback || overlay === 'megaphone' || overlay === 'restart' || overlay === 'revivePrompt'
      || !content.relics.some(relic => relic.id === relicId) || selectedRelicDetailId === relicId) return;
    if (overlay === 'relicDetail') this.layers.pop();
    this.layers.push({ overlay: 'relicDetail', relicId });
    this.publish({});
  }

  openOverlay(overlay: Exclude<SwipeOverlay, 'relicDetail'>): void {
    const current = this.state.overlay;
    if (this.actionBlocked() || this.state.feedback || current === overlay) return;
    if (overlay === 'restart') { this.requestRestart(); return; }
    if ((overlay === 'codex' || overlay === 'sound') && (current === null || current === 'ending')) {
      this.layers.push({ overlay });
      this.publish({});
    }
  }

  closeOverlay(): void {
    if (this.actionBlocked() || this.state.feedback) return;
    const layer = this.layers.pop();
    if (layer) this.publish({ notice: layer.overlay === 'restart' ? SAVE_NOTICE[this.state.saveStatus] : this.state.notice });
    else if (this.state.overlay === 'ending') this.goHome();
  }

  requestRestart(): void { if (this.canStart()) this.requestRun({}); }

  confirmRestart(): void {
    const layer = this.layers[this.layers.length - 1];
    if (layer?.overlay === 'restart' && this.canStart()) this.beginRun(layer.request, true);
  }

  retryStorage(): void {
    if (this.disposed || this.notifying || this.state.busy || this.state.feedback) return;
    if (this.pendingReward) { this.settlePaidReward(this.pendingReward, true); return; }
    const saved = this.store.readRun();
    if (saved.status === 'unavailable' && this.state.readOnlyReason === null) { this.blockStorage(SAVE_NOTICE.unavailable); return; }
    this.storageBlocked = false;
    this.resetLayers();
    const restored = this.readAccount(saved, this.state.readOnlyReason === null);
    this.account = restored.account;
    const screen = this.state.screen === 'game' && restored.run && (!this.state.readOnlyReason || restored.run.ended) ? 'game' : 'home';
    this.publish({ screen, saveStatus: saved.status, run: restored.run, legacyEnding: saved.legacyEnding, codex: this.account.codex,
      notice: this.state.readOnlyReason ?? this.account.warning ?? SAVE_NOTICE[saved.status] });
  }

  goHome(): void {
    if (this.disposed || this.notifying || this.state.busy || this.state.feedback) return;
    const saveStatus = this.pendingReward ? 'unavailable' : this.storageBlocked ? this.store.status : this.state.saveStatus;
    this.storageBlocked = false;
    this.resetLayers();
    const notice = this.pendingReward ? this.state.notice : this.state.readOnlyReason ?? this.account.warning ?? SAVE_NOTICE[saveStatus];
    this.publish({ screen: 'home', saveStatus, notice });
  }

  notify(message: string): void { if (!this.notifying) this.publish({ notice: message }); }

  private actionBlocked(): boolean { return this.disposed || this.notifying || this.state.busy || this.storageBlocked; }

  private canStart(): boolean {
    if (this.actionBlocked() || this.state.feedback || this.pendingReward) return false;
    if (this.state.readOnlyReason !== null) { this.notify(this.state.readOnlyReason); return false; }
    if (this.state.saveStatus === 'unavailable') { this.blockStorage(SAVE_NOTICE.unavailable); return false; }
    return true;
  }

  private validInvite(invite: ReignsChallengeInvite, content: ReignsContentBundle): boolean {
    return invite.version === 3 && invite.contentVersion === content.manifest.content_version && isRunSeed(invite.seed)
      && content.identities.some(identity => identity.id === invite.identityId);
  }

  private requestRun(request: RunRequest): void {
    if (this.state.saveStatus === 'empty') { this.beginRun(request, false); return; }
    if (this.layers[this.layers.length - 1]?.overlay === 'restart') this.layers.pop();
    this.layers.push({ overlay: 'restart', request });
    this.publish({ notice: this.state.saveStatus === 'incompatible' ? SAVE_NOTICE.incompatible : '确认后才替换本机当前局。' });
  }

  private rememberIdentity(identityId: string | null): boolean {
    const { codex, warning } = this.store.setPreferredIdentityId(identityId);
    if (warning) { this.notify(warning); return false; }
    this.account = { ...this.account, codex };
    return true;
  }

  private beginRun(request: RunRequest, overwrite: boolean): void {
    const { content, legacyEnding, run } = this.state;
    const prior = legacyEnding ?? (run?.ended ? { runId: run.runId, summary: physicalEnding(run.ended) } : null);
    const restored = this.readAccount({ status: this.state.saveStatus, legacyEnding, run }, true);
    this.account = restored.account;
    if (prior && !this.account.endingRecorded) { this.blockStorage(this.account.warning ?? '原结局还未记入图鉴，暂不能覆盖。'); return; }
    const challenge = 'invite' in request ? request.invite : null;
    const seed = 'invite' in request ? request.invite.seed : request.seed ?? (Math.random() * 0x100000000) >>> 0;
    const preference = 'invite' in request ? undefined : request.preferredIdentityId;
    if (preference !== undefined && !this.rememberIdentity(preference)) return;
    const { unlockedRelics, unlockedTalentIds, preferredIdentityId } = this.account.codex;
    const identityId = challenge?.identityId ?? preferredIdentityId ?? SwipeEngine.rollIdentity(seed, content, unlockedTalentIds).id;
    const next = SwipeEngine.createInitialRun({ seed, runId: `a-${Date.now().toString(36)}-${(++runSequence).toString(36)}`,
      identityId, rules: { unlockedRelicIds: unlockedRelics.filter(id => content.relics.some(relic => relic.id === id)), talentIds: unlockedTalentIds },
      challengeSource: challenge }, content);
    if (!this.store.writeRun(next, overwrite)) { this.blockStorage(); return; }
    this.shown.clear();
    if (challenge) this.social?.clearPendingChallenge(challenge);
    this.report('reigns_run_start', { mode: challenge ? 'challenge' : 'normal', seed, identity: identityId });
    this.acceptRun(next, [], undefined, { legacyEnding: null, pendingChallenge: challenge && sameInvite(this.state.pendingChallenge, challenge) ? null : this.state.pendingChallenge });
  }

  private choose(overlay: 'megaphone' | null, key: InteractionKey, action: ChoiceAction): void {
    const run = this.runForOverlay(overlay);
    const card = this.state.activeCard;
    if (!run || card?.key !== key) return;
    const next = SwipeEngine.applyChoice(run, key, action, this.state.content, this.social?.rewardReady === true);
    const outcome = next.lastOutcome;
    if (next === run || !outcome) return;
    const node = nodeFor(next);
    const wasBoss = Boolean(card.card.isBoss);
    const hijackRelicId = card.activeHijack?.side === action.side ? card.activeHijack.relicId : null;
    const events: SwipeUiEvent[] = [{ kind: 'choice_committed', outcome }];
    if (action.side === 'megaphone') events.push({ kind: 'megaphone', mode: action.mode, line: card.megaphone[action.mode].line });
    if (hijackRelicId) events.push({ kind: 'hijack_triggered', relicId: hijackRelicId });
    this.commit(next, events, { outcome, next: node, wasBoss, wasGolden: card.isGolden, hijackRelicId,
      presentation: node !== 'card' || wasBoss || next.activeCombos.length > run.activeCombos.length ? 'modal' : 'inline' });
  }

  private runForOverlay(overlay: SwipeOverlay | null): SwipeRunSnapshot | null {
    const state = this.state;
    return !this.actionBlocked() && state.readOnlyReason === null && !state.feedback && state.screen === 'game' && state.overlay === overlay
      && state.saveStatus === 'ready' ? state.run : null;
  }

  private currentAsync(epoch: number, run: SwipeRunSnapshot, overlay: SwipeOverlay | null): boolean {
    return !this.disposed && this.asyncEpoch === epoch && this.state.busy && this.state.run === run && this.state.overlay === overlay;
  }

  private offersFor(state: SwipeAppSnapshot): RewardOffer[] {
    const { run, feedback, screen, overlay, rewardReady, readOnlyReason, saveStatus, content } = state;
    if (feedback || !run || screen !== 'game' || readOnlyReason !== null || saveStatus !== 'ready' || this.storageBlocked) return [];
    const proposals: RewardOffer[] = [];
    const offer = (request: RewardRequest, claimed = false) => proposals.push({ request,
      status: claimed ? 'claimed' : rewardReady ? 'ready' : 'no_inventory', reason: claimed ? '这份回报已领取。' : rewardReady ? null : NO_INVENTORY });
    if (overlay === 'ending' && run.ended && run.ended.reputationEarned > 0 && this.account.endingRecorded && this.account.warning === null) {
      offer({ placement: 'double_reputation', key: endingKey(run) }, this.account.bonusClaimed);
    } else if (!run.challengeSource) {
      if (overlay === 'revivePrompt' && run.pendingRevive && !run.revivedOnce) offer({ placement: 'revive', key: reviveKey(run) });
      if (overlay === 'megaphone' && (canEmergencyRecharge(run) || run.emergencyRechargeUsed)) {
        offer({ placement: 'megaphone_recharge', key: cardKey(run) }, run.emergencyRechargeUsed);
      }
      if (overlay === 'relicDraft' && run.draft?.picksMade === 0) {
        const key = draftKey(run);
        if (canRerollDraft(run, 'reward') || run.draft.rewardUsed) offer({ placement: 'draft_offer', key, option: 'reroll' }, run.draft.rewardUsed);
        if (canTakeAllDraftRelics(run, content)) offer({ placement: 'draft_offer', key, option: 'take_all' });
      }
    }
    return proposals;
  }

  private prepareReward(previous: SwipeRunSnapshot, request: RewardRequest): PaidReward | null {
    const { content } = this.state;
    let next = previous;
    let amount = 1;
    let events: SwipeUiEvent[] = [];
    switch (request.placement) {
      case 'revive':
        next = SwipeEngine.reviveRun(previous, content);
        events = [{ kind: 'revived' }];
        break;
      case 'draft_offer':
        if (request.option === 'reroll') {
          next = SwipeEngine.rerollDraftOffers(previous, content, 'reward');
          events = [{ kind: 'draft_rerolled', source: 'reward' }];
        } else {
          next = SwipeEngine.takeAllDraftRelics(previous, content);
          const received = next.relics.slice(previous.relics.length);
          amount = received.length;
          events = received.map(relicId => ({ kind: 'relic_picked', relicId }));
        }
        break;
      case 'megaphone_recharge': next = SwipeEngine.chargeMegaphoneFromReward(previous, content); break;
      case 'double_reputation':
        amount = previous.ended!.reputationEarned;
        events = [{ kind: 'bonus_reputation_claimed', amount }];
        break;
    }
    return next === previous && request.placement !== 'double_reputation' ? null : { request, previous, next, amount, events };
  }

  private settlePaidReward(paid: PaidReward, retry: boolean): void {
    const { request, previous, next, amount, events } = paid;
    const fields = { ...rewardFields(request), amount };
    const saved = this.store.readRun();
    let committed = false;
    const bonus = request.placement === 'double_reputation';
    if (bonus && sameRun(saved.run, previous)) {
      this.account = this.store.readCodex(previous.runId);
      if (!this.account.warning && this.account.endingRecorded && !this.account.bonusClaimed) {
        this.store.claimBonusReputation(previous.runId, amount);
        this.account = this.store.readCodex(previous.runId);
      }
      committed = this.account.warning === null && this.account.bonusClaimed;
    } else if (!bonus) {
      committed = sameRun(saved.run, next) || (sameRun(saved.run, previous) && this.store.writeRun(next));
    }
    if (!committed) {
      if (!retry) this.report('reigns_reward_result', { ...fields, status: 'save_failed' });
      this.blockStorage('视频已看完，但回报尚未确认。请重新读取存档，不用重看。');
      return;
    }
    this.pendingReward = null;
    this.storageBlocked = false;
    if (!retry) this.report('reigns_reward_result', { ...fields, status: 'completed' });
    this.report('reigns_reward_granted', { ...fields, status: 'granted' });
    const granted: SwipeUiEvent = { kind: 'reward_granted', request };
    if (bonus) this.publish({ busy: false, saveStatus: 'ready', codex: this.account.codex, notice: `已额外获得 ${amount} 点声望。` }, [...events, granted]);
    else this.acceptRun(next, [...events, granted], undefined, {}, request.placement === 'megaphone_recharge');
  }

  private elapsed(): number { return Math.max(0, (Date.now() - (this.social?.launchedAt ?? Date.now())) / 1000); }

  private report(event: string, fields: Record<string, string | number>): void {
    try { this.social?.reportEvent(event, fields); } catch { /* 埋点不能阻断已保存事务。 */ }
  }

  private blockStorage(notice = '未能确认存档，本次操作已停止。请重新读取本机存档。'): void {
    this.storageBlocked = true;
    this.publish({ saveStatus: this.store.status, busy: false, notice });
  }

  private commit(run: SwipeRunSnapshot, events: SwipeUiEvent[] = [], feedback?: FeedbackView): void {
    if (run === this.state.run) return;
    if (!this.store.writeRun(run)) { this.blockStorage(); return; }
    this.acceptRun(run, events, feedback);
  }

  private readAccount(saved: RunReadResult, canWrite: boolean): { run: SwipeRunSnapshot | null; account: CodexReadResult } {
    const { legacyEnding, run } = saved;
    const ending = legacyEnding?.summary ?? (run?.ended && physicalEnding(run.ended));
    const runId = legacyEnding?.runId ?? run?.runId;
    let account = this.store.readCodex(runId);
    if (!ending || !runId || account.warning || account.endingRecorded || !canWrite) return { run, account };
    const record = this.store.recordEnding(ending, runId);
    account = { ...account, codex: record.codex, endingRecorded: record.warning === null, warning: record.warning };
    return { account, run: run?.ended && record.warning === null ? { ...run, ended: { ...ending, isNewDeath: record.isNewDeath, newTitleIds: record.newTitleIds } } : run };
  }

  private acceptRun(run: SwipeRunSnapshot, events: SwipeUiEvent[], feedback?: FeedbackView,
    patch: Partial<SwipeAppSnapshot> = {}, keepMegaphone = false): void {
    const previous = this.state.run;
    const newRun = previous?.runId !== run.runId;
    if (!keepMegaphone) this.resetLayers();
    if (newRun || run.ended) {
      const restored = this.readAccount({ status: 'ready', run, legacyEnding: null }, true);
      this.account = restored.account;
      run = restored.run!;
    }
    const outcome = feedback?.outcome;
    if (outcome?.turn === 1) {
      const elapsed_s = this.elapsed();
      this.report('reigns_first_choice', { elapsed_s, within_15s: Number(elapsed_s <= 15), within_30s: Number(elapsed_s <= 30) });
    }
    if (run.ended) this.report('reigns_run_end', { victory: Number(run.ended.victory), turns: run.ended.turnsSurvived,
      death_id: run.ended.deathId, combos: run.ended.activeCombos.length, megaphone_uses: run.usedMegaphoneCount });
    const followups = [...events];
    const comboIds = newRun ? run.activeCombos : run.activeCombos.slice(previous?.activeCombos.length ?? 0);
    const combosActivatedDetails: FeedbackView['combosActivatedDetails'] = feedback && comboIds.length ? [] : undefined;
    for (const id of comboIds) {
      const combo = this.state.content.combos.find(entry => entry.id === id)!;
      const relicIds = [...combo.requireRelics, ...(combo.requireAnyRelic?.filter(relicId => run.relics.includes(relicId)) ?? [])];
      combosActivatedDetails?.push({ id, name: combo.name, summary: combo.summary, relicIds });
      followups.push({ kind: 'combo_activated', comboId: id, comboName: combo.name, titleId: combo.titleId, name: combo.name, relicIds });
    }
    if (feedback && combosActivatedDetails) feedback = { ...feedback, combosActivatedDetails };
    if (!feedback && (newRun || run.ended || run.cardHistory.length !== previous?.cardHistory.length)) {
      const event = this.nodeEvent(run);
      if (event) followups.push(event);
    }
    this.publish({ ...patch, screen: 'game', run, feedback: feedback ?? null, codex: this.account.codex, saveStatus: 'ready', busy: false,
      notice: this.account.warning ?? (keepMegaphone ? '已补一格电，请选择喊话模式。' : '') }, followups);
  }

  private nodeEvent(run: SwipeRunSnapshot): SwipeUiEvent | null {
    if (run.ended) return run.ended.victory ? { kind: 'victory' } : { kind: 'died', deathId: run.ended.deathId };
    return run.currentCardId ? { kind: 'card_drawn', cardId: run.currentCardId, act: run.act, region: run.region } : null;
  }

  private talents(content: ReignsContentBundle, readOnlyReason: string | null): SwipeAppSnapshot['talents'] {
    const { codex, warning } = this.account;
    return content.manifest.talents.map(({ id, requires, cost }) => {
      const missing = requires.filter(required => !codex.unlockedTalentIds.includes(required));
      return { id, missing, status: codex.unlockedTalentIds.includes(id) ? 'owned' : readOnlyReason !== null || warning ? 'read_only'
        : missing.length ? 'locked' : codex.reputation < cost ? 'unaffordable' : 'ready' };
    });
  }

  private resetLayers(): void { this.layers.length = 0; this.legacyViewing = false; }

  private publish(patch: Partial<SwipeAppSnapshot>, events: SwipeUiEvent[] = []): void {
    if (this.disposed) return;
    const before = this.state;
    const next = { ...before, ...patch };
    const layer = this.layers[this.layers.length - 1];
    const run = next.screen === 'game' ? next.run : null;
    const legacy = next.screen === 'game' && this.legacyViewing ? next.legacyEnding : null;
    next.overlay = this.storageBlocked ? 'saveFailure' : next.feedback ? null : layer?.overlay
      ?? (run?.ended || legacy ? 'ending' : run?.pendingRevive ? 'revivePrompt' : run?.draft ? 'relicDraft' : null);
    next.selectedRelicDetailId = next.overlay === 'relicDetail' && layer?.overlay === 'relicDetail' ? layer.relicId : null;
    next.canShare = !legacy && Boolean(this.social?.canShare);
    const identityId = run?.identityId ?? legacy?.identityId;
    next.identity = next.content.identities.find(identity => identity.id === identityId) ?? null;
    const visible = !this.storageBlocked && !next.feedback;
    const preview = !this.storageBlocked && next.feedback?.presentation === 'inline';
    const card = (visible || preview) && run
      ? (before.run === run && (before.activeCard ?? before.nextPreviewCard)) || SwipeEngine.buildActiveCardView(run, next.content) : null;
    next.activeCard = visible ? card : null;
    next.nextPreviewCard = preview ? card : null;
    if (run?.stats !== (before.screen === 'game' ? before.run?.stats : undefined)) next.dangerStats = run ? getDangerStats(run.stats) : [];
    if (before.run !== next.run) next.recentOutcomes = next.run?.recentOutcomes ?? [];
    next.draft = visible && run?.draft ? { key: draftKey(run), state: run.draft, canFreeReroll: canRerollDraft(run, 'free') } : null;
    const summary = visible ? run?.ended ?? legacy?.summary : null;
    next.endingReport = summary && next.identity ? (before.run === next.run && before.identity === next.identity && before.endingReport
      ? before.endingReport : this.board(summary, next.identity.avatarKey, next.content)) : null;
    next.talents = this.talents(next.content, next.readOnlyReason);
    next.rewardOffers = this.offersFor(next);
    this.state = next;
    this.updateShare();
    this.notifying = true;
    try {
      for (const event of events.length ? events : [null]) {
        for (const listener of this.listeners) {
          if (this.disposed) return;
          try { listener(next, event); } catch { /* 通知不回滚已提交的游戏状态。 */ }
        }
      }
    } finally { this.notifying = false; }
  }

  private board(ending: SwipeEndingSummary, avatar: ReignsBulletinModel['avatar']['key'], content: ReignsContentBundle): ReignsBulletinModel {
    return { masthead: '大明奇葩号外', avatar: { key: avatar, expression: ending.victory ? 'smirk' : 'panic' },
      stamp: { id: ending.deathId, text: ending.deathName, kind: ending.victory ? 'victory' : 'exit' }, epitaph: ending.epitaph,
      identityTitle: ending.identityTitle, finalYear: ending.finalYear, turnsSurvived: ending.turnsSurvived, finalStats: ending.finalStats,
      relicNames: ending.relicIds.map(id => content.relics.find(relic => relic.id === id)?.shortName ?? id), challengeLine: '敢用同一身份，撑过第30幕吗？' };
  }

  private invite(run: SwipeRunSnapshot): ReignsChallengeInvite {
    return { version: 3, contentVersion: this.state.content.manifest.content_version, seed: run.seed, identityId: run.identityId };
  }

  private sharePayload(run: SwipeRunSnapshot, board: ReignsBulletinModel): ReignsSharePayload {
    return { key: endingKey(run), invite: this.invite(run), board };
  }

  private updateShare(): void {
    const { screen, run, endingReport } = this.state;
    const active = screen === 'game' ? run : null;
    const key = active ? endingReport ? endingKey(active) : active.runId : '';
    if (!this.social || this.shareContextKey === key) return;
    this.shareContextKey = key;
    const context: ReignsShareMenuContext = active ? endingReport ? { kind: 'ending', payload: this.sharePayload(active, endingReport) }
      : { kind: 'run', invite: this.invite(active) } : { kind: 'home' };
    try { this.social.setCurrentShare(context); } catch { /* 右上角菜单失败不影响本机存档。 */ }
  }
}
