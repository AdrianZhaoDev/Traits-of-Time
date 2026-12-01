import { SwipeEngine } from './engine';
import type {
  ReignsChallengeInvite, ReignsCodexSnapshot, ReignsContentBundle, ReignsRewardPlacement,
  ReignsRewardResult, ReignsSharePayload, ReignsShareResult, ReignsSocialPort, SaveReadStatus,
  SwipeAppSnapshot, SwipeControllerPort, SwipeEndingSummary, SwipeOverlay, SwipeRunSnapshot, SwipeStorePort, SwipeUiEvent,
} from './types';

type Listener = (snapshot: SwipeAppSnapshot, event: SwipeUiEvent | null) => void;
type RunRequest = { seed?: number } | { invite: ReignsChallengeInvite };
type RunOverlay = 'relicDraft' | 'revivePrompt' | 'ending' | null;
type Layer = { overlay: 'codex' | 'sound' } | { overlay: 'restart'; request: RunRequest }
  | { overlay: 'relicDetail'; relicId: string };

const SAVE_NOTICE: Record<SaveReadStatus, string> = {
  empty: '',
  ready: '',
  damaged: '本机存档已损坏，原档没有被覆盖。',
  incompatible: '本机存档与当前版本不兼容，原档没有被覆盖。',
  unavailable: '暂时无法读取本机存档，请检查存储权限后重试。',
};

const REWARD_NOTICE: Record<Exclude<ReignsRewardResult, 'completed'>, string> = {
  cancelled: '视频未看完，本次奖励未发放。',
  unavailable: '暂时没有可看的视频，请稍后再试。',
};

const SHARE_NOTICE: Record<ReignsShareResult, string> = {
  opened: '已调起战报分享',
  copied: '挑战链接已复制，发给好友同局比拼！',
  cancelled: '已取消分享',
  unavailable: '当前环境暂不支持战报分享',
};

let replacementRunSequence = 0;

function readOnlyRun(run: SwipeRunSnapshot | null, codex: ReignsCodexSnapshot): SwipeRunSnapshot | null {
  if (!run?.ended) return run;
  const ending = run.ended;
  const newTitleIds: string[] = [];
  for (const { id } of ending.earnedTitles) {
    if (!codex.unlockedTitles.includes(id)) newTitleIds.push(id);
  }
  return { ...run, ended: { ...ending, newTitleIds, isNewDeath: !codex.unlockedDeaths.includes(ending.deathId) } };
}

export class SwipeController implements SwipeControllerPort {
  private state: SwipeAppSnapshot;
  private readonly listeners = new Set<Listener>();
  private readonly layers: Layer[] = [];
  private readonly socialUnsubscribes: Array<() => void> = [];
  private asyncEpoch = 0;
  private disposed = false;
  private storageBlocked = false;
  private pendingIdentity: { seed: number; overwriteAcknowledged: boolean; challengeSource: ReignsChallengeInvite | null } | null = null;

  constructor(
    content: ReignsContentBundle, private readonly store: SwipeStorePort, readOnlyReason: string | null = null,
    private readonly social?: ReignsSocialPort,
  ) {
    const { status, run } = store.readRun();
    const { codex, warning } = store.readCodex();
    this.state = {
      screen: 'home', overlay: null, saveStatus: status, readOnlyReason,
      notice: readOnlyReason ?? warning ?? SAVE_NOTICE[status], busy: false,
      canShare: Boolean(social?.canShare), rewardReady: Boolean(social?.rewardReady),
      pendingChallenge: social?.getPendingChallenge() ?? null,
      rolledIdentity: null, run: readOnlyReason !== null ? readOnlyRun(run, codex) : run,
      activeCard: null, selectedRelicDetailId: null, codex, content,
    };
    if (social) {
      this.socialUnsubscribes.push(
        social.onChallenge(invite => this.update({ pendingChallenge: invite, notice: '收到同案挑战。当前存档不会被覆盖。' })),
        social.onRewardAvailability(rewardReady => this.update({ rewardReady })),
      );
    }
  }

  get snapshot(): SwipeAppSnapshot {
    return this.state;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener(this.state, null);
    return () => { this.listeners.delete(listener); };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.asyncEpoch++;
    for (const unsubscribe of this.socialUnsubscribes) unsubscribe();
    this.socialUnsubscribes.length = 0;
    this.listeners.clear();
    if (this.state.overlay === 'ending') this.social?.setCurrentShare(null);
    if (this.state.busy) this.state = { ...this.state, busy: false };
  }

  startNewRun(seed?: number): void {
    if (this.canStartRun()) this.startRequestedRun({ seed });
  }

  startChallengeRun(seed: number, identityId?: string): void {
    if (!this.canStartRun()) return;
    if (!Number.isSafeInteger(seed) || seed < 0) { this.notify('这条挑战链接的种子无效。'); return; }
    const invite = identityId === undefined ? { seed } : { seed, identityId };
    this.clearChallenge(this.state.pendingChallenge ?? invite);
    this.startRequestedRun({ invite });
  }

  dismissChallenge(): void {
    if (!this.disposed && this.state.pendingChallenge) this.clearChallenge(this.state.pendingChallenge);
  }

  continueRun(): void {
    if (this.storageBlocked) return;
    const { run, saveStatus, readOnlyReason } = this.state;
    if (readOnlyReason !== null && !run?.ended) { this.notify(readOnlyReason); return; }
    if (!run || saveStatus !== 'ready') {
      this.notify(SAVE_NOTICE[saveStatus] || '本机没有可继续的存档。');
      return;
    }
    this.resetSelection();
    this.update({ screen: 'game', rolledIdentity: null, notice: readOnlyReason ?? '' });
  }

  confirmIdentity(): void {
    const { screen, rolledIdentity, overlay, content, codex, readOnlyReason } = this.state;
    const selection = this.pendingIdentity;
    if (this.disposed || screen !== 'identity' || !selection || !rolledIdentity || overlay !== null || readOnlyReason !== null) return;
    const next = SwipeEngine.createInitialRun(selection.seed, rolledIdentity, content, codex.unlockedRelics, selection.challengeSource);
    // 同一存档重开同一种子也是新的一局；图鉴记账按 runId 去重，不按种子去重。
    if (this.state.saveStatus !== 'empty' || codex.runsCompleted > 0) {
      next.runId += `-${Date.now().toString(36)}-${(++replacementRunSequence).toString(36)}`;
    }
    this.saveRun(next, null, selection.overwriteAcknowledged);
  }

  pickDraftRelic(relicId: string): void {
    const run = this.runForOverlay('relicDraft');
    if (!run) return;
    const next = SwipeEngine.pickDraftRelic(run, relicId, this.state.content);
    if (next !== run) this.saveRun(next, { kind: 'relic_picked', relicId });
  }

  async watchDraftRerollReward(): Promise<void> {
    const run = this.runForOverlay('relicDraft');
    if (!run?.draftOffers || run.draftRerolledThisOffer) return;
    return this.watchReward('draft_reroll', run, () => {
      const { content, codex } = this.state;
      const next = SwipeEngine.rerollDraftOffers(run, content, codex.unlockedRelics);
      this.saveRun(next, { kind: 'draft_rerolled' });
    });
  }

  swipeCard(side: 'left' | 'right'): void {
    this.resolveChoice(side);
  }

  activateMegaphone(): void {
    const run = this.runForOverlay(null);
    if (!run) return;
    const next = SwipeEngine.activateMegaphone(run, this.state.content);
    if (next !== run) this.saveRun(next, { kind: 'megaphone_activated' });
  }

  useMegaphoneChoice(): void {
    this.resolveChoice('megaphone');
  }

  async watchReviveReward(): Promise<void> {
    const run = this.runForOverlay('revivePrompt');
    if (!run?.pendingRevive || run.revivedOnce) return;
    return this.watchReward('revive', run, () => {
      this.saveRun(SwipeEngine.reviveRun(run, this.state.content), { kind: 'revived' });
    });
  }

  declineRevive(): void {
    const run = this.runForOverlay('revivePrompt', true);
    if (!run?.pendingRevive) return;
    this.saveRun(SwipeEngine.finalizePendingDeath(run, this.state.content), null);
  }

  async watchDoubleReputationReward(): Promise<void> {
    const run = this.runForOverlay('ending');
    if (!run?.ended || run.ended.reputationEarned <= 0 || run.doubleReputationClaimed) return;
    const amount = run.ended.reputationEarned;
    return this.watchReward('double_reputation', run, () => {
      const { claimed, codex, warning } = this.store.claimBonusReputation(run.runId, amount);
      if (!claimed || warning !== null) {
        this.update({ busy: false, notice: warning ?? '本局未重复发放额外声望，请查看本机图鉴。' });
        return;
      }
      const next = { ...run, doubleReputationClaimed: true };
      if (!this.store.writeRun(next)) {
        this.blockStorage('额外声望已记入图鉴，但未能确认本局的领取状态。请重新读取本机存档。');
        return;
      }
      this.update({ busy: false, run: next, codex, notice: `已额外获得 ${amount} 点声望。` }, { kind: 'bonus_reputation_claimed', amount });
    });
  }

  async shareEndingReport(): Promise<void> {
    const { run, overlay, busy } = this.state;
    const { social } = this;
    if (this.disposed || !run?.ended || !social?.canShare || busy) return;
    const summary = run.ended;
    const epoch = this.beginAsync();
    if (!this.isCurrentAsync(epoch, run.runId, overlay)) return;
    let status: ReignsShareResult;
    try { status = await social.shareReport(this.sharePayload(run, summary)); }
    catch { status = 'unavailable'; }
    if (!this.isCurrentAsync(epoch, run.runId, overlay)) return;
    this.reportEvent('reigns_share_result', { status, victory: Number(summary.victory), turns: summary.turnsSurvived });
    if (this.isCurrentAsync(epoch, run.runId, overlay)) this.update({ busy: false, notice: SHARE_NOTICE[status] });
  }

  unlockRelic(relicId: string): void {
    if (this.disposed) return;
    const { readOnlyReason, saveStatus, codex, content } = this.state;
    if (readOnlyReason !== null) { this.notify(readOnlyReason); return; }
    if (this.storageBlocked || saveStatus === 'unavailable') { this.blockStorage(); return; }
    const relic = content.relics.find(entry => entry.id === relicId);
    if (!relic) { this.notify('找不到这件词条。'); return; }
    if (codex.unlockedRelics.includes(relicId)) { this.notify('这件词条已解锁。'); return; }
    const cost = relic.unlockCost;
    if (codex.reputation < cost) { this.notify(`声望不足，解锁需要 ${cost} 点声望。`); return; }

    const result = this.store.unlockRelic(relicId, cost);
    if (result.warning !== null || !result.unlocked) {
      this.notify(result.warning ?? '未能解锁词条，请重新读取本机图鉴。');
      return;
    }
    this.update({ codex: result.codex, notice: `已解锁「${relic.name}」。` }, { kind: 'relic_unlocked', relicId, cost });
  }

  openRelicDetail(relicId: string): void {
    if (this.storageBlocked || !this.state.content.relics.some(relic => relic.id === relicId)) return;
    const top = this.layers[this.layers.length - 1];
    if (top?.overlay === 'relicDetail') {
      if (top.relicId === relicId) return;
      this.layers.pop();
    }
    this.layers.push({ overlay: 'relicDetail', relicId });
    this.update({});
  }

  openOverlay(overlay: Exclude<SwipeOverlay, 'relicDetail'>): void {
    if (this.storageBlocked || this.state.overlay === overlay) return;
    switch (overlay) {
      case 'codex':
      case 'sound':
        this.layers.push({ overlay });
        this.update({});
        break;
      case 'restart': this.requestRestart(); break;
      case 'ending':
        if (this.state.run?.ended) this.continueRun();
        break;
      case 'revivePrompt':
      case 'relicDraft':
        if (this.state.screen === 'game' && (overlay === 'revivePrompt' ? this.state.run?.pendingRevive : this.state.run?.draftOffers)) {
          this.layers.length = 0;
          this.update({});
        }
        break;
      case 'saveFailure':
        if (this.state.saveStatus === 'unavailable' && this.state.readOnlyReason === null) this.blockStorage();
        break;
    }
  }

  closeOverlay(): void {
    if (this.storageBlocked) return;
    const layer = this.layers.pop();
    if (layer) {
      this.update(layer.overlay === 'restart' ? { notice: SAVE_NOTICE[this.state.saveStatus] } : {});
    } else if (this.state.overlay === 'ending') {
      this.goHome();
    }
  }

  requestRestart(): void {
    if (this.canStartRun()) this.offerRestart({});
  }

  confirmRestart(): void {
    const layer = this.layers[this.layers.length - 1];
    if (this.storageBlocked || layer?.overlay !== 'restart' || this.state.readOnlyReason !== null) return;
    this.beginIdentity(layer.request, true);
  }

  retryStorage(): void {
    const { status, run } = this.store.readRun();
    const { codex, warning } = this.store.readCodex();
    const { readOnlyReason, screen } = this.state;
    this.storageBlocked = readOnlyReason === null && status === 'unavailable';
    if (this.storageBlocked) {
      this.update({ saveStatus: status, codex, notice: SAVE_NOTICE[status] });
      return;
    }
    // 只恢复已确认的存档，不代替玩家重试上一次选择。
    this.resetSelection();
    const restoreGame = screen !== 'home' && status === 'ready' && run && (readOnlyReason === null || run.ended);
    this.update({
      screen: restoreGame ? 'game' : 'home', rolledIdentity: null, saveStatus: status,
      run: readOnlyReason !== null ? readOnlyRun(run, codex) : run, codex,
      notice: readOnlyReason ?? warning ?? SAVE_NOTICE[status],
    });
  }

  goHome(): void {
    if (this.storageBlocked) return;
    this.resetSelection();
    this.update({ screen: 'home', rolledIdentity: null, notice: this.state.readOnlyReason ?? SAVE_NOTICE[this.state.saveStatus] });
  }

  notify(message: string): void {
    this.update({ notice: message });
  }

  private canStartRun(): boolean {
    if (this.disposed) return false;
    const { readOnlyReason, saveStatus } = this.state;
    if (readOnlyReason !== null) { this.notify(readOnlyReason); return false; }
    if (this.storageBlocked) return false;
    if (saveStatus === 'unavailable') { this.blockStorage(); return false; }
    return true;
  }

  private clearChallenge(invite: ReignsChallengeInvite): void {
    if (this.state.pendingChallenge) this.update({ pendingChallenge: null });
    this.social?.clearPendingChallenge(invite);
  }

  private startRequestedRun(request: RunRequest): void {
    if (this.state.saveStatus === 'empty') this.beginIdentity(request, false);
    else this.offerRestart(request);
  }

  private offerRestart(request: RunRequest): void {
    const layer: Layer = { overlay: 'restart', request };
    if (this.state.overlay === 'restart') this.layers[this.layers.length - 1] = layer;
    else this.layers.push(layer);
    this.update({ notice: this.state.saveStatus === 'empty' ? '确认后将重新抽取身份。' : '确认新身份后会覆盖本机存档。' });
  }

  private beginIdentity(request: RunRequest, overwriteAcknowledged: boolean): void {
    const { content } = this.state;
    const invite = 'invite' in request ? request.invite : null;
    const requestedSeed = 'invite' in request ? request.invite.seed : request.seed;
    const seed = requestedSeed ?? Math.floor(Math.random() * 0x1_0000_0000);
    const identity = invite && content.identities.find(entry => entry.id === invite.identityId);
    const rolledIdentity = identity ?? SwipeEngine.rollIdentity(invite ? seed >>> 0 : seed, content);
    const challengeSource = invite ? { seed, identityId: rolledIdentity.id } : null;
    this.resetSelection();
    this.pendingIdentity = { seed, overwriteAcknowledged, challengeSource };
    this.update({ screen: 'identity', rolledIdentity, notice: '' });
  }

  private resetSelection(): void {
    this.pendingIdentity = null;
    this.layers.length = 0;
  }

  private runForOverlay(overlay: RunOverlay, allowBusy = false): SwipeRunSnapshot | null {
    const { screen, run, overlay: current, readOnlyReason, busy } = this.state;
    return !this.disposed && !this.storageBlocked && (allowBusy || !busy)
      && screen === 'game' && current === overlay && readOnlyReason === null ? run : null;
  }

  private beginAsync(): number {
    const epoch = ++this.asyncEpoch;
    this.update({ busy: true, notice: '' });
    return epoch;
  }

  private isCurrentAsync(epoch: number, runId: string, overlay: SwipeOverlay | null): boolean {
    return !this.disposed && epoch === this.asyncEpoch && this.state.run?.runId === runId && this.state.overlay === overlay;
  }

  private async watchReward(placement: ReignsRewardPlacement, run: SwipeRunSnapshot, grant: () => void): Promise<void> {
    const { social } = this;
    const { overlay, rewardReady } = this.state;
    if (!social || !rewardReady) return;
    const epoch = this.beginAsync();
    if (!this.isCurrentAsync(epoch, run.runId, overlay)) return;
    this.reportEvent('reigns_reward_click', { placement });
    if (!this.isCurrentAsync(epoch, run.runId, overlay)) return;
    let status: ReignsRewardResult;
    try { status = await social.watchReward(placement); }
    catch { status = 'unavailable'; }
    if (!this.isCurrentAsync(epoch, run.runId, overlay)) return;
    this.reportEvent('reigns_reward_result', { placement, status });
    if (!this.isCurrentAsync(epoch, run.runId, overlay)) return;
    if (status === 'completed') grant();
    else this.update({ busy: false, notice: REWARD_NOTICE[status] });
  }

  private sharePayload(run: SwipeRunSnapshot, summary: SwipeEndingSummary): ReignsSharePayload {
    const { relics } = this.state.content;
    return { seed: run.seed, identityId: run.identityId, summary, relicNames: summary.relicIds.map(id => relics.find(relic => relic.id === id)?.name ?? id) };
  }

  private reportEvent(event: string, fields: Record<string, string | number>): void {
    try { this.social?.reportEvent(event, fields); } catch { /* 埋点失败不阻断存档或奖励。 */ }
  }

  private resolveChoice(side: 'left' | 'right' | 'megaphone'): void {
    const run = this.runForOverlay(null);
    if (!run) return;
    const { activeCard, content, codex, rewardReady } = this.state;
    const next = SwipeEngine.applyChoice(run, side, content, codex.unlockedRelics, rewardReady);
    if (next === run || !next.lastOutcomeDelta) return;
    this.saveRun(next, {
      kind: 'swiped', side, delta: next.lastOutcomeDelta, hijackTriggered: activeCard?.activeHijack?.side === side,
    });
  }

  private blockStorage(notice = '未能确认存档，本次操作已停止。请重新读取本机存档。'): void {
    this.storageBlocked = true;
    this.update({ saveStatus: this.store.status, busy: false, notice });
  }

  private saveRun(run: SwipeRunSnapshot, event: SwipeUiEvent | null, overwriteAcknowledged = false): void {
    if (!this.store.writeRun(run, overwriteAcknowledged)) { this.blockStorage(); return; }
    const { social } = this;
    const { run: previous, screen } = this.state;
    if (social && screen === 'identity') {
      this.reportEvent('reigns_run_start', { mode: run.challengeSource ? 'challenge' : 'normal', seed: run.seed });
    } else if (social && event?.kind === 'swiped' && previous?.turn === 1) {
      const elapsed = Math.max(0, Math.ceil((Date.now() - social.launchedAt) / 1000));
      this.reportEvent('reigns_first_choice', { elapsed_s: elapsed, within_30s: Number(elapsed <= 30) });
    }
    let codex = this.state.codex;
    let notice = '';
    let followup: SwipeUiEvent | undefined;
    if (run.ended) {
      const ending = run.ended;
      const recorded = this.store.recordEnding(ending);
      codex = recorded.codex;
      notice = recorded.warning ?? '';
      run = { ...run, ended: { ...ending, isNewDeath: recorded.isNewDeath, newTitleIds: recorded.newTitleIds } };
      followup = ending.victory ? { kind: 'victory' } : { kind: 'died', deathId: ending.deathId };
      if (social) this.reportEvent('reigns_run_end', {
        victory: Number(ending.victory), turns: ending.turnsSurvived,
        combos: ending.activeCombos.length, megaphone_uses: run.usedMegaphoneCount,
      });
    } else if (run.currentCardId !== null && run.cardHistory.length !== previous?.cardHistory.length) {
      followup = { kind: 'card_drawn', cardId: run.currentCardId, act: run.act, region: run.region };
    }
    this.resetSelection();
    const previousComboCount = previous?.activeCombos.length ?? 0;
    const snapshot = this.update({ screen: 'game', saveStatus: 'ready', busy: false, notice, rolledIdentity: null, run, codex }, event, followup);
    for (let index = previousComboCount; index < run.activeCombos.length; index++) {
      const combo = snapshot.content.combos.find(entry => entry.id === run.activeCombos[index]);
      if (combo) this.emit(snapshot, { kind: 'combo_activated', comboId: combo.id, comboName: combo.name, titleId: combo.titleId });
    }
  }

  private update(patch: Partial<SwipeAppSnapshot>, event: SwipeUiEvent | null = null, followup?: SwipeUiEvent): SwipeAppSnapshot {
    const previous = this.state;
    if (this.disposed) return previous;
    const next = { ...previous, ...patch };
    const layer = this.layers.length > 0 ? this.layers[this.layers.length - 1] : undefined;
    const run = next.screen === 'game' ? next.run : null;
    next.overlay = this.storageBlocked ? 'saveFailure' : layer?.overlay
      ?? (run?.ended ? 'ending' : run?.pendingRevive ? 'revivePrompt' : run?.draftOffers ? 'relicDraft' : null);
    next.selectedRelicDetailId = !this.storageBlocked && layer?.overlay === 'relicDetail' ? layer.relicId : null;
    const runChanged = next.run !== previous.run;
    const screenChanged = next.screen !== previous.screen;
    if (previous.busy && (runChanged || screenChanged || next.overlay !== previous.overlay)) {
      this.asyncEpoch++;
      next.busy = false;
    }
    if (runChanged || screenChanged) {
      next.activeCard = run ? SwipeEngine.buildActiveCardView(run, next.content) : null;
    }
    this.state = next;
    if (this.social) {
      const before = previous.overlay === 'ending' ? previous.run?.ended : null;
      const ending = next.overlay === 'ending' ? run?.ended : null;
      if (run && ending && ending !== before) this.social.setCurrentShare(this.sharePayload(run, ending));
      else if (!ending && before) this.social.setCurrentShare(null);
    }
    this.emit(next, event);
    if (followup) this.emit(next, followup);
    return next;
  }

  private emit(snapshot: SwipeAppSnapshot, event: SwipeUiEvent | null): void {
    for (const listener of this.listeners) listener(snapshot, event);
  }
}
