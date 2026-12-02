import { DomainError } from '../src/game/core/engine/DomainError';
import { Mulberry32, uniformInt } from '../src/game/core/engine/RandomSource';
import { canRerollDraft, cardKey, defaultRelics, megaphoneCap, SwipeEngine } from '../src/reigns/engine';
import { getReignsMingContent } from '../src/reigns/loader';
import { MEGAPHONE_MODES, SWIPE_STATS } from '../src/reigns/types';
import type { ChoiceAction, ChoiceProjection, ComboDef, RelicAction, StatDelta, SwipeCardDef, SwipeRunSnapshot } from '../src/reigns/types';

const { bundle } = getReignsMingContent();
const STRATEGY_VERSION = 'route-a-9.1-v1';
const SUITES = { tune: [0, 10000], holdout: [10000, 20000], progression: [10000, 20000] } as const;
const BASELINE = ['balanced', 'random'] as const;
type Suite = keyof typeof SUITES;
type Strategy = typeof BASELINE[number] | 'combo_hunter' | 'progression' | 'coverage';
type Counts = Record<string, number>;
type Replay = { strategy: Strategy; seed: number; identityId: string; actions: string[] };
type Bucket = { cards: Counts; total: number; bareDelta: number[] };
type Option = { action: ChoiceAction; score: number; projection: ChoiceProjection };

const cards = new Map(bundle.cards.map(card => [card.id, card]));
const deaths = new Map(bundle.deaths.map(death => [death.id, death]));
const defaultPool = defaultRelics(bundle);
const fullPool = bundle.relics.map(relic => relic.id).sort();
const fullTalents = bundle.manifest.talents.map(talent => talent.id).sort();
const regions = [...new Set(bundle.identities.map(identity => identity.region))].sort();
const edges = bundle.deaths.filter(death => death.triggerEdge === 'min' || death.triggerEdge === 'max').map(death => death.id);
const choices: readonly ChoiceAction[] = [{ side: 'left' }, { side: 'right' }, ...MEGAPHONE_MODES.map(mode => ({ side: 'megaphone', mode } as const))];
const ordinary = (card: SwipeCardDef) => !card.isBoss && !card.isGolden && !card.injectionOnly && card.id !== bundle.manifest.opening_card_id;
const pick = <T>(entries: readonly T[], rng: Mulberry32) => entries[uniformInt(0, entries.length - 1, rng)];
const zeroCounts = (keys: Iterable<string>): Counts => Object.fromEntries(Array.from(keys, key => [key, 0]));
const increment = (counts: Counts, id: string, amount = 1) => { counts[id] = (counts[id] ?? 0) + amount; };
const share = (count: number, total: number) => total ? count / total : null;
const hijackId = (cardId: string, relicId: string, side: string) => `${cardId}/${relicId}/${side}`;
const actionLabel = (action: ChoiceAction) => action.side === 'megaphone' ? action.mode : action.side;

function parseArgs(args: string[]) {
  const entries = new Map<string, string>();
  for (const arg of args) {
    const match = /^--(suite|seed-start|seeds)=(.+)$/.exec(arg);
    if (!match || entries.has(match[1])) throw new Error(`参数无效或重复：${arg}`);
    entries.set(match[1], match[2]);
  }
  const suite = entries.get('suite') ?? 'tune';
  if (suite !== 'tune' && suite !== 'holdout' && suite !== 'progression') throw new Error(`未知套件：${suite}`);
  const [defaultStart, defaultCount] = SUITES[suite];
  const integer = (key: string, fallback: number) => {
    const raw = entries.get(key);
    if (raw === undefined) return fallback;
    if (!/^(0|[1-9][0-9]*)$/.test(raw) || !Number.isSafeInteger(Number(raw))) throw new Error(`--${key} 必须是十进制整数`);
    return Number(raw);
  };
  const start = integer('seed-start', defaultStart);
  const count = integer('seeds', defaultCount);
  if (count < 1 || start + count > 0x1_0000_0000) throw new Error('种子区间必须非空且完全位于 uint32 范围内');
  return { suite, start, count, defaultStart, defaultCount, overridden: start !== defaultStart || count !== defaultCount,
    suppliedOverrides: [...entries.keys()].filter(key => key !== 'suite') };
}

function legalOptions(run: SwipeRunSnapshot): Option[] {
  const options: Option[] = [];
  const reserve = run.megaphoneCharge < megaphoneCap(run, bundle) ? 225 : 0;
  for (const action of choices) {
    const projection = SwipeEngine.projectChoice(run, action, bundle);
    if (!projection) continue;
    let score = Infinity;
    if (projection.successEdges.length === 0 && projection.scriptedDeathPct < 100) {
      score = 12000 * projection.scriptedDeathPct / 100 + (action.side === 'megaphone' ? reserve : 0);
      for (const stat of SWIPE_STATS) {
        const after = projection.successStats[stat];
        score += (after - 50) ** 2 + (after <= 12 || after >= 88 ? 600 : 0);
      }
    }
    options.push({ action, score, projection });
  }
  if (!options.length) throw new Error('当前牌无合法操作');
  return options;
}

function best(options: Option[]): Option {
  return options.reduce((leader, candidate) => candidate.score < leader.score ? candidate : leader);
}

function randomAction(run: SwipeRunSnapshot, rng: Mulberry32): ChoiceAction {
  const category = uniformInt(0, run.megaphoneCharge > 0 ? 2 : 1, rng);
  return category === 2 ? choices[2 + uniformInt(0, MEGAPHONE_MODES.length - 1, rng)] : choices[category];
}

function missingRelics(combo: ComboDef, held: readonly string[]): string[] {
  const missing = combo.requireRelics.filter(id => !held.includes(id));
  if (!combo.requireAnyRelic?.some(id => held.includes(id))) missing.push(...combo.requireAnyRelic ?? []);
  return missing;
}

function chooseDraft(offers: string[], held: string[], rng: Mulberry32, combo?: ComboDef, priority: readonly string[] = []): string {
  const missing = combo ? missingRelics(combo, held) : priority;
  return offers.find(id => missing.includes(id)) ?? pick(offers, rng);
}

function mayRefresh(run: SwipeRunSnapshot): boolean {
  if (!canRerollDraft(run, 'free') || !run.relics.length) return false;
  const partners = new Set(bundle.combos.flatMap(combo => [...combo.requireRelics, ...combo.requireAnyRelic ?? []].some(id => run.relics.includes(id))
    ? missingRelics(combo, run.relics) : []));
  return run.draft!.offers.every(id => !partners.has(id));
}

const glue = 'CARD_MODERN_GLUE';
const lighter = 'CARD_MODERN_LIGHTER';
function rescue(run: SwipeRunSnapshot): { run: SwipeRunSnapshot; action: RelicAction; option: Option } | null {
  const key = cardKey(run);
  for (const stat of SWIPE_STATS) {
    const action: RelicAction = { kind: 'lock_stat', relicId: glue, stat };
    const locked = SwipeEngine.useRelic(run, key, action, bundle);
    if (locked === run) break;
    const option = best(legalOptions(locked));
    if (Number.isFinite(option.score)) return { run: locked, action, option };
  }
  const action: RelicAction = { kind: 'redraw_normal', relicId: lighter };
  const redrawn = SwipeEngine.useRelic(run, key, action, bundle);
  return redrawn === run ? null : { run: redrawn, action, option: best(legalOptions(redrawn)) };
}

const commitments = new Map<string, string>();
for (const card of bundle.cards) for (const branch of [card.left, card.right]) {
  const risk = branch.risk;
  if (risk?.kind === 'foreshadow' && risk.when.op === 'has' && risk.when.collection === 'flags') commitments.set(risk.when.id, risk.deathId);
}
const shapeTargets = { counter: 0.55, samePressure: 0.25, greedy: 0.20 };
function shape(card: SwipeCardDef) {
  if ([card.left, card.right].some(choice => choice.risk || choice.addFlags?.some(flag => commitments.has(flag)))) return 'greedy';
  const pairs = SWIPE_STATS.map(stat => [card.left.delta[stat] ?? 0, card.right.delta[stat] ?? 0]);
  if (pairs.some(([a, b]) => a * b > 0 && Math.min(Math.abs(a), Math.abs(b)) >= 8)) return 'samePressure';
  return pairs.some(([a, b]) => a * b < 0) ? 'counter' : 'invalid';
}
const shapes = new Map(bundle.cards.filter(ordinary).map(card => [card.id, shape(card)]));
const allBuckets = [1, 2, 3].flatMap(act => regions.map(region => `${act}/${region}`));
const createBuckets = (): Record<string, Bucket> => Object.fromEntries(allBuckets.map(key => [key, { cards: {}, total: 0, bareDelta: [0, 0, 0, 0] }]));

function population() { return { runs: 0, wins: 0, deaths: zeroCounts(edges) }; }
function accumulator() {
  return {
    attempted: 0, exceptions: 0, wins: 0, deaths: zeroCounts([...deaths.keys()].filter(id => deaths.get(id)!.triggerEdge !== 'victory')),
    turns: [] as number[], reputation: [] as number[], victoryRep: [] as number[], exitRep: [] as number[],
    identities: Object.fromEntries(bundle.identities.map(identity => [identity.id, population()])),
    regions: Object.fromEntries(regions.map(region => [region, population()])),
    buckets: createBuckets(), shapes: zeroCounts([...Object.keys(shapeTargets), 'invalid']),
    shoutModes: zeroCounts(MEGAPHONE_MODES), shoutTurns: {} as Counts, remainingCharge: {} as Counts, remainingProgress: {} as Counts,
    spareRelicCharges: {} as Counts, activeSkills: {} as Counts, chargedRelicsPicked: {} as Counts,
    draftOfferCounts: {} as Counts, firstDraftOffers: zeroCounts(fullPool), firstDraftPicks: zeroCounts(fullPool),
    simultaneousEdges: 0, simultaneousPatterns: {} as Counts, scriptedDeaths: 0, successfulProtection: 0,
    firstDanger: {} as Counts, transitions: {} as Record<string, Counts>,
    delta: {} as Record<string, { commits: number; sum: Record<string, number[]> }>,
  };
}
type Accumulator = ReturnType<typeof accumulator>;
function observeIssue(data: Accumulator, run: SwipeRunSnapshot, card: SwipeCardDef) {
  if (!ordinary(card)) return;
  const bucket = data.buckets[`${run.act}/${run.region}`];
  bucket.total++;
  increment(bucket.cards, card.id);
  increment(data.shapes, shapes.get(card.id)!);
  SWIPE_STATS.forEach((stat, i) => { bucket.bareDelta[i] += ((card.left.delta[stat] ?? 0) + (card.right.delta[stat] ?? 0)) / 2; });
}

const expectations = {
  cards: bundle.cards.map(card => card.id), arcs: bundle.cards.filter(card => card.arc).map(card => card.id),
  goldenCards: bundle.cards.filter(card => card.isGolden).map(card => card.id), endings: [...deaths.keys()],
  combos: bundle.combos.map(combo => combo.id), titles: bundle.titles.map(title => title.id),
  combosWithGoldens: bundle.combos.map(combo => combo.id),
  hijacks: bundle.cards.flatMap(card => (card.hijacks ?? []).map(hijack => hijackId(card.id, hijack.relicId, hijack.side))),
  identities: bundle.identities.map(identity => identity.id), relics: fullPool, starterRelics: fullPool,
};
type CoverageKind = keyof typeof expectations;
const coverageKinds = Object.keys(expectations) as CoverageKind[];
function makeCoverage() {
  return Object.fromEntries(coverageKinds.map(kind => [kind, new Map<string, Replay>()])) as Record<CoverageKind, Map<string, Replay>>;
}
type Coverage = ReturnType<typeof makeCoverage>;

function coverageAction(run: SwipeRunSnapshot, card: SwipeCardDef, options: Option[], rng: Mulberry32, coverage: Coverage): ChoiceAction {
  if (card.id === 'A_DUCK_2' && !coverage.titles.has('T_A_DUCK_DAY') && Number.isFinite(options[0].score)) return choices[0];
  for (const option of options) {
    const { action, projection } = option;
    if (action.side === 'megaphone') continue;
    if (card[action.side].risk && projection.scriptedDeathPct && !coverage.endings.has(card[action.side].risk!.deathId)) return action;
  }
  const firstHijack = card.hijacks?.find(rule => run.relics.includes(rule.relicId) && (!rule.requiresComboId || run.activeCombos.includes(rule.requiresComboId)));
  if (firstHijack && !coverage.hijacks.has(hijackId(card.id, firstHijack.relicId, firstHijack.side))) return { side: firstHijack.side };
  if ([...commitments].some(([flag, id]) => card.right.addFlags?.includes(flag) && !coverage.endings.has(id))) return choices[1];
  return run.seed % 3 === 0 ? best(options).action : randomAction(run, rng);
}

function observeCommit(data: Accumulator, run: SwipeRunSnapshot, next: SwipeRunSnapshot, card: SwipeCardDef,
  action: ChoiceAction, projection: ChoiceProjection, sawDanger: Set<string>, found: (kind: CoverageKind, id: string) => void,
) {
  const outcome = next.lastOutcome!;
  const scripted = outcome.deathId !== null && deaths.get(outcome.deathId)?.triggerEdge === 'card';
  const trace = projection.trace!;
  const protectedBy = !scripted && projection.protectedBy;
  const rawEdges = scripted ? SWIPE_STATS.flatMap(stat => {
    const after = outcome.statsAfter[stat];
    return after === 0 || after === 100 ? [{ stat, edge: after === 0 ? 'min' : 'max' }] : [];
  }) : trace.rawEdges;
  if (rawEdges.length > 1) {
    data.simultaneousEdges++;
    increment(data.simultaneousPatterns, rawEdges.map(({ stat, edge }) => `${stat}:${edge}`).join('+'));
  }
  if (scripted) data.scriptedDeaths++;
  if (protectedBy) data.successfulProtection++;
  const initial = trace.steps[0];
  if (!scripted && initial.source === 'hijack') found('hijacks', hijackId(card.id, initial.id!, action.side));
  const source = scripted ? 'cardRisk' : initial.source;
  const cardGroup = card.isBoss ? 'boss' : card.isGolden ? 'golden' : card.arc ? 'arc' : ordinary(card) ? 'ordinary' : 'opening';
  const steps: readonly { source: string; delta: StatDelta }[] = scripted ? [{ source, delta: outcome.delta }] : trace.steps;
  const bucket = data.delta[cardGroup] ??= { commits: 0, sum: {} };
  bucket.commits++;
  for (const step of steps) {
    const sum = bucket.sum[step.source] ??= [0, 0, 0, 0];
    SWIPE_STATS.forEach((stat, i) => { sum[i] += step.delta[stat] ?? 0; });
  }
  for (const stat of SWIPE_STATS) {
    const from = run.stats[stat];
    const to = outcome.statsAfter[stat];
    const delta = outcome.delta[stat] ?? 0;
    if (!Number.isInteger(to) || to < 0 || to > 100 || to - from !== delta
      || Math.abs(steps.reduce((sum, step) => sum + (step.delta[stat] ?? 0), 0) - delta) > 1e-9
      || (!scripted && projection.successStats[stat] !== to)) throw new Error(`预判归因和实际净值不符：${stat} ${from}/${delta}/${to}`);
    increment(data.transitions[stat] ??= {}, `${from},${delta},${to}`);
    const danger = to <= 12 && to > 0 ? 'min' : to >= 88 && to < 100 ? 'max' : null;
    if (danger && !sawDanger.has(`${stat}:${danger}`)) {
      sawDanger.add(`${stat}:${danger}`);
      increment(data.firstDanger, `${stat}:${danger}/${cardGroup}/${source}`);
    }
  }
  if (action.side === 'megaphone') {
    increment(data.shoutModes, action.mode);
    increment(data.shoutTurns, `${run.turn}/${action.mode}`);
  }
}

const exceptions: (Replay & { code: string; message: string })[] = [];
const errorCounts: Counts = {};
function simulate(seed: number, strategy: Strategy, data: Accumulator, evidence: Coverage) {
  const rng = new Mulberry32((seed ^ 0x27d4eb2f) >>> 0);
  const draftRng = new Mulberry32((seed ^ 0x165667b1) >>> 0);
  const talents = strategy === 'progression' || strategy === 'coverage' ? fullTalents : [];
  const pool = strategy === 'balanced' || strategy === 'random' ? defaultPool : fullPool;
  const combo = strategy === 'combo_hunter' ? bundle.combos[seed % bundle.combos.length] : undefined;
  const replay: Replay = { strategy, seed, identityId: '', actions: [] };
  const found = (kind: CoverageKind, id: string) => { if (!evidence[kind].has(id)) evidence[kind].set(id, replay); };
  const sawDanger = new Set<string>();
  data.attempted++;
  try {
    const identity = SwipeEngine.rollIdentity(seed, bundle, talents);
    replay.identityId = identity.id;
    let run = SwipeEngine.createInitialRun({ seed, runId: `sim-${seed}`, identityId: identity.id,
      rules: { unlockedRelicIds: pool, talentIds: talents }, challengeSource: null }, bundle);
    for (let commits = 0; commits < run.totalTurns && !run.ended; commits++) {
      if (run.draft) {
        const first = run.draft.turn === 2;
        const countOffers = () => {
          for (const id of run.draft!.offers) {
            increment(data.draftOfferCounts, `${run.turn}/${id}`);
            if (first) increment(data.firstDraftOffers, id);
          }
        };
        countOffers();
        if (strategy === 'progression' && mayRefresh(run)) {
          replay.actions.push(`${run.turn}:free-reroll`);
          run = SwipeEngine.rerollDraftOffers(run, bundle, 'free');
          increment(data.activeSkills, 'free-reroll');
          countOffers();
        }
        for (let remaining = run.draft?.picksLeft ?? 0; remaining > 0; remaining--) {
          if (!run.draft) throw new Error('补给提前结束');
          const priority = strategy === 'coverage' ? fullPool.filter(id => !evidence.starterRelics.has(id)) : [];
          const id = chooseDraft(run.draft.offers, run.relics, draftRng, combo, priority);
          replay.actions.push(`${run.turn}:pick:${id}`);
          const next = SwipeEngine.pickDraftRelic(run, id, bundle);
          if (next === run || next.draft?.picksLeft === run.draft.picksLeft) throw new Error('补给未推进');
          if (first) {
            increment(data.firstDraftPicks, id);
            found('starterRelics', id);
          }
          if (next.relicCharges[id] !== undefined) increment(data.chargedRelicsPicked, id);
          run = next;
        }
      }
      let card = cards.get(run.currentCardId!);
      if (!card || run.draft || run.pendingRevive) throw new Error(`第 ${run.turn} 幕缺少已发的可操作牌`);
      observeIssue(data, run, card);
      let action: ChoiceAction;
      if (strategy === 'random') action = randomAction(run, rng);
      else {
        const options = legalOptions(run);
        const requiredShouts = combo?.minMegaphoneUses ?? 0;
        const safeShouts = requiredShouts > run.usedMegaphoneCount ? options.filter(option => option.action.side === 'megaphone' && Number.isFinite(option.score)) : [];
        const option = best(safeShouts.length ? safeShouts : options);
        action = strategy === 'coverage' ? coverageAction(run, card, options, rng, evidence) : option.action;
        if (strategy === 'progression' && !Number.isFinite(option.score)) {
          const rescued = rescue(run);
          if (rescued) {
            replay.actions.push(`${run.turn}:${card.id}:${rescued.action.kind}${rescued.action.kind === 'lock_stat' ? `:${rescued.action.stat}` : ''}`);
            increment(data.activeSkills, rescued.action.kind);
            run = rescued.run;
            action = rescued.option.action;
            if (rescued.action.kind === 'redraw_normal') {
              card = cards.get(run.currentCardId!)!;
              observeIssue(data, run, card);
            }
          }
        }
      }
      replay.actions.push(`${run.turn}:${card.id}:${actionLabel(action)}`);
      const projection = SwipeEngine.projectChoice(run, action, bundle, true);
      const key = cardKey(run);
      const next = SwipeEngine.applyChoice(run, key, action, bundle, false);
      if (!projection?.trace || next === run || !next.lastOutcome || next.lastOutcome.key !== key
        || next.pendingRevive || next.turn !== run.turn + Number(!next.ended)) throw new Error('结算未正常推进');
      observeCommit(data, run, next, card, action, projection, sawDanger, found);
      run = next;
    }
    const ending = run.ended;
    if (!ending || !deaths.has(ending.deathId) || (ending.victory && run.turn !== run.totalTurns)) throw new Error('没有合法终局');
    for (const id of run.cardHistory) {
      found('cards', id);
      if (cards.get(id)!.arc) found('arcs', id);
      if (cards.get(id)!.isGolden) found('goldenCards', id);
    }
    found('endings', ending.deathId);
    found('identities', run.identityId);
    for (const id of run.relics) found('relics', id);
    for (const id of run.activeCombos) found('combos', id);
    for (const combo of bundle.combos) {
      if (run.activeCombos.includes(combo.id) && combo.injectCardIds.every(id => run.cardHistory.includes(id))) {
        found('combosWithGoldens', combo.id);
      }
    }
    for (const { id } of ending.earnedTitles) found('titles', id);
    if (ending.victory) data.wins++;
    else increment(data.deaths, ending.deathId);
    for (const group of [data.regions[run.region], data.identities[run.identityId]]) {
      group.runs++;
      group.wins += Number(ending.victory);
      if (edges.includes(ending.deathId)) increment(group.deaths, ending.deathId);
    }
    data.turns.push(ending.turnsSurvived);
    data.reputation.push(ending.reputationEarned);
    (ending.victory ? data.victoryRep : data.exitRep).push(ending.reputationEarned);
    increment(data.remainingCharge, String(run.megaphoneCharge));
    increment(data.remainingProgress, String(run.megaphoneChargeProgress));
    for (const [id, remaining] of Object.entries(run.relicCharges)) increment(data.spareRelicCharges, `${id}/${remaining}`);
  } catch (error) {
    data.exceptions++;
    data.reputation.push(0); // 不把异常 seed 从累计局数中剔除。
    const code = error instanceof DomainError ? error.code : 'SIM_INVARIANT';
    increment(errorCounts, code);
    if (exceptions.length < 20) exceptions.push({ ...replay, code, message: error instanceof Error ? error.message : String(error) });
  }
}

function quantiles(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (p: number) => sorted.length ? sorted[Math.ceil(p * sorted.length) - 1] : null;
  return { samples: sorted.length, p10: at(0.1), p50: at(0.5), p90: at(0.9) };
}

// 每个 seed 都是一次从零开始的窗口；严格按后续 seed 累计，尾端未达到预算的窗口用右删失标记。
function gamesToBudget(reputation: number[], budget: number, terminalMultiplier: number) {
  const lengths: number[] = [];
  let end = 0, total = 0;
  for (let start = 0; start < reputation.length; start++) {
    while (end < reputation.length && total < budget) total += reputation[end++] * terminalMultiplier;
    if (total >= budget) lengths.push(end - start);
    total -= reputation[start] * terminalMultiplier;
  }
  const censored = reputation.length - lengths.length;
  if (censored > 0) {
    // 尾部删失窗口的观察长度为 1..censored；未知值一定大于观察长度。
    const counts = new Map<number, number>();
    for (const length of lengths) counts.set(length, (counts.get(length) ?? 0) + 1);
    const bounds = (p: number): readonly [number | null, number | null] => {
      const rank = Math.ceil(p * reputation.length);
      let lower = null, completed = 0;
      for (let turns = 1; turns <= reputation.length + 1; turns++) {
        completed += counts.get(turns) ?? 0;
        if (completed >= rank) return [lower ?? turns, turns];
        if (lower === null && completed + Math.min(censored, turns - 1) >= rank) lower = turns;
      }
      return [lower, null];
    };
    const p10 = bounds(0.1), p50 = bounds(0.5), p90 = bounds(0.9);
    const exact = ([low, high]: ReturnType<typeof bounds>) => low === high ? low : null;
    return { samples: reputation.length, attained: lengths.length, censored, p10: exact(p10), p50: exact(p50), p90: exact(p90),
      bounds: { p10, p50, p90 } };
  }
  return { ...quantiles(lengths), attained: lengths.length, censored };
}

function wilson(wins: number, samples: number) {
  if (!samples) return null;
  const z = 1.959963984540054;
  const p = wins / samples, n = z ** 2 / samples;
  const center = (p + n / 2) / (1 + n);
  const spread = z * Math.sqrt((p * (1 - p) + n / 4) / samples) / (1 + n);
  return [Math.max(0, center - spread), Math.min(1, center + spread)];
}

function percentages(counts: Counts, denominator: number) {
  return Object.fromEntries(Object.entries(counts).map(([id, count]) => [id, { count, share: share(count, denominator) }]));
}

function summarize(data: Accumulator) {
  const failures = data.attempted - data.wins;
  const edgeCounts = Object.fromEntries(edges.map(id => [id, data.deaths[id]]));
  const boundaryFailures = Object.values(edgeCounts).reduce((sum, count) => sum + count, 0);
  const groupStats = (groups: Record<string, ReturnType<typeof population>>) => Object.fromEntries(Object.entries(groups)
    .map(([id, { runs, wins, deaths }]) => [id, { runs, wins, winRate: share(wins, runs), boundaryDeaths: percentages(deaths, runs - wins) }]));
  const ordinaryIssues = Object.values(data.shapes).reduce((sum, count) => sum + count, 0);
  return {
    runsAttempted: data.attempted, runsCompleted: data.turns.length, wins: data.wins, failures, exceptions: data.exceptions,
    winRate: share(data.wins, data.attempted), wilson95: wilson(data.wins, data.attempted), survivalTurns: quantiles(data.turns),
    byRegion: groupStats(data.regions), byIdentity: groupStats(data.identities), deaths: data.deaths,
    boundaryFailures, boundaryShareOfFailures: share(boundaryFailures, failures), mainBoundaries: percentages(edgeCounts, boundaryFailures),
    simultaneousEdges: data.simultaneousEdges, simultaneousPatterns: data.simultaneousPatterns,
    scriptedDeaths: data.scriptedDeaths, successfulProtection: data.successfulProtection,
    ordinaryIssues, shapes: percentages(data.shapes, ordinaryIssues),
    ordinaryByActRegion: Object.fromEntries(Object.entries(data.buckets).map(([id, bucket]) => [id, {
      total: bucket.total, cardShares: percentages(bucket.cards, bucket.total), bareAverage: bucket.bareDelta.map(sum => share(sum, bucket.total)),
    }])),
    megaphoneModes: data.shoutModes, megaphoneByTurn: data.shoutTurns, remainingCharge: data.remainingCharge, remainingProgress: data.remainingProgress,
    chargedRelicsPicked: data.chargedRelicsPicked, spareRelicCharges: data.spareRelicCharges, activeSkills: data.activeSkills,
    draftOfferCounts: data.draftOfferCounts, firstDraftOffers: data.firstDraftOffers, firstDraftPicks: data.firstDraftPicks,
    reputation: { exit: quantiles(data.exitRep), victory: quantiles(data.victoryRep), first35: gamesToBudget(data.reputation, 35, 1),
      spend1510: { noVideo: gamesToBudget(data.reputation, 1510, 1), everyTerminalDouble: gamesToBudget(data.reputation, 1510, 2) } },
    firstDangerBySource: data.firstDanger, statTransitionsBeforeDeltaAfter: data.transitions,
    deltaByCardGroup: Object.fromEntries(Object.entries(data.delta).map(([id, { commits, sum }]) => [id, {
      commits, sum, meanPerCommit: Object.fromEntries(Object.entries(sum).map(([source, values]) => [source, values.map(value => value / commits)])),
    }])),
  };
}

function main() {
  const range = parseArgs(process.argv.slice(2));
  const { suite, start, count, defaultStart, defaultCount, overridden } = range;
  const strategies: Strategy[] = suite === 'progression' ? ['progression'] : [...BASELINE, 'combo_hunter'];
  const coverage = makeCoverage();
  const data = new Map(strategies.map(strategy => [strategy, accumulator()]));
  for (const [strategy, tally] of data) for (let offset = 0; offset < count; offset++) simulate(start + offset, strategy, tally, coverage);
  const results = Object.fromEntries([...data].map(([strategy, tally]) => [strategy, summarize(tally)]));
  const covered = () => coverageKinds.every(kind => expectations[kind].every(id => coverage[kind].has(id)));
  // 覆盖集与训练/留出集隔离；自定义区间不是本次预登记留出门禁。
  const coverageTally = accumulator();
  const supplementStart = 30000;
  const supplement = new Map(BASELINE.map(strategy => [strategy, accumulator()]));
  if (suite === 'holdout' && !overridden) {
    for (let seed = supplementStart; seed < supplementStart + 20000 && !covered(); seed++) simulate(seed, 'coverage', coverageTally, coverage);
    for (const [strategy, tally] of supplement) {
      const low = allBuckets.filter(id => data.get(strategy)!.buckets[id].total < 400);
      for (let seed = 50000; low.some(id => tally.buckets[id].total < 400) && seed < 70000; seed++) simulate(seed, strategy, tally, coverage);
    }
  }
  const highFrequency = [];
  for (const strategy of BASELINE) for (const [id, bucket] of Object.entries(data.get(strategy)?.buckets ?? {})) {
    const extra = supplement.get(strategy)!.buckets[id];
    const sample = bucket.total < 400 && extra.total >= 400 ? extra : bucket;
    const missingModes = Object.entries(sample.cards).filter(([, n]) => n / sample.total >= 0.08)
      .map(([cardId, n]) => ({ cardId, share: n / sample.total, missingModes: MEGAPHONE_MODES.filter(mode => !cards.get(cardId)!.megaphoneOverrides?.[mode]) }));
    highFrequency.push({ strategy, bucket: id, baselineSample: bucket.total, supplementarySample: extra.total, usedSample: sample.total, cards: missingModes });
  }
  const missing = Object.fromEntries(coverageKinds.map(kind => [kind, expectations[kind].filter(id => !coverage[kind].has(id))]));
  const gates: { id: string; pass: boolean; actual: unknown; requirement: string }[] = [];
  const gate = (id: string, pass: boolean, actual: unknown, requirement: string) => gates.push({ id, pass, actual, requirement });
  const exceptionCount = [...data.values(), coverageTally, ...supplement.values()].reduce((sum, tally) => sum + tally.exceptions, 0);
  gate('zero_exceptions', exceptionCount === 0, exceptionCount, '0（含覆盖集）');
  if (suite === 'holdout') {
    gate('registered_holdout', !overridden, [start, start + count - 1], '10000..29999，每策略 20000 局');
    for (const strategy of BASELINE) {
      const result = results[strategy];
      const [min, max] = strategy === 'balanced' ? [0.20, 0.40] : [0.01, 0.05];
      const inRange = (value: number | null, low: number, high: number) => value !== null && value >= low && value <= high;
      gate(`${strategy}/win_rate`, inRange(result.winRate, min, max), result.winRate, `${min}..${max} / 全部运行`);
      gate(`${strategy}/boundary_share`, (result.boundaryShareOfFailures ?? 0) >= 0.60, result.boundaryShareOfFailures, '>=0.60 / 全部失败');
      for (const id of edges) {
        const maxShare = id === 'D_NETWORK_MAX' ? 0.20 : 0.25;
        const value = result.mainBoundaries[id].share;
        gate(`${strategy}/${id}`, inRange(value, 0.03, maxShare), value, `0.03..${maxShare} / 边界主死因`);
      }
      for (const [shape, nominal] of Object.entries(shapeTargets)) {
        const value = result.shapes[shape].share;
        const count = result.shapes[shape].count;
        const target = Math.round(nominal * 100);
        const pass = result.ordinaryIssues > 0 && count * 100 >= (target - 8) * result.ordinaryIssues && count * 100 <= (target + 8) * result.ordinaryIssues;
        gate(`${strategy}/shape/${shape}`, pass, value, `${target}±8% / 普通发牌`);
      }
      gate(`${strategy}/shape/invalid`, result.shapes.invalid.count === 0, result.shapes.invalid.count, '非同压、非贪心至少一维反号');
    }
    for (const bucket of highFrequency) {
      gate(`${bucket.strategy}/${bucket.bucket}/min_sample`, bucket.usedSample >= 400, bucket.usedSample, '>=400');
      const failures = bucket.cards.filter(card => card.missingModes.length);
      gate(`${bucket.strategy}/${bucket.bucket}/explicit_modes`, failures.length === 0, failures, '所有普通发牌占比≥8%的牌显式覆盖 3 模式');
    }
    for (const kind of ['arcs', 'goldenCards', 'endings', 'combos', 'combosWithGoldens', 'titles', 'hijacks'] as const) {
      gate(`reachability/${kind}`, missing[kind].length === 0, missing[kind], '每个 ID 至少一条从合法初始局开始的可重演序列');
    }
  }

  const failures = gates.filter(rule => !rule.pass);
  const progression = results.progression;
  console.log(JSON.stringify({
    contentVersion: bundle.manifest.content_version, strategyVersion: STRATEGY_VERSION, suite,
    seedRangePerStrategy: [start, start + count - 1], defaultRange: [defaultStart, defaultStart + defaultCount - 1],
    seedsPerStrategy: count, overridden, suppliedOverrides: range.suppliedOverrides, runsAttempted: count * strategies.length,
    configuration: { baselineRelics: defaultPool, comboHunterRelics: fullPool, progressionRelics: fullPool, progressionTalents: fullTalents,
      progressionFreeRefreshRequiresHeldRelic: true, strategyRngSalt: '0x27d4eb2f', draftPolicyRngSalt: '0x165667b1', statOrder: SWIPE_STATS },
    zeroExceptions: exceptionCount === 0, exceptionCount, errorCounts, exceptionExamples: exceptions,
    gates, failedGates: failures.map(rule => rule.id), progressionReview: progression ? {
      winRate: progression.winRate, threshold: 0.60, required: (progression.winRate ?? 0) > 0.60,
    } : null, highFrequency, byStrategy: results,
    coverage: { targetedTrials: coverageTally.attempted, targetedSeedRange: coverageTally.attempted ? [supplementStart, supplementStart + coverageTally.attempted - 1] : null,
      bucketSupplementRuns: Object.fromEntries([...supplement].map(([strategy, tally]) => [strategy, tally.attempted])),
      bucketSupplementStart: 50000, missing, witnesses: Object.fromEntries(coverageKinds.map(kind => [kind, Object.fromEntries(coverage[kind])])) },
  }, null, 2));
  if (failures.length) {
    for (const { id, actual, requirement } of failures) console.error(`不达标 ${id}: ${JSON.stringify(actual)}；要求 ${requirement}`);
    process.exitCode = 1;
  }
  if (progression && (progression.winRate ?? 0) > 0.60) console.error('复查：成品胜率超过 60%，需回查强构筑与充电经济。');
}

try { main(); } catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  console.error('用法：npm run simulate:reigns -- --suite=tune|holdout|progression [--seed-start=<uint32>] [--seeds=<n>]');
  process.exitCode = 2;
}
