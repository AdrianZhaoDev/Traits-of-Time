import { DomainError } from '../game/core/engine/DomainError';
import { Mulberry32, uniformInt } from '../game/core/engine/RandomSource';
import { sampleWeighted } from '../game/core/engine/WeightedSampler';
import type {
  ActiveCardView, DeathDef, IdentityStarterDef, MegaphoneOverride, ReignsContentBundle,
  StatDelta, SwipeCardDef, SwipeChoice, SwipeCondition, SwipeRunSnapshot, SwipeStat, SwipeStats,
} from './types';

const STATS: readonly SwipeStat[] = ['physique', 'silver', 'network', 'authority'];
type Side = 'left' | 'right' | 'megaphone';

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
    case 'has': return run[condition.collection].includes(condition.id);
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

function draftRelics(
  run: Pick<SwipeRunSnapshot, 'relics'>,
  content: ReignsContentBundle,
  unlockedRelics: readonly string[],
  rng: Mulberry32,
): string[] {
  const pool = content.relics.filter(relic => !run.relics.includes(relic.id)
    && (relic.unlockCost === 0 || unlockedRelics.includes(relic.id)));
  const offers: string[] = [];
  for (let i = 0; i < 3 && i < pool.length; i++) {
    const selected = uniformInt(i, pool.length - 1, rng);
    const relic = pool[selected];
    pool[selected] = pool[i];
    offers.push(relic.id);
  }
  return offers;
}

function syncTurn(next: SwipeRunSnapshot, turn: number, identity: IdentityStarterDef, content: ReignsContentBundle): void {
  next.turn = turn;
  next.act = turn <= 10 ? 1 : turn <= 20 ? 2 : 3;
  let beforeTurn = 1;
  let beforeYear = identity.startYear;
  let afterTurn = next.totalTurns;
  let afterYear = 1645;
  for (const boss of content.manifest.boss_schedule) {
    if (boss.turn === turn) {
      next.year = boss.year;
      return;
    }
    if (boss.turn < turn && boss.turn >= beforeTurn) {
      beforeTurn = boss.turn;
      beforeYear = boss.year;
    } else if (boss.turn > turn && boss.turn <= afterTurn) {
      afterTurn = boss.turn;
      afterYear = boss.year;
    }
  }
  next.year = afterTurn === beforeTurn ? beforeYear
    : Math.round(beforeYear + (afterYear - beforeYear) * (turn - beforeTurn) / (afterTurn - beforeTurn));
}

function cardCount(run: SwipeRunSnapshot, id: string): number {
  return Object.prototype.hasOwnProperty.call(run.cardCounts, id) ? run.cardCounts[id] : 0;
}

function hijackFor(card: SwipeCardDef, run: SwipeRunSnapshot) {
  return card.hijacks?.find(rule => run.relics.includes(rule.relicId));
}

function drawCard(next: SwipeRunSnapshot, identity: IdentityStarterDef, content: ReignsContentBundle): void {
  const schedule = content.manifest.boss_schedule;
  const boss = schedule.find(entry => entry.turn === next.turn);
  let id: string;
  if (boss) {
    id = cardById(boss.card_id, content).id;
  } else if (next.pendingInjectedCards.length > 0) {
    id = cardById(next.pendingInjectedCards[0], content).id;
    next.pendingInjectedCards = next.pendingInjectedCards.slice(1);
  } else {
    const candidates: Array<{ id: string; weight: number; cooling: boolean }> = [];
    let hasReadyCard = false;
    for (const card of content.cards) {
      if (card.isBoss || card.weight <= 0 || (card.act !== undefined && card.act !== next.act)
        || (card.region !== undefined && card.region !== next.region)
        || (card.maxPerRun !== undefined && cardCount(next, card.id) >= card.maxPerRun)
        || schedule.some(entry => entry.card_id === card.id)
        || !evaluateSwipeCondition(card.condition, next, identity)) continue;
      const hijack = hijackFor(card, next);
      const multiplier = hijack === undefined ? 1
        : content.relics.find(relic => relic.id === hijack.relicId)?.passiveHooks?.hijackWeightMultiplier ?? 1;
      const weight = card.weight * multiplier;
      if (weight <= 0) continue;
      const cooldown = card.cooldownCards ?? 0;
      const cooling = cooldown > 0
        && next.cardHistory.lastIndexOf(card.id) >= Math.max(0, next.cardHistory.length - cooldown);
      if (!cooling) hasReadyCard = true;
      candidates.push({ id: card.id, weight, cooling });
    }
    if (candidates.length === 0) throw new DomainError('REIGNS_NO_ELIGIBLE_CARD', `Turn ${next.turn}`);
    const rng = Mulberry32.restore(next.prng);
    id = sampleWeighted(candidates, entry => hasReadyCard && entry.cooling ? 0 : entry.weight, rng).id;
    next.prng = rng.exportState();
  }
  next.cardCounts = { ...next.cardCounts, [id]: cardCount(next, id) + 1 };
  next.cardHistory = [...next.cardHistory, id];
  next.currentCardId = id;
}

function megaphoneFor(card: SwipeCardDef, content: ReignsContentBundle): MegaphoneOverride {
  if (card.megaphoneOverride) return card.megaphoneOverride;
  const { fallbackTemplates, defaultFallback } = content.megaphone;
  for (const tag of card.tags) {
    if (Object.prototype.hasOwnProperty.call(fallbackTemplates, tag)) return fallbackTemplates[tag];
  }
  return defaultFallback;
}

function addDelta(target: StatDelta, source: StatDelta): void {
  for (const stat of STATS) {
    const value = source[stat];
    if (value !== undefined) target[stat] = (target[stat] ?? 0) + value;
  }
}

interface CardModifiers {
  negativeScale: number;
  shieldBonus: StatDelta | undefined;
  periodicDelta: StatDelta | undefined;
  periodicToast: string;
}

function modifiersFor(run: SwipeRunSnapshot, card: SwipeCardDef, content: ReignsContentBundle): CardModifiers {
  let negativeScale = 1;
  let shieldBonus: StatDelta | undefined;
  let periodicDelta: StatDelta | undefined;
  let periodicToast = '';
  for (const id of run.relics) {
    const hooks = content.relics.find(relic => relic.id === id)?.passiveHooks;
    if (!hooks) continue;
    const { guardTag, lowStatShield, everyNCards } = hooks;
    if (guardTag && card.tags.includes(guardTag.tag)) negativeScale *= guardTag.scaleNegativeDelta;
    if (lowStatShield && run.stats[lowStatShield.stat] <= lowStatShield.max
      && lowStatShield.blockTags.some(tag => card.tags.includes(tag))) {
      negativeScale = 0;
      addDelta(shieldBonus ??= {}, lowStatShield.bonusDelta);
    }
    if (everyNCards && run.turn % everyNCards.interval === 0) {
      addDelta(periodicDelta ??= {}, everyNCards.delta);
      if (everyNCards.toast) periodicToast += `\n${everyNCards.toast}`;
    }
  }
  return { negativeScale, shieldBonus, periodicDelta, periodicToast };
}

function clamp(value: number): number {
  return Math.min(100, Math.max(0, value));
}

// 选择先结算并封顶，再应用定期被动。预览和实际结算共用同一份净变化计算。
function settleDelta(
  delta: StatDelta,
  stats: SwipeStats,
  modifiers: CardModifiers,
  finalStats?: SwipeStats,
): StatDelta {
  let applied = delta;
  for (const stat of STATS) {
    const before = stats[stat];
    const raw = delta[stat] ?? 0;
    const choiceDelta = (raw < 0 ? raw * modifiers.negativeScale : raw) + (modifiers.shieldBonus?.[stat] ?? 0);
    const afterChoice = clamp(before + choiceDelta);
    const after = clamp(afterChoice + (modifiers.periodicDelta?.[stat] ?? 0));
    const change = after - before;
    if (change !== raw) {
      if (applied === delta) applied = { ...delta };
      applied[stat] = change;
    }
    if (finalStats) finalStats[stat] = after;
  }
  return applied;
}

function updateFlags(flags: string[], choice: SwipeChoice): string[] {
  if (!choice.addFlags?.length && !choice.removeFlags?.length) return flags;
  const updated = new Set(flags);
  for (const flag of choice.addFlags ?? []) updated.add(flag);
  for (const flag of choice.removeFlags ?? []) updated.delete(flag);
  return [...updated];
}

function deathFor(choice: SwipeChoice, stats: SwipeStats, content: ReignsContentBundle): DeathDef | undefined {
  if (choice.deathId !== undefined) {
    const death = content.deaths.find(entry => entry.id === choice.deathId);
    if (!death) throw new DomainError('REIGNS_UNKNOWN_DEATH', choice.deathId);
    return death;
  }
  for (const stat of STATS) {
    const edge = stats[stat] <= 0 ? 'min' : stats[stat] >= 100 ? 'max' : null;
    if (edge === null) continue;
    const death = content.deaths.find(entry => entry.triggerStat === stat && entry.triggerEdge === edge);
    if (!death) throw new DomainError('REIGNS_MISSING_STAT_DEATH', `${stat}:${edge}`);
    return death;
  }
}

function endRun(
  next: SwipeRunSnapshot, identity: IdentityStarterDef, death: DeathDef, victory: boolean,
): SwipeRunSnapshot {
  next.currentCardId = null;
  next.megaphoneActiveThisCard = false;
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
    finalStats: next.stats,
    // 每结算一张牌获得一点声望；通关再奖励一局的牌数。
    reputationEarned: next.turn + (victory ? next.totalTurns : 0),
    isNewDeath: false,
  };
  return next;
}

/** 规则不持有局内状态；无效命令返回原快照，成功命令返回可独立保存的新快照。 */
export class SwipeEngine {
  static rollIdentity(seed: number, content: ReignsContentBundle): IdentityStarterDef {
    const rng = new Mulberry32(seed);
    return content.identities[uniformInt(0, content.identities.length - 1, rng)];
  }

  static createInitialRun(
    seed: number, identity: IdentityStarterDef, content: ReignsContentBundle, unlockedRelics: readonly string[],
  ): SwipeRunSnapshot {
    const rng = new Mulberry32(seed);
    uniformInt(0, content.identities.length - 1, rng); // 词条抽取延续身份抽取后的随机序列。
    const relics: string[] = [];
    const draftOffers = draftRelics({ relics }, content, unlockedRelics, rng);
    if (draftOffers.length === 0) throw new DomainError('REIGNS_NO_STARTER_RELIC');
    return {
      version: 1,
      runId: `reigns-${seed.toString(16).padStart(8, '0')}`,
      seed,
      prng: rng.exportState(),
      identityId: identity.id,
      region: identity.region,
      act: 1,
      turn: 0,
      totalTurns: content.manifest.total_cards_target,
      year: identity.startYear,
      stats: { ...identity.initialStats },
      relics,
      flags: [],
      megaphoneCharge: content.megaphone.initialCharge,
      megaphoneActiveThisCard: false,
      usedMegaphoneCount: 0,
      cardHistory: [],
      cardCounts: {},
      pendingInjectedCards: [],
      currentCardId: null,
      draftOffers,
      lastOutcomeToast: null,
      lastOutcomeDelta: null,
      ended: null,
    };
  }

  static buildActiveCardView(run: SwipeRunSnapshot, content: ReignsContentBundle): ActiveCardView | null {
    if (run.currentCardId === null || run.ended || run.draftOffers) return null;
    const card = cardById(run.currentCardId, content);
    const hijack = hijackFor(card, run);
    const relic = hijack && content.relics.find(entry => entry.id === hijack.relicId);
    if (hijack && !relic) throw new DomainError('REIGNS_UNKNOWN_RELIC', hijack.relicId);
    const megaphone = megaphoneFor(card, content);
    const modifiers = modifiersFor(run, card, content);
    const preview = (choice: SwipeChoice): SwipeChoice => {
      const delta = settleDelta(choice.delta, run.stats, modifiers);
      return delta === choice.delta ? choice : { ...choice, delta };
    };
    return {
      card,
      left: preview(hijack?.side === 'left' ? hijack.overrideChoice : card.left),
      right: preview(hijack?.side === 'right' ? hijack.overrideChoice : card.right),
      activeHijack: hijack && relic ? {
        relicId: relic.id, relicName: relic.name, side: hijack.side, banner: hijack.hintBanner,
      } : null,
      megaphoneActive: run.megaphoneActiveThisCard,
      canUseMegaphone: run.megaphoneCharge > 0,
      megaphoneChoice: preview(megaphone.choice),
      megaphoneLine: megaphone.line,
    };
  }

  static pickDraftRelic(run: SwipeRunSnapshot, relicId: string, content: ReignsContentBundle): SwipeRunSnapshot {
    if (run.ended || !run.draftOffers?.includes(relicId) || run.relics.includes(relicId)) return run;
    const next = { ...run, relics: [...run.relics, relicId], draftOffers: null };
    if (next.currentCardId === null) {
      const identity = identityFor(next, content);
      if (next.turn === 0) syncTurn(next, 1, identity, content);
      // 中途选词条时 turn 已指向尚未抽出的牌，不能再加一。
      drawCard(next, identity, content);
    }
    return next;
  }

  static activateMegaphone(run: SwipeRunSnapshot, _content: ReignsContentBundle): SwipeRunSnapshot {
    if (run.ended || run.draftOffers || run.currentCardId === null
      || run.megaphoneCharge <= 0 || run.megaphoneActiveThisCard) return run;
    return { ...run, megaphoneActiveThisCard: true };
  }

  // 解锁资格由图鉴维护，不写入局内存档；调用方推进时传入当前已解锁 ID。
  static resolveChoice(
    run: SwipeRunSnapshot, side: Side, content: ReignsContentBundle, unlockedRelics: readonly string[] = [],
  ): SwipeRunSnapshot {
    const usesMegaphone = side === 'megaphone';
    if (run.ended || run.draftOffers || run.currentCardId === null
      || (usesMegaphone && (!run.megaphoneActiveThisCard || run.megaphoneCharge <= 0))) return run;
    const card = cardById(run.currentCardId, content);
    const identity = identityFor(run, content);
    const hijack = usesMegaphone ? undefined : hijackFor(card, run);
    const choice = side === 'megaphone' ? megaphoneFor(card, content).choice
      : hijack?.side === side ? hijack.overrideChoice : card[side];
    const modifiers = modifiersFor(run, card, content);
    const next = { ...run, stats: { ...run.stats }, megaphoneActiveThisCard: false };
    if (usesMegaphone) {
      next.megaphoneCharge--;
      next.usedMegaphoneCount++;
    }
    next.lastOutcomeDelta = settleDelta(choice.delta, run.stats, modifiers, next.stats);
    next.lastOutcomeToast = choice.resultText + modifiers.periodicToast;
    next.flags = updateFlags(run.flags, choice);
    if (choice.injectCardIds?.length) next.pendingInjectedCards = [...run.pendingInjectedCards, ...choice.injectCardIds];

    const death = deathFor(choice, next.stats, content);
    if (death) return endRun(next, identity, death, false);

    const finished = next.turn >= next.totalTurns;
    const { chargeIntervalCards, crisisLowThreshold, crisisHighThreshold, maxCharge } = content.megaphone;
    if (!usesMegaphone) {
      if (!finished && run.megaphoneActiveThisCard) next.megaphoneCharge--;
      if (next.turn % chargeIntervalCards === 0
        || STATS.some(stat => next.stats[stat] <= crisisLowThreshold || next.stats[stat] >= crisisHighThreshold)) {
        next.megaphoneCharge = Math.min(maxCharge, next.megaphoneCharge + 1);
      }
    }
    if (finished) {
      const victory = content.deaths.find(entry => entry.triggerEdge === 'victory');
      if (!victory) throw new DomainError('REIGNS_MISSING_VICTORY');
      return endRun(next, identity, victory, true);
    }

    syncTurn(next, next.turn + 1, identity, content);
    if (content.manifest.relic_draft_turns.includes(next.turn)) {
      const rng = Mulberry32.restore(next.prng);
      const offers = draftRelics(next, content, unlockedRelics, rng);
      if (offers.length > 0) {
        next.draftOffers = offers;
        next.currentCardId = null;
        next.prng = rng.exportState();
        return next;
      }
    }
    drawCard(next, identity, content);
    return next;
  }
}
