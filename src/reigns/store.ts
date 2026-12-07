import { sha256Json } from '../game/core/persistence/JsonDigest';
import {
  actForTurn, cardMeetsGate, defaultRelics, injectionCapacity, isRunSeed, megaphoneCap, megaphoneInterval,
  relicSlotLimit, unlockedIdentity, yearForTurn,
} from './engine';
import { EXPRESSIONS, MEGAPHONE_MODES, PORTRAIT_KEYS, RECENT_OUTCOME_LIMIT, SWIPE_STATS } from './types';
import type {
  ChoiceOutcome, CodexReadResult, LegacyEndingRecord, ReignsCodexSnapshot, ReignsContentBundle, RunReadResult,
  SaveReadStatus, SwipeEndingSummary, SwipeRunSnapshot, SwipeStat, SwipeStats, SwipeStoragePort, SwipeStorePort, TalentId,
} from './types';

const RUN_KEYS = ['reigns-ming.current-run.a.v1', 'reigns-ming.current-run.b.v1'] as const;
const CODEX_KEY = 'reigns-ming.codex.v1';
const CODEX_BACKUP_KEY = 'reigns-ming.codex.backup.v1';
const BONUS_RECEIPT_LIMIT = 64;

type SlotIndex = 0 | 1;
type Slot = Omit<RunReadResult, 'run'> & { raw: string | null; generation: number };
const EMPTY_SLOT: Slot = { raw: null, status: 'empty', generation: 0, legacyEnding: null };
type EndingStamp = { runId?: string; hash: string };
type CodexReceipt = {
  lastRecordedRunId?: string;
  lastEndingHash?: string;
  recordedEndings?: EndingStamp[];
  claimedBonusRunIds?: string[];
};
type CollectionKey = 'unlockedDeaths' | 'unlockedRelics' | 'unlockedCombos' | 'unlockedTitles' | 'unlockedTalentIds';
type CodexData = Omit<ReignsCodexSnapshot, 'version' | CollectionKey>
  & Partial<Pick<ReignsCodexSnapshot, CollectionKey>> & CodexReceipt & { version: 1 | 2 };
type CodexLoad = { codex: ReignsCodexSnapshot; warning: string | null; raw: string | null; recovered: boolean; receipt: CodexReceipt };
type CodexBackup = { raw: string | null; expected: string; checksum: string };

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function int(value: unknown, min = 0, max = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
}

function strings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(entry => typeof entry === 'string');
}

function unique(value: unknown): value is string[] {
  return strings(value) && new Set(value).size === value.length;
}

function sorted(value: unknown): value is string[] {
  return strings(value) && value.every((id, index) => index === 0 || value[index - 1] < id);
}

function stat(value: unknown): value is SwipeStat {
  return SWIPE_STATS.some(key => key === value);
}

function stats(value: unknown, legacy = false): value is SwipeStats {
  return object(value) && SWIPE_STATS.every(key => legacy ? typeof value[key] === 'number' && Number.isFinite(value[key]) : int(value[key], 0, 100));
}

function delta(value: unknown): boolean {
  return object(value) && Object.entries(value).every(([key, n]) => stat(key) && int(n, -100, 100));
}

function rng(value: unknown): boolean {
  return object(value) && value.algorithm === 'mulberry32-v1' && int(value.state, 0, 0xffffffff) && int(value.draws);
}

function sameList<T>(a: readonly T[], b: readonly T[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function parse<T>(raw: string | null, accept: (value: unknown) => value is T): T | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    return accept(value) ? value : null;
  } catch { return null; }
}

function isEnding(value: unknown, legacy = false): value is SwipeEndingSummary {
  return object(value) && typeof value.victory === 'boolean' && typeof value.deathId === 'string'
    && typeof value.deathName === 'string' && typeof value.epitaph === 'string' && int(value.turnsSurvived, 1, 30)
    && int(value.maxAct, 1, 3) && int(value.finalYear) && typeof value.identityTitle === 'string'
    && unique(value.relicIds) && unique(value.activeCombos) && unique(value.newTitleIds)
    && Array.isArray(value.earnedTitles) && value.earnedTitles.every(
      title => object(title) && typeof title.id === 'string' && typeof title.name === 'string',
    ) && stats(value.finalStats, legacy) && int(value.reputationEarned) && typeof value.isNewDeath === 'boolean';
}

function revive(value: unknown): boolean {
  return object(value) && typeof value.deathId === 'string' && typeof value.deathName === 'string'
    && typeof value.epitaph === 'string' && (value.triggerStat === undefined || stat(value.triggerStat))
    && (value.triggerEdge === undefined || value.triggerEdge === 'min' || value.triggerEdge === 'max' || value.triggerEdge === 'card');
}

function isLegacyRun(value: Record<string, unknown>): value is Record<string, unknown> & {
  runId: string; seed: number; identityId: string; ended: SwipeEndingSummary | null;
} {
  return value.version === 1 && typeof value.runId === 'string' && value.runId !== '' && int(value.seed)
    && rng(value.prng) && typeof value.identityId === 'string'
    && ['R_SHANBEI', 'R_CAPITAL', 'R_JIANGNAN'].some(region => region === value.region)
    && int(value.act, 1, 3) && int(value.turn, 1, 30) && value.totalTurns === 30 && int(value.year)
    && stats(value.stats, true) && strings(value.relics) && object(value.relicCharges) && Object.values(value.relicCharges).every(n => int(n))
    && strings(value.activeCombos) && strings(value.earnedTitleIds) && strings(value.flags)
    && int(value.megaphoneCharge) && int(value.megaphoneChargeProgress) && int(value.usedMegaphoneCount)
    && typeof value.megaphoneActiveThisCard === 'boolean' && strings(value.cardHistory) && object(value.cardCounts)
    && Object.values(value.cardCounts).every(n => int(n)) && strings(value.pendingInjectedCards)
    && (value.currentCardId === null || typeof value.currentCardId === 'string')
    && (value.draftOffers === null || strings(value.draftOffers)) && typeof value.draftRerolledThisOffer === 'boolean'
    && typeof value.revivedOnce === 'boolean' && (value.pendingRevive === null || revive(value.pendingRevive))
    && typeof value.doubleReputationClaimed === 'boolean'
    && (value.challengeSource === null || (object(value.challengeSource) && int(value.challengeSource.seed)
      && (value.challengeSource.identityId === undefined || typeof value.challengeSource.identityId === 'string')))
    && (value.lastOutcomeToast === null || typeof value.lastOutcomeToast === 'string')
    && (value.lastOutcomeDelta === null || (object(value.lastOutcomeDelta)
      && Object.entries(value.lastOutcomeDelta).every(([key, n]) => stat(key) && Number.isFinite(n))))
    && (value.ended === null || isEnding(value.ended, true));
}

function isOutcome(value: unknown): value is ChoiceOutcome {
  return object(value) && typeof value.key === 'string' && typeof value.cardId === 'string' && int(value.turn, 1, 30)
    && object(value.action) && (value.action.side === 'left' || value.action.side === 'right'
      || (value.action.side === 'megaphone' && MEGAPHONE_MODES.some(mode => mode === (value.action as Record<string, unknown>).mode)))
    && typeof value.speakerName === 'string' && PORTRAIT_KEYS.some(key => key === value.portraitKey)
    && EXPRESSIONS.some(expression => expression === value.expression)
    && typeof value.resultText === 'string' && delta(value.delta) && stats(value.statsAfter)
    && (value.kind === 'standard' || value.kind === 'highlight' || value.kind === 'peril') && strings(value.notes)
    && (value.deathId === null || typeof value.deathId === 'string');
}

function isRecentOutcome(value: unknown): boolean {
  return object(value) && int(value.turn, 1, 30) && typeof value.speakerName === 'string'
    && typeof value.choiceLabel === 'string' && typeof value.resultText === 'string' && delta(value.delta);
}

function runShape(value: unknown): value is SwipeRunSnapshot {
  if (!object(value) || value.version !== 2 || typeof value.runId !== 'string' || !value.runId || !int(value.seed, 0, 0xffffffff)
    || !rng(value.prng) || !rng(value.draftPrng) || !rng(value.riskPrng) || typeof value.identityId !== 'string'
    || !int(value.turn, 1, 30) || value.totalTurns !== 30 || !stats(value.stats)
    || !object(value.rules) || !sorted(value.rules.unlockedRelicIds) || !sorted(value.rules.talentIds)
    || !unique(value.relics) || !object(value.relicCharges) || !Object.values(value.relicCharges).every(n => int(n))
    || !unique(value.activeCombos) || !unique(value.earnedTitleIds) || !unique(value.flags)
    || !int(value.megaphoneCharge) || !int(value.megaphoneChargeProgress) || !int(value.usedMegaphoneCount, 0, value.turn)
    || typeof value.emergencyRechargeUsed !== 'boolean' || !strings(value.cardHistory) || !object(value.cardCounts)
    || !unique(value.pendingInjectedCards) || (value.currentCardId !== null && typeof value.currentCardId !== 'string')
    || typeof value.redrawnThisTurn !== 'boolean' || !int(value.freeDraftRerolls, 0, 1) || typeof value.revivedOnce !== 'boolean'
    || (value.lastOutcome !== null && !isOutcome(value.lastOutcome)) || (value.ended !== null && !isEnding(value.ended))
    || (value.recentOutcomes !== undefined && (!Array.isArray(value.recentOutcomes)
      || value.recentOutcomes.length > RECENT_OUTCOME_LIMIT || !value.recentOutcomes.every(isRecentOutcome)))
    || (value.pendingRevive !== null && !revive(value.pendingRevive))) return false;
  const { draft, statLock, challengeSource } = value;
  return (draft === null || (object(draft) && int(draft.turn, 2, 14) && unique(draft.offers)
    && int(draft.picksLeft, 1, 2) && int(draft.picksMade, 0, 1) && typeof draft.rerolled === 'boolean' && typeof draft.rewardUsed === 'boolean'))
    && (statLock === null || (object(statLock) && stat(statLock.stat) && int(statLock.remaining, 1, 2)))
    && (challengeSource === null || (object(challengeSource) && challengeSource.version === 3
      && int(challengeSource.seed, 0, 0xffffffff) && typeof challengeSource.contentVersion === 'string'
      && typeof challengeSource.identityId === 'string'));
}

function isCodex(value: unknown): value is CodexData {
  if (!object(value) || (value.version !== 1 && value.version !== 2) || !int(value.runsCompleted) || !int(value.victories, 0, value.runsCompleted)
    || !int(value.bestTurns) || !int(value.totalTurns) || !int(value.reputation)) return false;
  const keys: CollectionKey[] = ['unlockedDeaths', 'unlockedRelics', 'unlockedCombos', 'unlockedTitles', 'unlockedTalentIds'];
  return keys.every(key => strings(value[key]) || (value.version === 1 && value[key] === undefined))
    && (value.lastRecordedRunId === undefined || typeof value.lastRecordedRunId === 'string')
    && (value.lastEndingHash === undefined || typeof value.lastEndingHash === 'string')
    && (value.recordedEndings === undefined || (Array.isArray(value.recordedEndings) && value.recordedEndings.every(
      entry => object(entry) && typeof entry.hash === 'string' && (entry.runId === undefined || typeof entry.runId === 'string'),
    ))) && (value.claimedBonusRunIds === undefined || (unique(value.claimedBonusRunIds) && value.claimedBonusRunIds.length <= BONUS_RECEIPT_LIMIT));
}

function isCodexBackup(value: unknown): value is CodexBackup {
  return object(value) && (value.raw === null || typeof value.raw === 'string') && typeof value.expected === 'string' && typeof value.checksum === 'string';
}

// 保持 v1 的结束指纹字节语义，不按种子去重，也不为 v2 命中无 runId 的历史收据。
function endingHash(ending: SwipeEndingSummary): string {
  const { isNewDeath: _death, newTitleIds: _titles, activeCombos, earnedTitles, ...result } = ending;
  return sha256Json({ ...result, ...(activeCombos.length > 0 && { activeCombos }), ...(earnedTitles.length > 0 && { earnedTitles }) });
}

function hasEnding(receipt: CodexReceipt, runId: string, legacyHash?: string): boolean {
  return receipt.lastRecordedRunId === runId
    || (receipt.lastRecordedRunId === undefined && legacyHash !== undefined && receipt.lastEndingHash === legacyHash)
    || Boolean(receipt.recordedEndings?.some(entry => entry.runId === runId || (entry.runId === undefined && entry.hash === legacyHash)));
}

export class SwipeStore implements SwipeStorePort {
  // 缓存校验过的槽字节，不暴露可原地修改的缓存对象。
  private readonly slots: [Slot, Slot] = [EMPTY_SLOT, EMPTY_SLOT];
  private readStatus: SaveReadStatus = 'empty';
  private readonly initialRelics: string[];
  private readonly flags = new Set<string>();
  private readonly cards;

  constructor(private readonly storage: SwipeStoragePort, private readonly content: ReignsContentBundle, private readonly readOnly = false) {
    this.initialRelics = defaultRelics(content);
    this.cards = new Map(content.cards.map(card => [card.id, card]));
    for (const card of content.cards) {
      for (const choice of [card.left, card.right, ...Object.values(card.megaphoneOverrides ?? {}).map(override => override.choice),
        ...(card.hijacks ?? []).map(hijack => hijack.overrideChoice)]) {
        for (const flag of choice.addFlags ?? []) this.flags.add(flag);
      }
    }
    this.scanSlots();
  }

  get status(): SaveReadStatus { return this.readStatus; }

  private checkRun(value: unknown): value is SwipeRunSnapshot {
    if (!runShape(value)) return false;
    const run = value;
    const { content } = this;
    const { identityId, rules, turn, cardHistory, currentCardId, draft, pendingRevive, ended, lastOutcome } = run;
    const identity = content.identities.find(entry => entry.id === identityId);
    if (!identity || run.region !== identity.region || run.act !== actForTurn(turn) || run.year !== yearForTurn(turn, identity, content)
      || !this.initialRelics.every(id => rules.unlockedRelicIds.includes(id))
      || rules.unlockedRelicIds.some(id => !content.relics.some(relic => relic.id === id))
      || rules.talentIds.some(id => !content.manifest.talents.some(talent => talent.id === id && talent.requires.every(required => rules.talentIds.includes(required))))
      || run.relics.length > relicSlotLimit(run, content) || run.relics.some(id => !rules.unlockedRelicIds.includes(id))
      || run.flags.some(id => !this.flags.has(id)) || run.earnedTitleIds.some(id => !content.titles.some(title => title.id === id))) return false;
    if (run.challengeSource) {
      const invite = run.challengeSource;
      if (invite.contentVersion !== content.manifest.content_version || invite.seed !== run.seed || invite.identityId !== identityId
        || rules.talentIds.length || !sameList(rules.unlockedRelicIds, this.initialRelics)
        || run.revivedOnce || pendingRevive || run.emergencyRechargeUsed || draft?.rewardUsed) return false;
    } else if (!unlockedIdentity(identityId, rules.talentIds, content)) return false;
    if (run.freeDraftRerolls && !rules.talentIds.includes('TAL_A_DRAFT_REFRESH')) return false;
    const eligible = content.combos.filter(combo => combo.requireRelics.every(id => run.relics.includes(id))
      && (!combo.requireAnyRelic?.length || combo.requireAnyRelic.some(id => run.relics.includes(id)))
      && run.usedMegaphoneCount >= (combo.minMegaphoneUses ?? 0));
    // 只有一次失败的确定喊话可能未激活最后一个凭喊话触发的羁绊。
    if (run.activeCombos.some(id => !eligible.some(combo => combo.id === id && run.earnedTitleIds.includes(combo.titleId)))) return false;
    const cap = megaphoneCap(run, content);
    if (run.megaphoneCharge > cap || run.megaphoneChargeProgress >= content.megaphone.chargeIntervalCards
      || (run.megaphoneCharge === cap && run.megaphoneChargeProgress !== 0)
      || run.megaphoneChargeProgress > megaphoneInterval(run, content)) return false;
    const charged = content.relics.filter(relic => run.relics.includes(relic.id) && relic.passiveHooks?.charges);
    if (Object.keys(run.relicCharges).length !== charged.length || charged.some(relic => !int(run.relicCharges[relic.id], 0, relic.passiveHooks!.charges!.max))
      || (run.statLock && !charged.some(relic => relic.rules?.some(rule => rule.kind === 'lock_stat') && run.relicCharges[relic.id] === 0))) return false;

    const nodes = Number(currentCardId !== null) + Number(draft !== null) + Number(pendingRevive !== null) + Number(ended !== null);
    if (nodes !== 1 || (!currentCardId && run.redrawnThisTurn)
      || (!pendingRevive && !ended && SWIPE_STATS.some(key => run.stats[key] === 0 || run.stats[key] === 100))) return false;
    if (draft) {
      const extra = turn === 2 && rules.talentIds.includes('TAL_A_EXTRA_SLOT');
      if (draft.turn !== turn || !content.manifest.relic_draft_turns.includes(draft.turn) || run.relics.length >= relicSlotLimit(run, content)
        || draft.offers.length !== 3 - draft.picksMade || draft.picksLeft + draft.picksMade !== (extra ? 2 : 1)
        || (turn === 2 && run.relics.length !== draft.picksMade) || (draft.rewardUsed && !draft.rerolled)
        || draft.offers.some(id => run.relics.includes(id) || !rules.unlockedRelicIds.includes(id))) return false;
    }

    const issuedTurns = turn - Number(draft !== null);
    if (cardHistory.length < issuedTurns || cardHistory.length > issuedTurns * 2 - 1 || cardHistory[0] !== content.manifest.opening_card_id) return false;
    const counts = new Map<string, number>();
    for (const id of cardHistory) {
      const card = this.cards.get(id);
      if (!card) return false;
      const n = (counts.get(id) ?? 0) + 1;
      if (n > (card.maxPerRun ?? Infinity)) return false;
      counts.set(id, n);
    }
    if (Object.keys(run.cardCounts).length !== counts.size || [...counts].some(([id, n]) => run.cardCounts[id] !== n)) return false;
    const scheduled = content.manifest.boss_schedule.filter(entry => entry.turn <= issuedTurns);
    if (!sameList(cardHistory.filter(id => this.cards.get(id)?.isBoss), scheduled.map(entry => entry.card_id))
      || scheduled.some(entry => {
        const index = cardHistory.indexOf(entry.card_id);
        return index < entry.turn - 1 || index > (entry.turn - 1) * 2;
      })) return false;
    const current = currentCardId === null ? null : this.cards.get(currentCardId);
    const fixed = turn === 1 ? content.manifest.opening_card_id : scheduled.find(entry => entry.turn === turn)?.card_id;
    if (currentCardId !== null && (!current || cardHistory[cardHistory.length - 1] !== currentCardId || !cardMeetsGate(current, run, identity)
      || (fixed ? currentCardId !== fixed : current.isBoss || currentCardId === content.manifest.opening_card_id)
      || (run.redrawnThisTurn && (current.arc || current.isGolden || current.isBoss || !run.relics.some(id => charged.some(relic => relic.id === id
        && relic.rules?.some(rule => rule.kind === 'redraw_normal') && run.relicCharges[id] < relic.passiveHooks!.charges!.max)))))) return false;

    const queued = run.pendingInjectedCards;
    let usedPlaces = 0;
    for (const [index, id] of queued.entries()) {
      const card = this.cards.get(id);
      if (!card || card.isBoss || counts.has(id) || (!card.isGolden && (!card.injectionOnly || !card.arc || index !== 0))
        || !cardMeetsGate(card, run, identity)) return false;
      usedPlaces += card.arc ? card.arc.length - card.arc.beat + 1 : 1;
    }
    if (usedPlaces > injectionCapacity(turn + Number(!draft), content)) return false;
    const continuations = content.cards.filter(card => card.injectionOnly && card.arc && cardMeetsGate(card, run, identity));
    if (continuations.length > 1 || (continuations[0]?.id ?? null)
      !== (current?.injectionOnly ? current.id : this.cards.get(queued[0])?.injectionOnly ? queued[0] : null)) return false;
    const comboGold = run.activeCombos.flatMap(id => {
      const ids = content.combos.find(combo => combo.id === id)!.injectCardIds;
      return ids.some(card => counts.has(card) || queued.includes(card)) ? ids : [];
    });
    if (!sameList([...cardHistory, ...queued].filter(id => this.cards.get(id)?.isGolden), comboGold)) return false;

    if (turn === 1) return lastOutcome === null && !run.recentOutcomes?.length && currentCardId === content.manifest.opening_card_id
      && run.relics.length === 0 && queued.length === 0 && !run.statLock && !run.revivedOnce && !run.emergencyRechargeUsed
      && SWIPE_STATS.every(key => run.stats[key] === identity.initialStats[key]);
    const settledTurn = turn - Number(Boolean(current || draft));
    const settledIssue = cardHistory.length - Number(Boolean(current)) - Number(run.redrawnThisTurn);
    const settledCard = this.cards.get(cardHistory[settledIssue - 1]);
    if (!lastOutcome || !settledCard || lastOutcome.turn !== settledTurn || lastOutcome.cardId !== settledCard.id
      || lastOutcome.key !== `${run.runId}:c:${settledIssue}` || lastOutcome.portraitKey !== settledCard.portraitKey
      || lastOutcome.speakerName !== settledCard.speakerName || (fixed && settledTurn === turn && settledCard.id !== fixed)
      || SWIPE_STATS.some(key => !int(lastOutcome.statsAfter[key] - (lastOutcome.delta[key] ?? 0), 0, 100))) return false;
    const recent = run.recentOutcomes;
    if (recent && (!recent.length || recent.some((entry, index) => entry.turn !== settledTurn - recent.length + index + 1))) return false;
    const outcomeDeath = lastOutcome.deathId === null ? null : content.deaths.find(death => death.id === lastOutcome.deathId);
    if ((lastOutcome.deathId !== null && (!outcomeDeath || outcomeDeath.triggerEdge === 'victory'))
      || (lastOutcome.kind === 'peril') !== Boolean(outcomeDeath)) return false;
    const justRevived = Boolean(outcomeDeath && !pendingRevive && (!ended || ended.victory));
    if (justRevived ? !run.revivedOnce : SWIPE_STATS.some(key => run.stats[key] !== lastOutcome.statsAfter[key])) return false;
    if (pendingRevive) return !run.revivedOnce && pendingRevive.deathId === outcomeDeath?.id
      && pendingRevive.deathName === outcomeDeath.name && pendingRevive.epitaph === outcomeDeath.epitaph
      && pendingRevive.triggerStat === outcomeDeath.triggerStat && pendingRevive.triggerEdge === outcomeDeath.triggerEdge;
    if (!ended) return true;
    const ending = content.deaths.find(entry => entry.id === ended.deathId);
    return ending !== undefined && ending.name === ended.deathName && ending.epitaph === ended.epitaph
      && (ended.victory ? ending.triggerEdge === 'victory' && turn === 30 : ending === outcomeDeath)
      && ended.turnsSurvived === turn && ended.maxAct === run.act && ended.finalYear === run.year && ended.identityTitle === identity.title
      && sameList(ended.relicIds, run.relics) && sameList(ended.activeCombos, run.activeCombos)
      && ended.earnedTitles.every(({ id, name }) => run.earnedTitleIds.includes(id) && content.titles.some(title => title.id === id && title.name === name))
      && SWIPE_STATS.every(key => ended.finalStats[key] === run.stats[key])
      && ended.reputationEarned === turn + (ended.victory ? 24 : 0) + 6 * Math.min(3, run.activeCombos.length);
  }

  private inspect(raw: string): Slot {
    const damaged: Slot = { ...EMPTY_SLOT, raw, status: 'damaged' };
    try {
      const saved: unknown = JSON.parse(raw);
      if (!object(saved) || !int(saved.generation, 1) || typeof saved.contentVersion !== 'string') return damaged;
      const { format, generation, contentVersion, run, checksum } = saved;
      const head: Slot = { raw, generation, status: 'incompatible', legacyEnding: null };
      if (int(format, 3)) return head;
      if ((format !== 1 && format !== 2) || !object(run) || typeof checksum !== 'string') return damaged;
      if (sha256Json(format === 1 ? run : { format, generation, contentVersion, run }) !== checksum) return damaged;
      if (format === 1) {
        if (!isLegacyRun(run)) return int(run.version, 2) ? head : damaged;
        if (run.ended) head.legacyEnding = { runId: run.runId, seed: run.seed, identityId: run.identityId, summary: run.ended };
        return head;
      }
      if (contentVersion !== this.content.manifest.content_version || int(run.version, 3)) return head;
      return this.checkRun(run) ? { ...head, status: 'ready' } : damaged;
    } catch { return damaged; }
  }

  private scanSlots(): SlotIndex | null {
    try {
      for (const index of [0, 1] as const) {
        const raw = this.storage.getItem(RUN_KEYS[index]) || null;
        if (raw !== this.slots[index].raw) this.slots[index] = raw === null ? EMPTY_SLOT : this.inspect(raw);
      }
      const [a, b] = this.slots;
      const index = a.generation > b.generation || (a.generation === b.generation && a.status === 'incompatible' && b.status !== 'incompatible') ? 0 : 1;
      if (this.slots[index].generation > 0) {
        this.readStatus = this.slots[index].status;
        return index;
      }
      this.readStatus = a.status === 'damaged' || b.status === 'damaged' ? 'damaged' : 'empty';
    } catch { this.readStatus = 'unavailable'; }
    return null;
  }

  readRun(): RunReadResult {
    const head = this.scanSlots();
    const slot = head === null ? EMPTY_SLOT : this.slots[head];
    return {
      status: this.readStatus,
      run: slot.status === 'ready' ? JSON.parse(slot.raw!).run : null,
      legacyEnding: slot.legacyEnding ? JSON.parse(JSON.stringify(slot.legacyEnding)) : null,
    };
  }

  writeRun(run: SwipeRunSnapshot, overwriteAcknowledged = false): boolean {
    if (this.readOnly) return false;
    const head = this.scanSlots();
    if (this.readStatus === 'unavailable' || (!overwriteAcknowledged && (this.readStatus === 'damaged' || this.readStatus === 'incompatible'))) return false;
    if (head !== null && this.readStatus === 'ready' && !overwriteAcknowledged && JSON.parse(this.slots[head].raw!).run.runId !== run.runId) return false;
    const target = head === 0 || (head === null && this.slots[0].status === 'damaged' && this.slots[1].status === 'empty') ? 1 : 0;
    const generation = head === null ? 1 : this.slots[head].generation + 1;
    if (!int(generation, 1) || !this.checkRun(run)) return false;
    try {
      const payload = { format: 2, generation, contentVersion: this.content.manifest.content_version, run };
      const raw = JSON.stringify({ ...payload, checksum: sha256Json(payload) });
      if (this.writeVerified(RUN_KEYS[target], raw)) {
        this.slots[target] = { raw, generation, status: 'ready', legacyEnding: null };
        this.readStatus = 'ready';
        return true;
      }
    } catch { /* 不清除前一头槽；重读确认未知的写入。 */ }
    this.readStatus = 'unavailable';
    return false;
  }

  clearRun(): void {
    if (this.readOnly) return;
    const head = this.scanSlots();
    if (this.readStatus === 'unavailable') return;
    const first = head === 0 ? 1 : 0;
    try {
      for (const index of [first, first === 0 ? 1 : 0] as const) {
        if (this.slots[index].status === 'empty') continue;
        if (!this.writeVerified(RUN_KEYS[index], '')) { this.readStatus = 'unavailable'; return; }
        this.slots[index] = EMPTY_SLOT;
      }
      this.readStatus = 'empty';
    } catch { this.readStatus = 'unavailable'; }
  }

  private emptyCodex(): ReignsCodexSnapshot {
    return { version: 2, runsCompleted: 0, victories: 0, bestTurns: 0, totalTurns: 0, reputation: 0,
      unlockedDeaths: [], unlockedRelics: [...this.initialRelics], unlockedCombos: [], unlockedTitles: [], unlockedTalentIds: [] };
  }

  private loadCodex(): CodexLoad {
    let raw: string | null;
    let recovered = false;
    try {
      raw = this.storage.getItem(CODEX_KEY) || null;
      const backup = parse(this.storage.getItem(CODEX_BACKUP_KEY), isCodexBackup);
      // 旧备份保护的是原始字节；验证之前不能投影成 v2 图鉴。
      if (backup && raw !== backup.raw && (raw === null || sha256Json(raw) !== backup.expected)
        && sha256Json([backup.raw, backup.expected]) === backup.checksum) {
        raw = backup.raw;
        recovered = true;
      }
    } catch { return { codex: this.emptyCodex(), raw: null, recovered: false, receipt: {}, warning: '无法读取本机图鉴。' }; }
    const value = parse(raw, isCodex);
    if (!value) return { codex: this.emptyCodex(), raw, recovered, receipt: {}, warning: raw === null ? null : '本机图鉴无法识别，原记录已保留。' };
    const { runsCompleted, victories, bestTurns, totalTurns, reputation, unlockedDeaths = [], unlockedRelics = [], unlockedCombos = [],
      unlockedTitles = [], unlockedTalentIds = [], lastRecordedRunId, lastEndingHash, recordedEndings, claimedBonusRunIds } = value;
    if (value.version === 2 && unlockedTalentIds.some(id => !this.content.manifest.talents.some(
      talent => talent.id === id && talent.requires.every(required => unlockedTalentIds.includes(required))))) {
      return { codex: this.emptyCodex(), raw, recovered, receipt: {}, warning: '本机改装记录无法识别，原记录已保留。' };
    }
    const storedIdentity = value.preferredIdentityId;
    const preferredIdentityId = typeof storedIdentity === 'string' && unlockedIdentity(storedIdentity, unlockedTalentIds, this.content)
      ? storedIdentity : null;
    return { raw, recovered, warning: null, receipt: { lastRecordedRunId, lastEndingHash, recordedEndings, claimedBonusRunIds }, codex: {
      version: 2, runsCompleted, victories, bestTurns, totalTurns, reputation,
      unlockedDeaths: [...new Set(unlockedDeaths)], unlockedRelics: [...new Set([...unlockedRelics, ...this.initialRelics])],
      unlockedCombos: [...new Set(unlockedCombos)], unlockedTitles: [...new Set(unlockedTitles)],
      unlockedTalentIds: value.version === 1 ? [] : [...new Set(unlockedTalentIds)],
      ...(value.version === 2 && storedIdentity !== undefined && { preferredIdentityId }),
    } };
  }

  private writeVerified(key: string, raw: string): boolean {
    this.storage.setItem(key, raw);
    return (this.storage.getItem(key) ?? '') === raw;
  }

  private writeCodex(previous: CodexLoad, next: ReignsCodexSnapshot, receipt: CodexReceipt): boolean {
    try {
      // 先恢复主本，才可替换当前唯一的正确备份。
      if (previous.recovered && !this.writeVerified(CODEX_KEY, previous.raw ?? '')) return false;
      const raw = JSON.stringify({ ...next, ...receipt });
      const expected = sha256Json(raw);
      const backup = JSON.stringify({ raw: previous.raw, expected, checksum: sha256Json([previous.raw, expected]) });
      return this.writeVerified(CODEX_BACKUP_KEY, backup) && this.writeVerified(CODEX_KEY, raw);
    } catch { return false; }
  }

  readCodex(runId?: string): CodexReadResult {
    const { codex, warning, receipt } = this.loadCodex();
    let endingRecorded = false;
    if (runId !== undefined) {
      endingRecorded = hasEnding(receipt, runId);
      if (!endingRecorded && (receipt.lastEndingHash !== undefined || receipt.recordedEndings?.length)) {
        const head = this.scanSlots();
        const legacy = head === null ? null : this.slots[head].legacyEnding;
        if (legacy?.runId === runId) endingRecorded = hasEnding(receipt, runId, endingHash(legacy.summary));
      }
    }
    return { codex, warning, endingRecorded, bonusClaimed: runId !== undefined && Boolean(receipt.claimedBonusRunIds?.includes(runId)) };
  }

  recordEnding(ending: SwipeEndingSummary, runId: string) {
    const previous = this.loadCodex();
    const { codex, warning, receipt } = previous;
    const skip = { codex, isNewDeath: false, newTitleIds: [] as string[], warning };
    if (warning || this.readOnly) return { ...skip, warning: warning ?? '当前只能查看图鉴，不能写入结局。' };
    const { run, legacyEnding } = this.readRun();
    const saved = run?.runId === runId ? run.ended : legacyEnding?.runId === runId ? legacyEnding.summary : null;
    if (!saved || sha256Json(saved) !== sha256Json(ending)) return { ...skip, warning: '已保存的结局与当前号外不一致，未记入图鉴。' };
    const hash = endingHash(saved);
    if (hasEnding(receipt, runId, legacyEnding ? hash : undefined)) return skip;
    const recordedEndings = receipt.recordedEndings ?? (receipt.lastEndingHash === undefined ? []
      : [{ runId: receipt.lastRecordedRunId, hash: receipt.lastEndingHash }]);
    const isNewDeath = !codex.unlockedDeaths.includes(saved.deathId);
    const newTitleIds = saved.earnedTitles.map(title => title.id).filter(id => !codex.unlockedTitles.includes(id));
    const next: ReignsCodexSnapshot = {
      ...codex,
      runsCompleted: codex.runsCompleted + 1, victories: codex.victories + Number(saved.victory),
      bestTurns: Math.max(codex.bestTurns, saved.turnsSurvived), totalTurns: codex.totalTurns + saved.turnsSurvived,
      reputation: codex.reputation + saved.reputationEarned,
      unlockedDeaths: isNewDeath ? [...codex.unlockedDeaths, saved.deathId] : codex.unlockedDeaths,
      unlockedCombos: [...new Set([...codex.unlockedCombos, ...saved.activeCombos])], unlockedTitles: [...codex.unlockedTitles, ...newTitleIds],
    };
    if (int(next.runsCompleted) && int(next.totalTurns) && int(next.reputation) && this.writeCodex(previous, next, {
      ...receipt, lastRecordedRunId: runId, lastEndingHash: hash, recordedEndings: [...recordedEndings, { runId, hash }],
    })) return { codex: next, isNewDeath, newTitleIds, warning: null };
    return { ...skip, warning: '无法确认结局已记入图鉴，请重新读取记录。' };
  }

  unlockRelic(relicId: string, cost: number) {
    const previous = this.loadCodex();
    const { codex, warning, receipt } = previous;
    if (this.readOnly) return { codex, unlocked: false, warning: '当前为只读模式，无法解锁奇物。' };
    const relic = this.content.relics.find(entry => entry.id === relicId);
    if (warning || !relic || cost !== relic.unlockCost || codex.unlockedRelics.includes(relicId) || codex.reputation < cost) {
      return { codex, unlocked: false, warning };
    }
    const next = { ...codex, reputation: codex.reputation - cost, unlockedRelics: [...codex.unlockedRelics, relicId] };
    return this.writeCodex(previous, next, receipt) ? { codex: next, unlocked: true, warning: null }
      : { codex, unlocked: false, warning: '无法确认奇物已解锁，请重新读取图鉴。' };
  }

  buyTalent(id: TalentId) {
    const previous = this.loadCodex();
    const { codex, warning, receipt } = previous;
    if (this.readOnly) return { codex, purchased: false, warning: '当前为只读模式，无法购买改装。' };
    const talent = this.content.manifest.talents.find(entry => entry.id === id);
    if (warning || !talent || codex.unlockedTalentIds.includes(id) || codex.reputation < talent.cost
      || !talent.requires.every(required => codex.unlockedTalentIds.includes(required))) return { codex, purchased: false, warning };
    const next = { ...codex, reputation: codex.reputation - talent.cost, unlockedTalentIds: [...codex.unlockedTalentIds, id] };
    return this.writeCodex(previous, next, receipt) ? { codex: next, purchased: true, warning: null }
      : { codex, purchased: false, warning: '无法确认改装已购买，请重新读取图鉴。' };
  }

  setPreferredIdentityId(identityId: string | null) {
    const previous = this.loadCodex();
    const { codex, warning, receipt } = previous;
    if (warning || this.readOnly) return { codex, warning: warning ?? '当前为只读模式，无法更改开局身份。' };
    if (identityId !== null && !unlockedIdentity(identityId, codex.unlockedTalentIds, this.content)) {
      return { codex, warning: '该身份尚未解锁或已不可用。' };
    }
    if ((codex.preferredIdentityId ?? null) === identityId) return { codex, warning: null };
    const next = { ...codex, preferredIdentityId: identityId };
    return this.writeCodex(previous, next, receipt) ? { codex: next, warning: null }
      : { codex, warning: '无法确认开局身份已保存，请重新读取图鉴。' };
  }

  claimBonusReputation(runId: string, amount: number) {
    const previous = this.loadCodex();
    const { codex, warning, receipt } = previous;
    const skip = { codex, claimed: false, warning };
    if (warning || this.readOnly) return { ...skip, warning: warning ?? '当前为只读模式，无法领取双倍声望。' };
    const { run } = this.readRun();
    if (!run?.ended || run.runId !== runId || !hasEnding(receipt, runId) || run.ended.reputationEarned !== amount || !int(amount, 1)) {
      return { ...skip, warning: '当前没有可翻倍的已入账号外。' };
    }
    const prior = receipt.claimedBonusRunIds ?? [];
    if (prior.includes(runId)) return skip;
    const reputation = codex.reputation + amount;
    if (!int(reputation)) return { ...skip, warning: '领取后会超过声望上限，无法领取双倍声望。' };
    const next = { ...codex, reputation };
    return this.writeCodex(previous, next, { ...receipt, claimedBonusRunIds: [...prior.slice(1 - BONUS_RECEIPT_LIMIT), runId] })
      ? { codex: next, claimed: true, warning: null } : { ...skip, warning: '无法确认双倍声望已领取，请重新读取图鉴。' };
  }
}
