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

function fixture({ cards = [card('C_COMMON')], relics = [relic('R_BASE')], turns = 4, drafts = [], bosses = [], megaphone = {} } = {}) {
  const deaths = Object.keys(stats).flatMap(stat => ['min', 'max'].map(edge => ({
    id: `D_${stat}_${edge}`, name: `${stat}:${edge}`, epitaph: '这段人生到此结束。', triggerStat: stat, triggerEdge: edge,
  })));
  return {
    manifest: {
      schema_version: 1, content_id: 'reigns-test', content_version: '1', total_cards_target: turns,
      relic_draft_turns: drafts, boss_schedule: bosses,
    },
    identities: [starter], relics, cards,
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
  constructor({ unlockedRelics = [], status = 'empty' } = {}) {
    this.run = null;
    this.codex = {
      version: 1, runsCompleted: 0, victories: 0, bestTurns: 0, totalTurns: 0,
      reputation: 0, unlockedDeaths: [], unlockedRelics,
    };
    this.initialStatus = status;
    this.unavailable = false;
    this.failWrites = false;
    this.writes = [];
    this.endings = [];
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
    this.codex.runsCompleted++;
    if (ending.victory) this.codex.victories++;
    this.codex.bestTurns = Math.max(this.codex.bestTurns, ending.turnsSurvived);
    this.codex.totalTurns += ending.turnsSurvived;
    this.codex.reputation += ending.reputationEarned;
    return { codex: structuredClone(this.codex), isNewDeath, warning: null };
  }
}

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
    cards: [
      card('C_OVERRIDE', {
        tags: ['relief'], condition: compare('turn', 'eq', 1), left: choice({ silver: 7 }),
        megaphoneOverride: megaphoneOverride('请听我说两句。', { physique: -35 }, { addFlags: ['F_REWRITTEN'] }),
      }),
      card('C_TAG', { tags: ['relief'], condition: compare('turn', 'eq', 2) }),
      card('C_DEFAULT', { tags: ['constructor'], condition: compare('turn', 'eq', 3), left: choice({ physique: 20 }) }),
      card('C_LAST', { condition: compare('turn', 'eq', 4) }),
    ],
    megaphone: { fallbackTemplates: { relief: megaphoneOverride('大家来领粮。', { silver: 5 }) } },
  });
  const store = new MemoryStore();
  const controller = new SwipeController(content, store);
  controller.startNewRun(7);
  controller.confirmIdentity();
  controller.pickDraftRelic('R_BASE');
  assert.equal(controller.snapshot.run.megaphoneCharge, 1);
  assert.equal(controller.snapshot.activeCard.megaphoneLine, '请听我说两句。');
  controller.useMegaphoneChoice();
  assert.equal(controller.snapshot.run.turn, 1);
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
  const content = fixture({ turns: 1 });
  const store = new MemoryStore();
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
