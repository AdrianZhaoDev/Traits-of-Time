import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createContext, runInContext } from 'node:vm';
import { sha256Json } from '../src/game/core/persistence/JsonDigest.ts';
import { acquireWebSessionLock } from '../src/platform.ts';
import { cardKey, SwipeEngine } from '../src/reigns/engine.ts';
import { SwipeStore } from '../src/reigns/store.ts';
import {
  BACKUP, bundle, CAP, CODEX, commit, DEFAULT_POOL, DOCTOR, envelope, EXIT_INPUTS, EXIT_SEED, GLUE, HEADSTART, initialRun, inviteFor,
  LIGHTER, memoryStorage, newGame, replayEngine, seedCodex, SLOT_A, SLOT_B, WIN_INPUTS, WIN_SEED,
} from './fixtures/reigns-route-a.mjs';

const locked = 'CARD_MODERN_RUBBER_STAMP';
const left = { side: 'left' };

// 旧版本实际字段不从 v2 派生；保留旧版归档允许的小数和旧收益。
function legacyRun(ended = false) {
  const stats = { physique: 42.5, silver: ended ? 0 : 56, network: 31, authority: 18 };
  return {
    version: 1, runId: 'route-before-a', seed: 4385, prng: { algorithm: 'mulberry32-v1', state: 482921, draws: 7 },
    identityId: 'ID_JIANGNAN_GENTRY', region: 'R_JIANGNAN', act: 1, turn: 6, totalTurns: 30, year: 1631, stats,
    relics: [GLUE], relicCharges: { [GLUE]: 1 }, activeCombos: [], earnedTitleIds: [], flags: ['traded'],
    megaphoneCharge: 1, megaphoneChargeProgress: 2, megaphoneActiveThisCard: false, usedMegaphoneCount: 1,
    cardHistory: ['OLD_OPEN', 'OLD_TRADE'], cardCounts: { OLD_OPEN: 1, OLD_TRADE: 1 }, pendingInjectedCards: [],
    currentCardId: ended ? null : 'OLD_TRADE', draftOffers: null, draftRerolledThisOffer: false,
    revivedOnce: false, pendingRevive: null, doubleReputationClaimed: false, challengeSource: null,
    lastOutcomeToast: '旧局的交易结果。', lastOutcomeDelta: { silver: -4.5 },
    ended: ended ? { victory: false, deathId: 'D_SILVER_MIN', deathName: '家资耗尽', epitaph: '没熬过那年冬天。', turnsSurvived: 6,
      maxAct: 1, finalYear: 1631, identityTitle: '旧档江南举人', relicIds: [GLUE], activeCombos: [],
      earnedTitles: [], newTitleIds: [], finalStats: stats, reputationEarned: 12, isNewDeath: false } : null,
  };
}

function legacyEnvelope(run) {
  return envelope(run, { format: 1, contentVersion: '0.3.0-phase3' });
}

function saveEnding(store, runId = 'ended-1', win = false) {
  const run = win ? replayEngine(initialRun(WIN_SEED, { runId }), WIN_INPUTS)
    : replayEngine(initialRun(EXIT_SEED, { runId }), EXIT_INPUTS);
  assert.equal(run.ended?.victory, win);
  assert.equal(store.writeRun(run, true), true);
  return run;
}

function assertColdRun(storage, expected, content = bundle) {
  assert.deepEqual(new SwipeStore(storage, content).readRun(), { status: 'ready', run: expected, legacyEnding: null });
}

test('微信 prelude 仅在缺失时安装 Object.hasOwn，遵守自有属性语义', () => {
  const prelude = readFileSync(new URL('../tools/wechat-prelude.cjs', import.meta.url), 'utf8');
  const realm = createContext({ assert });
  const native = runInContext('Object.hasOwn', realm);
  runInContext(prelude, realm);
  assert.equal(runInContext('Object.hasOwn', realm), native);
  runInContext('delete Object.hasOwn;', realm);
  runInContext(prelude, realm);
  runInContext(`
    const symbol = Symbol();
    const bare = Object.create(null);
    bare.own = undefined;
    bare.hasOwnProperty = 'shadowed';
    bare[symbol] = true;
    assert.equal(Object.hasOwn(bare, 'own'), true);
    assert.equal(Object.hasOwn(bare, 'missing'), false);
    assert.equal(Object.hasOwn(bare, symbol), true);
    assert.equal(Object.hasOwn(bare, 'hasOwnProperty'), true);
    assert.equal(Object.hasOwn(Object.create({ own: true }), 'own'), false);
    assert.equal(Object.hasOwn('明末', 1), true);
    assert.equal(Object.hasOwn({ get value() { throw new Error('do not read getter'); } }, 'value'), true);
    assert.throws(() => Object.hasOwn(null, 'own'), TypeError);
    assert.throws(() => Object.hasOwn(undefined, 'own'), TypeError);
    assert.equal(Object.getOwnPropertyDescriptor(Object, 'hasOwn').enumerable, false);
  `, realm);
});

test('完好的在途 v1 隔离保留，不补字段，只有确认后才替换', () => {
  const storage = memoryStorage();
  const old = legacyEnvelope(legacyRun());
  storage.bytes.set(SLOT_A, old);
  const { controller, store } = newGame({ storage });
  assert.deepEqual(store.readRun(), { status: 'incompatible', run: null, legacyEnding: null });
  controller.continueRun();
  assert.equal(controller.snapshot.screen, 'home');
  assert.match(controller.snapshot.notice, /图鉴与声望保留/);
  controller.startNewRun(4);
  assert.equal(controller.snapshot.overlay, 'restart');
  controller.closeOverlay();
  assert.equal(storage.bytes.get(SLOT_A), old);
  assert.equal(storage.writes.length, 0);
  controller.startNewRun(4);
  controller.confirmRestart();
  assert.equal(controller.snapshot.run.version, 2);
  assertColdRun(storage, controller.snapshot.run);
  assert.equal(storage.bytes.get(SLOT_A), old);
});

test('v1 旧号外只读；原额补记一次，不用新版公式，不带分享或双倍入口', async () => {
  const storage = memoryStorage();
  seedCodex(storage, { reputation: 30 });
  const legacy = legacyRun(true);
  const raw = legacyEnvelope(legacy);
  storage.bytes.set(SLOT_A, raw);
  const { controller, store } = newGame({ storage });
  assert.deepEqual(store.readRun(), { status: 'incompatible', run: null, legacyEnding: {
    runId: legacy.runId, seed: legacy.seed, identityId: legacy.identityId, summary: legacy.ended,
  } });
  assert.equal(controller.snapshot.codex.reputation, 42);
  assert.equal(store.readCodex(legacy.runId).endingRecorded, true);
  controller.openLegacyEnding();
  assert.equal(controller.snapshot.overlay, 'ending');
  assert.equal(controller.snapshot.endingReport.epitaph, legacy.ended.epitaph);
  assert.equal(controller.snapshot.activeCard, null);
  assert.deepEqual(controller.snapshot.rewardOffers, []);
  await controller.shareEndingReport();
  assert.equal(store.claimBonusReputation(legacy.runId, 12).claimed, false);
  const writes = storage.writes.length;
  assert.equal(newGame({ storage }).controller.snapshot.codex.reputation, 42);
  assert.equal(storage.bytes.get(SLOT_A), raw);
  assert.equal(storage.writes.length, writes);
});

test('旧无 runId 指纹和已有领奖收据都保持原字节语义；合法首写才迁移 v2', () => {
  const storage = memoryStorage();
  const legacy = legacyRun(true);
  storage.bytes.set(SLOT_A, legacyEnvelope(legacy));
  const { activeCombos, earnedTitles, isNewDeath, newTitleIds, ...original } = legacy.ended;
  const hash = sha256Json(original);
  const receipt = { lastEndingHash: hash, recordedEndings: [{ hash }], claimedBonusRunIds: ['older-paid-run'] };
  seedCodex(storage, {
    runsCompleted: 4, victories: 1, bestTurns: 30, totalTurns: 71, reputation: 173,
    unlockedDeaths: [legacy.ended.deathId], unlockedRelics: [locked, GLUE, locked, 'OLD_RELIC'],
    unlockedTitles: ['T_OLD'], ...receipt,
  });
  const raw = storage.bytes.get(CODEX);
  const { store, controller } = newGame({ storage });
  const projected = store.readCodex(legacy.runId);
  assert.equal(projected.endingRecorded, true);
  assert.equal(store.readCodex('older-paid-run').bonusClaimed, true);
  assert.deepEqual(projected.codex, {
    version: 2, runsCompleted: 4, victories: 1, bestTurns: 30, totalTurns: 71, reputation: 173,
    unlockedDeaths: [legacy.ended.deathId], unlockedRelics: [...new Set([locked, GLUE, 'OLD_RELIC', ...DEFAULT_POOL])],
    unlockedTitles: ['T_OLD'], unlockedCombos: [], unlockedTalentIds: [],
  });
  assert.equal(controller.snapshot.codex.reputation, 173);
  assert.equal(storage.bytes.get(CODEX), raw);
  assert.equal(storage.writes.length, 0);
  assert.equal(store.buyTalent(CAP).purchased, true);
  const migrated = JSON.parse(storage.bytes.get(CODEX));
  assert.equal(migrated.version, 2);
  assert.equal(migrated.reputation, 73);
  assert.deepEqual(migrated.unlockedTalentIds, [CAP]);
  for (const [key, value] of Object.entries(receipt)) assert.deepEqual(migrated[key], value);
});

test('双槽依次写入，旧槽可回退；两槽均损坏时只有明确确认才重开', () => {
  const storage = memoryStorage();
  const store = new SwipeStore(storage, bundle);
  const run = initialRun();
  const after = replayEngine(run, ['left']);
  assert.equal(store.writeRun(run), true);
  assert.equal(store.writeRun(after), true);
  const valid = JSON.parse(storage.bytes.get(SLOT_B));
  assert.equal(valid.format, 2);
  assert.equal(valid.generation, 2);
  assert.equal(valid.checksum, sha256Json({ format: 2, contentVersion: bundle.manifest.content_version, generation: 2, run: after }));
  assertColdRun(storage, after);
  store.readRun().run.draft.offers.length = 0;
  assertColdRun(storage, after);
  storage.bytes.set(SLOT_B, JSON.stringify({ ...valid, generation: 3 }));
  assertColdRun(storage, run);
  storage.bytes.set(SLOT_A, '{');
  assert.equal(store.readRun().status, 'damaged');
  assert.equal(store.writeRun(run), false);
  const { controller } = newGame({ storage });
  controller.startNewRun(5);
  assert.equal(controller.snapshot.overlay, 'restart');
  assert.equal(storage.bytes.get(SLOT_A), '{');
  controller.confirmRestart();
  assertColdRun(storage, controller.snapshot.run);
});

for (const incompatible of [{ format: 3 }, { contentVersion: 'different-content-version' }, { futureRun: true }]) {
  test(`未来版本或内容不匹配拒绝回退及静默覆写 ${JSON.stringify(incompatible)}`, () => {
    const storage = memoryStorage();
    const run = initialRun();
    storage.bytes.set(SLOT_A, envelope(run));
    const unknown = envelope(incompatible.futureRun ? { ...run, version: 3 } : run, { generation: 1, ...incompatible });
    storage.bytes.set(SLOT_B, unknown);
    const { store, controller } = newGame({ storage });
    assert.equal(store.readRun().status, 'incompatible');
    assert.equal(store.readRun().run, null);
    assert.equal(store.writeRun(run), false);
    controller.startNewRun(12);
    assert.equal(controller.snapshot.overlay, 'restart');
    assert.equal(storage.bytes.get(SLOT_B), unknown);
    assert.equal(storage.writes.length, 0);
  });
}

test('v2 信封校验 PRNG、引用、在途互斥、四维范围和反馈实例', () => {
  const run = replayEngine(initialRun(), ['left']);
  const corruptions = [
    value => { value.prng.draws = -1; }, value => { value.draftPrng.state = 2 ** 32; }, value => { delete value.riskPrng; },
    value => { value.stats.silver = 9.5; }, value => { value.stats.physique = 0; },
    value => { value.draft.offers[1] = value.draft.offers[0]; }, value => { value.draft.offers[0] = locked; },
    value => { value.rules.talentIds = [HEADSTART]; }, value => { value.relicCharges[GLUE] = 1; },
    value => { value.activeCombos.push('COMBO_IRON_ABACUS'); }, value => { value.earnedTitleIds.push('MISSING'); },
    value => { value.flags.push('UNKNOWN_FLAG'); }, value => { value.pendingInjectedCards.push('A_GLUE_2'); },
    value => { value.cardCounts[value.cardHistory[0]] = 2; }, value => { value.currentCardId = value.cardHistory[0]; },
    value => { value.megaphoneChargeProgress = 6; }, value => { value.lastOutcome.key = cardKey(value); value.lastOutcome.turn++; },
    value => { value.challengeSource = { ...inviteFor(), seed: 77 }; },
  ];
  for (const corrupt of corruptions) {
    const storage = memoryStorage();
    const bad = structuredClone(run);
    corrupt(bad);
    storage.bytes.set(SLOT_A, envelope(bad));
    const store = new SwipeStore(storage, bundle);
    assert.equal(store.readRun().status, 'damaged', corrupt.toString());
    assert.equal(store.writeRun(bad, true), false, corrupt.toString());
  }
});

for (const [label, seed, trace, next] of [
  ['补给', WIN_SEED, ['left'], 'relicDraft'], ['退场', EXIT_SEED, EXIT_INPUTS, 'ending'], ['末幕通关', WIN_SEED, WIN_INPUTS, 'ending'],
]) test(`${label}结果未确认即断电：冷读已提交节点，旧键不重播、不二次记账`, () => {
  const { controller, storage, store } = newGame();
  controller.startNewRun(seed);
  for (const input of trace.slice(0, -1)) commit(controller, input);
  commit(controller, trace.at(-1), false);
  const key = controller.snapshot.feedback.outcome.key;
  const raw = store.readRun().run;
  const reputation = controller.snapshot.codex.reputation;
  const numWrites = storage.writes.length;
  controller.dispose();
  const cold = newGame({ storage }).controller;
  cold.continueRun();
  assert.equal(cold.snapshot.overlay, next);
  assert.equal(cold.snapshot.feedback, null);
  assert.deepEqual(cold.snapshot.run.lastOutcome, raw.lastOutcome);
  cold.ackFeedback(key);
  cold.swipeCard(key, 'left');
  assert.equal(cold.snapshot.codex.reputation, reputation);
  assert.equal(storage.writes.length, numWrites);
});

test('待救档冷读保留死亡结算，只在主动放弃后补记退场声望', () => {
  const storage = memoryStorage();
  const store = new SwipeStore(storage, bundle);
  const fatal = replayEngine(initialRun(EXIT_SEED), EXIT_INPUTS, bundle, true);
  assert.equal(fatal.pendingRevive.deathId, 'D_SILVER_MAX');
  assert.equal(store.writeRun(fatal), true);
  const { controller } = newGame({ storage });
  controller.continueRun();
  assert.equal(controller.snapshot.overlay, 'revivePrompt');
  assert.equal(controller.snapshot.feedback, null);
  assert.equal(controller.snapshot.rewardOffers[0].status, 'no_inventory');
  assert.equal(controller.snapshot.codex.reputation, 0);
  controller.declineRevive(controller.snapshot.rewardOffers[0].request.key);
  assert.equal(controller.snapshot.overlay, 'ending');
  assert.equal(controller.snapshot.run.ended.deathId, fatal.pendingRevive.deathId);
  const earned = fatal.turn + 6 * Math.min(3, fatal.activeCombos.length);
  assert.equal(controller.snapshot.run.ended.reputationEarned, earned);
  assert.equal(store.readCodex(fatal.runId).codex.reputation, earned);
});

test('普通写失败不播放结果；写已落盘但回读失败时阻塞，重读找回同一笔而不重做', () => {
  const { controller, storage, store } = newGame();
  controller.startNewRun(4);
  const first = controller.snapshot.activeCard.key;
  storage.writeFault = key => key === SLOT_B;
  controller.swipeCard(first, 'left');
  assert.equal(controller.snapshot.overlay, 'saveFailure');
  assert.equal(controller.snapshot.feedback, null);
  assert.equal(controller.snapshot.run.turn, 1);
  assert.equal(store.readRun().run.turn, 1);
  controller.swipeCard(first, 'left');
  assert.equal(storage.writes.length, 2);
  storage.writeFault = null;
  controller.retryStorage();
  assert.equal(controller.snapshot.activeCard.key, first);

  storage.writeFault = key => {
    if (key === SLOT_B) storage.readFault = name => name === SLOT_B;
    return false;
  };
  controller.swipeCard(first, 'left');
  assert.equal(controller.snapshot.overlay, 'saveFailure');
  assert.equal(controller.snapshot.feedback, null);
  assert.equal(store.readRun().status, 'unavailable');
  controller.retryStorage();
  assert.equal(controller.snapshot.overlay, 'saveFailure');
  assert.equal(storage.writes.length, 3);
  storage.readFault = null;
  controller.retryStorage();
  assert.equal(controller.snapshot.overlay, 'relicDraft');
  assert.equal(controller.snapshot.run.lastOutcome.key, first);
  assert.equal(storage.writes.length, 3);
  assert.equal(controller.snapshot.feedback, null);
});

test('写入被拒后可回首页，存储已恢复时只继续上次确认的快照', () => {
  const { controller, storage, store } = newGame();
  controller.startNewRun(WIN_SEED);
  const { run: confirmed, activeCard: { key } } = controller.snapshot;
  controller.openMegaphone(key);
  assert.equal(controller.snapshot.overlay, 'megaphone');
  storage.writeFault = name => name === SLOT_B;
  controller.useMegaphoneChoice(key, 'clearance');
  assert.equal(controller.snapshot.overlay, 'saveFailure');

  storage.writeFault = null;
  const saved = store.readRun();
  assert.equal(saved.status, 'ready');
  assert.deepEqual(saved.run, confirmed);
  controller.goHome();
  assert.equal(controller.snapshot.screen, 'home');
  assert.equal(controller.snapshot.overlay, null);
  assert.equal(controller.snapshot.saveStatus, 'ready');
  assert.deepEqual(controller.snapshot.run, confirmed);
  controller.continueRun();
  assert.equal(controller.snapshot.overlay, null);
  assert.equal(controller.snapshot.activeCard.key, key);

  controller.swipeCard(key, 'left');
  assert.equal(controller.snapshot.feedback?.outcome.key, key);
  controller.goHome();
  assert.equal(controller.snapshot.screen, 'game');
  assert.equal(controller.snapshot.feedback?.outcome.key, key);
});

test('回读持续失败也可回首页，恢复后重读已写入的选择', () => {
  const { controller, storage } = newGame();
  controller.startNewRun(WIN_SEED);
  const { run: confirmed, activeCard: { key } } = controller.snapshot;
  storage.writeFault = name => {
    if (name === SLOT_B) storage.readFault = name => name === SLOT_B;
    return false;
  };
  const unsubscribe = controller.subscribe(({ overlay }) => {
    if (overlay === 'saveFailure') controller.goHome();
  });
  controller.swipeCard(key, 'left');
  assert.equal(controller.snapshot.overlay, 'saveFailure');
  unsubscribe();

  controller.goHome();
  assert.equal(controller.snapshot.screen, 'home');
  assert.equal(controller.snapshot.overlay, null);
  assert.equal(controller.snapshot.saveStatus, 'unavailable');
  assert.deepEqual(controller.snapshot.run, confirmed);
  assert.match(controller.snapshot.notice, /重试/);

  storage.readFault = storage.writeFault = null;
  controller.retryStorage();
  assert.equal(controller.snapshot.screen, 'home');
  assert.equal(controller.snapshot.overlay, null);
  assert.equal(controller.snapshot.saveStatus, 'ready');
  controller.continueRun();
  assert.equal(controller.snapshot.overlay, 'relicDraft');
  assert.equal(controller.snapshot.run.lastOutcome.key, key);
  assert.equal(controller.snapshot.feedback, null);
});

test('真实引擎产出的锁、烧牌记录及抗生素余量无损冷读', () => {
  const { store, storage } = newGame();
  const glueRun = replayEngine(initialRun(8), ['left', GLUE]);
  const lockedRun = SwipeEngine.useRelic(glueRun, cardKey(glueRun), { kind: 'lock_stat', relicId: GLUE, stat: 'physique' }, bundle);
  assert.notEqual(lockedRun, glueRun);
  assert.equal(store.writeRun(lockedRun), true);
  assertColdRun(storage, lockedRun);

  const lighterRun = replayEngine(initialRun(4), ['left', LIGHTER]);
  const burned = SwipeEngine.useRelic(lighterRun, cardKey(lighterRun), { kind: 'redraw_normal', relicId: LIGHTER }, bundle);
  assert.notEqual(burned, lighterRun);
  assert.equal(store.writeRun(burned, true), true);
  assertColdRun(storage, burned);

  const content = structuredClone(bundle);
  const medical = replayEngine(initialRun(2, { content }), ['left', DOCTOR], content);
  const card = content.cards.find(card => card.id === medical.currentCardId);
  card.left.delta = { physique: -100 };
  delete card.left.risk;
  const protectedRun = SwipeEngine.applyChoice(medical, cardKey(medical), left, content, false);
  assert.deepEqual([protectedRun.stats.physique, protectedRun.relicCharges[DOCTOR]], [24, 0]);
  assert.equal(new SwipeStore(storage, content).writeRun(protectedRun, true), true);
  assertColdRun(storage, protectedRun, content);
});

test('第二个 Web 标签只读：未完局不可续，旧已结束可读但不可重开、购买或领奖', async () => {
  let held = false;
  const locks = { async request(name, options, use) {
    assert.equal(name, 'time-travel.life-writer');
    assert.deepEqual(options, { mode: 'exclusive', ifAvailable: true });
    if (held) return use(null);
    held = true;
    try { await use({ name }); } finally { held = false; }
  } };
  const writer = await acquireWebSessionLock(locks);
  assert.equal(writer.reason, null);
  try {
    const reader = await acquireWebSessionLock(locks);
    assert.equal(reader.release, null);
    assert.match(reader.reason, /另一个页面/);
    const { store, storage } = newGame();
    seedCodex(storage, { reputation: 200 });
    assert.equal(store.writeRun(initialRun()), true);
    const { controller, store: readOnly } = newGame({ storage, readOnlyReason: reader.reason });
    controller.continueRun();
    controller.startChallengeRun(inviteFor());
    assert.equal(controller.snapshot.screen, 'home');
    controller.openOverlay('sound');
    assert.equal(controller.snapshot.overlay, 'sound');
    controller.closeOverlay();
    controller.openOverlay('codex');
    controller.buyTalent(CAP);
    assert.equal(controller.snapshot.codex.reputation, 200);
    const ended = saveEnding(store);
    assert.equal(store.recordEnding(ended.ended, ended.runId).warning, null);
    controller.retryStorage();
    controller.continueRun();
    assert.equal(controller.snapshot.overlay, 'ending');
    assert.deepEqual(controller.snapshot.rewardOffers, []);
    const numWrites = storage.writes.length;
    assert.equal(readOnly.buyTalent(CAP).purchased, false);
    assert.equal(readOnly.unlockRelic(locked, 35).unlocked, false);
    assert.equal(readOnly.claimBonusReputation(ended.runId, ended.ended.reputationEarned).claimed, false);
    readOnly.clearRun();
    assert.equal(storage.writes.length, numWrites);
  } finally { writer.release?.(); }
  await Promise.resolve();
  const available = await acquireWebSessionLock(locks);
  assert.equal(available.reason, null);
  available.release();
});

test('工坊检查余额、前置和重复，局中购买与奇物解锁只对下一局生效', () => {
  const storage = memoryStorage();
  seedCodex(storage, { reputation: 300 });
  const { controller, store } = newGame({ storage });
  controller.startNewRun(4);
  const first = controller.snapshot.run;
  controller.openOverlay('codex');
  controller.buyTalent(HEADSTART);
  assert.equal(controller.snapshot.codex.reputation, 300);
  controller.buyTalent(CAP);
  controller.buyTalent(CAP);
  controller.buyTalent(HEADSTART);
  controller.buyTalent('TAL_A_DRAFT_REFRESH');
  assert.equal(controller.snapshot.codex.reputation, 20);
  assert.equal(store.unlockRelic(locked, 35).unlocked, false);
  assert.deepEqual(controller.snapshot.run.rules, first.rules);
  assert.equal(controller.snapshot.run.megaphoneCharge, 1);
  controller.closeOverlay();
  controller.startNewRun(4);
  controller.confirmRestart();
  assert.deepEqual(controller.snapshot.run.rules.talentIds, [CAP, HEADSTART]);
  assert.equal(controller.snapshot.run.megaphoneCharge, 2);
  assert.deepEqual(store.readCodex().codex.unlockedTalentIds, [CAP, HEADSTART]);
});

test('同 seed 不同 runId 独立记账；精确金额、基础收据、冷读去重并保留清档后的账本', () => {
  const { store, storage } = newGame();
  let total = 0;
  for (const id of ['loss-a', 'loss-b', 'loss-c']) {
    const run = saveEnding(store, id);
    const amount = run.ended.reputationEarned;
    assert.equal(store.claimBonusReputation(id, amount).claimed, false, '未入账不能翻倍');
    const mismatch = { ...run.ended, reputationEarned: amount + 1 };
    assert.ok(store.recordEnding(mismatch, id).warning);
    const recorded = store.recordEnding(run.ended, id);
    assert.equal(recorded.codex.reputation, total + amount);
    assert.equal(recorded.isNewDeath, id === 'loss-a');
    for (const invalid of [undefined, null, 0, -1, amount + 1, String(amount), NaN, Infinity]) {
      assert.equal(store.claimBonusReputation(id, invalid).claimed, false);
    }
    assert.equal(store.claimBonusReputation(id, amount).claimed, true);
    total += 2 * amount;
    const cold = new SwipeStore(storage, bundle);
    assert.equal(cold.claimBonusReputation(id, amount).claimed, false);
    assert.equal(cold.recordEnding(run.ended, id).codex.reputation, total);
    assert.equal(cold.readCodex(id).bonusClaimed, true);
  }
  const victory = saveEnding(store, 'won', true);
  const stats = store.recordEnding(victory.ended, victory.runId).codex;
  assert.deepEqual([stats.runsCompleted, stats.victories, stats.bestTurns, stats.totalTurns], [4, 1, 30, 48]);
  assert.equal(stats.reputation, total + victory.ended.reputationEarned);
  const bytes = storage.bytes.get(CODEX);
  store.clearRun();
  assert.equal(store.readRun().status, 'empty');
  assert.equal(storage.bytes.get(CODEX), bytes);
});

test('双倍回执保留最后 64 笔；上限溢出不写账', () => {
  const { store, storage } = newGame();
  const first = replayEngine(initialRun(EXIT_SEED), EXIT_INPUTS);
  const ids = Array.from({ length: 65 }, (_, index) => `ending-${index}`);
  for (const id of ids) {
    const run = { ...first, runId: id, lastOutcome: { ...first.lastOutcome, key: `${id}:c:${first.cardHistory.length}` } };
    assert.equal(store.writeRun(run, true), true);
    assert.equal(store.recordEnding(run.ended, id).warning, null);
    assert.equal(store.claimBonusReputation(id, run.ended.reputationEarned).claimed, true);
  }
  assert.deepEqual(JSON.parse(storage.bytes.get(CODEX)).claimedBonusRunIds, ids.slice(1));
  const limit = newGame();
  seedCodex(limit.storage, { reputation: Number.MAX_SAFE_INTEGER - first.ended.reputationEarned });
  const run = saveEnding(limit.store);
  assert.equal(limit.store.recordEnding(run.ended, run.runId).codex.reputation, Number.MAX_SAFE_INTEGER);
  assert.match(limit.store.claimBonusReputation(run.runId, run.ended.reputationEarned).warning, /超过/);
});

for (const point of ['backup-write', 'backup-readback', 'primary-write', 'primary-truncated', 'primary-different', 'primary-readback']) {
  test(`图鉴事务故障 ${point}：确认后只扣一次，原权益可恢复`, () => {
    const { store, storage } = newGame();
    seedCodex(storage, { reputation: 100 });
    const original = storage.bytes.get(CODEX);
    const setItem = storage.setItem.bind(storage);
    const key = point.startsWith('backup') ? BACKUP : CODEX;
    storage.setItem = (name, raw) => {
      if (name !== key) return setItem(name, raw);
      if (point.endsWith('-write')) throw new Error('quota');
      if (point === 'primary-truncated') return setItem(name, raw.slice(0, -1));
      if (point === 'primary-different') return setItem(name, JSON.stringify({ ...JSON.parse(raw), reputation: 1 }));
      setItem(name, raw);
      storage.readFault = value => value === name;
    };
    assert.equal(store.unlockRelic(locked, 35).unlocked, false);
    assert.equal(point === 'primary-readback' ? store.readCodex().warning !== null : true, true);
    storage.readFault = null;
    const cold = new SwipeStore(storage, bundle);
    const alreadyCommitted = point === 'primary-readback';
    assert.equal(cold.readCodex().codex.reputation, alreadyCommitted ? 65 : 100);
    if (point.startsWith('backup') || point === 'primary-write') assert.equal(storage.bytes.get(CODEX), original);
    storage.setItem = setItem;
    assert.equal(cold.unlockRelic(locked, 35).unlocked, !alreadyCommitted);
    assert.equal(cold.unlockRelic(locked, 35).unlocked, false);
    const after = new SwipeStore(storage, bundle).readCodex().codex;
    assert.equal(after.reputation, 65);
    assert.equal(after.unlockedRelics.filter(id => id === locked).length, 1);
  });
}

test('不可验证账本不初始化覆盖；基础声望写失败不呈现可翻倍，重读补记一次', () => {
  const bad = newGame();
  bad.storage.bytes.set(CODEX, '{');
  assert.ok(bad.store.readCodex().warning);
  assert.equal(bad.store.buyTalent(CAP).purchased, false);
  assert.equal(bad.storage.bytes.get(CODEX), '{');
  assert.equal(bad.storage.writes.length, 0);

  const storage = memoryStorage();
  storage.writeFault = key => key === CODEX;
  const { controller, store } = newGame({ storage });
  controller.startNewRun(EXIT_SEED);
  for (const input of EXIT_INPUTS) commit(controller, input);
  const id = controller.snapshot.run.runId;
  assert.equal(controller.snapshot.overlay, 'ending');
  assert.equal(controller.snapshot.endingReport.stamp.id, 'D_SILVER_MAX');
  assert.equal(store.readCodex(id).endingRecorded, false);
  assert.deepEqual(controller.snapshot.rewardOffers, []);
  storage.writeFault = null;
  controller.retryStorage();
  controller.retryStorage();
  assert.equal(store.readCodex(id).endingRecorded, true);
  assert.equal(controller.snapshot.codex.reputation, controller.snapshot.run.ended.reputationEarned);
});
