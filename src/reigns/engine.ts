import { DomainError } from '../game/core/engine/DomainError';
import { Mulberry32, uniformInt } from '../game/core/engine/RandomSource';
import { sampleWeighted } from '../game/core/engine/WeightedSampler';
import { MEGAPHONE_MODES, RECENT_OUTCOME_LIMIT, SWIPE_STAT_LABELS, SWIPE_STATS } from './types';
import type {
  Act, ActiveCardView, BoostTag, ChoiceAction, ChoiceProjection, ChoiceView, DeathDef, DeltaTraceStep, DraftState,
  GuardTag, IdentityStarterDef, InitialRunOptions, InteractionKey, MegaphoneMode, MegaphoneOverride, ReignsContentBundle,
  RelicAction, RelicActionView, RelicRule, StatDelta, StatEdge, SwipeCardDef, SwipeChoice, SwipeCondition,
  SwipeEndingSummary, SwipeRunSnapshot, SwipeStat, SwipeStats, TalentEffect, TalentId,
} from './types';

export const cardKey = (run: SwipeRunSnapshot): InteractionKey => `${run.runId}:c:${run.cardHistory.length}`;
export const draftKey = (run: SwipeRunSnapshot): InteractionKey => `${run.runId}:d:${run.turn}`;
export const reviveKey = (run: SwipeRunSnapshot): InteractionKey => `${run.runId}:r:${run.turn}`;
export const endingKey = (run: SwipeRunSnapshot): InteractionKey => `${run.runId}:e`;
export const actForTurn = (turn: number): Act => turn <= 10 ? 1 : turn <= 20 ? 2 : 3;
export const isRunSeed = (seed: number): boolean => Number.isInteger(seed) && seed >= 0 && seed <= 0xffffffff;

export function getDangerStats(stats: SwipeStats): SwipeStat[] {
  return SWIPE_STATS.filter(stat => stats[stat] <= 15 || stats[stat] >= 85);
}

function talentAmount(ids: readonly TalentId[], kind: Exclude<TalentEffect['kind'], 'unlock_identity'>, content: ReignsContentBundle): number {
  for (const talent of content.manifest.talents) {
    if (talent.effect.kind === kind && ids.includes(talent.id)) return talent.effect.amount;
  }
  return 0;
}

export function unlockedIdentity(id: string, talents: readonly TalentId[], content: ReignsContentBundle): boolean {
  if (!content.identities.some(identity => identity.id === id)) return false;
  const unlock = content.manifest.talents.find(({ effect }) => effect.kind === 'unlock_identity' && effect.identityId === id);
  return !unlock || talents.includes(unlock.id);
}

export function megaphoneCap(run: SwipeRunSnapshot, content: ReignsContentBundle): number {
  return content.megaphone.maxCharge + talentAmount(run.rules.talentIds, 'charge_cap', content);
}

export function relicSlotLimit(run: SwipeRunSnapshot, content: ReignsContentBundle): number {
  return 3 + talentAmount(run.rules.talentIds, 'extra_starter_pick', content);
}

export function defaultRelics(content: ReignsContentBundle): string[] {
  return content.relics.filter(relic => relic.unlockCost === 0).map(relic => relic.id).sort();
}

export function evaluateSwipeCondition(
  condition: SwipeCondition | undefined,
  run: SwipeRunSnapshot,
  identity: IdentityStarterDef,
): boolean {
  if (!condition) return true;
  switch (condition.op) {
    case 'all': return condition.conditions.every(child => evaluateSwipeCondition(child, run, identity));
    case 'any': return condition.conditions.some(child => evaluateSwipeCondition(child, run, identity));
    case 'not': return !evaluateSwipeCondition(condition.condition, run, identity);
    case 'has': {
      const ids = condition.collection === 'combos' ? run.activeCombos : run[condition.collection];
      return ids.includes(condition.id);
    }
    case 'is': {
      const value = condition.field === 'region' ? run.region : condition.field === 'caste' ? identity.caste : identity.id;
      return value === condition.value;
    }
    case 'compare': {
      const { field, comparator, value } = condition;
      const actual = field === 'act' || field === 'turn' ? run[field] : run.stats[field];
      switch (comparator) {
        case 'eq': return actual === value;
        case 'ne': return actual !== value;
        case 'lt': return actual < value;
        case 'lte': return actual <= value;
        case 'gt': return actual > value;
        case 'gte': return actual >= value;
      }
    }
  }
}

function identityFor(run: SwipeRunSnapshot, content: ReignsContentBundle): IdentityStarterDef {
  const identity = content.identities.find(entry => entry.id === run.identityId);
  if (!identity) throw new DomainError('REIGNS_UNKNOWN_IDENTITY', run.identityId);
  return identity;
}

function cardById(id: string, content: ReignsContentBundle): SwipeCardDef {
  const card = content.cards.find(entry => entry.id === id);
  if (!card) throw new DomainError('REIGNS_UNKNOWN_CARD', id);
  return card;
}

function draftRelics(run: SwipeRunSnapshot, rng: Mulberry32, previousOffers?: readonly string[]): string[] {
  const pool: string[] = [];
  let fallback: string[] | undefined;
  for (const id of run.rules.unlockedRelicIds) {
    if (run.relics.includes(id)) continue;
    if (previousOffers?.includes(id)) (fallback ??= []).push(id);
    else pool.push(id);
  }
  const offers: string[] = [];
  drawRelicOffers(pool, offers, rng);
  if (fallback && offers.length < 3) drawRelicOffers(fallback, offers, rng);
  return offers;
}

function drawRelicOffers(pool: string[], offers: string[], rng: Mulberry32): void {
  for (let i = 0; offers.length < 3 && i < pool.length; i++) {
    const selected = uniformInt(i, pool.length - 1, rng);
    offers.push(pool[selected]);
    pool[selected] = pool[i];
  }
}

export function yearForTurn(turn: number, identity: IdentityStarterDef, content: ReignsContentBundle): number {
  let beforeTurn = 1;
  let beforeYear = identity.startYear;
  let afterTurn: number = content.manifest.total_cards_target;
  let afterYear = 1645;
  for (const boss of content.manifest.boss_schedule) {
    if (boss.turn === turn) return boss.year;
    if (boss.turn < turn && boss.turn >= beforeTurn) {
      beforeTurn = boss.turn;
      beforeYear = boss.year;
    } else if (boss.turn > turn && boss.turn <= afterTurn) {
      afterTurn = boss.turn;
      afterYear = boss.year;
    }
  }
  return afterTurn === beforeTurn ? beforeYear
    : Math.round(beforeYear + (afterYear - beforeYear) * (turn - beforeTurn) / (afterTurn - beforeTurn));
}

function syncTurn(next: SwipeRunSnapshot, turn: number, identity: IdentityStarterDef, content: ReignsContentBundle): void {
  next.turn = turn;
  next.act = actForTurn(turn);
  next.year = yearForTurn(turn, identity, content);
}

function cardCount(run: SwipeRunSnapshot, id: string): number {
  return Object.prototype.hasOwnProperty.call(run.cardCounts, id) ? run.cardCounts[id] : 0;
}

function hijackFor(card: SwipeCardDef, run: SwipeRunSnapshot) {
  return card.hijacks?.find(rule => run.relics.includes(rule.relicId)
    && (rule.requiresComboId === undefined || run.activeCombos.includes(rule.requiresComboId)));
}

export function injectionCapacity(nextTurn: number, content: ReignsContentBundle): number {
  let places = content.manifest.total_cards_target - nextTurn + 1;
  for (const boss of content.manifest.boss_schedule) if (boss.turn >= nextTurn) places--;
  return Math.max(0, places);
}

function activateCombos(next: SwipeRunSnapshot, previous: SwipeRunSnapshot, content: ReignsContentBundle,
  nextTurn: number, notes?: string[],
): void {
  let remaining = injectionCapacity(nextTurn, content);
  for (const id of next.pendingInjectedCards) {
    const arc = cardById(id, content).arc;
    remaining -= arc ? arc.length - arc.beat + 1 : 1;
  }
  for (const combo of content.combos) {
    if (next.activeCombos.includes(combo.id) || !combo.requireRelics.every(id => next.relics.includes(id))
      || (combo.requireAnyRelic?.length && !combo.requireAnyRelic.some(id => next.relics.includes(id)))
      || next.usedMegaphoneCount < (combo.minMegaphoneUses ?? 0)) continue;
    if (next.activeCombos === previous.activeCombos) next.activeCombos = [...previous.activeCombos];
    if (next.earnedTitleIds === previous.earnedTitleIds) next.earnedTitleIds = [...previous.earnedTitleIds];
    next.activeCombos.push(combo.id);
    next.earnedTitleIds.push(combo.titleId);
    const canEnqueue = combo.injectCardIds.length <= remaining;
    if (canEnqueue) {
      if (next.pendingInjectedCards === previous.pendingInjectedCards) next.pendingInjectedCards = [...previous.pendingInjectedCards];
      next.pendingInjectedCards.push(...combo.injectCardIds);
      remaining -= combo.injectCardIds.length;
    }
    for (const [id, bonus] of Object.entries(combo.effects?.bonusRelicCharges ?? {})) {
      const charges = content.relics.find(relic => relic.id === id)?.passiveHooks?.charges;
      if (!charges || !next.relics.includes(id)) continue;
      const charged = Math.min(charges.max, next.relicCharges[id] + bonus);
      if (charged === next.relicCharges[id]) continue;
      if (next.relicCharges === previous.relicCharges) next.relicCharges = { ...previous.relicCharges };
      next.relicCharges[id] = charged;
      notes?.push(`${charges.label}补回 ${charged - previous.relicCharges[id]} 格。`);
    }
    const recharged = addCharge(next, 1, content);
    notes?.push(`激活羁绊「${combo.name}」${recharged ? '，大喇叭即时回电1格' : ''}${canEnqueue ? '。' : '，本局来不及加演。'}`);
  }
}

export function cardMeetsGate(card: SwipeCardDef, run: SwipeRunSnapshot, identity: IdentityStarterDef): boolean {
  return (card.act === undefined || card.act === run.act) && (card.region === undefined || card.region === run.region)
    && evaluateSwipeCondition(card.condition, run, identity);
}

function canIssue(card: SwipeCardDef, run: SwipeRunSnapshot, identity: IdentityStarterDef): boolean {
  return cardCount(run, card.id) < (card.maxPerRun ?? Infinity) && cardMeetsGate(card, run, identity);
}

function isOrdinary(card: SwipeCardDef, content: ReignsContentBundle): boolean {
  return !card.isBoss && !card.isGolden && !card.injectionOnly && card.id !== content.manifest.opening_card_id;
}

type DrawCandidate = { id: string; weight: number; cooling: boolean };
function ordinaryCandidates(run: SwipeRunSnapshot, identity: IdentityStarterDef, content: ReignsContentBundle,
  excluding?: string,
): DrawCandidate[] {
  const candidates: DrawCandidate[] = [];
  const allowRoot = excluding === undefined && run.turn >= 3 && run.turn <= 18 && run.pendingInjectedCards.length === 0;
  for (const card of content.cards) {
    if (card.id === excluding || card.weight <= 0 || !isOrdinary(card, content) || (!allowRoot && card.arc)
      || !canIssue(card, run, identity)) continue;
    const hijack = hijackFor(card, run);
    const multiplier = hijack === undefined ? 1
      : content.relics.find(relic => relic.id === hijack.relicId)?.passiveHooks?.hijackWeightMultiplier ?? 1;
    const cooling = (card.cooldownCards ?? 0) > 0
      && run.cardHistory.lastIndexOf(card.id) >= Math.max(0, run.cardHistory.length - card.cooldownCards!);
    candidates.push({ id: card.id, weight: card.weight * multiplier, cooling });
  }
  return candidates;
}

function issueCard(next: SwipeRunSnapshot, id: string): void {
  next.cardCounts = { ...next.cardCounts, [id]: cardCount(next, id) + 1 };
  next.cardHistory = [...next.cardHistory, id];
  next.currentCardId = id;
}

function weightedIssue(next: SwipeRunSnapshot, candidates: DrawCandidate[]): void {
  if (!candidates.length) throw new DomainError('REIGNS_NO_ELIGIBLE_CARD', `Turn ${next.turn}`);
  const hasReadyCard = candidates.some(entry => !entry.cooling);
  const rng = Mulberry32.restore(next.prng);
  issueCard(next, sampleWeighted(candidates, entry => hasReadyCard && entry.cooling ? 0 : entry.weight, rng).id);
  next.prng = rng.exportState();
}

function drawCard(next: SwipeRunSnapshot, identity: IdentityStarterDef, content: ReignsContentBundle): void {
  const fixed = next.turn === 1 ? content.manifest.opening_card_id
    : content.manifest.boss_schedule.find(entry => entry.turn === next.turn)?.card_id;
  if (fixed !== undefined) {
    const card = cardById(fixed, content);
    if (card.isGolden || card.injectionOnly || !canIssue(card, next, identity)) throw new DomainError('REIGNS_INVALID_FIXED_CARD', fixed);
    issueCard(next, fixed);
    return;
  }
  const queued = next.pendingInjectedCards[0];
  if (queued !== undefined) {
    const card = cardById(queued, content);
    if (card.isBoss || (!card.injectionOnly && !card.isGolden) || !canIssue(card, next, identity)
      || next.pendingInjectedCards.indexOf(queued, 1) >= 0
      || (card.isGolden && !content.combos.some(combo => combo.injectCardIds.includes(queued) && next.activeCombos.includes(combo.id)))) {
      throw new DomainError('REIGNS_INVALID_INJECTED_CARD', queued);
    }
    next.pendingInjectedCards = next.pendingInjectedCards.slice(1);
    issueCard(next, queued);
    return;
  }
  weightedIssue(next, ordinaryCandidates(next, identity, content));
}

function megaphoneFor(card: SwipeCardDef, mode: MegaphoneMode, content: ReignsContentBundle): MegaphoneOverride {
  const explicit = card.megaphoneOverrides?.[mode];
  if (explicit) return explicit;
  const { fallbackTemplates, defaultFallback } = content.megaphone.modes[mode];
  for (const tag of card.tags) {
    if (Object.prototype.hasOwnProperty.call(fallbackTemplates, tag)) return fallbackTemplates[tag];
  }
  return defaultFallback;
}

type SelectedChoice = { choice: SwipeChoice; source: 'base' | 'hijack' | 'megaphone'; id: string };
function selectChoice(run: SwipeRunSnapshot, card: SwipeCardDef, action: ChoiceAction, content: ReignsContentBundle): SelectedChoice | null {
  if (action.side === 'megaphone') {
    return MEGAPHONE_MODES.includes(action.mode)
      ? { choice: megaphoneFor(card, action.mode, content).choice, source: 'megaphone', id: action.mode } : null;
  }
  if (action.side !== 'left' && action.side !== 'right') return null;
  const hijack = hijackFor(card, run);
  return hijack?.side === action.side ? { choice: hijack.overrideChoice, source: 'hijack', id: hijack.relicId }
    : { choice: card[action.side], source: 'base', id: card.id };
}

function riskPct(choice: SwipeChoice, run: SwipeRunSnapshot, identity: IdentityStarterDef): number {
  return choice.risk && evaluateSwipeCondition(choice.risk.when, run, identity) ? choice.risk.chancePct : 0;
}

function matchesTags(card: SwipeCardDef, tags: readonly string[]): boolean {
  return tags.some(tag => card.tags.includes(tag));
}

type Settlement = {
  stats: SwipeStats; delta: StatDelta; edges: StatEdge[]; primary: StatEdge | null; protectedBy: string | null;
  steps?: DeltaTraceStep[]; rawEdges: StatEdge[];
};
function clamp(value: number): number {
  return Math.min(100, Math.max(0, value));
}

function settle(run: SwipeRunSnapshot, card: SwipeCardDef, action: ChoiceAction, selected: SelectedChoice,
  identity: IdentityStarterDef, content: ReignsContentBundle, failed: boolean,
  steps?: DeltaTraceStep[], notes?: string[],
): Settlement {
  const base = failed ? selected.choice.risk!.failureDelta : selected.choice.delta;
  const net = { ...base };
  steps?.push({ source: selected.source, id: selected.id, delta: base });
  let scales: StatDelta | undefined;
  const scale = (rule: GuardTag | BoostTag | undefined, source: 'relic' | 'combo', id: string) => {
    if (!rule || !card.tags.includes(rule.tag)) return;
    const raw = base[rule.stat] ?? 0;
    const negative = 'scaleNegativeDelta' in rule;
    if (negative ? raw >= 0 : raw <= 0) return;
    const factor = negative ? rule.scaleNegativeDelta : rule.scalePositiveDelta;
    const previous = scales?.[rule.stat] ?? 1;
    const next = previous * factor;
    const applied = negative ? Math.max(0.50, next) : Math.min(1.45, next);
    const change = base[rule.stat]! * applied - net[rule.stat]!;
    (scales ??= {})[rule.stat] = next;
    net[rule.stat] = raw * applied;
    if (change !== 0) steps?.push({ source, id, delta: { [rule.stat]: change } });
  };
  let protection: { id: string; restore: number } | null = null;
  if (!failed) {
    for (const relic of content.relics) {
      if (!run.relics.includes(relic.id)) continue;
      scale(relic.passiveHooks?.guardTag, 'relic', relic.id);
      scale(relic.passiveHooks?.boostTag, 'relic', relic.id);
    }
    for (const combo of content.combos) {
      if (!combo.effects || !run.activeCombos.includes(combo.id)) continue;
      for (const rule of combo.effects.guardTags ?? []) scale(rule, 'combo', combo.id);
      for (const rule of combo.effects.boostTags ?? []) scale(rule, 'combo', combo.id);
    }
    for (const relic of content.relics) {
      if (!relic.rules || !run.relics.includes(relic.id)) continue;
      for (const rule of relic.rules) {
        if (rule.kind === 'protect_edge' && !protection && (run.relicCharges[relic.id] ?? 0) > 0) protection = { id: relic.id, restore: rule.restore };
        if (rule.kind !== 'add_delta' || (rule.mode !== undefined && (action.side !== 'megaphone' || action.mode !== rule.mode))
          || (rule.every !== undefined && run.turn % rule.every !== 0) || (rule.tags && !matchesTags(card, rule.tags))
          || !evaluateSwipeCondition(rule.when, run, identity)) continue;
        for (const stat of SWIPE_STATS) if (rule.delta[stat] !== undefined) net[stat] = (net[stat] ?? 0) + rule.delta[stat]!;
        steps?.push({ source: 'relic', id: relic.id, delta: rule.delta });
        notes?.push(rule.toast);
      }
    }
  }
  if (run.statLock) {
    const { stat } = run.statLock;
    const change = net[stat] ?? 0;
    if (change !== 0) steps?.push({ source: 'lock', delta: { [stat]: -change } });
    net[stat] = 0;
  }
  const stats = { ...run.stats };
  const delta: StatDelta = {};
  const rawEdges: StatEdge[] = [];
  const rounding: StatDelta | undefined = steps && {};
  const truncation: StatDelta | undefined = steps && {};
  let primary: StatEdge | null = null;
  let distance = -1;
  for (const stat of SWIPE_STATS) {
    const amount = net[stat] ?? 0;
    const rounded = amount < 0 ? -Math.round(-amount) : Math.round(amount);
    if (rounding && rounded !== amount) rounding[stat] = rounded - amount;
    const raw = run.stats[stat] + rounded;
    const after = clamp(raw);
    if (truncation && after !== raw) truncation[stat] = after - raw;
    stats[stat] = after;
    if (after !== run.stats[stat]) delta[stat] = after - run.stats[stat];
    if (after !== 0 && after !== 100) continue;
    const edge: StatEdge = { stat, edge: after === 0 ? 'min' : 'max' };
    rawEdges.push(edge);
    const overflow = Math.abs(raw - after);
    if (overflow > distance) { primary = edge; distance = overflow; }
  }
  if (rounding && Object.keys(rounding).length) steps!.push({ source: 'rounding', delta: rounding });
  if (truncation && Object.keys(truncation).length) steps!.push({ source: 'clamp', delta: truncation });
  if (protection && rawEdges.length === 1 && primary?.stat === 'physique' && primary.edge === 'min') {
    stats.physique = protection.restore;
    if (stats.physique === run.stats.physique) delete delta.physique;
    else delta.physique = stats.physique - run.stats.physique;
    steps?.push({ source: 'protect_edge', id: protection.id, delta: { physique: protection.restore } });
    notes?.push(`郎中接过这班差事，体魄回到 ${protection.restore}，护持余量用尽。`);
    return { stats, delta, rawEdges, edges: [], primary: null, protectedBy: protection.id, steps };
  }
  return { stats, delta, rawEdges, edges: rawEdges, primary, protectedBy: null, steps };
}

function updateFlags(flags: string[], choice: SwipeChoice): string[] {
  if (!choice.addFlags?.length && !choice.removeFlags?.length) return flags;
  const updated = new Set(flags);
  for (const flag of choice.addFlags ?? []) updated.add(flag);
  for (const flag of choice.removeFlags ?? []) updated.delete(flag);
  return [...updated];
}

function deathFor(edge: StatEdge, content: ReignsContentBundle): DeathDef {
  const death = content.deaths.find(entry => entry.triggerStat === edge.stat && entry.triggerEdge === edge.edge);
  if (!death) throw new DomainError('REIGNS_MISSING_STAT_DEATH', `${edge.stat}:${edge.edge}`);
  return death;
}

export function megaphoneInterval(run: SwipeRunSnapshot, content: ReignsContentBundle): number {
  let interval = content.megaphone.chargeIntervalCards;
  for (const { id, effects } of content.combos) {
    const override = effects?.megaphoneChargeIntervalOverride;
    if (override !== undefined && run.activeCombos.includes(id)) interval = Math.min(interval, override);
  }
  return interval;
}

function addCharge(next: SwipeRunSnapshot, amount: number, content: ReignsContentBundle): boolean {
  const previous = next.megaphoneCharge;
  const cap = megaphoneCap(next, content);
  next.megaphoneCharge = Math.min(cap, previous + amount);
  if (next.megaphoneCharge === cap) next.megaphoneChargeProgress = 0;
  return next.megaphoneCharge > previous;
}

function rechargeMegaphone(next: SwipeRunSnapshot, card: SwipeCardDef, content: ReignsContentBundle, notes: string[]): void {
  if (next.megaphoneCharge >= megaphoneCap(next, content)) return;
  const extra = content.relics.some(relic => next.relics.includes(relic.id)
    && relic.rules?.some(rule => rule.kind === 'charge_progress' && matchesTags(card, rule.tags)));
  const interval = megaphoneInterval(next, content);
  next.megaphoneChargeProgress += 1 + Number(extra);
  if (next.megaphoneChargeProgress >= interval) {
    next.megaphoneChargeProgress -= interval;
    addCharge(next, 1, content);
    notes.push('大喇叭充好一格电。');
  }
}

function liveCard(run: SwipeRunSnapshot): boolean {
  return run.currentCardId !== null && !run.draft && !run.pendingRevive && !run.ended;
}

function availableDraftTurn(run: SwipeRunSnapshot, content: ReignsContentBundle): DraftState['turn'] | undefined {
  return content.manifest.relic_draft_turns.find(turn => turn === run.turn && run.relics.length < relicSlotLimit(run, content));
}

export function canRerollDraft(run: SwipeRunSnapshot, source: 'free' | 'reward'): boolean {
  const { draft } = run;
  return draft !== null && !run.ended && !run.pendingRevive && draft.picksMade === 0 && !draft.rerolled
    && (source === 'free' ? run.freeDraftRerolls === 1 : !run.challengeSource && !draft.rewardUsed)
    && run.rules.unlockedRelicIds.some(id => !run.relics.includes(id) && !draft.offers.includes(id));
}

export function canTakeAllDraftRelics(run: SwipeRunSnapshot, content: ReignsContentBundle): boolean {
  return Boolean(!run.challengeSource && !run.ended && !run.pendingRevive && run.draft && !run.draft.rewardUsed
    && run.draft.picksMade === 0 && run.draft.offers.length === 3 && relicSlotLimit(run, content) - run.relics.length >= 3);
}

export function canEmergencyRecharge(run: SwipeRunSnapshot): boolean {
  return liveCard(run) && !run.challengeSource && !run.emergencyRechargeUsed && run.megaphoneCharge === 0;
}

function evaluateTitles(
  run: SwipeRunSnapshot, identity: IdentityStarterDef, victory: boolean, titles: ReignsContentBundle['titles'],
): SwipeEndingSummary['earnedTitles'] {
  const earned: SwipeEndingSummary['earnedTitles'] = [];
  for (const title of titles) {
    const qualified = title.comboId !== undefined ? run.activeCombos.includes(title.comboId)
      : (!title.requireVictory || victory) && run.turn >= (title.minTurns ?? 0)
        && run.usedMegaphoneCount >= (title.minMegaphoneUses ?? 0)
        && evaluateSwipeCondition(title.condition, run, identity);
    if (qualified && !earned.some(entry => entry.id === title.id)) earned.push({ id: title.id, name: title.name });
  }
  return earned;
}

function endRun(
  next: SwipeRunSnapshot, identity: IdentityStarterDef, death: DeathDef, victory: boolean, content: ReignsContentBundle,
): SwipeRunSnapshot {
  next.currentCardId = null;
  next.redrawnThisTurn = false;
  next.pendingRevive = null;
  const earnedTitles = evaluateTitles(next, identity, victory, content.titles);
  const previousTitleIds = next.earnedTitleIds;
  for (const { id } of earnedTitles) {
    if (next.earnedTitleIds.includes(id)) continue;
    if (next.earnedTitleIds === previousTitleIds) next.earnedTitleIds = [...previousTitleIds];
    next.earnedTitleIds.push(id);
  }
  next.ended = {
    victory,
    deathId: death.id,
    deathName: death.name,
    epitaph: death.epitaph,
    turnsSurvived: next.turn,
    maxAct: next.act,
    finalYear: next.year,
    identityTitle: identity.title,
    relicIds: next.relics,
    activeCombos: [...next.activeCombos],
    earnedTitles,
    newTitleIds: [],
    finalStats: next.stats,
    reputationEarned: next.turn + (victory ? 24 : 0) + 6 * Math.min(3, next.activeCombos.length),
    isNewDeath: false,
  };
  return next;
}

function endVictory(next: SwipeRunSnapshot, identity: IdentityStarterDef, content: ReignsContentBundle): SwipeRunSnapshot {
  const victory = content.deaths.find(entry => entry.triggerEdge === 'victory');
  if (!victory) throw new DomainError('REIGNS_MISSING_VICTORY');
  return endRun(next, identity, victory, true, content);
}

function advanceAfterChoice(next: SwipeRunSnapshot, identity: IdentityStarterDef, content: ReignsContentBundle): SwipeRunSnapshot {
  if (next.turn === next.totalTurns) return endVictory(next, identity, content);
  syncTurn(next, next.turn + 1, identity, content);
  next.redrawnThisTurn = false;
  const turn = availableDraftTurn(next, content);
  if (turn !== undefined) {
    const rng = Mulberry32.restore(next.draftPrng);
    const offers = draftRelics(next, rng);
    if (offers.length !== 3) throw new DomainError('REIGNS_NO_DRAFT_RELICS', `Turn ${turn}`);
    next.draftPrng = rng.exportState();
    next.draft = { turn, offers, picksLeft: turn === 2 && relicSlotLimit(next, content) === 4 ? 2 : 1,
      picksMade: 0, rerolled: false, rewardUsed: false };
  } else drawCard(next, identity, content);
  return next;
}

function takeRelics(run: SwipeRunSnapshot, ids: string[], draft: DraftState | null, content: ReignsContentBundle): SwipeRunSnapshot {
  const next: SwipeRunSnapshot = { ...run, relics: [...run.relics, ...ids], draft };
  for (const id of ids) {
    const relic = content.relics.find(entry => entry.id === id);
    if (!relic) throw new DomainError('REIGNS_UNKNOWN_RELIC', id);
    const charges = relic.passiveHooks?.charges;
    if (charges) {
      if (next.relicCharges === run.relicCharges) next.relicCharges = { ...run.relicCharges };
      next.relicCharges[id] = charges.initial;
    }
    for (const rule of relic.rules ?? []) if (rule.kind === 'pickup_charge') addCharge(next, rule.amount, content);
  }
  activateCombos(next, run, content, run.turn);
  if (!draft) drawCard(next, identityFor(next, content), content);
  return next;
}

function actionReason(run: SwipeRunSnapshot, card: SwipeCardDef, action: RelicAction, identity: IdentityStarterDef,
  content: ReignsContentBundle, candidates?: DrawCandidate[],
): string | null {
  const relic = run.relics.includes(action.relicId) && content.relics.find(entry => entry.id === action.relicId);
  if (!relic || !relic.rules?.some(rule => rule.kind === action.kind)) return '没有可用的这件奇物。';
  if ((run.relicCharges[relic.id] ?? 0) <= 0) return `${relic.passiveHooks!.charges!.label}已经用完。`;
  if (action.kind === 'lock_stat') {
    if (!SWIPE_STATS.includes(action.stat)) return '请选择一项指标。';
    return run.statLock ? '上一道锁还没解开。' : null;
  }
  if (!isOrdinary(card, content) || card.arc) return '固定牌、短剧和加演不能换。';
  if (run.redrawnThisTurn) return '这一幕已经换过牌。';
  return (candidates ?? ordinaryCandidates(run, identity, content, card.id)).length ? null : '这一幕没有别的牌可换。';
}

function choiceView(run: SwipeRunSnapshot, card: SwipeCardDef, action: ChoiceAction, selected: SelectedChoice,
  identity: IdentityStarterDef, content: ReignsContentBundle, exact: boolean, showPct: boolean,
): ChoiceView {
  const { choice } = selected;
  const { delta, edges, protectedBy } = settle(run, card, action, selected, identity, content, false);
  const pct = riskPct(choice, run, identity);
  const marks: Extract<ChoiceView['impact'], { kind: 'signal' }>['marks'] = {};
  if (!exact) {
    for (const stat of SWIPE_STATS) {
      const value = delta[stat] ?? 0;
      if (value) marks[stat] = { direction: value > 0 ? 'up' : 'down',
        size: choice.previewHint === 'hidden' ? 'hidden' : Math.abs(value) >= 10 ? 'large' : 'small' };
    }
  }
  return { label: choice.label, impact: exact ? { kind: 'exact', delta } : { kind: 'signal', marks }, boundary: edges,
    risk: choice.risk ? { warning: pct === 100 ? `兑现旧承诺就会退场。${choice.risk.warning}` : choice.risk.warning,
      armed: pct > 0, ...(showPct && pct > 0 ? { chancePct: pct } : {}) } : null, protectedBy };
}

/** 只推进明确提交；无效、过时或未持有资源的命令返回原快照。 */
export class SwipeEngine {
  static rollIdentity(seed: number, content: ReignsContentBundle, talents: readonly TalentId[]): IdentityStarterDef {
    if (!isRunSeed(seed)) throw new DomainError('INVALID_SEED');
    const pool = content.identities.filter(entry => unlockedIdentity(entry.id, talents, content))
      .sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    return pool[uniformInt(0, pool.length - 1, new Mulberry32((seed ^ 0xc2b2ae35) >>> 0))];
  }

  static createInitialRun({ runId, seed, identityId, rules, challengeSource }: InitialRunOptions,
    content: ReignsContentBundle,
  ): SwipeRunSnapshot {
    if (!isRunSeed(seed)) throw new DomainError('INVALID_SEED');
    const identity = content.identities.find(entry => entry.id === identityId);
    if (!runId || !identity || (!challengeSource && !unlockedIdentity(identityId, rules.talentIds, content))) {
      throw new DomainError('REIGNS_INVALID_START', identityId);
    }
    if (challengeSource && (challengeSource.version !== 3 || challengeSource.seed !== seed || challengeSource.identityId !== identityId
      || challengeSource.contentVersion !== content.manifest.content_version)) throw new DomainError('REIGNS_INVALID_CHALLENGE');
    const initialRelics = defaultRelics(content);
    const unlockedRelicIds = challengeSource ? initialRelics : [...new Set([...initialRelics, ...rules.unlockedRelicIds])].sort();
    const talentIds = challengeSource ? [] : [...new Set(rules.talentIds)].sort();
    if (unlockedRelicIds.some(id => !content.relics.some(relic => relic.id === id)) || talentIds.some(id => {
      const talent = content.manifest.talents.find(entry => entry.id === id);
      return !talent || !talent.requires.every(required => talentIds.includes(required));
    })) throw new DomainError('REIGNS_INVALID_RUN_RULES');
    const next: SwipeRunSnapshot = {
      version: 2, runId, seed, prng: new Mulberry32(seed).exportState(),
      draftPrng: new Mulberry32((seed ^ 0x9e3779b9) >>> 0).exportState(),
      riskPrng: new Mulberry32((seed ^ 0x85ebca6b) >>> 0).exportState(),
      identityId, region: identity.region, act: 1, turn: 1, totalTurns: 30, year: identity.startYear,
      rules: { unlockedRelicIds, talentIds }, stats: { ...identity.initialStats },
      relics: [], relicCharges: {}, activeCombos: [], earnedTitleIds: [], flags: [],
      megaphoneCharge: content.megaphone.initialCharge + talentAmount(talentIds, 'initial_charge', content),
      megaphoneChargeProgress: 0, usedMegaphoneCount: 0, emergencyRechargeUsed: false,
      cardHistory: [], cardCounts: {}, pendingInjectedCards: [], currentCardId: null,
      draft: null, redrawnThisTurn: false, statLock: null,
      freeDraftRerolls: talentAmount(talentIds, 'free_draft_reroll', content) === 1 ? 1 : 0,
      revivedOnce: false, pendingRevive: null, challengeSource: challengeSource && { ...challengeSource },
      lastOutcome: null, recentOutcomes: [], ended: null,
    };
    drawCard(next, identity, content);
    return next;
  }

  static buildActiveCardView(run: SwipeRunSnapshot, content: ReignsContentBundle): ActiveCardView | null {
    if (!liveCard(run)) return null;
    const card = cardById(run.currentCardId!, content);
    const identity = identityFor(run, content);
    const hijack = hijackFor(card, run);
    const hijackingRelic = hijack && content.relics.find(entry => entry.id === hijack.relicId);
    const relicActions: RelicActionView[] = [];
    let exact = false;
    let showPct = false;
    const addAction = (action: RelicAction) => {
      const reason = actionReason(run, card, action, identity, content);
      relicActions.push({ action, enabled: reason === null, reason });
    };
    for (const relic of content.relics) {
      if (!run.relics.includes(relic.id)) continue;
      for (const rule of relic.rules ?? []) {
        if (rule.kind === 'precise_preview') exact = true;
        if (rule.kind === 'risk_scan' && matchesTags(card, rule.tags)) showPct = true;
        if (rule.kind === 'redraw_normal') addAction({ kind: rule.kind, relicId: relic.id });
        if (rule.kind === 'lock_stat') for (const stat of SWIPE_STATS) addAction({ kind: rule.kind, relicId: relic.id, stat });
      }
    }
    const view = (action: ChoiceAction) => choiceView(run, card, action, selectChoice(run, card, action, content)!, identity, content, exact, showPct);
    const prompt = run.turn === 1 ? `${identity.name}，${identity.startAge}岁。${identity.intro}\n${card.prompt}` : card.prompt;
    return { key: cardKey(run), card: { id: card.id, arc: card.arc, isBoss: card.isBoss, yearLabel: card.yearLabel,
      tags: card.tags, speakerName: card.speakerName, portraitKey: card.portraitKey, expression: card.expression, prompt },
      isGolden: Boolean(card.isGolden), left: view({ side: 'left' }), right: view({ side: 'right' }),
      activeHijack: hijack && hijackingRelic ? { relicId: hijack.relicId, relicName: hijackingRelic.name,
        side: hijack.side, banner: hijack.hintBanner } : null,
      megaphone: Object.fromEntries(MEGAPHONE_MODES.map(mode => [mode, { line: megaphoneFor(card, mode, content).line,
        choice: view({ side: 'megaphone', mode }) }])) as ActiveCardView['megaphone'], charge: run.megaphoneCharge,
      chargeMax: megaphoneCap(run, content), relicActions };
  }

  static projectChoice(run: SwipeRunSnapshot, action: ChoiceAction, content: ReignsContentBundle, withTrace = false): ChoiceProjection | null {
    if (!liveCard(run) || (action.side === 'megaphone' && run.megaphoneCharge <= 0)) return null;
    const card = cardById(run.currentCardId!, content);
    const selected = selectChoice(run, card, action, content);
    if (!selected) return null;
    const identity = identityFor(run, content);
    const stats = settle(run, card, action, selected, identity, content, false, withTrace ? [] : undefined);
    return { successStats: stats.stats, successDelta: stats.delta, successEdges: stats.edges, protectedBy: stats.protectedBy,
      scriptedDeathPct: riskPct(selected.choice, run, identity), ...(stats.steps && { trace: { steps: stats.steps, rawEdges: stats.rawEdges } }) };
  }

  static applyChoice(run: SwipeRunSnapshot, key: InteractionKey, action: ChoiceAction, content: ReignsContentBundle,
    allowPendingRevive: boolean,
  ): SwipeRunSnapshot {
    if (!liveCard(run) || key !== cardKey(run) || (action.side === 'megaphone' && run.megaphoneCharge <= 0)) return run;
    const card = cardById(run.currentCardId!, content);
    const selected = selectChoice(run, card, action, content);
    if (!selected) return run;
    const identity = identityFor(run, content);
    const { choice } = selected;
    const next: SwipeRunSnapshot = { ...run, currentCardId: null, redrawnThisTurn: false };
    const shouts = action.side === 'megaphone';
    if (shouts) { next.megaphoneCharge--; next.usedMegaphoneCount++; }
    const pct = riskPct(choice, run, identity);
    let failed = pct === 100;
    if (pct > 0 && pct < 100) {
      const rng = Mulberry32.restore(run.riskPrng);
      failed = uniformInt(0, 99, rng) < pct;
      next.riskPrng = rng.exportState();
    }

    const notes: string[] = [];
    const stats = settle(run, card, action, selected, identity, content, failed, undefined, notes);
    next.stats = stats.stats;
    if (run.statLock) {
      next.statLock = run.statLock.remaining === 2 ? { stat: run.statLock.stat, remaining: 1 } : null;
      notes.push(`${SWIPE_STAT_LABELS[run.statLock.stat]}保持不变${next.statLock ? '，还锁一幕。' : '，锁已解除。'}`);
    }
    if (stats.protectedBy) next.relicCharges = { ...run.relicCharges, [stats.protectedBy]: run.relicCharges[stats.protectedBy] - 1 };
    if (failed) {
      if (card.arc?.beat === card.arc?.length && card.arc) next.flags = updateFlags(run.flags, { ...choice, addFlags: undefined });
    } else {
      next.flags = updateFlags(run.flags, choice);
      if (choice.injectCardIds?.length) {
        const target = cardById(choice.injectCardIds[0], content);
        if (choice.injectCardIds.length !== 1 || !card.arc || !target.injectionOnly || !target.arc
          || target.arc.id !== card.arc.id || target.arc.beat !== card.arc.beat + 1 || target.arc.length !== card.arc.length
          || target.isBoss || target.isGolden || cardCount(run, target.id) || run.pendingInjectedCards.includes(target.id)
          || !evaluateSwipeCondition(target.condition, next, identity)
          || injectionCapacity(run.turn + 1, content) < target.arc.length - target.arc.beat + 1 + run.pendingInjectedCards.length) {
          throw new DomainError('REIGNS_INVALID_ARC_SUCCESSOR', `${card.id} → ${target.id}`);
        }
        next.pendingInjectedCards = [target.id, ...run.pendingInjectedCards];
      }
      if (shouts) activateCombos(next, run, content, run.turn + 1, notes);
    }

    const death = failed ? content.deaths.find(entry => entry.id === choice.risk!.deathId && entry.triggerEdge === 'card')
      : stats.primary ? deathFor(stats.primary, content) : undefined;
    if (failed && !death) throw new DomainError('REIGNS_UNKNOWN_DEATH', choice.risk!.deathId);
    if (death && run.turn === 1) throw new DomainError('REIGNS_INVALID_OPENING_CHOICE');
    if (!death && !shouts && run.turn < run.totalTurns) rechargeMegaphone(next, card, content, notes);
    next.lastOutcome = { key, cardId: card.id, turn: run.turn, action: { ...action }, speakerName: card.speakerName,
      portraitKey: card.portraitKey, expression: death ? 'panic' : choice.resultExpression ?? (shouts ? 'shout' : selected.source === 'hijack' ? 'smirk' : 'neutral'),
      resultText: failed ? choice.risk!.failureText : choice.resultText, delta: stats.delta, statsAfter: stats.stats,
      kind: death ? 'peril' : shouts || card.isBoss || card.isGolden || selected.source === 'hijack' || stats.protectedBy ? 'highlight' : 'standard',
      notes, deathId: death?.id ?? null };
    next.recentOutcomes = run.recentOutcomes?.slice(1 - RECENT_OUTCOME_LIMIT) ?? [];
    next.recentOutcomes.push({ turn: run.turn, speakerName: card.speakerName, choiceLabel: choice.label,
      resultText: next.lastOutcome.resultText, delta: stats.delta });
    if (death) {
      if (!allowPendingRevive || run.revivedOnce || run.challengeSource) return endRun(next, identity, death, false, content);
      const { id: deathId, name: deathName, epitaph, triggerEdge, triggerStat } = death;
      next.pendingRevive = { deathId, deathName, epitaph, ...(triggerStat !== undefined && { triggerStat }),
        ...(triggerEdge === 'min' || triggerEdge === 'max' || triggerEdge === 'card' ? { triggerEdge } : {}) };
      return next;
    }
    return advanceAfterChoice(next, identity, content);
  }

  static pickDraftRelic(run: SwipeRunSnapshot, relicId: string, content: ReignsContentBundle): SwipeRunSnapshot {
    const draft = run.draft;
    if (!draft || run.ended || run.pendingRevive || !draft.offers.includes(relicId) || run.relics.includes(relicId)
      || run.relics.length >= relicSlotLimit(run, content)) return run;
    const remaining = draft.picksLeft === 2
      ? { ...draft, picksLeft: 1 as const, picksMade: 1 as const, offers: draft.offers.filter(id => id !== relicId) } : null;
    return takeRelics(run, [relicId], remaining, content);
  }

  static rerollDraftOffers(run: SwipeRunSnapshot, _content: ReignsContentBundle, source: 'free' | 'reward'): SwipeRunSnapshot {
    if (!canRerollDraft(run, source)) return run;
    const rng = Mulberry32.restore(run.draftPrng);
    const offers = draftRelics(run, rng, run.draft!.offers);
    return { ...run, draftPrng: rng.exportState(), freeDraftRerolls: source === 'free' ? 0 : run.freeDraftRerolls,
      draft: { ...run.draft!, offers, rerolled: true, rewardUsed: source === 'reward' } };
  }

  static takeAllDraftRelics(run: SwipeRunSnapshot, content: ReignsContentBundle): SwipeRunSnapshot {
    return canTakeAllDraftRelics(run, content) ? takeRelics(run, run.draft!.offers, null, content) : run;
  }

  static useRelic(run: SwipeRunSnapshot, key: InteractionKey, action: RelicAction, content: ReignsContentBundle): SwipeRunSnapshot {
    if (!liveCard(run) || key !== cardKey(run)) return run;
    const card = cardById(run.currentCardId!, content);
    const identity = identityFor(run, content);
    if (actionReason(run, card, action, identity, content)) return run;
    const next = { ...run, relicCharges: { ...run.relicCharges, [action.relicId]: run.relicCharges[action.relicId] - 1 } };
    if (action.kind === 'lock_stat') {
      const relic = content.relics.find(entry => entry.id === action.relicId)!;
      const rule = relic.rules!.find((rule): rule is Extract<RelicRule, { kind: 'lock_stat' }> => rule.kind === 'lock_stat')!;
      next.statLock = { stat: action.stat, remaining: rule.commits };
    } else {
      weightedIssue(next, ordinaryCandidates(run, identity, content, card.id));
      next.redrawnThisTurn = true;
    }
    return next;
  }

  static chargeMegaphoneFromReward(run: SwipeRunSnapshot, content: ReignsContentBundle): SwipeRunSnapshot {
    if (!canEmergencyRecharge(run)) return run;
    const next = { ...run, emergencyRechargeUsed: true };
    addCharge(next, 1, content);
    return next;
  }

  static reviveRun(run: SwipeRunSnapshot, content: ReignsContentBundle): SwipeRunSnapshot {
    if (!run.pendingRevive || run.revivedOnce || run.ended || run.challengeSource) return run;
    const stats = { ...run.stats };
    const boundary = SWIPE_STATS.some(stat => stats[stat] === 0 || stats[stat] === 100);
    for (const stat of SWIPE_STATS) {
      const before = stats[stat];
      stats[stat] = before === 0 ? 25 : before === 100 ? 75 : boundary ? before : Math.min(80, Math.max(20, before));
    }
    const next = { ...run, stats, revivedOnce: true, pendingRevive: null };
    addCharge(next, 1, content);
    return advanceAfterChoice(next, identityFor(next, content), content);
  }

  static finalizePendingDeath(run: SwipeRunSnapshot, content: ReignsContentBundle): SwipeRunSnapshot {
    if (!run.pendingRevive || run.ended) return run;
    const { deathId: id, deathName: name, epitaph } = run.pendingRevive;
    return endRun({ ...run }, identityFor(run, content), { id, name, epitaph }, false, content);
  }
}
