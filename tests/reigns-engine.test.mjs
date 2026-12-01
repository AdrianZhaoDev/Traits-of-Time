import test from 'node:test';
import assert from 'node:assert/strict';
import { Mulberry32 } from '../src/game/core/engine/RandomSource.ts';
import { evaluateSwipeCondition, SwipeEngine } from '../src/reigns/engine.ts';
import { SwipeController } from '../src/reigns/controller.ts';

const stats = { physique: 50, silver: 50, network: 50, authority: 50 };
const starter = {
  id: 'I_BASE', name: '行脚商', region: 'R_CAPITAL', caste: '商户', startYear: 1628, startAge: 18,
  title: '京城行脚商', intro: '你刚赶到京城。', initialStats: stats,
};
const choice = (delta = {}, overrides = {}) => ({ label: '答应', resultText: '对方点了点头。', delta, ...overrides });
const card = (id, overrides = {}) => ({
  id, speakerName: '邻居', portraitKey: 'neighbor', prompt: '能搭把手吗？', tags: [],
  left: choice(), right: choice(), weight: 1, ...overrides,
});
const relic = (id, passiveHooks, unlockCost = 0) => ({
  id, name: id, rarity: 'N', icon: id, summary: '随身带着的词条。', unlockCost, passiveHooks,
});
const has = (collection, id) => ({ op: 'has', collection, id });
const compare = (field, comparator, value) => ({ op: 'compare', field, comparator, value });
const megaphoneOverride = (line, delta, overrides) => ({ line, choice: choice(delta, overrides) });

const combo = (id, overrides = {}) => ({
  id, name: id, summary: '两件词条可以搭配。', requireRelics: [], injectCardIds: [], titleId: `T_${id}`, ...overrides,
});
const title = (id, category, overrides = {}) => ({
  id, name: id, description: '记下本局的经历。', hint: '继续游玩即可获得。', category, ...overrides,
});

function fixture({
  cards = [card('C_COMMON')], relics = [relic('R_BASE')], combos = [], titles = [],
  turns = 4, drafts = [], bosses = [], megaphone = {},
} = {}) {
  const deaths = Object.keys(stats).flatMap(stat => ['min', 'max'].map(edge => ({
    id: `D_${stat}_${edge}`, name: `${stat}:${edge}`, epitaph: '这段人生到此结束。', triggerStat: stat, triggerEdge: edge,
  })));
  return {
    manifest: {
      schema_version: 1, content_id: 'reigns-test', content_version: '1', total_cards_target: turns,
      relic_draft_turns: drafts, boss_schedule: bosses,
    },
    identities: [starter], relics, combos, titles, cards,
    deaths: [...deaths,
      { id: 'D_CARD', name: '触发死因', epitaph: '这次没能脱身。', triggerEdge: 'card' },
      { id: 'D_VICTORY_1645', name: '顺利过关', epitaph: '你熬到了最后。', triggerEdge: 'victory' },
    ],
    megaphone: {
      name: '大喇叭', initialCharge: 1, maxCharge: 3, chargeIntervalCards: 2,
      crisisLowThreshold: 20, crisisHighThreshold: 80,
      fallbackTemplates: {}, defaultFallback: megaphoneOverride('大伙儿听我说。', {}), ...megaphone,
    },
  };
}

class MemoryStore {
  constructor({ unlockedRelics = [], unlockedTitles = [], reputation = 0, status = 'empty' } = {}) {
    this.run = null;
    this.codex = {
      version: 1, runsCompleted: 0, victories: 0, bestTurns: 0, totalTurns: 0,
      reputation, unlockedDeaths: [], unlockedRelics, unlockedCombos: [], unlockedTitles,
    };
    this.initialStatus = status;
    this.unavailable = false;
    this.failWrites = false;
    this.failUnlocks = false;
    this.failBonuses = false;
    this.writes = [];
    this.endings = [];
    this.unlockAttempts = [];
    this.bonusAttempts = [];
    this.claimedBonuses = new Set();
  }

  get status() { return this.unavailable ? 'unavailable' : this.run ? 'ready' : this.initialStatus; }
  readRun() { return { status: this.status, run: this.status === 'ready' ? structuredClone(this.run) : null }; }
  readCodex() { return { codex: structuredClone(this.codex), warning: null }; }
  clearRun() { this.run = null; }

  writeRun(run, overwriteAcknowledged = false) {
    this.writes.push(overwriteAcknowledged);
    if (this.failWrites || this.unavailable) return false;
    if ((this.status === 'damaged' || this.status === 'incompatible') && !overwriteAcknowledged) return false;
    this.run = structuredClone(run);
    return true;
  }

  recordEnding(ending) {
    this.endings.push(structuredClone(ending));
    const isNewDeath = !this.codex.unlockedDeaths.includes(ending.deathId);
    if (isNewDeath) this.codex.unlockedDeaths.push(ending.deathId);
    const newTitleIds = [];
    for (const id of ending.activeCombos) {
      if (!this.codex.unlockedCombos.includes(id)) this.codex.unlockedCombos.push(id);
    }
    for (const { id } of ending.earnedTitles) {
      if (this.codex.unlockedTitles.includes(id)) continue;
      this.codex.unlockedTitles.push(id);
      newTitleIds.push(id);
    }
    this.codex.runsCompleted++;
    if (ending.victory) this.codex.victories++;
    this.codex.bestTurns = Math.max(this.codex.bestTurns, ending.turnsSurvived);
    this.codex.totalTurns += ending.turnsSurvived;
    this.codex.reputation += ending.reputationEarned;
    return { codex: structuredClone(this.codex), isNewDeath, newTitleIds, warning: null };
  }

  unlockRelic(relicId, cost) {
    this.unlockAttempts.push([relicId, cost]);
    if (this.failUnlocks) {
      return { codex: structuredClone(this.codex), unlocked: false, warning: '无法确认词条已写入本机图鉴。' };
    }
    if (this.codex.reputation < cost || this.codex.unlockedRelics.includes(relicId)) {
      return { codex: structuredClone(this.codex), unlocked: false, warning: null };
    }
    this.codex.reputation -= cost;
    this.codex.unlockedRelics.push(relicId);
    return { codex: structuredClone(this.codex), unlocked: true, warning: null };
  }

  claimBonusReputation(runId, amount) {
    this.bonusAttempts.push([runId, amount]);
    if (this.failBonuses) return { codex: structuredClone(this.codex), claimed: false, warning: '无法确认额外声望已写入图鉴。' };
    if (this.claimedBonuses.has(runId)) return { codex: structuredClone(this.codex), claimed: false, warning: null };
    this.claimedBonuses.add(runId);
    this.codex.reputation += amount;
    return { codex: structuredClone(this.codex), claimed: true, warning: null };
  }
}

class MemorySocial {
  constructor({ rewardReady = true, canShare = true, pendingChallenge = null, launchedAt = Date.now() } = {}) {
    Object.assign(this, { rewardReady, canShare, pendingChallenge, launchedAt });
    this.challenges = new Set();
    this.availability = new Set();
    this.clearedChallenges = [];
    this.rewardCalls = [];
    this.sharePayloads = [];
    this.currentShares = [];
    this.events = [];
    this.reward = () => Promise.resolve('completed');
    this.shareResult = 'copied';
  }

  getPendingChallenge() { return this.pendingChallenge; }

  onChallenge(callback) {
    this.challenges.add(callback);
    return () => this.challenges.delete(callback);
  }

  onRewardAvailability(callback) {
    this.availability.add(callback);
    return () => this.availability.delete(callback);
  }

  receiveChallenge(invite) {
    this.pendingChallenge = invite;
    for (const callback of this.challenges) callback(invite);
  }

  setRewardReady(ready) {
    this.rewardReady = ready;
    for (const callback of this.availability) callback(ready);
  }

  clearPendingChallenge(invite) {
    this.clearedChallenges.push(invite);
    if (this.pendingChallenge === invite) this.pendingChallenge = null;
  }

  setCurrentShare(payload) { this.currentShares.push(payload); }

  async shareReport(payload) {
    this.sharePayloads.push(payload);
    return this.shareResult;
  }

  watchReward(placement) {
    this.rewardCalls.push(placement);
    return this.reward();
  }

  reportEvent(name, fields) { this.events.push([name, fields]); }
  dispose() { this.challenges.clear(); this.availability.clear(); }
}

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

function startAndPick(controller, seed = 7, relicId = 'R_BASE') {
  controller.startNewRun(seed);
  controller.confirmIdentity();
  controller.pickDraftRelic(relicId);
}

function observeEvents(controller) {
  const events = [];
  controller.subscribe((_, event) => { if (event) events.push(event); });
  return events;
}

const fatalCard = () => card('C_FATAL', { left: choice({ physique: -100 }) });

function firstCard(content, relicId = 'R_BASE', seed = 7) {
  const identity = SwipeEngine.rollIdentity(seed, content);
  const opening = SwipeEngine.createInitialRun(seed, identity, content, []);
  return SwipeEngine.pickDraftRelic(opening, relicId, content);
}

test('同种子同操作逐步得到相同快照；序列化恢复不会改变抽牌结果', () => {
  const content = fixture({
    turns: 8, drafts: [4, 7],
    relics: ['R_BASE', 'R_1', 'R_2', 'R_3'].map(id => relic(id)),
    cards: [
      card('C_A', { left: choice({ silver: 2 }, { addFlags: ['F_HELPED'] }) }),
      card('C_B', { right: choice({ network: -1 }), cooldownCards: 1, weight: 3 }),
      card('C_C', { condition: has('flags', 'F_HELPED'), left: choice({ physique: -1 }) }),
    ],
  });
  content.identities = [starter, { ...starter, id: 'I_SHANBEI', region: 'R_SHANBEI', startYear: 1629 }];

  function play(seed, restore) {
    const identity = SwipeEngine.rollIdentity(seed, content);
    let run = SwipeEngine.createInitialRun(seed, identity, content, []);
    const opening = run;
    const sequence = [run];
    for (let step = 0; step < 11 && !run.ended; step++) {
      if (run.draftOffers) run = SwipeEngine.pickDraftRelic(run, run.draftOffers[0], content);
      else if (run.turn === 3) {
        run = SwipeEngine.resolveChoice(SwipeEngine.activateMegaphone(run, content), 'megaphone', content);
      } else run = SwipeEngine.resolveChoice(run, run.turn % 2 ? 'left' : 'right', content);
      sequence.push(run);
      if (restore) run = JSON.parse(JSON.stringify(run));
    }
    assert.equal(opening.turn, 0);
    assert.equal(run.ended?.victory, true);
    assert.equal(run.cardHistory.length, 8);
    assert.equal(run.relics.length, 3);
    assert.equal(run.usedMegaphoneCount, 1);
    return sequence;
  }

  assert.deepEqual(play(4321, true), play(4321, false));
});

test('四维归零或满格都以对应死因结算，即使已到通关牌数', () => {
  for (const stat of Object.keys(stats)) {
    for (const [edge, delta, limit] of [['min', -70, 0], ['max', 70, 100]]) {
      const content = fixture({ turns: 1, cards: [card('C_EDGE', { left: choice({ [stat]: delta }) })] });
      const run = firstCard(content);
      const ended = SwipeEngine.resolveChoice(run, 'left', content);
      assert.equal(ended.ended.deathId, `D_${stat}_${edge}`);
      assert.equal(ended.ended.victory, false);
      assert.equal(ended.ended.finalStats[stat], limit);
      assert.equal(ended.lastOutcomeDelta[stat], limit - stats[stat]);
      assert.equal(ended.megaphoneCharge, 1, '死亡不触发危机充能');
      assert.equal(SwipeEngine.buildActiveCardView(ended, content), null);
    }
  }
});

test('选择指定的死因优先于属性边界', () => {
  const content = fixture({ cards: [card('C_EDGE', { left: choice({ physique: -100 }, { deathId: 'D_CARD' }) })] });
  const ended = SwipeEngine.resolveChoice(firstCard(content), 'left', content);
  assert.equal(ended.ended.deathId, 'D_CARD');
  assert.equal(ended.ended.finalStats.physique, 0);
});

test('先命中牌面指定的词条劫持；减伤、低值护盾和定期被动与预览一致', () => {
  const content = fixture({
    drafts: [2],
    relics: [
      relic('R_GUARD', {
        guardTag: { tag: 'danger', scaleNegativeDelta: 0.5 },
        everyNCards: { interval: 2, delta: { network: 3 }, toast: '有人来帮你了。' },
      }),
      relic('R_SHIELD', { lowStatShield: { stat: 'physique', max: 45, blockTags: ['danger'], bonusDelta: { authority: 2 } } }),
    ],
    cards: [card('C_DANGER', {
      tags: ['danger'], left: choice({ physique: -20 }), right: choice({ silver: -18 }),
      hijacks: [
        { relicId: 'R_SHIELD', side: 'right', overrideChoice: choice({ silver: -20 }), hintBanner: '护盾挡住了损失。' },
        { relicId: 'R_GUARD', side: 'left', overrideChoice: choice({ physique: -11 }), hintBanner: '有人替你搭把手。' },
      ],
    })],
  });

  const first = firstCard(content, 'R_GUARD');
  const firstView = SwipeEngine.buildActiveCardView(first, content);
  assert.equal(firstView.activeHijack.side, 'left');
  assert.deepEqual(firstView.left.delta, { physique: -5.5 });
  assert.deepEqual(firstView.right.delta, { silver: -9 });
  const draft = SwipeEngine.resolveChoice(first, 'left', content);
  assert.equal(draft.stats.physique, 44.5);
  assert.deepEqual(draft.lastOutcomeDelta, firstView.left.delta);
  assert.equal(draft.stats.network, 50);
  assert.doesNotMatch(draft.lastOutcomeToast, /有人来帮你了/);

  const second = SwipeEngine.pickDraftRelic(draft, 'R_SHIELD', content);
  const secondView = SwipeEngine.buildActiveCardView(second, content);
  assert.equal(secondView.activeHijack.relicId, 'R_SHIELD');
  assert.deepEqual(secondView.right.delta, { silver: 0, network: 3, authority: 2 });
  const next = SwipeEngine.resolveChoice(second, 'right', content);
  assert.deepEqual(next.stats, { physique: 44.5, silver: 50, network: 53, authority: 52 });
  assert.deepEqual(next.lastOutcomeDelta, secondView.right.delta);
  assert.match(next.lastOutcomeToast, /有人来帮你了/);
});

test('词条联动的两倍权重将抽样分界从二分之一移到三分之一', () => {
  const linked = card('C_LINKED', {
    hijacks: [{ relicId: 'R_BASE', side: 'left', hintBanner: '有人搭把手。', overrideChoice: choice({ silver: 2 }) }],
  });
  const ordinary = fixture({ cards: [card('C_ORDINARY'), linked] });
  const amplified = { ...ordinary, relics: [relic('R_BASE', { hijackWeightMultiplier: 2 })] };
  let changed = 0;
  for (let seed = 0; seed < 32; seed++) {
    const opening = SwipeEngine.createInitialRun(seed, starter, ordinary, []);
    const draw = Mulberry32.restore(opening.prng).nextUint32() / 0x1_0000_0000;
    const withoutBoost = SwipeEngine.pickDraftRelic(opening, 'R_BASE', ordinary).currentCardId;
    const withBoost = SwipeEngine.pickDraftRelic(opening, 'R_BASE', amplified).currentCardId;
    assert.equal(withoutBoost, draw < 1 / 2 ? 'C_ORDINARY' : 'C_LINKED');
    assert.equal(withBoost, draw < 1 / 3 ? 'C_ORDINARY' : 'C_LINKED');
    if (withoutBoost !== withBoost) changed++;
  }
  assert.ok(changed > 0, '样本需要覆盖权重调整改变选择的区间');
});

test('首领优先于注入队列；常规抽牌遵守条件和次数上限，只在没有可抽牌时放宽冷却', () => {
  const allowed = { op: 'all', conditions: [
    has('flags', 'F_OPEN'), { op: 'not', condition: has('flags', 'F_EXPIRED') },
    { op: 'any', conditions: [{ op: 'is', field: 'caste', value: '商户' }, has('relics', 'R_OTHER')] },
  ] };
  const never = compare('turn', 'lt', 0);
  const content = fixture({
    turns: 8, bosses: [{ turn: 2, card_id: 'C_BOSS', year: 1633, act: 1 }],
    cards: [
      card('C_OPEN', { maxPerRun: 1, left: choice({}, {
        addFlags: ['F_OPEN', 'F_EXPIRED'], removeFlags: ['F_EXPIRED'], injectCardIds: ['C_QUEUE_1', 'C_QUEUE_2'],
      }) }),
      card('C_BOSS', { isBoss: true, weight: 1000 }),
      card('C_QUEUE_1', { condition: never }),
      card('C_QUEUE_2', { condition: never }),
      card('C_COOLDOWN', { condition: allowed, cooldownCards: 3, weight: 1000 }),
      card('C_ONCE', { condition: compare('turn', 'gte', 6), maxPerRun: 1 }),
      card('C_OTHER_REGION', { region: 'R_JIANGNAN', weight: 1000000 }),
      card('C_OTHER_ACT', { act: 2, weight: 1000000 }),
    ],
  });

  let run = firstCard(content);
  assert.equal(run.currentCardId, 'C_OPEN');
  assert.equal(evaluateSwipeCondition(allowed, run, starter), false);
  run = SwipeEngine.resolveChoice(run, 'left', content);
  assert.deepEqual(run.flags, ['F_OPEN']);
  assert.equal(evaluateSwipeCondition(allowed, run, starter), true);
  assert.equal(run.currentCardId, 'C_BOSS');
  assert.equal(run.year, 1633);
  assert.deepEqual(run.pendingInjectedCards, ['C_QUEUE_1', 'C_QUEUE_2']);
  for (let step = 0; step < 5; step++) run = SwipeEngine.resolveChoice(run, 'left', content);
  assert.deepEqual(run.cardHistory, ['C_OPEN', 'C_BOSS', 'C_QUEUE_1', 'C_QUEUE_2', 'C_COOLDOWN', 'C_ONCE', 'C_COOLDOWN']);
  assert.equal(run.year, 1643);
  assert.deepEqual(run.pendingInjectedCards, []);
});

test('大喇叭先激活后耗电，优先使用牌面改写，间隔和危机每牌最多充一格', () => {
  const content = fixture({
    turns: 5,
    cards: [
      card('C_WARMUP', { condition: compare('turn', 'eq', 1) }),
      card('C_OVERRIDE', {
        tags: ['relief'], condition: compare('turn', 'eq', 2), left: choice({ silver: 7 }),
        megaphoneOverride: megaphoneOverride('请听我说两句。', { physique: -35 }, { addFlags: ['F_REWRITTEN'] }),
      }),
      card('C_TAG', { tags: ['relief'], condition: compare('turn', 'eq', 3) }),
      card('C_DEFAULT', { tags: ['constructor'], condition: compare('turn', 'eq', 4), left: choice({ physique: 20 }) }),
      card('C_LAST', { condition: compare('turn', 'eq', 5) }),
    ],
    megaphone: { fallbackTemplates: { relief: megaphoneOverride('大家来领粮。', { silver: 5 }) } },
  });
  const store = new MemoryStore();
  const controller = new SwipeController(content, store);
  controller.startNewRun(7);
  controller.confirmIdentity();
  controller.pickDraftRelic('R_BASE');
  controller.swipeCard('right');
  assert.equal(controller.snapshot.run.megaphoneChargeProgress, 1);
  assert.equal(controller.snapshot.run.megaphoneCharge, 1);
  assert.equal(controller.snapshot.activeCard.megaphoneLine, '请听我说两句。');
  controller.useMegaphoneChoice();
  assert.equal(controller.snapshot.run.turn, 2);
  controller.activateMegaphone();
  assert.equal(controller.snapshot.run.megaphoneCharge, 1);
  assert.equal(controller.snapshot.activeCard.megaphoneActive, true);

  const resumed = new SwipeController(content, store);
  resumed.continueRun();
  assert.equal(resumed.snapshot.activeCard.megaphoneActive, true);
  resumed.useMegaphoneChoice();
  assert.equal(resumed.snapshot.run.megaphoneCharge, 0, '实际使用不因危机立即补电');
  assert.equal(resumed.snapshot.run.usedMegaphoneCount, 1);
  assert.equal(resumed.snapshot.run.stats.physique, 15);
  assert.equal(resumed.snapshot.run.stats.silver, 50);
  assert.deepEqual(resumed.snapshot.run.flags, ['F_REWRITTEN']);
  assert.equal(resumed.snapshot.activeCard.megaphoneLine, '大家来领粮。');
  assert.equal(resumed.snapshot.activeCard.canUseMegaphone, false);

  resumed.swipeCard('left');
  assert.equal(resumed.snapshot.run.megaphoneCharge, 1, '间隔和危机同时触发也只充一格');
  assert.equal(resumed.snapshot.run.megaphoneChargeProgress, 0);
  assert.equal(resumed.snapshot.activeCard.megaphoneLine, content.megaphone.defaultFallback.line);
  resumed.activateMegaphone();
  resumed.swipeCard('left');
  assert.equal(resumed.snapshot.run.megaphoneCharge, 0, '激活后直接滑走，在换牌时才扣电');
  assert.equal(resumed.snapshot.run.usedMegaphoneCount, 1);
  assert.equal(resumed.snapshot.activeCard.megaphoneActive, false);
});

test('危机与间隔各自能充电，充满后不再增加', () => {
  const content = fixture({
    cards: [card('C_CRISIS', { left: choice({ silver: 32 }) })],
    megaphone: { initialCharge: 0, maxCharge: 2 },
  });
  const first = firstCard(content);
  const crisis = SwipeEngine.resolveChoice(first, 'left', content);
  assert.equal(crisis.megaphoneCharge, 1, '首张牌尚未到间隔，但已进入危机');
  const full = SwipeEngine.resolveChoice(crisis, 'right', content);
  assert.equal(full.megaphoneCharge, 2);
  assert.equal(SwipeEngine.resolveChoice(full, 'right', content).megaphoneCharge, 2);

  const calm = SwipeEngine.resolveChoice(first, 'right', content);
  assert.equal(calm.megaphoneCharge, 0);
  assert.equal(SwipeEngine.resolveChoice(calm, 'right', content).megaphoneCharge, 1, '平稳时到达间隔也能充电');
});

test('中途词条选完接着打同一回合，集齐时不弹空草稿，通关只记一次声望', () => {
  const content = fixture({
    turns: 3, drafts: [2, 3], relics: [relic('R_BASE'), relic('R_PAID', undefined, 10), relic('R_LOCKED', undefined, 20)],
  });
  const store = new MemoryStore({ unlockedRelics: ['R_PAID'] });
  const controller = new SwipeController(content, store);
  const events = [];
  const unsubscribe = controller.subscribe((snapshot, event) => { if (event) events.push([snapshot.run.turn, event.kind]); });
  controller.startNewRun(7);
  controller.confirmIdentity();
  assert.equal(controller.snapshot.overlay, 'relicDraft');
  assert.deepEqual(new Set(controller.snapshot.run.draftOffers), new Set(['R_BASE', 'R_PAID']));
  controller.pickDraftRelic('R_LOCKED');
  assert.deepEqual(controller.snapshot.run.relics, []);
  controller.pickDraftRelic('R_BASE');
  controller.swipeCard('left');

  assert.equal(controller.snapshot.overlay, 'relicDraft');
  assert.equal(controller.snapshot.activeCard, null);
  assert.equal(controller.snapshot.run.turn, 2);
  assert.deepEqual(controller.snapshot.run.draftOffers, ['R_PAID']);
  controller.openRelicDetail('R_PAID');
  controller.closeOverlay();
  assert.equal(controller.snapshot.overlay, 'relicDraft');
  controller.pickDraftRelic('R_PAID');
  assert.equal(controller.snapshot.run.turn, 2);
  assert.equal(controller.snapshot.run.cardHistory.length, 2);
  controller.swipeCard('right');
  assert.equal(controller.snapshot.overlay, null);
  controller.swipeCard('left');

  assert.equal(controller.snapshot.overlay, 'ending');
  const ending = controller.snapshot.run.ended;
  assert.equal(ending.deathId, 'D_VICTORY_1645');
  assert.equal(ending.victory, true);
  assert.equal(ending.isNewDeath, true);
  assert.equal(ending.turnsSurvived, 3);
  assert.equal(ending.finalYear, 1645);
  assert.equal(store.run.ended.deathId, ending.deathId);
  assert.equal(controller.snapshot.codex.victories, 1);
  assert.equal(controller.snapshot.codex.reputation, 6);
  assert.deepEqual(events, [
    [1, 'relic_picked'], [1, 'card_drawn'], [2, 'swiped'], [2, 'relic_picked'], [2, 'card_drawn'],
    [3, 'swiped'], [3, 'card_drawn'], [3, 'swiped'], [3, 'victory'],
  ]);
  unsubscribe();
  const reopened = new SwipeController(content, store);
  reopened.continueRun();
  assert.equal(reopened.snapshot.overlay, 'ending');
  assert.equal(reopened.snapshot.codex.reputation, 6);
  assert.equal(store.endings.length, 1);
});

test('身份确认、词条选择、滑牌和大喇叭写入失败都保留上一快照，重读不自作主张重试', () => {
  const content = fixture({ turns: 1 });
  const store = new MemoryStore();
  const controller = new SwipeController(content, store);
  const events = [];
  controller.subscribe((_, event) => { if (event) events.push(event.kind); });

  function failWrite(command) {
    const previous = controller.snapshot;
    const eventsBefore = events.length;
    const writesBefore = store.writes.length;
    store.failWrites = true;
    command();
    assert.equal(controller.snapshot.overlay, 'saveFailure');
    assert.equal(controller.snapshot.run, previous.run);
    assert.equal(controller.snapshot.activeCard, previous.activeCard);
    assert.equal(events.length, eventsBefore);
    assert.equal(store.endings.length, 0);
    controller.closeOverlay();
    command();
    assert.equal(store.writes.length, writesBefore + 1, '恢复前不能继续写入');
    store.failWrites = false;
    controller.retryStorage();
    assert.equal(store.writes.length, writesBefore + 1, '重新读取不重做选择');
    assert.deepEqual(controller.snapshot.run, store.run);
  }

  controller.startNewRun(7);
  failWrite(() => controller.confirmIdentity());
  assert.equal(controller.snapshot.screen, 'home');
  controller.startNewRun(7);
  controller.confirmIdentity();
  failWrite(() => controller.pickDraftRelic('R_BASE'));
  assert.equal(controller.snapshot.overlay, 'relicDraft');
  controller.pickDraftRelic('R_BASE');
  failWrite(() => controller.swipeCard('left'));
  controller.activateMegaphone();
  failWrite(() => controller.useMegaphoneChoice());
  assert.equal(controller.snapshot.run.megaphoneCharge, 1);
  assert.equal(controller.snapshot.run.megaphoneActiveThisCard, true);
  controller.useMegaphoneChoice();
  assert.equal(controller.snapshot.run.ended.victory, true);
  assert.equal(controller.snapshot.run.megaphoneCharge, 0);
  assert.equal(store.endings.length, 1);
});

test('只读模式不开始、不继续未完成人生，仍可查看图鉴、声音设置与已保存结局', () => {
  const content = fixture({ turns: 1, titles: [title('T_OWNED', 'milestone'), title('T_UNLISTED', 'victory', { requireVictory: true })] });
  const store = new MemoryStore({ unlockedTitles: ['T_OWNED'] });
  store.run = firstCard(content);
  const readonly = new SwipeController(content, store, '此页面只能查看记录。');
  assert.equal(readonly.snapshot.saveStatus, 'ready');
  readonly.startNewRun(8);
  readonly.continueRun();
  readonly.requestRestart();
  readonly.confirmRestart();
  assert.equal(readonly.snapshot.screen, 'home');
  assert.equal(readonly.snapshot.rolledIdentity, null);
  readonly.openOverlay('codex');
  readonly.openRelicDetail('R_BASE');
  assert.equal(readonly.snapshot.selectedRelicDetailId, 'R_BASE');
  readonly.closeOverlay();
  assert.equal(readonly.snapshot.overlay, 'codex');
  readonly.openOverlay('sound');
  assert.equal(readonly.snapshot.overlay, 'sound');

  store.run = SwipeEngine.resolveChoice(store.run, 'left', content);
  readonly.retryStorage();
  readonly.continueRun();
  assert.equal(readonly.snapshot.overlay, 'ending');
  assert.deepEqual(readonly.snapshot.run.ended.newTitleIds, ['T_UNLISTED']);
  assert.deepEqual(store.run.ended.newTitleIds, []);
  assert.deepEqual(readonly.snapshot.codex.unlockedTitles, ['T_OWNED']);
  readonly.swipeCard('left');
  readonly.activateMegaphone();
  assert.deepEqual(store.writes, []);
  assert.deepEqual(store.endings, []);
});

test('损坏存档必须显式确认重开，抽到身份还不会覆盖原档', () => {
  const content = fixture();
  const store = new MemoryStore({ status: 'damaged' });
  const controller = new SwipeController(content, store);
  controller.startNewRun(1);
  assert.equal(controller.snapshot.overlay, 'restart');
  controller.closeOverlay();
  assert.equal(controller.snapshot.saveStatus, 'damaged');
  assert.deepEqual(store.writes, []);

  controller.startNewRun(2);
  controller.confirmRestart();
  assert.equal(controller.snapshot.screen, 'identity');
  assert.deepEqual(store.writes, []);
  controller.confirmIdentity();
  assert.deepEqual(store.writes, [true]);
  assert.equal(store.run.seed, 2);
  assert.equal(controller.snapshot.overlay, 'relicDraft');
});

test('匹配标签时只放大正数，再叠加词条收益；左右和喇叭预览都与结算一致', () => {
  const boostTag = { tag: 'accounting', scalePositiveDelta: 1.5, bonusDelta: { silver: 2, authority: 2 } };
  const content = fixture({
    relics: [relic('R_BASE', { boostTag })],
    cards: [
      card('C_ACCOUNTS', {
        condition: compare('turn', 'eq', 1), tags: ['accounting'],
        left: choice({ silver: 3, physique: -4, network: 0 }), right: choice({ silver: 40 }),
        megaphoneOverride: megaphoneOverride('先把账说清楚。', { silver: 5, network: -2 }),
      }),
      card('C_PLAIN', { condition: compare('turn', 'gt', 1), left: choice({ silver: 3 }) }),
    ],
  });
  const run = firstCard(content);
  const view = SwipeEngine.buildActiveCardView(run, content);
  assert.deepEqual(view.left.delta, { silver: 7, physique: -4, network: 0, authority: 2 });
  assert.deepEqual(view.right.delta, { silver: 50, authority: 2 }, '预览包含实际封顶');
  assert.deepEqual(view.megaphoneChoice.delta, { silver: 10, network: -2, authority: 2 });
  const left = SwipeEngine.resolveChoice(run, 'left', content);
  assert.deepEqual(left.lastOutcomeDelta, view.left.delta);
  assert.deepEqual(SwipeEngine.resolveChoice(run, 'right', content).lastOutcomeDelta, view.right.delta);
  const amplified = SwipeEngine.resolveChoice(SwipeEngine.activateMegaphone(run, content), 'megaphone', content);
  assert.deepEqual(amplified.lastOutcomeDelta, view.megaphoneChoice.delta);
  assert.deepEqual(SwipeEngine.buildActiveCardView(left, content).left.delta, { silver: 3 });

  const reduced = { ...content, relics: [relic('R_BASE', { boostTag: { ...boostTag, scalePositiveDelta: 0.1, bonusDelta: undefined } })] };
  assert.deepEqual(SwipeEngine.buildActiveCardView(firstCard(reduced), reduced).left.delta, { silver: 1, physique: -4, network: 0 });
});

test('抽到词条时初始化余量；只扣被劫持的一侧，耗尽后恢复常规选项', () => {
  const lockedCombo = combo('COMBO_LOCKED', { requireRelics: ['R_OTHER'] });
  const content = fixture({
    combos: [lockedCombo],
    relics: [relic('R_BASE', { charges: { initial: 1, max: 2, label: '药片余量' } }), relic('R_OTHER', undefined, 10)],
    cards: [card('C_CHARGED', {
      left: choice({ silver: 2 }), right: choice({ silver: -1 }),
      hijacks: [
        { relicId: 'R_BASE', side: 'right', requiresComboId: lockedCombo.id, hintBanner: '联手配药。', overrideChoice: choice({ silver: 12 }) },
        { relicId: 'R_BASE', side: 'left', consumeCharge: true, hintBanner: '可以配药。', overrideChoice: choice({ physique: 6 }) },
      ],
    })],
  });
  const opening = SwipeEngine.createInitialRun(7, starter, content, []);
  assert.deepEqual(opening.relicCharges, {});
  assert.deepEqual(opening.activeCombos, []);
  assert.deepEqual(opening.earnedTitleIds, []);
  assert.equal(opening.megaphoneChargeProgress, 0);
  assert.equal(opening.draftRerolledThisOffer, false);
  assert.equal(opening.revivedOnce, false);
  assert.equal(opening.pendingRevive, null);
  assert.equal(opening.doubleReputationClaimed, false);
  assert.equal(opening.challengeSource, null);
  const first = SwipeEngine.pickDraftRelic(opening, 'R_BASE', content);
  assert.deepEqual(first.relicCharges, { R_BASE: 1 });
  const view = SwipeEngine.buildActiveCardView(first, content);
  assert.deepEqual(view.activeHijack, {
    relicId: 'R_BASE', relicName: 'R_BASE', side: 'left', banner: '可以配药。', consumesCharge: true, chargeLabel: '药片余量',
  });
  const normal = SwipeEngine.resolveChoice(first, 'right', content);
  assert.deepEqual(normal.lastOutcomeDelta, { silver: -1 });
  assert.equal(normal.relicCharges.R_BASE, 1);

  const used = SwipeEngine.resolveChoice(normal, 'left', content);
  assert.deepEqual(used.lastOutcomeDelta, view.left.delta);
  assert.equal(used.relicCharges.R_BASE, 0);
  assert.equal(normal.relicCharges.R_BASE, 1);
  const depleted = SwipeEngine.buildActiveCardView(used, content);
  assert.equal(depleted.activeHijack, null);
  assert.deepEqual(depleted.left.delta, { silver: 2 });
  const after = SwipeEngine.resolveChoice(used, 'left', content);
  assert.equal(after.relicCharges.R_BASE, 0);
  assert.deepEqual(after.lastOutcomeDelta, depleted.left.delta);
});

test('双词条可同时激活多个羁绊，每个发事件、金卡入队去重、加充能并叠加被动', () => {
  const clinic = combo('COMBO_CLINIC', {
    name: '街坊医馆', requireRelics: ['R_MED', 'R_FIRE'], injectCardIds: ['C_GOLD', 'C_GOLD_NEXT'],
    effects: {
      bonusRelicCharges: { R_MED: 2, R_OTHER: 1 },
      guardTags: [{ tag: 'field', scaleNegativeDelta: 0.5 }],
      boostTags: [{ tag: 'field', scalePositiveDelta: 1.2 }],
    },
  });
  const crew = combo('COMBO_CREW', { name: '邻里搭把手', requireRelics: clinic.requireRelics, injectCardIds: ['C_GOLD_NEXT'] });
  const content = fixture({
    turns: 5, drafts: [2], combos: [clinic, crew],
    relics: [
      relic('R_MED', {
        charges: { initial: 3, max: 4, label: '药片余量' },
        guardTag: { tag: 'field', scaleNegativeDelta: 0.5 }, boostTag: { tag: 'field', scalePositiveDelta: 1.25 },
      }),
      relic('R_FIRE'), relic('R_OTHER', { charges: { initial: 0, max: 3, label: '燃料' } }, 20),
    ],
    cards: [
      card('C_PLAIN', { left: choice({}, { injectCardIds: ['C_GOLD'] }) }),
      card('C_GOLD', {
        isGolden: true, tags: ['field'],
        hijacks: [{
          relicId: 'R_MED', side: 'left', requiresComboId: clinic.id, consumeCharge: true,
          hintBanner: '邻里备好了药。', overrideChoice: choice({ silver: 2, physique: -16 }),
        }],
      }),
      card('C_GOLD_NEXT', { isGolden: true }),
    ],
  });
  const controller = new SwipeController(content, new MemoryStore());
  const events = [];
  controller.subscribe((snapshot, event) => { if (event) events.push({ snapshot, event }); });
  controller.startNewRun(7);
  controller.confirmIdentity();
  controller.pickDraftRelic('R_MED');
  assert.equal(controller.snapshot.activeCard.isGolden, false);
  controller.swipeCard('left');
  const draft = controller.snapshot.run;
  assert.deepEqual(draft.activeCombos, []);
  assert.deepEqual(draft.pendingInjectedCards, ['C_GOLD']);
  assert.equal(evaluateSwipeCondition(has('combos', clinic.id), draft, starter), false);

  controller.pickDraftRelic('R_FIRE');
  const { run, activeCard } = controller.snapshot;
  assert.deepEqual(run.activeCombos, [clinic.id, crew.id]);
  assert.deepEqual(run.earnedTitleIds, [clinic.titleId, crew.titleId]);
  assert.equal(evaluateSwipeCondition(has('combos', clinic.id), run, starter), true);
  assert.deepEqual(run.relicCharges, { R_MED: 4 });
  assert.deepEqual(draft.relicCharges, { R_MED: 3 });
  assert.deepEqual(draft.activeCombos, []);
  assert.deepEqual(draft.pendingInjectedCards, ['C_GOLD']);
  assert.deepEqual(run.pendingInjectedCards, ['C_GOLD_NEXT']);
  assert.equal(activeCard.card.id, 'C_GOLD');
  assert.equal(activeCard.isGolden, true);
  assert.equal(activeCard.activeHijack.relicId, 'R_MED');
  assert.deepEqual(activeCard.left.delta, { silver: 3, physique: -4 });
  const picked = events.filter(entry => entry.snapshot.run === run).map(entry => entry.event);
  assert.deepEqual(picked.map(event => event.kind).sort(), ['card_drawn', 'combo_activated', 'combo_activated', 'relic_picked']);
  assert.deepEqual(picked.filter(event => event.kind === 'combo_activated'), [clinic, crew].map(entry => ({
    kind: 'combo_activated', comboId: entry.id, comboName: entry.name, titleId: entry.titleId,
  })));

  controller.swipeCard('left');
  assert.deepEqual(controller.snapshot.run.lastOutcomeDelta, activeCard.left.delta);
  assert.equal(controller.snapshot.run.relicCharges.R_MED, 3);
  assert.equal(controller.snapshot.activeCard.card.id, 'C_GOLD_NEXT');
  controller.swipeCard('right');
  assert.equal(controller.snapshot.activeCard.card.id, 'C_PLAIN');
  assert.deepEqual(controller.snapshot.run.pendingInjectedCards, []);
  assert.equal(events.filter(({ event }) => event.kind === 'combo_activated').length, 2);
});

test('街头顶流须持有候选词条并真正用过喇叭；取已激活羁绊的最短间隔', () => {
  const street = combo('COMBO_STREET_STAR', {
    name: '街头顶流', requireAnyRelic: ['R_OTHER', 'R_BASE'], minMegaphoneUses: 1, injectCardIds: ['C_SPEECH'],
    effects: { megaphoneChargeIntervalOverride: 4 },
  });
  const content = fixture({
    turns: 8,
    relics: ['R_BASE', 'R_OTHER', 'R_STRANGER'].map(id => relic(id)),
    combos: [combo('COMBO_SLOW', { requireRelics: ['R_BASE'], effects: { megaphoneChargeIntervalOverride: 5 } }), street],
    megaphone: { chargeIntervalCards: 6, maxCharge: 1 },
    cards: [card('C_PLAIN'), card('C_SPEECH', { isGolden: true })],
  });
  const controller = new SwipeController(content, new MemoryStore());
  const events = [];
  controller.subscribe((_, event) => { if (event?.kind === 'combo_activated') events.push(event); });
  controller.startNewRun(7);
  controller.confirmIdentity();
  controller.pickDraftRelic('R_BASE');
  events.length = 0;
  controller.swipeCard('right');
  assert.equal(controller.snapshot.run.megaphoneChargeProgress, 0, '满电时不积累进度');
  controller.activateMegaphone();
  assert.equal(controller.snapshot.run.activeCombos.includes(street.id), false);
  assert.deepEqual(events, []);
  controller.useMegaphoneChoice();
  assert.equal(controller.snapshot.run.usedMegaphoneCount, 1);
  assert.equal(controller.snapshot.run.megaphoneCharge, 0);
  assert.equal(controller.snapshot.activeCard.card.id, 'C_SPEECH');
  assert.deepEqual(events, [{ kind: 'combo_activated', comboId: street.id, comboName: street.name, titleId: street.titleId }]);

  for (let progress = 1; progress < 4; progress++) {
    controller.swipeCard('right');
    assert.equal(controller.snapshot.run.megaphoneCharge, 0);
    assert.equal(controller.snapshot.run.megaphoneChargeProgress, progress);
  }
  controller.swipeCard('right');
  assert.equal(controller.snapshot.run.megaphoneCharge, 1);
  assert.equal(controller.snapshot.run.megaphoneChargeProgress, 0);

  let unqualified = SwipeEngine.activateMegaphone(firstCard(content, 'R_STRANGER'), content);
  unqualified = SwipeEngine.resolveChoice(unqualified, 'megaphone', content);
  assert.deepEqual(unqualified.activeCombos, []);
  for (let step = 0; step < 5; step++) unqualified = SwipeEngine.resolveChoice(unqualified, 'right', content);
  assert.equal(unqualified.megaphoneCharge, 0);
  assert.equal(SwipeEngine.resolveChoice(unqualified, 'right', content).megaphoneCharge, 1);
});

test('高权重金卡不会混入常规池，只有从注入队列才能抽到', () => {
  const content = fixture({
    turns: 5,
    cards: [
      card('C_GOLD', { isGolden: true, weight: 1000000 }),
      card('C_PLAIN', { left: choice({}, { injectCardIds: ['C_GOLD'] }) }),
    ],
  });
  let run = SwipeEngine.resolveChoice(firstCard(content), 'right', content);
  assert.deepEqual(run.cardHistory, ['C_PLAIN', 'C_PLAIN']);
  run = SwipeEngine.resolveChoice(run, 'left', content);
  assert.equal(run.currentCardId, 'C_GOLD');
  assert.equal(SwipeEngine.buildActiveCardView(run, content).isGolden, true);
  run = SwipeEngine.resolveChoice(run, 'right', content);
  assert.deepEqual(run.cardHistory, ['C_PLAIN', 'C_PLAIN', 'C_GOLD', 'C_PLAIN']);
});

test('最后一张牌激活的羁绊也参与称号结算；通关和死亡分别发放符合条件的称号', () => {
  const finale = combo('COMBO_FINALE', { requireRelics: ['R_BASE'], minMegaphoneUses: 1 });
  const milestone = title('T_MILESTONE', 'milestone', {
    minTurns: 2, minMegaphoneUses: 1,
    condition: { op: 'all', conditions: [has('combos', finale.id), has('flags', 'F_HELPED')] },
  });
  const victor = title('T_VICTORY', 'victory', { requireVictory: true });
  const synergy = title(finale.titleId, 'combo', { comboId: finale.id });
  const finalCard = card('C_LAST', {
    condition: compare('turn', 'eq', 2),
    megaphoneOverride: megaphoneOverride('我来喊大家过来。', {}, { addFlags: ['F_HELPED'] }),
  });
  const opening = card('C_OPEN', { condition: compare('turn', 'eq', 1) });
  const content = fixture({
    turns: 2, combos: [finale], cards: [opening, finalCard],
    titles: [milestone, victor, synergy, { ...milestone, name: '重复称号' },
      title('T_TOO_SOON', 'milestone', { minTurns: 3 }), title('T_NOT_LOUD', 'milestone', { minMegaphoneUses: 2 }),
      title('T_MISSING_RELIC', 'relic', { condition: has('relics', 'R_MISSING') })],
  });
  const store = new MemoryStore({ unlockedTitles: [milestone.id] });
  const controller = new SwipeController(content, store);
  controller.startNewRun(7);
  controller.confirmIdentity();
  controller.pickDraftRelic('R_BASE');
  controller.swipeCard('right');
  controller.activateMegaphone();
  controller.useMegaphoneChoice();

  const { ended, earnedTitleIds } = controller.snapshot.run;
  assert.equal(ended.victory, true);
  assert.equal(ended.isNewDeath, true);
  assert.deepEqual(ended.activeCombos, [finale.id]);
  assert.deepEqual(ended.earnedTitles, [milestone, victor, synergy].map(({ id, name }) => ({ id, name })));
  assert.deepEqual(new Set(earnedTitleIds), new Set([milestone.id, victor.id, synergy.id]));
  assert.deepEqual(ended.newTitleIds, [victor.id, synergy.id]);
  assert.deepEqual(controller.snapshot.codex.unlockedTitles, [milestone.id, victor.id, synergy.id]);
  assert.equal(controller.snapshot.codex.reputation, 19);

  const fatalCard = { ...finalCard, megaphoneOverride: megaphoneOverride('我来喊大家过来。', {}, { addFlags: ['F_HELPED'], deathId: 'D_CARD' }) };
  const fatal = { ...content, cards: [opening, fatalCard] };
  const last = SwipeEngine.resolveChoice(firstCard(fatal), 'right', fatal);
  const endedByDeath = SwipeEngine.resolveChoice(SwipeEngine.activateMegaphone(last, fatal), 'megaphone', fatal).ended;
  assert.equal(endedByDeath.victory, false);
  assert.deepEqual(endedByDeath.earnedTitles, [milestone, synergy].map(({ id, name }) => ({ id, name })));
  assert.equal(endedByDeath.reputationEarned, 17);
});

test('声望解锁扣除成本并让词条进入选牌池；重复、余额不足和无效 ID 不写入', () => {
  const content = fixture({ relics: [relic('R_BASE'), relic('R_PAID', undefined, 10), relic('R_EXPENSIVE', undefined, 20)] });
  const store = new MemoryStore({ reputation: 25 });
  const controller = new SwipeController(content, store);
  const events = [];
  controller.subscribe((snapshot, event) => { if (event?.kind === 'relic_unlocked') events.push([event, snapshot.codex.reputation]); });
  controller.openOverlay('codex');
  controller.openRelicDetail('R_PAID');
  controller.unlockRelic('R_PAID');
  assert.deepEqual(controller.snapshot.codex.unlockedRelics, ['R_PAID']);
  assert.equal(controller.snapshot.codex.reputation, 15);
  assert.equal(controller.snapshot.selectedRelicDetailId, 'R_PAID');
  assert.match(controller.snapshot.notice, /已解锁/);

  controller.unlockRelic('R_PAID');
  assert.match(controller.snapshot.notice, /已解锁/);
  controller.unlockRelic('R_EXPENSIVE');
  assert.match(controller.snapshot.notice, /声望不足/);
  controller.unlockRelic('R_MISSING');
  assert.match(controller.snapshot.notice, /找不到/);
  assert.deepEqual(store.unlockAttempts, [['R_PAID', 10]]);
  assert.deepEqual(events, [[{ kind: 'relic_unlocked', relicId: 'R_PAID', cost: 10 }, 15]]);

  const reopened = new SwipeController(content, store);
  reopened.startNewRun(7);
  reopened.confirmIdentity();
  assert.deepEqual(new Set(reopened.snapshot.run.draftOffers), new Set(['R_BASE', 'R_PAID']));
});

test('只读、存档封锁和解锁写入失败均不扣声望也不发布解锁事件', () => {
  const content = fixture({ relics: [relic('R_BASE'), relic('R_PAID', undefined, 10)] });
  const store = new MemoryStore({ reputation: 10 });
  const readonly = new SwipeController(content, store, '此页面只能查看记录。');
  readonly.unlockRelic('R_PAID');
  assert.deepEqual(store.unlockAttempts, []);
  assert.match(readonly.snapshot.notice, /只能查看/);
  assert.deepEqual(readonly.snapshot.codex.unlockedRelics, []);

  const controller = new SwipeController(content, store);
  const events = [];
  controller.subscribe((_, event) => { if (event) events.push(event.kind); });
  store.failUnlocks = true;
  controller.unlockRelic('R_PAID');
  assert.match(controller.snapshot.notice, /无法确认/);
  assert.deepEqual(controller.snapshot.codex.unlockedRelics, []);
  assert.equal(controller.snapshot.codex.reputation, 10);

  store.failUnlocks = false;
  store.failWrites = true;
  controller.startNewRun(7);
  controller.confirmIdentity();
  controller.unlockRelic('R_PAID');
  assert.equal(controller.snapshot.overlay, 'saveFailure');
  assert.match(controller.snapshot.notice, /重新读取/);
  assert.deepEqual(store.unlockAttempts, [['R_PAID', 10]]);
  assert.deepEqual(controller.snapshot.codex.unlockedRelics, []);
  assert.equal(controller.snapshot.codex.reputation, 10);
  assert.deepEqual(events, []);
});

test('没有可用激励视频时，致死选择立即记账并进入结局', async () => {
  const content = fixture({ cards: [fatalCard()] });
  for (const social of [undefined, new MemorySocial({ rewardReady: false })]) {
    const store = new MemoryStore();
    const controller = new SwipeController(content, store, null, social);
    startAndPick(controller);
    controller.swipeCard('left');
    assert.equal(controller.snapshot.overlay, 'ending');
    assert.equal(store.run.pendingRevive, null);
    assert.equal(store.run.ended.deathId, 'D_physique_min');
    assert.equal(store.codex.reputation, 1);
    await controller.watchReviveReward();
    assert.equal(controller.snapshot.run.revivedOnce, false);
    if (social) assert.deepEqual(social.rewardCalls, []);
  }
});

test('首次死亡暂停结算，完整播放后所有边界指标拉回 25/75、补电并发下一张，二次死亡直接结算', async () => {
  const content = fixture({ cards: [
    card('C_CRISIS', {
      condition: compare('turn', 'eq', 1),
      megaphoneOverride: megaphoneOverride('听我说。', { physique: -100, silver: 100, network: -100, authority: 100 }),
    }),
    card('C_NEXT', { condition: compare('turn', 'gte', 2), left: choice({ silver: 60 }) }),
  ] });
  const store = new MemoryStore();
  const social = new MemorySocial();
  const controller = new SwipeController(content, store, null, social);
  const events = observeEvents(controller);
  startAndPick(controller);
  controller.activateMegaphone();
  controller.useMegaphoneChoice();

  const { run: pending } = controller.snapshot;
  assert.equal(controller.snapshot.overlay, 'revivePrompt');
  assert.equal(controller.snapshot.activeCard, null);
  assert.equal(pending.ended, null);
  assert.deepEqual(pending.stats, { physique: 0, silver: 100, network: 0, authority: 100 });
  assert.deepEqual(pending.pendingRevive, {
    deathId: 'D_physique_min', deathName: 'physique:min', epitaph: '这段人生到此结束。', triggerStat: 'physique', triggerEdge: 'min',
  });
  assert.deepEqual(store.run, pending);
  assert.equal(pending.megaphoneCharge, 0);
  assert.equal(store.endings.length, 0);
  controller.closeOverlay();
  controller.swipeCard('right');
  assert.equal(controller.snapshot.overlay, 'revivePrompt');
  assert.equal(controller.snapshot.run, pending);
  controller.openOverlay('codex');
  assert.equal(controller.snapshot.overlay, 'codex');
  controller.closeOverlay();
  assert.equal(controller.snapshot.overlay, 'revivePrompt');

  await controller.watchReviveReward();
  assert.equal(controller.snapshot.overlay, null);
  assert.equal(controller.snapshot.run.turn, 2);
  assert.equal(controller.snapshot.activeCard.card.id, 'C_NEXT');
  assert.deepEqual(store.run.cardHistory, ['C_CRISIS', 'C_NEXT']);
  assert.deepEqual(store.run.stats, { physique: 25, silver: 75, network: 25, authority: 75 });
  assert.equal(store.run.revivedOnce, true);
  assert.equal(store.run.pendingRevive, null);
  assert.equal(store.run.megaphoneCharge, 1);
  assert.equal(store.run.megaphoneActiveThisCard, false);
  assert.equal(store.endings.length, 0);

  controller.swipeCard('left');
  assert.equal(controller.snapshot.overlay, 'ending');
  assert.equal(store.run.ended.deathId, 'D_silver_max');
  assert.equal(store.run.pendingRevive, null);
  assert.deepEqual(social.rewardCalls, ['revive']);
  assert.deepEqual(events.filter(({ kind }) => kind === 'revived' || kind === 'died'), [
    { kind: 'revived' }, { kind: 'died', deathId: 'D_silver_max' },
  ]);
});

test('显式卡牌死因复活时把极端但未触边的指标钳入 20–80，并接到下一幕首领', () => {
  const content = fixture({
    turns: 12, bosses: [{ turn: 11, card_id: 'C_BOSS', year: 1640, act: 2 }],
    cards: [
      card('C_CALM', { condition: compare('turn', 'lt', 10) }),
      card('C_CARD_DEATH', {
        condition: compare('turn', 'eq', 10),
        left: choice({ physique: -45, silver: 49, network: -31, authority: 41 }, { deathId: 'D_CARD' }),
      }),
      card('C_BOSS', { isBoss: true }),
    ],
  });
  let run = firstCard(content);
  while (run.turn < 10) run = SwipeEngine.applyChoice(run, 'right', content);
  const pending = SwipeEngine.applyChoice(run, 'left', content, [], true);
  assert.equal(pending.pendingRevive.triggerEdge, 'card');
  assert.deepEqual(pending.stats, { physique: 5, silver: 99, network: 19, authority: 91 });
  const revived = SwipeEngine.reviveRun(JSON.parse(JSON.stringify(pending)), content);
  assert.deepEqual(revived.stats, { physique: 20, silver: 80, network: 20, authority: 80 });
  assert.deepEqual([revived.turn, revived.act, revived.year, revived.megaphoneCharge], [11, 2, 1640, 3]);
  assert.equal(SwipeEngine.buildActiveCardView(revived, content).card.id, 'C_BOSS');
  assert.deepEqual(revived.cardHistory.slice(-2), ['C_CARD_DEATH', 'C_BOSS']);
});

test('最后一张致死后完整看完复活视频，按本局实际牌数结算通关', async () => {
  const content = fixture({ turns: 1, cards: [fatalCard()], titles: [title('T_WIN', 'victory', { requireVictory: true })] });
  const store = new MemoryStore();
  const controller = new SwipeController(content, store, null, new MemorySocial());
  const events = observeEvents(controller);
  startAndPick(controller);
  controller.swipeCard('left');
  assert.equal(controller.snapshot.overlay, 'revivePrompt');
  await controller.watchReviveReward();
  assert.equal(controller.snapshot.overlay, 'ending');
  assert.equal(store.run.ended.victory, true);
  assert.equal(store.run.ended.turnsSurvived, 1);
  assert.equal(store.run.ended.finalStats.physique, 25);
  assert.equal(store.codex.reputation, 2);
  assert.deepEqual(store.codex.unlockedTitles, ['T_WIN']);
  assert.deepEqual(events.slice(-2), [{ kind: 'revived' }, { kind: 'victory' }]);
});

test('视频取消或不可用不会续命，离开又返回原复活层也会作废旧回调', async () => {
  const content = fixture({ cards: [fatalCard()] });
  const store = new MemoryStore();
  const social = new MemorySocial();
  const controller = new SwipeController(content, store, null, social);
  startAndPick(controller);
  controller.swipeCard('left');
  const pending = controller.snapshot.run;
  const writes = store.writes.length;
  const first = deferred();
  social.reward = () => first.promise;
  const watching = controller.watchReviveReward();
  const repeated = controller.watchReviveReward();
  assert.equal(controller.snapshot.busy, true);
  assert.deepEqual(social.rewardCalls, ['revive']);
  first.resolve('cancelled');
  await Promise.all([watching, repeated]);
  assert.equal(controller.snapshot.busy, false);
  assert.equal(controller.snapshot.overlay, 'revivePrompt');
  assert.equal(controller.snapshot.run, pending);
  assert.match(controller.snapshot.notice, /未看完/);

  social.setRewardReady(false);
  assert.equal(controller.snapshot.rewardReady, false);
  await controller.watchReviveReward();
  assert.deepEqual(social.rewardCalls, ['revive']);
  social.setRewardReady(true);
  social.reward = () => Promise.resolve('unavailable');
  await controller.watchReviveReward();
  assert.match(controller.snapshot.notice, /没有可看的视频/);

  const stale = deferred();
  social.reward = () => stale.promise;
  const leaving = controller.watchReviveReward();
  controller.openOverlay('sound');
  controller.closeOverlay();
  assert.equal(controller.snapshot.overlay, 'revivePrompt');
  assert.equal(controller.snapshot.busy, false);
  const fresh = deferred();
  social.reward = () => fresh.promise;
  const retrying = controller.watchReviveReward();
  stale.resolve('completed');
  await leaving;
  assert.equal(controller.snapshot.busy, true, '旧回调不能清除新视频的忙碌状态');
  assert.equal(controller.snapshot.run, pending);
  fresh.resolve('cancelled');
  await retrying;
  assert.equal(store.writes.length, writes);
  assert.deepEqual(social.events.filter(([name]) => name === 'reigns_reward_result').map(([, { status }]) => status),
    ['cancelled', 'unavailable', 'cancelled']);
});

test('同种子重开或释放控制器后，旧视频回调不能续命，社交订阅随控制器释放', async () => {
  const content = fixture({ cards: [fatalCard()] });
  const store = new MemoryStore();
  const social = new MemorySocial();
  const controller = new SwipeController(content, store, null, social);
  const events = observeEvents(controller);
  startAndPick(controller);
  controller.swipeCard('left');
  const original = controller.snapshot.run;
  const abandoned = deferred();
  social.reward = () => abandoned.promise;
  const watching = controller.watchReviveReward();
  controller.startChallengeRun(original.seed, original.identityId);
  controller.confirmRestart();
  controller.confirmIdentity();
  controller.pickDraftRelic('R_BASE');
  controller.swipeCard('left');
  const replacement = controller.snapshot.run;
  assert.notEqual(replacement.runId, original.runId);
  assert.equal(replacement.seed, original.seed);
  assert.equal(controller.snapshot.overlay, 'revivePrompt');
  const writes = store.writes.length;
  abandoned.resolve('completed');
  await watching;
  assert.equal(controller.snapshot.run, replacement);
  assert.equal(store.writes.length, writes);

  const lastVideo = deferred();
  social.reward = () => lastVideo.promise;
  const disposing = controller.watchReviveReward();
  controller.dispose();
  const afterDispose = controller.snapshot;
  social.receiveChallenge({ seed: 100 });
  social.setRewardReady(false);
  lastVideo.resolve('completed');
  await disposing;
  assert.equal(social.challenges.size, 0);
  assert.equal(social.availability.size, 0);
  assert.equal(controller.snapshot, afterDispose);
  assert.equal(store.writes.length, writes);
  assert.ok(!events.some(({ kind }) => kind === 'revived'));
});

test('放弃复活按保留的死因、羁绊和称号落定，并且只记一次声望', async () => {
  const lastWords = combo('COMBO_LAST_WORDS', { requireRelics: ['R_BASE'], minMegaphoneUses: 1 });
  const content = fixture({
    combos: [lastWords], titles: [title(lastWords.titleId, 'combo', { comboId: lastWords.id })],
    cards: [card('C_LAST_WORDS', {
      megaphoneOverride: megaphoneOverride('且听我把话说完。', { physique: -10 }, { deathId: 'D_CARD' }),
    })],
  });
  const store = new MemoryStore();
  const social = new MemorySocial();
  const controller = new SwipeController(content, store, null, social);
  const events = observeEvents(controller);
  startAndPick(controller);
  controller.activateMegaphone();
  controller.useMegaphoneChoice();
  assert.equal(controller.snapshot.overlay, 'revivePrompt');
  assert.equal(store.codex.reputation, 0);
  assert.deepEqual(store.codex.unlockedTitles, []);
  const video = deferred();
  social.reward = () => video.promise;
  const watching = controller.watchReviveReward();
  controller.declineRevive();
  const { ended } = controller.snapshot.run;
  assert.equal(controller.snapshot.overlay, 'ending');
  assert.equal(store.run.pendingRevive, null);
  assert.equal(ended.epitaph, '这次没能脱身。');
  assert.equal(ended.finalStats.physique, 40);
  assert.deepEqual(ended.activeCombos, [lastWords.id]);
  assert.deepEqual(ended.newTitleIds, [lastWords.titleId]);
  assert.equal(ended.isNewDeath, true);
  assert.deepEqual(store.codex.unlockedDeaths, ['D_CARD']);
  assert.deepEqual(store.codex.unlockedCombos, [lastWords.id]);
  assert.equal(store.codex.reputation, 16);
  video.resolve('completed');
  await watching;
  controller.declineRevive();
  controller.goHome();
  controller.continueRun();
  assert.equal(store.endings.length, 1);
  assert.equal(controller.snapshot.codex.reputation, 16);
  assert.deepEqual(events.slice(-1), [{ kind: 'died', deathId: 'D_CARD' }]);
  assert.deepEqual(social.events.filter(([name]) => name === 'reigns_run_end'), [
    ['reigns_run_end', { victory: 0, turns: 1, combos: 1, megaphone_uses: 1 }],
  ]);
});

test('补给重抽优先抽新候选，不足时补旧候选，同轮限一次且第 6/14 张补给重新计次', async () => {
  const content = fixture({
    turns: 16, drafts: [6, 14],
    relics: [relic('R_BASE'), ...['R_1', 'R_2', 'R_3', 'R_4'].map(id => relic(id)),
      relic('R_PAID', undefined, 10), relic('R_LOCKED', undefined, 20)],
  });
  const store = new MemoryStore({ unlockedRelics: ['R_PAID'] });
  const social = new MemorySocial();
  const controller = new SwipeController(content, store, null, social);
  const events = observeEvents(controller);
  controller.startNewRun(7);
  controller.confirmIdentity();
  const opening = controller.snapshot.run;
  social.reward = () => Promise.resolve('cancelled');
  await controller.watchDraftRerollReward();
  assert.equal(controller.snapshot.run, opening);
  assert.deepEqual(store.writes, [false]);
  assert.equal(controller.snapshot.overlay, 'relicDraft');

  social.reward = () => Promise.resolve('completed');
  for (const [turn, freshCount] of [[0, 3], [6, 2], [14, 1]]) {
    if (turn > 0) {
      while (controller.snapshot.run.turn < turn) controller.swipeCard('right');
    }
    assert.equal(controller.snapshot.overlay, 'relicDraft');
    const before = controller.snapshot.run;
    assert.equal(before.draftRerolledThisOffer, false);
    const restored = JSON.parse(JSON.stringify(before));
    const expected = SwipeEngine.rerollDraftOffers(restored, content, ['R_PAID']);
    await controller.watchDraftRerollReward();
    const after = controller.snapshot.run;
    assert.deepEqual(after, expected);
    assert.deepEqual(store.run, after);
    assert.equal(after.draftRerolledThisOffer, true);
    assert.ok(after.prng.draws > before.prng.draws);
    assert.equal(new Set(after.draftOffers).size, 3);
    assert.ok(after.draftOffers.slice(0, freshCount).every(id => !before.draftOffers.includes(id)));
    assert.ok(after.draftOffers.slice(freshCount).every(id => before.draftOffers.includes(id)));
    assert.ok(after.draftOffers.every(id => !after.relics.includes(id) && id !== 'R_LOCKED'));
    await controller.watchDraftRerollReward();
    assert.equal(controller.snapshot.run, after);
    controller.pickDraftRelic(after.draftOffers[0]);
  }
  assert.deepEqual(social.rewardCalls, Array(4).fill('draft_reroll'));
  assert.equal(events.filter(({ kind }) => kind === 'draft_rerolled').length, 3);
});

test('双倍声望不接收离开结局后的回调，成功只加本局基础声望且重读不重复领取', async () => {
  const content = fixture({ turns: 1 });
  const store = new MemoryStore();
  const social = new MemorySocial();
  const controller = new SwipeController(content, store, null, social);
  const events = observeEvents(controller);
  startAndPick(controller);
  controller.swipeCard('right');
  const { run } = controller.snapshot;
  const amount = run.ended.reputationEarned;
  const video = deferred();
  social.reward = () => video.promise;
  const leaving = controller.watchDoubleReputationReward();
  controller.closeOverlay();
  controller.continueRun();
  video.resolve('completed');
  await leaving;
  assert.equal(store.codex.reputation, amount);
  assert.deepEqual(store.bonusAttempts, []);

  social.reward = () => Promise.resolve('completed');
  await Promise.all([controller.watchDoubleReputationReward(), controller.watchDoubleReputationReward()]);
  assert.equal(controller.snapshot.codex.reputation, 2 * amount);
  assert.equal(store.run.doubleReputationClaimed, true);
  assert.equal(store.endings.length, 1);
  assert.deepEqual(events.filter(({ kind }) => kind === 'bonus_reputation_claimed'), [{ kind: 'bonus_reputation_claimed', amount }]);

  controller.dispose();
  const reopened = new SwipeController(content, store, null, social);
  reopened.continueRun();
  await reopened.watchDoubleReputationReward();
  assert.deepEqual(store.bonusAttempts, [[run.runId, amount]]);
  assert.deepEqual(social.rewardCalls, ['double_reputation', 'double_reputation']);

  reopened.startChallengeRun(run.seed, run.identityId);
  reopened.confirmRestart();
  reopened.confirmIdentity();
  reopened.pickDraftRelic('R_BASE');
  reopened.swipeCard('right');
  const replay = reopened.snapshot.run;
  assert.notEqual(replay.runId, run.runId);
  await reopened.watchDoubleReputationReward();
  assert.equal(reopened.snapshot.codex.reputation, 4 * amount);
  assert.deepEqual(store.bonusAttempts, [[run.runId, amount], [replay.runId, amount]]);
});

test('声望记账或领奖状态写入失败不发布已领取，重读后同一结局不会重复加钱', async () => {
  const content = fixture({ turns: 1 });
  const store = new MemoryStore();
  const controller = new SwipeController(content, store, null, new MemorySocial());
  const events = observeEvents(controller);
  startAndPick(controller);
  controller.swipeCard('right');
  const { run } = controller.snapshot;
  const amount = run.ended.reputationEarned;

  store.failBonuses = true;
  await controller.watchDoubleReputationReward();
  assert.equal(controller.snapshot.overlay, 'ending');
  assert.equal(controller.snapshot.busy, false);
  assert.match(controller.snapshot.notice, /无法确认/);
  assert.equal(store.codex.reputation, amount);
  assert.equal(store.run.doubleReputationClaimed, false);

  store.failBonuses = false;
  store.failWrites = true;
  await controller.watchDoubleReputationReward();
  assert.equal(controller.snapshot.overlay, 'saveFailure');
  assert.match(controller.snapshot.notice, /未能确认本局的领取状态/);
  assert.equal(controller.snapshot.run, run);
  assert.equal(store.run.doubleReputationClaimed, false);
  assert.equal(store.codex.reputation, 2 * amount, '图鉴的加账已经确认，不回滚或重发');

  store.failWrites = false;
  controller.retryStorage();
  assert.equal(controller.snapshot.codex.reputation, 2 * amount);
  await controller.watchDoubleReputationReward();
  assert.equal(store.codex.reputation, 2 * amount);
  assert.ok(!events.some(({ kind }) => kind === 'bonus_reputation_claimed'));
});

test('同案邀请锁定有效身份和原始种子，收到新邀请不干预旧局，取消和确认共用覆盖保护', () => {
  const content = fixture();
  const other = { ...starter, id: 'I_OTHER', region: 'R_JIANGNAN', startYear: 1630 };
  content.identities.push(other);
  const seed = 19;
  const locked = content.identities.find(identity => identity !== SwipeEngine.rollIdentity(seed, content));
  const first = { seed, identityId: locked.id };
  const social = new MemorySocial({ pendingChallenge: first });
  const store = new MemoryStore();
  const controller = new SwipeController(content, store, null, social);
  assert.equal(controller.snapshot.canShare, true);
  assert.equal(controller.snapshot.pendingChallenge, first);
  controller.startChallengeRun(first.seed, first.identityId);
  assert.equal(controller.snapshot.screen, 'identity');
  assert.equal(controller.snapshot.rolledIdentity.id, locked.id);
  assert.equal(controller.snapshot.pendingChallenge, null);
  assert.equal(social.pendingChallenge, null);
  assert.deepEqual(store.writes, []);
  controller.confirmIdentity();
  controller.pickDraftRelic('R_BASE');
  const ongoing = controller.snapshot.run;
  assert.deepEqual(ongoing.challengeSource, first);
  assert.equal(store.run.seed, seed);
  assert.equal(store.run.identityId, locked.id);

  const next = { seed: 0x1_0000_0000 + 21, identityId: 'I_REMOVED' };
  social.receiveChallenge(next);
  assert.equal(controller.snapshot.pendingChallenge, next);
  assert.equal(controller.snapshot.run, ongoing);
  assert.equal(controller.snapshot.overlay, null);
  assert.match(controller.snapshot.notice, /收到同案挑战/);
  controller.dismissChallenge();
  assert.equal(controller.snapshot.pendingChallenge, null);
  assert.equal(social.pendingChallenge, null);

  social.receiveChallenge(next);
  controller.startChallengeRun(next.seed, next.identityId);
  assert.equal(controller.snapshot.overlay, 'restart');
  assert.equal(controller.snapshot.run, ongoing);
  controller.closeOverlay();
  assert.equal(controller.snapshot.overlay, null);
  assert.deepEqual(store.run, ongoing);

  controller.startChallengeRun(next.seed, next.identityId);
  controller.confirmRestart();
  const rolled = SwipeEngine.rollIdentity(next.seed >>> 0, content);
  assert.equal(controller.snapshot.screen, 'identity');
  assert.equal(controller.snapshot.rolledIdentity.id, rolled.id);
  assert.deepEqual(store.run, ongoing);
  controller.confirmIdentity();
  assert.equal(store.run.seed, next.seed);
  assert.equal(store.run.identityId, rolled.id);
  assert.deepEqual(store.run.challengeSource, { seed: next.seed, identityId: rolled.id });
  assert.deepEqual(store.writes, [false, false, true]);
  assert.deepEqual(social.clearedChallenges, [first, next, next, next]);
});

test('挑战不能绕过只读或存档封锁，损坏存档只在确认身份后覆盖', () => {
  const content = fixture();
  const invite = { seed: 19 };
  for (const [status, readOnly, overlay] of [['empty', '只能查看。', null], ['unavailable', null, 'saveFailure']]) {
    const store = new MemoryStore({ status });
    const social = new MemorySocial({ pendingChallenge: invite });
    const controller = new SwipeController(content, store, readOnly, social);
    controller.startChallengeRun(invite.seed);
    assert.equal(controller.snapshot.screen, 'home');
    assert.equal(controller.snapshot.overlay, overlay);
    assert.equal(controller.snapshot.pendingChallenge, invite);
    assert.deepEqual(store.writes, []);
  }

  const damaged = new MemoryStore({ status: 'damaged' });
  const controller = new SwipeController(content, damaged);
  controller.startChallengeRun(invite.seed);
  assert.equal(controller.snapshot.overlay, 'restart');
  controller.confirmRestart();
  assert.equal(controller.snapshot.screen, 'identity');
  assert.equal(damaged.status, 'damaged');
  assert.deepEqual(damaged.writes, []);
  controller.confirmIdentity();
  assert.deepEqual(damaged.writes, [true]);
  assert.deepEqual(damaged.run.challengeSource, { seed: invite.seed, identityId: starter.id });
});

test('战报展示本局身份、实物名与结局，分享反馈与关键漏斗事件按实际结果上报', async t => {
  const launchedAt = Date.UTC(2026, 10, 1, 5);
  t.mock.method(Date, 'now', () => launchedAt + 29_500);
  const crowd = combo('COMBO_CROWD', { minMegaphoneUses: 1 });
  const content = fixture({ turns: 2, combos: [crowd], relics: [{ ...relic('R_BASE'), name: '旧算盘' }] });
  const store = new MemoryStore();
  const social = new MemorySocial({ launchedAt });
  const controller = new SwipeController(content, store, null, social);
  controller.startNewRun(7);
  await controller.shareEndingReport();
  assert.deepEqual(social.sharePayloads, []);
  assert.deepEqual(social.events, []);
  controller.confirmIdentity();
  controller.pickDraftRelic('R_BASE');
  controller.activateMegaphone();
  controller.useMegaphoneChoice();
  controller.swipeCard('right');
  const payload = { seed: 7, identityId: starter.id, summary: controller.snapshot.run.ended, relicNames: ['旧算盘'] };
  assert.deepEqual(social.currentShares, [payload]);
  await controller.watchDoubleReputationReward();

  const notices = {
    opened: '已调起战报分享', copied: '挑战链接已复制，发给好友同局比拼！',
    cancelled: '已取消分享', unavailable: '当前环境暂不支持战报分享',
  };
  for (const [status, notice] of Object.entries(notices)) {
    social.shareResult = status;
    await controller.shareEndingReport();
    assert.equal(controller.snapshot.notice, notice);
    assert.equal(controller.snapshot.busy, false);
  }
  assert.deepEqual(social.sharePayloads, Array(4).fill(payload));
  controller.closeOverlay();
  assert.deepEqual(social.currentShares, [payload, null]);
  assert.deepEqual(social.events, [
    ['reigns_run_start', { mode: 'normal', seed: 7 }],
    ['reigns_first_choice', { elapsed_s: 30, within_30s: 1 }],
    ['reigns_run_end', { victory: 1, turns: 2, combos: 1, megaphone_uses: 1 }],
    ['reigns_reward_click', { placement: 'double_reputation' }],
    ['reigns_reward_result', { placement: 'double_reputation', status: 'completed' }],
    ...Object.keys(notices).map(status => ['reigns_share_result', { status, victory: 1, turns: 2 }]),
  ]);
});

test('挑战开局与首选只在落盘成功后埋点，超过 30 秒不计入首卡达标', t => {
  const launchedAt = Date.UTC(2026, 10, 1, 5);
  t.mock.method(Date, 'now', () => launchedAt + 30_001);
  const content = fixture({ turns: 2 });
  const store = new MemoryStore();
  const social = new MemorySocial({ launchedAt });
  const controller = new SwipeController(content, store, null, social);
  store.failWrites = true;
  controller.startChallengeRun(7);
  controller.confirmIdentity();
  assert.deepEqual(social.events, []);

  store.failWrites = false;
  controller.retryStorage();
  controller.startChallengeRun(7);
  controller.confirmIdentity();
  controller.pickDraftRelic('R_BASE');
  store.failWrites = true;
  controller.swipeCard('right');
  assert.deepEqual(social.events, [['reigns_run_start', { mode: 'challenge', seed: 7 }]]);

  store.failWrites = false;
  controller.retryStorage();
  controller.swipeCard('right');
  controller.swipeCard('right');
  assert.deepEqual(social.events, [
    ['reigns_run_start', { mode: 'challenge', seed: 7 }],
    ['reigns_first_choice', { elapsed_s: 31, within_30s: 0 }],
    ['reigns_run_end', { victory: 1, turns: 2, combos: 0, megaphone_uses: 0 }],
  ]);
});
