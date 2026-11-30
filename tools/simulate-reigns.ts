import { DomainError } from '../src/game/core/engine/DomainError';
import { Mulberry32, uniformInt } from '../src/game/core/engine/RandomSource';
import { SwipeEngine } from '../src/reigns/engine';
import { getReignsMingContent } from '../src/reigns/loader';
import type { ActiveCardView, SwipeChoice, SwipeEndingSummary, SwipeRunSnapshot, SwipeStat, SwipeStats } from '../src/reigns/types';

const { bundle } = getReignsMingContent();
const seedsPerStrategy = 200;
const strategies = ['balanced', 'random'] as const;
const sides = ['left', 'right', 'megaphone'] as const;
const stats: readonly SwipeStat[] = ['physique', 'silver', 'network', 'authority'];
type Strategy = typeof strategies[number];
type Side = typeof sides[number];

interface RunResult {
  run: SwipeRunSnapshot;
  ending: SwipeEndingSummary;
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

function decide(strategy: Strategy, run: SwipeRunSnapshot, card: ActiveCardView, rng: Mulberry32): Side {
  const megaphone = card.canUseMegaphone ? card.megaphoneChoice : null;
  if (strategy === 'random') return sides[uniformInt(0, megaphone ? 2 : 1, rng)];

  // 用引擎给出的净变化评分（含词条被动）；不试算下一张牌。
  const left = risk(card.left, run.stats);
  const right = risk(card.right, run.stats);
  // 满电时只要能改善四维就用；未满时留电，除非能显著降低风险。
  const chargePenalty = run.megaphoneCharge === bundle.megaphone.maxCharge ? 0 : 225;
  if (megaphone && risk(megaphone, run.stats) + chargePenalty < Math.min(left, right)) return 'megaphone';
  return left <= right ? 'left' : 'right';
}

const hijackKey = (cardId: string, relicId: string, side: Side): string => `${cardId}/${relicId}/${side}`;

function simulate(seed: number, strategy: Strategy): RunResult {
  // 策略的随机选择不推进引擎的抽牌随机序列。
  const rng = new Mulberry32((seed ^ 0x9e37_79b9) >>> 0);
  const identity = SwipeEngine.rollIdentity(seed, bundle);
  let run = SwipeEngine.createInitialRun(seed, identity, bundle, []);
  const triggeredHijacks: string[] = [];
  for (let played = 0; played < run.totalTurns && !run.ended; played++) {
    if (run.draftOffers) {
      const offers = run.draftOffers;
      run = SwipeEngine.pickDraftRelic(run, offers[uniformInt(0, offers.length - 1, rng)], bundle);
    }
    const card = SwipeEngine.buildActiveCardView(run, bundle);
    if (!card) throw new Error(`第 ${run.turn} 幕缺少可操作的牌`);
    const side = decide(strategy, run, card, rng);
    if (side === 'megaphone') run = SwipeEngine.activateMegaphone(run, bundle);
    const next = SwipeEngine.resolveChoice(run, side, bundle);
    if (next === run || (!next.ended && next.turn !== run.turn + 1)) {
      throw new Error(`第 ${run.turn} 幕 ${card.card.id} 选择 ${side} 后未正常推进`);
    }
    const hijack = card.activeHijack;
    if (hijack?.side === side) triggeredHijacks.push(hijackKey(card.card.id, hijack.relicId, side));
    run = next;
  }
  if (!run.ended) throw new Error(`超过 ${run.totalTurns} 次结算仍未结束`);
  return { run, ending: run.ended, triggeredHijacks };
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
  const deaths = zeroCounts(bundle.deaths.filter(death => death.triggerEdge !== 'victory').map(death => death.id));
  let wins = 0;
  let megaphoneUses = 0;
  let totalTurns = 0;
  const turns: number[] = [];
  for (const { run, ending, triggeredHijacks } of results) {
    if (ending.victory) wins++;
    else deaths[ending.deathId]++;
    megaphoneUses += run.usedMegaphoneCount;
    totalTurns += ending.turnsSurvived;
    turns.push(ending.turnsSurvived);
    identityCoverage[run.identityId]++;
    starterRelicCoverage[run.relics[0]]++;
    for (const relicId of run.relics) relicCoverage[relicId]++;
    for (const cardId of run.cardHistory) cardAppearances[cardId]++;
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
  };
}

const byStrategy: Record<Strategy, RunResult[]> = { balanced: [], random: [] };
const exceptions: Array<{ strategy: Strategy; seed: number; code: string | null; message: string }> = [];
for (const strategy of strategies) {
  for (let seed = 0; seed < seedsPerStrategy; seed++) {
    try {
      byStrategy[strategy].push(simulate(seed, strategy));
    } catch (error) {
      exceptions.push({
        strategy, seed,
        code: error instanceof DomainError ? error.code : null,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }
}

console.log(JSON.stringify({
  seedRangePerStrategy: [0, seedsPerStrategy - 1],
  runsAttempted: strategies.length * seedsPerStrategy,
  zeroExceptions: exceptions.length === 0,
  exceptions,
  ...summarize([...byStrategy.balanced, ...byStrategy.random]),
  byStrategy: { balanced: summarize(byStrategy.balanced), random: summarize(byStrategy.random) },
}, null, 2));
if (exceptions.length > 0) process.exitCode = 1;
