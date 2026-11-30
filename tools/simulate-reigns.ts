import { DomainError } from '../src/game/core/engine/DomainError';
import { Mulberry32, uniformInt } from '../src/game/core/engine/RandomSource';
import { SwipeEngine } from '../src/reigns/engine';
import { getReignsMingContent } from '../src/reigns/loader';
import type { ActiveCardView, ComboDef, SwipeChoice, SwipeEndingSummary, SwipeRunSnapshot, SwipeStat, SwipeStats } from '../src/reigns/types';

const { bundle } = getReignsMingContent();
const seedsPerStrategy = 200;
const allRelicIds = bundle.relics.map(relic => relic.id);
const goldenCardIds = new Set(bundle.combos.flatMap(combo => combo.injectCardIds));
for (const card of bundle.cards) if (card.isGolden) goldenCardIds.add(card.id);
const strategies = ['balanced', 'random', 'combo_hunter'] as const;
const sides = ['left', 'right', 'megaphone'] as const;
const stats: readonly SwipeStat[] = ['physique', 'silver', 'network', 'authority'];
type Strategy = typeof strategies[number];
type Side = typeof sides[number];

interface RunResult {
  run: SwipeRunSnapshot;
  ending: SwipeEndingSummary;
  goldenCards: string[];
  triggeredHijacks: string[];
}

function risk(choice: SwipeChoice, before: SwipeStats): number {
  if (choice.deathId) return Infinity;
  let score = 0;
  for (const stat of stats) {
    const after = before[stat] + (choice.delta[stat] ?? 0);
    if (after <= 0 || after >= 100) return Infinity;
    score += (after - 50) ** 2;
  }
  return score;
}

function decide(strategy: Strategy, run: SwipeRunSnapshot, card: ActiveCardView, rng: Mulberry32, target?: ComboDef): Side {
  const megaphone = card.canUseMegaphone ? card.megaphoneChoice : null;
  if (strategy === 'random') return sides[uniformInt(0, megaphone ? 2 : 1, rng)];

  if (megaphone && target?.minMegaphoneUses !== undefined && run.usedMegaphoneCount < target.minMegaphoneUses
    && Number.isFinite(risk(megaphone, run.stats))) return 'megaphone';

  // 用引擎给出的净变化评分（含词条被动）；不试算下一张牌。
  const left = risk(card.left, run.stats);
  const right = risk(card.right, run.stats);
  // 追羁绊时也实测能安全结算的劫持分支，而不是把看到介入提示当成触发。
  const hijack = card.activeHijack;
  if (strategy === 'combo_hunter' && hijack && Number.isFinite(hijack.side === 'left' ? left : right)) return hijack.side;
  // 满电时只要能改善四维就用；未满时留电，除非能显著降低风险。
  const chargePenalty = run.megaphoneCharge === bundle.megaphone.maxCharge ? 0 : 225;
  if (megaphone && risk(megaphone, run.stats) + chargePenalty < Math.min(left, right)) return 'megaphone';
  return left <= right ? 'left' : 'right';
}

const hijackKey = (cardId: string, relicId: string, side: Side): string => `${cardId}/${relicId}/${side}`;

function chooseRelic(offers: string[], held: string[], rng: Mulberry32, target?: ComboDef): string {
  if (target) {
    const required = offers.find(id => target.requireRelics.includes(id));
    if (required !== undefined) return required;
    const alternatives = target.requireAnyRelic;
    if (alternatives && !alternatives.some(id => held.includes(id))) {
      const alternative = offers.find(id => alternatives.includes(id));
      if (alternative !== undefined) return alternative;
    }
  }
  return offers[uniformInt(0, offers.length - 1, rng)];
}

function simulate(seed: number, strategy: Strategy): RunResult {
  // 策略的随机选择不推进引擎的抽牌随机序列。
  const rng = new Mulberry32((seed ^ 0x9e37_79b9) >>> 0);
  const unlockedRelics = strategy === 'combo_hunter' ? allRelicIds : [];
  // 按种子轮换追逐目标，不重抽身份、词条或牌。
  const target = strategy === 'combo_hunter' ? bundle.combos[seed % bundle.combos.length] : undefined;
  const identity = SwipeEngine.rollIdentity(seed, bundle);
  let run = SwipeEngine.createInitialRun(seed, identity, bundle, unlockedRelics);
  const goldenCards: string[] = [];
  const triggeredHijacks: string[] = [];
  for (let played = 0; played < run.totalTurns && !run.ended; played++) {
    if (run.draftOffers) {
      run = SwipeEngine.pickDraftRelic(run, chooseRelic(run.draftOffers, run.relics, rng, target), bundle);
    }
    const card = SwipeEngine.buildActiveCardView(run, bundle);
    if (!card) throw new Error(`第 ${run.turn} 幕缺少可操作的牌`);
    if (card.isGolden) goldenCards.push(card.card.id);
    const side = decide(strategy, run, card, rng, target);
    if (side === 'megaphone') run = SwipeEngine.activateMegaphone(run, bundle);
    const next = SwipeEngine.resolveChoice(run, side, bundle, unlockedRelics);
    if (next === run || (!next.ended && next.turn !== run.turn + 1)) {
      throw new Error(`第 ${run.turn} 幕 ${card.card.id} 选择 ${side} 后未正常推进`);
    }
    const hijack = card.activeHijack;
    if (hijack?.side === side) triggeredHijacks.push(hijackKey(card.card.id, hijack.relicId, side));
    run = next;
  }
  if (!run.ended) throw new Error(`超过 ${run.totalTurns} 次结算仍未结束`);
  return { run, ending: run.ended, goldenCards, triggeredHijacks };
}

function zeroCounts(ids: Iterable<string>): Record<string, number> {
  return Object.fromEntries(Array.from(ids, id => [id, 0]));
}

function summarize(results: RunResult[]) {
  const cardAppearances = zeroCounts(bundle.cards.map(card => card.id));
  const hijackTriggers = zeroCounts(bundle.cards.flatMap(card =>
    (card.hijacks ?? []).map(rule => hijackKey(card.id, rule.relicId, rule.side))));
  const identityCoverage = zeroCounts(bundle.identities.map(identity => identity.id));
  const relicCoverage = zeroCounts(bundle.relics.map(relic => relic.id));
  const starterRelicCoverage = { ...relicCoverage };
  const comboActivations = zeroCounts(bundle.combos.map(combo => combo.id));
  const goldenCardAppearances = zeroCounts(goldenCardIds);
  const titleCoverage = zeroCounts(bundle.titles.map(title => title.id));
  const deaths = zeroCounts(bundle.deaths.filter(death => death.triggerEdge !== 'victory').map(death => death.id));
  let wins = 0;
  let megaphoneUses = 0;
  let totalTurns = 0;
  const turns: number[] = [];
  for (const { run, ending, goldenCards, triggeredHijacks } of results) {
    if (ending.victory) wins++;
    else deaths[ending.deathId]++;
    megaphoneUses += run.usedMegaphoneCount;
    totalTurns += ending.turnsSurvived;
    turns.push(ending.turnsSurvived);
    identityCoverage[run.identityId]++;
    starterRelicCoverage[run.relics[0]]++;
    for (const relicId of run.relics) relicCoverage[relicId]++;
    for (const cardId of run.cardHistory) cardAppearances[cardId]++;
    for (const id of ending.activeCombos) comboActivations[id]++;
    for (const id of goldenCards) goldenCardAppearances[id]++;
    for (const { id } of ending.earnedTitles) titleCoverage[id]++;
    for (const key of triggeredHijacks) hijackTriggers[key]++;
  }
  turns.sort((a, b) => a - b);
  const n = results.length;
  const average = (total: number) => n ? Number((total / n).toFixed(4)) : null;
  const percentile = (p: number) => n ? turns[Math.ceil(n * p) - 1] : null;
  return {
    runsCompleted: n,
    survivalTurns: { mean: average(totalTurns), p50: percentile(0.5), p90: percentile(0.9) },
    wins,
    winRate: average(wins),
    deaths,
    meanMegaphoneUses: average(megaphoneUses),
    cardAppearances,
    unseenCardIds: Object.keys(cardAppearances).filter(id => cardAppearances[id] === 0),
    hijackTriggers,
    untriggeredHijacks: Object.keys(hijackTriggers).filter(id => hijackTriggers[id] === 0),
    identityCoverage,
    relicCoverage,
    starterRelicCoverage,
    comboActivations,
    untriggeredCombos: Object.keys(comboActivations).filter(id => comboActivations[id] === 0),
    goldenCardAppearances,
    unseenGoldenCardIds: Object.keys(goldenCardAppearances).filter(id => goldenCardAppearances[id] === 0),
    titleCoverage,
  };
}

const exceptions: Array<{ strategy: Strategy; seed: number; code: string | null; message: string }> = [];
const byStrategy = strategies.map(strategy => {
  const results: RunResult[] = [];
  for (let seed = 0; seed < seedsPerStrategy; seed++) {
    try {
      results.push(simulate(seed, strategy));
    } catch (error) {
      exceptions.push({
        strategy, seed,
        code: error instanceof DomainError ? error.code : null,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return [strategy, results] as const;
});
const summary = summarize(byStrategy.flatMap(([, results]) => results));

console.log(JSON.stringify({
  seedRangePerStrategy: [0, seedsPerStrategy - 1],
  runsAttempted: strategies.length * seedsPerStrategy,
  zeroExceptions: exceptions.length === 0,
  exceptions,
  ...summary,
  byStrategy: Object.fromEntries(byStrategy.map(([strategy, results]) => [strategy, summarize(results)])),
}, null, 2));
if (exceptions.length > 0 || summary.untriggeredCombos.length > 0 || summary.unseenGoldenCardIds.length > 0) process.exitCode = 1;
