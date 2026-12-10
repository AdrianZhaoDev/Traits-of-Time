import assert from 'node:assert/strict';
import test from 'node:test';
import { Mulberry32, uniformInt } from '../src/game/core/engine/RandomSource.ts';
import { cardKey, cardMeetsGate, canTakeAllDraftRelics, megaphoneCap, megaphoneInterval, SwipeEngine as Engine } from '../src/reigns/engine.ts';
import { MEGAPHONE_MODES, SWIPE_STATS } from '../src/reigns/types.ts';
import {
  bundle, CAP, DEFAULT_POOL, DOCTOR, EXTRA, FULL_POOL, GLUE, HEADSTART, initialRun, LIGHTER, RADIO, REFRESH, replayEngine, WIN_INPUTS, WIN_SEED,
} from './fixtures/reigns-route-a.mjs';

const left = { side: 'left' };
const right = { side: 'right' };
const fill = 'N_WELL_ROPE';
const wall = 'N_CRUMBLING_WALL';
const mid = { physique: 50, silver: 50, network: 50, authority: 50 };
const vector = delta => SWIPE_STATS.map(stat => delta[stat] ?? 0);
const lock = { kind: 'lock_stat', relicId: GLUE, stat: 'physique' };
const burn = { kind: 'redraw_normal', relicId: LIGHTER };
const shout = mode => ({ side: 'megaphone', mode });

// 短剧和叠加测试只变动局面的压力与抽样权重；保留生产档期、分支、条件、旗和奇物。
function quietContent(drawIds = [fill]) {
  const content = structuredClone(bundle);
  for (const card of content.cards) {
    if (!card.isBoss && card.id !== content.manifest.opening_card_id) card.weight = Number(drawIds.includes(card.id));
    const choices = [card.left, card.right, ...Object.values(card.megaphoneOverrides ?? {}).map(mode => mode.choice),
      ...(card.hijacks ?? []).map(hijack => hijack.overrideChoice)];
    for (const choice of choices) choice.delta = {};
  }
  return content;
}

function riskContent() {
  const content = quietContent([wall, fill]);
  content.cards.find(card => card.id === fill).condition = { op: 'compare', field: 'turn', comparator: 'gte', value: 3 };
  return content;
}

function settle(run, action = left, content = bundle, revive = false) {
  const next = Engine.applyChoice(run, cardKey(run), action, content, revive);
  assert.notEqual(next, run, `未结算 ${run.seed}/${run.turn}/${run.currentCardId}/${action.mode ?? action.side}`);
  return next;
}

function startCard(content, seed = 4, opts = {}) {
  const draft = settle(initialRun(seed, { content, ...opts }), left, content);
  return Engine.pickDraftRelic(draft, draft.draft.offers[0], content);
}

test('同种子同输入逐幕复现三条 RNG、抽牌、Boss 栏位、补给和终局', () => {
  let run = initialRun(WIN_SEED);
  let restored = structuredClone(run);
  const draftTurns = [];
  for (const input of WIN_INPUTS) {
    if (run.draft) draftTurns.push(run.turn);
    run = replayEngine(run, [input]);
    restored = replayEngine(JSON.parse(JSON.stringify(restored)), [input]);
    assert.deepEqual(restored, run, `seed=${run.seed}/${run.turn}/${input}`);
  }
  assert.deepEqual(draftTurns, [2, 6, 14]);
  for (const { turn, card_id } of bundle.manifest.boss_schedule) assert.equal(run.cardHistory[turn - 1], card_id);
  assert.equal(run.ended?.deathId, 'D_VICTORY_1645');
  assert.equal(run.ended?.turnsSurvived, 30);
  assert.deepEqual(SWIPE_STATS.map(key => run.ended.finalStats[key]), vector(run.stats));
});

test('浏览精确/模糊选择、无电模式、旧键、非法动作不抽三流也不扣资源', () => {
  const run = initialRun();
  const bytes = JSON.stringify(run);
  const view = Engine.buildActiveCardView(run, bundle);
  assert.equal(view.left.impact.kind, 'signal');
  for (const action of [left, right, ...MEGAPHONE_MODES.map(shout)]) {
    const plain = Engine.projectChoice(run, action, bundle);
    const { trace, ...traced } = Engine.projectChoice(run, action, bundle, true);
    assert.deepEqual(traced, plain);
    assert.ok(trace.steps.length);
    assert.equal(Engine.applyChoice(run, 'old:c:1', action, bundle, false), run);
  }
  assert.equal(Engine.applyChoice(run, cardKey(run), shout('invalid'), bundle, false), run);
  assert.equal(Engine.useRelic(run, cardKey(run), burn, bundle), run);
  assert.equal(JSON.stringify(run), bytes);
  const next = settle(run, shout('clearance'));
  assert.equal(Engine.applyChoice(next, view.key, left, bundle, false), next);
  const afterPick = Engine.pickDraftRelic(next, next.draft.offers[0], bundle);
  assert.equal(Engine.projectChoice(afterPick, shout('pitch'), bundle, true), null);
  assert.equal(Engine.applyChoice(afterPick, cardKey(afterPick), shout('pitch'), bundle, false), afterPick);
});

test('三模式走各自逐牌、首标签、默认查表，只扣一电，不推进充电或风险流', () => {
  const start = initialRun(4, { talents: [CAP, HEADSTART] });
  const opening = bundle.cards.find(card => card.id === start.currentCardId);
  const alternatives = [];
  for (const mode of MEGAPHONE_MODES) {
    const action = shout(mode);
    const view = Engine.buildActiveCardView(start, bundle).megaphone[mode];
    const spec = opening.megaphoneOverrides[mode];
    assert.equal(view.line, spec.line);
    const next = settle(start, action);
    assert.deepEqual(vector(next.lastOutcome.delta), vector(spec.choice.delta));
    assert.equal(next.lastOutcome.resultText, spec.choice.resultText);
    assert.equal(next.megaphoneCharge, 1);
    assert.equal(next.megaphoneChargeProgress, 0);
    assert.equal(next.usedMegaphoneCount, 1);
    assert.deepEqual(next.riskPrng, start.riskPrng);
    alternatives.push(vector(next.lastOutcome.delta).join(','));
  }
  assert.equal(new Set(alternatives).size, 3);
  const content = quietContent();
  const card = content.cards.find(card => card.id === fill);
  delete card.megaphoneOverrides;
  const run = startCard(content);
  for (const tags of [['flood', 'official'], ['unmapped']]) {
    card.tags = tags;
    for (const mode of MEGAPHONE_MODES) {
      const spec = content.megaphone.modes[mode];
      assert.equal(settle(run, shout(mode), content).lastOutcome.resultText,
        (spec.fallbackTemplates[tags[0]] ?? spec.defaultFallback).choice.resultText);
    }
  }
});

test('继续的普通牌每六幕充电；收音机额外进度、充满清零、喊话保留未兑换进度', () => {
  const content = quietContent();
  const start = startCard(content);
  const at = (charge, progress, relics = start.relics) => ({ ...start, megaphoneCharge: charge, megaphoneChargeProgress: progress, relics });
  const fifth = settle(at(0, 4), left, content);
  assert.deepEqual([fifth.megaphoneCharge, fifth.megaphoneChargeProgress], [0, 5]);
  const sixth = settle(at(0, 5), left, content);
  assert.deepEqual([sixth.megaphoneCharge, sixth.megaphoneChargeProgress], [1, 0]);
  const shouted = settle(at(1, 4), shout('pitch'), content);
  assert.deepEqual([shouted.megaphoneCharge, shouted.megaphoneChargeProgress], [0, 4]);
  content.cards.find(card => card.id === fill).tags = ['rumour'];
  const excess = settle(at(0, 5, [RADIO]), left, content);
  assert.deepEqual([excess.megaphoneCharge, excess.megaphoneChargeProgress], [1, 1]);
  const full = settle(at(1, 5, [RADIO]), left, content);
  assert.deepEqual([full.megaphoneCharge, full.megaphoneChargeProgress], [2, 0]);
  const stillFull = settle(full, left, content);
  assert.deepEqual([stillFull.megaphoneCharge, stillFull.megaphoneChargeProgress], [2, 0]);
  assert.equal(megaphoneCap(initialRun(4, { talents: [CAP] }), bundle), 3);
});

test('八类边界与同时触边：先按越界距离，再按体魄、银粮、人脉、官威', () => {
  const content = quietContent();
  const card = content.cards.find(card => card.id === fill);
  const start = { ...startCard(content), stats: mid };
  for (const stat of SWIPE_STATS) for (const [edge, change] of [['MIN', -50], ['MAX', 50]]) {
    card.left.delta = { [stat]: change };
    const next = settle(start, left, content);
    assert.equal(next.ended.deathId, `D_${stat.toUpperCase()}_${edge}`);
    assert.equal(next.lastOutcome.statsAfter[stat], edge === 'MIN' ? 0 : 100);
  }
  for (const [delta, deathId] of [[{ physique: -53, authority: 54 }, 'D_AUTHORITY_MAX'],
    [{ physique: -54, authority: 54 }, 'D_PHYSIQUE_MIN'], [{ silver: 50, network: -50 }, 'D_SILVER_MAX']]) {
    card.left.delta = delta;
    const projection = Engine.projectChoice(start, left, content, true);
    assert.equal(projection.trace.rawEdges.length, 2);
    const next = settle(start, left, content);
    assert.equal(next.ended.deathId, deathId);
    assert.equal(next.megaphoneChargeProgress, start.megaphoneChargeProgress);
    for (const stat of SWIPE_STATS) assert.equal(next.stats[stat] - start.stats[stat], next.lastOutcome.delta[stat] ?? 0);
  }
});

test('风险读取结算前状态；未武装、1%/99% 掷点、100% 不掷点各自独立', () => {
  const content = riskContent();
  const card = content.cards.find(card => card.id === wall);
  const run = { ...startCard(content), relics: [], stats: { ...mid, authority: 62 } };
  card.right.delta = { authority: 3 };
  const risk = card.right.risk;
  risk.failureDelta = { silver: -7 };
  assert.equal(Engine.projectChoice(run, right, content).scriptedDeathPct, 0);
  const unarmed = settle(run, right, content);
  assert.deepEqual(unarmed.riskPrng, run.riskPrng);
  assert.equal(unarmed.stats.authority, 65);

  // 固定寻找两个可复现的 RNG 状态，分别落在区间端点 0 与 99。
  const states = new Map();
  for (let i = 0; i < 1000 && states.size < 2; i++) {
    const rng = new Mulberry32(i);
    const before = rng.exportState();
    const roll = uniformInt(0, 99, rng);
    if (roll === 0 || roll === 99) states.set(roll, [before, rng.exportState()]);
  }
  assert.equal(states.size, 2);
  for (const pct of [1, 99, 100]) for (const [roll, [before, after]] of states) {
    risk.chancePct = pct;
    const armed = { ...run, stats: { ...mid, authority: 70 }, riskPrng: before };
    const projection = Engine.projectChoice(armed, right, content);
    assert.equal(projection.scriptedDeathPct, pct);
    const actual = settle(armed, right, content);
    assert.deepEqual(actual.riskPrng, pct === 100 ? before : after);
    assert.equal(actual.lastOutcome.deathId, roll < pct ? risk.deathId : null);
    assert.deepEqual(actual.lastOutcome.delta, roll < pct ? { silver: -7 } : { authority: 3 });
  }
});

test('倍率依次叠加且有上下限、条件加值读前态、半值远离 0；精确预览和归因等于实际净值', () => {
  const content = quietContent();
  const card = content.cards.find(card => card.id === fill);
  card.tags = ['accounting', 'official', 'craft'];
  card.left.delta = { physique: -15, silver: 20, authority: 1 };
  const ruler = content.relics.find(relic => relic.id === 'CARD_MODERN_TAPE_MEASURE');
  const crafter = content.combos.find(combo => combo.id === 'COMBO_MASTER_CRAFTER');
  const ledger = content.combos.find(combo => combo.id === 'COMBO_IRON_ABACUS');
  ruler.passiveHooks.boostTag = { tag: 'accounting', stat: 'silver', scalePositiveDelta: 1.25 };
  const run = { ...startCard(content), stats: { ...mid, authority: 70 },
    relics: [ruler.id, 'CARD_MODERN_CALCULATOR', 'CARD_MODERN_RUBBER_STAMP'], activeCombos: [crafter.id, ledger.id] };
  const projection = Engine.projectChoice(run, left, content, true);
  assert.deepEqual(projection.successDelta, { physique: -8, silver: 29, network: 3, authority: -6 });
  assert.deepEqual(Engine.buildActiveCardView(run, content).left.impact, { kind: 'exact', delta: projection.successDelta });
  assert.deepEqual(settle(run, left, content).lastOutcome.delta, projection.successDelta);
  for (const stat of SWIPE_STATS) assert.ok(Math.abs(projection.trace.steps.reduce((sum, step) => sum + (step.delta[stat] ?? 0), 0) - (projection.successDelta[stat] ?? 0)) < 1e-9);
  card.left.delta = { physique: -15 };
  const noCombo = { ...run, activeCombos: [], relics: [ruler.id] };
  assert.deepEqual(settle(noCombo, left, content).lastOutcome.delta, { physique: -11 });
});

test('抗生素只救唯一体魄低界；有多界不耗药，卡式退场优先于触边与锁值', () => {
  const content = riskContent();
  const card = content.cards.find(card => card.id === wall);
  const run = { ...startCard(content), relics: [DOCTOR], relicCharges: { [DOCTOR]: 1 }, stats: { ...mid, physique: 10, silver: 95, authority: 70 } };
  card.left.delta = { physique: -12 };
  const predicted = Engine.projectChoice(run, left, content, true);
  assert.equal(predicted.protectedBy, DOCTOR);
  assert.deepEqual(predicted.trace.rawEdges, [{ stat: 'physique', edge: 'min' }]);
  const protectedRun = settle(run, left, content);
  assert.equal(protectedRun.stats.physique, 24);
  assert.equal(protectedRun.relicCharges[DOCTOR], 0);
  assert.equal(protectedRun.lastOutcome.delta.physique, 14);
  assert.equal(settle({ ...run, relicCharges: protectedRun.relicCharges }, left, content).ended.deathId, 'D_PHYSIQUE_MIN');

  card.left.delta = { physique: -12, silver: 6 };
  const two = settle(run, left, content);
  assert.equal(two.ended.deathId, 'D_PHYSIQUE_MIN');
  assert.equal(two.relicCharges[DOCTOR], 1);
  card.right.risk.chancePct = 100;
  card.right.risk.failureDelta = { physique: -12, silver: 7 };
  const failed = settle({ ...run, statLock: { stat: 'silver', remaining: 2 } }, right, content);
  assert.equal(failed.ended.deathId, 'D_CRISIS');
  assert.deepEqual(failed.lastOutcome.delta, { physique: -10 });
  assert.equal(failed.relicCharges[DOCTOR], 1);
  assert.deepEqual(failed.statLock, { stat: 'silver', remaining: 1 });
});

test('复活还原所有触边值并跳过已结算牌；纯卡式夹值，末幕复活直接通关', () => {
  const final = replayEngine(initialRun(), WIN_INPUTS.slice(0, -1));
  assert.equal(final.turn, 30);
  const content = structuredClone(bundle);
  const boss = content.cards.find(card => card.id === final.currentCardId);
  boss.left.delta = { physique: -100, authority: 100 };
  delete boss.left.risk;
  const fallen = settle(final, left, content, true);
  assert.ok(fallen.pendingRevive);
  assert.equal(fallen.ended, null);
  assert.equal(fallen.stats.physique, 0);
  assert.equal(fallen.stats.authority, 100);
  const revived = Engine.reviveRun(fallen, content);
  assert.equal(revived.ended.deathId, 'D_VICTORY_1645');
  assert.equal(revived.ended.turnsSurvived, 30);
  assert.deepEqual(revived.stats, { ...fallen.stats, physique: 25, authority: 75 });
  assert.equal(revived.megaphoneCharge, Math.min(2, fallen.megaphoneCharge + 1));
  assert.deepEqual(revived.cardHistory, fallen.cardHistory);
  assert.deepEqual(revived.riskPrng, fallen.riskPrng);
  assert.equal(Engine.reviveRun(revived, content), revived);

  const crisis = riskContent();
  const { risk } = crisis.cards.find(card => card.id === wall).right;
  risk.chancePct = 100;
  const caseRun = { ...startCard(crisis), stats: { physique: 5, silver: 93, network: 61, authority: 88 } };
  const pure = settle(caseRun, right, crisis, true);
  assert.equal(pure.pendingRevive.deathId, 'D_CRISIS');
  assert.deepEqual(Engine.reviveRun(pure, crisis).stats, { physique: 20, silver: 80, network: 61, authority: 80 });
  assert.equal(Engine.finalizePendingDeath(pure, crisis).ended.deathId, 'D_CRISIS');
  assert.equal(settle({ ...caseRun, revivedOnce: true }, right, crisis, true).ended.deathId, 'D_CRISIS');
});

const roots = bundle.cards.filter(card => card.arc?.beat === 1);
function onRoot(root, relicId = null) {
  const content = quietContent([fill, root.id]);
  content.cards.find(card => card.id === fill).condition = { op: 'compare', field: 'turn', comparator: 'ne', value: 3 };
  const start = startCard(content, 4, { talents: [CAP, HEADSTART] });
  const run = settle(start, left, content);
  assert.equal(run.currentCardId, root.id);
  return { run: { ...run, relics: relicId ? [relicId] : [] }, content };
}

for (const root of roots) {
  test(`${root.arc.id}：左右、三模式及配置劫持均跨 Boss 推进每一拍`, () => {
    const arc = bundle.cards.filter(card => card.arc?.id === root.arc.id).sort((a, b) => a.arc.beat - b.arc.beat);
    const { run, content } = onRoot(root);
    for (const action of [left, right, ...MEGAPHONE_MODES.map(shout)]) {
      let current = settle(run, action, content);
      assert.equal(current.currentCardId, 'B_1629_LOCKDOWN');
      assert.deepEqual(current.pendingInjectedCards, [arc[1].id]);
      assert.deepEqual(current.prng, run.prng);
      current = settle(current, left, content);
      for (const card of arc.slice(1)) {
        if (current.draft) current = Engine.pickDraftRelic(current, current.draft.offers[0], content);
        assert.equal(current.currentCardId, card.id);
        const finish = card.left.risk ? right : left;
        current = settle(current, finish, content);
      }
      assert.equal(current.ended, null);
      assert.equal(current.flags.some(flag => new RegExp(`^F_A_${root.arc.id.toUpperCase()}_\\d+$`).test(flag)), false);
      assert.deepEqual(current.cardHistory.filter(id => arc.some(card => card.id === id)), arc.map(card => card.id));
    }
    for (const hijack of root.hijacks ?? []) {
      const held = { ...run, relics: [hijack.relicId] };
      const action = { side: hijack.side };
      assert.equal(Engine.projectChoice(held, action, content, true).trace.steps[0].id, hijack.relicId);
      assert.equal(Engine.projectChoice(held, shout('clearance'), content, true).trace.steps[0].source, 'megaphone');
      const next = settle(held, action, content);
      assert.equal(next.lastOutcome.resultText, hijack.overrideChoice.resultText);
      assert.deepEqual(next.pendingInjectedCards, [arc[1].id]);
    }
  });
}

for (const [id, flag, fatalSide, deathId] of [
  ['glue', 'F_A_GLUE_SIGNED', left, 'D_A_GLUE_PUNCHCLOCK'], ['corn', 'F_A_CORN_VOUCHER', right, 'D_A_CORN_CURRENCY'],
]) test(`${id}：相同末拍选项只有签过承诺才确定退场，两条路径均清旗`, () => {
  const { run, content } = onRoot(roots.find(card => card.arc.id === id));
  for (const armed of [false, true]) {
    let current = settle(run, armed ? right : left, content);
    assert.equal(current.flags.includes(flag), armed);
    current = settle(settle(current, left, content), left, content);
    current = Engine.pickDraftRelic(current, current.draft.offers[0], content);
    current = settle(current, left, content);
    assert.equal(current.currentCardId, `A_${id.toUpperCase()}_4`);
    assert.equal(Engine.projectChoice(current, fatalSide, content).scriptedDeathPct, armed ? 100 : 0);
    const next = settle(current, fatalSide, content);
    assert.equal(next.lastOutcome.deathId, armed ? deathId : null);
    assert.deepEqual(next.flags, []);
    assert.deepEqual(next.riskPrng, current.riskPrng);
  }
});

test('续拍资格不满足、队列重复、容量不足均拒绝；金牌不会进普通池', () => {
  const { run, content } = onRoot(roots[0]);
  const targetId = content.cards.find(card => card.arc?.id === roots[0].arc.id && card.arc.beat === 2).id;
  const target = content.cards.find(card => card.id === targetId);
  const condition = target.condition;
  target.condition = { op: 'compare', field: 'turn', comparator: 'eq', value: 0 };
  assert.throws(() => settle(run, left, content), { code: 'REIGNS_INVALID_ARC_SUCCESSOR' });
  target.condition = condition;
  assert.throws(() => settle({ ...run, pendingInjectedCards: [targetId] }, left, content), { code: 'REIGNS_INVALID_ARC_SUCCESSOR' });
  assert.throws(() => settle({ ...run, turn: 29 }, left, content), { code: 'REIGNS_INVALID_ARC_SUCCESSOR' });
  const invalidGold = content.cards.find(card => card.isGolden);
  invalidGold.weight = 10_000;
  assert.equal(startCard(content).currentCardId, fill);
  assert.throws(() => settle({ ...run, currentCardId: fill, pendingInjectedCards: [invalidGold.id], turn: 4 }, left, content), { code: 'REIGNS_INVALID_INJECTED_CARD' });
});

test('普通池遵守条件、次数和冷却；只有所有候选冷却才放宽', () => {
  const other = 'N_MILL_QUEUE';
  const content = quietContent([fill, other]);
  const first = content.cards.find(card => card.id === fill);
  const second = content.cards.find(card => card.id === other);
  delete second.act;
  delete second.region;
  delete first.maxPerRun;
  first.cooldownCards = 9;
  second.condition = { op: 'compare', field: 'turn', comparator: 'gte', value: 3 };
  second.maxPerRun = 1;
  const run = startCard(content);
  assert.equal(run.currentCardId, fill);
  const following = settle(run, left, content);
  assert.equal(following.currentCardId, other);
  const boss = settle(following, left, content);
  assert.equal(boss.currentCardId, 'B_1629_LOCKDOWN');
  assert.equal(settle(boss, left, content).currentCardId, fill);
});

test('首个可用劫持只替换指定一侧，且抽样加权不越过牌池资格', () => {
  const hijacked = 'N_GLUE_CICADA';
  const content = quietContent([fill, hijacked]);
  const card = content.cards.find(card => card.id === hijacked);
  delete card.condition;
  delete card.region;
  delete card.act;
  const eligible = content.cards.filter(entry => entry.id === fill || entry.id === hijacked);
  for (const seed of [0, 4, 6, 8, 10, 20, 32, 44]) {
    const draft = settle(initialRun(seed, { content }), left, content);
    const rng = Mulberry32.restore(draft.prng);
    const roll = rng.nextUint32() / 0x100000000;
    for (const relic of [GLUE, RADIO]) {
      const offer = { ...draft, draft: { ...draft.draft, offers: [relic] } };
      const next = Engine.pickDraftRelic(offer, relic, content);
      const weights = eligible.map(entry => entry === card && relic === GLUE ? 1.25 : 1);
      assert.equal(next.currentCardId, eligible[roll * (weights[0] + weights[1]) < weights[0] ? 0 : 1].id);
    }
  }
  const run = { ...startCard(content), currentCardId: hijacked, relics: [GLUE, LIGHTER] };
  const [rule] = card.hijacks;
  card.hijacks.unshift({ ...rule, requiresComboId: 'COMBO_MASTER_CRAFTER', relicId: LIGHTER });
  assert.equal(Engine.projectChoice(run, { side: rule.side }, content, true).trace.steps[0].id, GLUE);
  assert.equal(Engine.projectChoice(run, { side: rule.side === 'left' ? 'right' : 'left' }, content, true).trace.steps[0].source, 'base');
  const enabled = { ...run, activeCombos: ['COMBO_MASTER_CRAFTER'] };
  assert.equal(Engine.projectChoice(enabled, { side: rule.side }, content, true).trace.steps[0].id, LIGHTER);
});

test('十件默认池无锁定奇物；获得解锁后入报价，免费刷新不超过一次且双领不重新抽', () => {
  const seen = new Set();
  const unlockedSeen = new Set();
  for (let seed = 0; seed < 64; seed++) {
    const normal = settle(initialRun(seed), left);
    assert.equal(new Set(normal.draft.offers).size, 3);
    for (const id of normal.draft.offers) seen.add(id);
    const unlocked = settle(initialRun(seed, { pool: FULL_POOL }), left);
    for (const id of unlocked.draft.offers) unlockedSeen.add(id);
  }
  assert.deepEqual([...seen].sort(), DEFAULT_POOL);
  assert.deepEqual([...unlockedSeen].sort(), FULL_POOL);
  const draft = settle(initialRun(0, { talents: [REFRESH, EXTRA] }));
  const next = Engine.rerollDraftOffers(draft, bundle, 'free');
  assert.equal(next.freeDraftRerolls, 0);
  assert.equal(next.draft.rerolled, true);
  assert.equal(next.draft.rewardUsed, false);
  assert.equal(next.draft.offers.some(id => draft.draft.offers.includes(id)), false);
  assert.deepEqual(next.prng, draft.prng);
  assert.deepEqual(next.riskPrng, draft.riskPrng);
  assert.equal(Engine.rerollDraftOffers(next, bundle, 'free'), next);
  assert.equal(Engine.rerollDraftOffers(next, bundle, 'reward'), next);
  const [first, second, third] = next.draft.offers;
  const one = Engine.pickDraftRelic(next, first, bundle);
  assert.deepEqual(one.draft.offers, [second, third]);
  assert.equal(one.draft.picksLeft, 1);
  assert.equal(canTakeAllDraftRelics(one, bundle), false);
  assert.equal(Engine.pickDraftRelic(one, first, bundle), one);
  const two = Engine.pickDraftRelic(one, second, bundle);
  assert.deepEqual(two.draftPrng, next.draftPrng);
  assert.deepEqual(two.relics, [first, second]);
  assert.equal(two.turn, 2);
  assert.equal(two.draft, null);
  const narrow = { ...draft, rules: { ...draft.rules, unlockedRelicIds: [...draft.draft.offers, second] } };
  const toppedUp = Engine.rerollDraftOffers(narrow, bundle, 'free');
  assert.equal(toppedUp.draft.offers[0], second);
  assert.equal(new Set(toppedUp.draft.offers).size, 3);
});

test('502 锁两次实际结算含 Boss；烧普通牌只推进发牌流、保留幕次和锁寿命', () => {
  const content = quietContent([fill, 'N_MILL_QUEUE']);
  for (const card of content.cards) if (card.weight && !card.arc) {
    card.left.delta = { physique: 6, network: 1 };
    if (card.id === 'N_MILL_QUEUE') { delete card.region; delete card.act; delete card.condition; }
  }
  const start = startCard(content);
  const run = { ...settle(start, left, content), relics: [GLUE, LIGHTER], relicCharges: { [GLUE]: 1, [LIGHTER]: 2 } };
  const locked = Engine.useRelic(run, cardKey(run), lock, content);
  assert.equal(locked.relicCharges[GLUE], 0);
  assert.deepEqual(locked.statLock, { stat: 'physique', remaining: 2 });
  assert.equal(Engine.useRelic(locked, cardKey(locked), { ...lock, stat: 'network' }, content), locked);
  const burnt = Engine.useRelic(locked, cardKey(locked), burn, content);
  assert.notEqual(burnt.currentCardId, locked.currentCardId);
  assert.equal(burnt.relicCharges[LIGHTER], 1);
  assert.equal(burnt.prng.draws, locked.prng.draws + 1);
  for (const key of ['turn', 'year', 'stats', 'draftPrng', 'riskPrng', 'megaphoneCharge', 'megaphoneChargeProgress', 'statLock']) assert.deepEqual(burnt[key], locked[key]);
  assert.deepEqual(burnt.cardHistory.slice(-2), [locked.currentCardId, burnt.currentCardId]);
  assert.equal(Engine.applyChoice(burnt, cardKey(locked), left, content, false), burnt);
  assert.equal(Engine.useRelic(burnt, cardKey(burnt), burn, content), burnt);
  const boss = settle(burnt, left, content);
  assert.equal(boss.stats.physique, run.stats.physique);
  assert.equal(boss.currentCardId, 'B_1629_LOCKDOWN');
  assert.deepEqual(boss.statLock, { stat: 'physique', remaining: 1 });
  assert.equal(Engine.useRelic(boss, cardKey(boss), burn, content), boss);
  content.cards.find(card => card.id === boss.currentCardId).left.delta.physique = -10;
  const done = settle(boss, left, content);
  assert.equal(done.stats.physique, run.stats.physique);
  assert.equal(done.statLock, null);
  const lone = quietContent();
  const noAlternative = { ...startCard(lone), relics: [LIGHTER], relicCharges: { [LIGHTER]: 1 } };
  assert.equal(Engine.useRelic(noAlternative, cardKey(noAlternative), burn, lone), noAlternative);
});

for (const combo of bundle.combos) test(`${combo.id}：合法领取／喊话触发一次，完整金牌顺序、称号、余量不重复`, () => {
  const content = quietContent();
  const required = [...combo.requireRelics, ...(combo.requireAnyRelic?.slice(0, 1) ?? [])];
  const offers = [...required, ...FULL_POOL.filter(id => !required.includes(id))].slice(0, 3);
  const draft = settle(initialRun(4, { pool: FULL_POOL, content }), left, content);
  let run = Engine.takeAllDraftRelics({ ...draft, draft: { ...draft.draft, offers } }, content);
  assert.deepEqual(run.relics, offers);
  if (combo.minMegaphoneUses) {
    assert.ok(!run.activeCombos.includes(combo.id));
    run = settle(run, shout('clearance'), content);
  }
  assert.equal(run.activeCombos.filter(id => id === combo.id).length, 1);
  for (const [id, bonus] of Object.entries(combo.effects.bonusRelicCharges ?? {})) {
    const charges = bundle.relics.find(relic => relic.id === id).passiveHooks.charges;
    assert.equal(run.relicCharges[id], Math.min(charges.max, charges.initial + bonus));
  }
  if (combo.effects.megaphoneChargeIntervalOverride) assert.equal(megaphoneInterval(run, content), 5);
  while (!run.ended) run = settle(run, run.megaphoneCharge ? shout('clearance') : left, content);
  assert.equal(run.ended.victory, true);
  assert.deepEqual(run.cardHistory.filter(id => combo.injectCardIds.includes(id)), combo.injectCardIds);
  assert.equal(run.ended.earnedTitles.filter(title => title.id === combo.titleId).length, 1);
  assert.equal(run.ended.reputationEarned, 54 + 6 * Math.min(3, run.activeCombos.length));
});

test('末幕喊话可以激活称号但不能挤掉固定牌或延长局数', () => {
  const content = quietContent();
  const run = { ...replayEngine(initialRun(), WIN_INPUTS.slice(0, -1)), megaphoneCharge: 1,
    relics: ['CARD_NATIVE_BOWL'], activeCombos: [], earnedTitleIds: [], relicCharges: {}, usedMegaphoneCount: 0 };
  const end = settle(run, shout('clearance'), content);
  assert.equal(end.turn, 30);
  assert.equal(end.ended.victory, true);
  assert.deepEqual(end.pendingInjectedCards, []);
  assert.ok(end.ended.earnedTitles.some(title => title.id === 'T_COMBO_STREET_STAR'));
  assert.ok(end.lastOutcome.notes.some(note => note.includes('来不及加演')));
});

test('激活羁绊即时回充1格大喇叭电，且前3幕钩子牌仅在前3幕可触发', () => {
  const content = quietContent();
  const base = { ...settle(initialRun(4, { pool: FULL_POOL, content }), left, content), megaphoneCharge: 0 };
  const activated = Engine.takeAllDraftRelics({
    ...base,
    draft: { ...base.draft, offers: ['CARD_MODERN_CALCULATOR', 'CARD_NATIVE_BOOK', 'CARD_MODERN_GLUE'] },
  }, content);
  assert.ok(activated.activeCombos.includes('COMBO_IRON_ABACUS'));
  assert.equal(activated.megaphoneCharge, 1);

  const identity = content.identities.find(entry => entry.id === base.identityId);
  for (const hookId of ['N_HOOK_FIRST_PRICE_TAG', 'N_HOOK_SOLAR_MIRACLE']) {
    const hookCard = content.cards.find(card => card.id === hookId);
    assert.ok(hookCard);
    assert.equal(cardMeetsGate(hookCard, { ...base, act: 1, turn: 2 }, identity), true);
    assert.equal(cardMeetsGate(hookCard, { ...base, act: 1, turn: 3 }, identity), true);
    assert.equal(cardMeetsGate(hookCard, { ...base, act: 1, turn: 4 }, identity), false);
  }
});
