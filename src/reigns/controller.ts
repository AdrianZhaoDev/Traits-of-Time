import { SwipeEngine } from './engine';
import type {
  ReignsCodexSnapshot, ReignsContentBundle, SaveReadStatus, SwipeAppSnapshot, SwipeControllerPort,
  SwipeOverlay, SwipeRunSnapshot, SwipeStorePort, SwipeUiEvent,
} from './types';

type Listener = (snapshot: SwipeAppSnapshot, event: SwipeUiEvent | null) => void;
type Layer = { overlay: 'codex' | 'sound' } | { overlay: 'restart'; seed: number | undefined }
  | { overlay: 'relicDetail'; relicId: string };

const SAVE_NOTICE: Record<SaveReadStatus, string> = {
  empty: '',
  ready: '',
  damaged: '本机存档已损坏，原档没有被覆盖。',
  incompatible: '本机存档与当前版本不兼容，原档没有被覆盖。',
  unavailable: '暂时无法读取本机存档，请检查存储权限后重试。',
};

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
  private storageBlocked = false;
  private pendingIdentity: { seed: number; overwriteAcknowledged: boolean } | null = null;

  constructor(content: ReignsContentBundle, private readonly store: SwipeStorePort, readOnlyReason: string | null = null) {
    const { status, run } = store.readRun();
    const { codex, warning } = store.readCodex();
    this.state = {
      screen: 'home', overlay: null, saveStatus: status, readOnlyReason,
      notice: readOnlyReason ?? warning ?? SAVE_NOTICE[status], busy: false,
      rolledIdentity: null, run: readOnlyReason !== null ? readOnlyRun(run, codex) : run,
      activeCard: null, selectedRelicDetailId: null, codex, content,
    };
  }

  get snapshot(): SwipeAppSnapshot {
    return this.state;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener(this.state, null);
    return () => { this.listeners.delete(listener); };
  }

  startNewRun(seed?: number): void {
    if (this.state.readOnlyReason !== null) { this.notify(this.state.readOnlyReason); return; }
    if (this.storageBlocked) return;
    if (this.state.saveStatus === 'unavailable') { this.blockStorage(); return; }
    if (this.state.saveStatus !== 'empty') { this.offerRestart(seed); return; }
    this.beginIdentity(seed, false);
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
    if (screen !== 'identity' || !selection || !rolledIdentity || overlay !== null || readOnlyReason !== null) return;
    const next = SwipeEngine.createInitialRun(selection.seed, rolledIdentity, content, codex.unlockedRelics);
    this.saveRun(next, null, selection.overwriteAcknowledged);
  }

  pickDraftRelic(relicId: string): void {
    const run = this.playableRun('relicDraft');
    if (!run) return;
    const next = SwipeEngine.pickDraftRelic(run, relicId, this.state.content);
    if (next !== run) this.saveRun(next, { kind: 'relic_picked', relicId });
  }

  swipeCard(side: 'left' | 'right'): void {
    this.resolveChoice(side);
  }

  activateMegaphone(): void {
    const run = this.playableRun(null);
    if (!run) return;
    const next = SwipeEngine.activateMegaphone(run, this.state.content);
    if (next !== run) this.saveRun(next, { kind: 'megaphone_activated' });
  }

  useMegaphoneChoice(): void {
    this.resolveChoice('megaphone');
  }

  unlockRelic(relicId: string): void {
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
      case 'relicDraft':
        if (this.state.screen === 'game' && this.state.run?.draftOffers) {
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
    if (this.state.readOnlyReason !== null) { this.notify(this.state.readOnlyReason); return; }
    if (this.storageBlocked) return;
    if (this.state.saveStatus === 'unavailable') { this.blockStorage(); return; }
    this.offerRestart(undefined);
  }

  confirmRestart(): void {
    const layer = this.layers[this.layers.length - 1];
    if (this.storageBlocked || layer?.overlay !== 'restart' || this.state.readOnlyReason !== null) return;
    this.beginIdentity(layer.seed, true);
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

  private offerRestart(seed: number | undefined): void {
    if (this.state.overlay === 'restart') return;
    this.layers.push({ overlay: 'restart', seed });
    this.update({ notice: this.state.saveStatus === 'empty' ? '确认后将重新抽取身份。' : '确认新身份后会覆盖本机存档。' });
  }

  private beginIdentity(seed: number = Math.floor(Math.random() * 0x1_0000_0000), overwriteAcknowledged: boolean): void {
    const rolledIdentity = SwipeEngine.rollIdentity(seed, this.state.content);
    this.resetSelection();
    this.pendingIdentity = { seed, overwriteAcknowledged };
    this.update({ screen: 'identity', rolledIdentity, notice: '' });
  }

  private resetSelection(): void {
    this.pendingIdentity = null;
    this.layers.length = 0;
  }

  private playableRun(overlay: 'relicDraft' | null): SwipeRunSnapshot | null {
    const { screen, run, readOnlyReason } = this.state;
    return screen === 'game' && this.state.overlay === overlay && readOnlyReason === null && !run?.ended ? run : null;
  }

  private resolveChoice(side: 'left' | 'right' | 'megaphone'): void {
    const run = this.playableRun(null);
    if (!run) return;
    const { activeCard, content, codex } = this.state;
    const next = SwipeEngine.resolveChoice(run, side, content, codex.unlockedRelics);
    if (next === run || !next.lastOutcomeDelta) return;
    this.saveRun(next, {
      kind: 'swiped', side, delta: next.lastOutcomeDelta, hijackTriggered: activeCard?.activeHijack?.side === side,
    });
  }

  private blockStorage(): void {
    this.storageBlocked = true;
    this.update({ saveStatus: this.store.status, notice: '未能确认存档，本次操作已停止。请重新读取本机存档。' });
  }

  private saveRun(run: SwipeRunSnapshot, event: SwipeUiEvent | null, overwriteAcknowledged = false): void {
    if (!this.store.writeRun(run, overwriteAcknowledged)) { this.blockStorage(); return; }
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
    } else if (run.currentCardId !== null && run.cardHistory.length !== this.state.run?.cardHistory.length) {
      followup = { kind: 'card_drawn', cardId: run.currentCardId, act: run.act, region: run.region };
    }
    this.resetSelection();
    const previousComboCount = this.state.run?.activeCombos.length ?? 0;
    const snapshot = this.update({ screen: 'game', saveStatus: 'ready', notice, rolledIdentity: null, run, codex }, event, followup);
    for (let index = previousComboCount; index < run.activeCombos.length; index++) {
      const combo = snapshot.content.combos.find(entry => entry.id === run.activeCombos[index]);
      if (combo) this.emit(snapshot, { kind: 'combo_activated', comboId: combo.id, comboName: combo.name, titleId: combo.titleId });
    }
  }

  private update(patch: Partial<SwipeAppSnapshot>, event: SwipeUiEvent | null = null, followup?: SwipeUiEvent): SwipeAppSnapshot {
    const next = { ...this.state, ...patch };
    const layer = this.layers[this.layers.length - 1];
    const run = next.screen === 'game' ? next.run : null;
    next.overlay = this.storageBlocked ? 'saveFailure' : layer?.overlay
      ?? (run?.ended ? 'ending' : run?.draftOffers ? 'relicDraft' : null);
    next.selectedRelicDetailId = !this.storageBlocked && layer?.overlay === 'relicDetail' ? layer.relicId : null;
    if (next.run !== this.state.run || next.screen !== this.state.screen) {
      next.activeCard = run ? SwipeEngine.buildActiveCardView(run, next.content) : null;
    }
    this.state = next;
    this.emit(next, event);
    if (followup) this.emit(next, followup);
    return next;
  }

  private emit(snapshot: SwipeAppSnapshot, event: SwipeUiEvent | null): void {
    for (const listener of this.listeners) listener(snapshot, event);
  }
}
