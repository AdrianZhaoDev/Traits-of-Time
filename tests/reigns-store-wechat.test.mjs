import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { threadCpuUsage } from 'node:process';
import test from 'node:test';
import { createContext, runInContext } from 'node:vm';
import { GAME_NAME } from '../src/brand.ts';
import { sha256Json } from '../src/game/core/persistence/JsonDigest.ts';
import { drawReignsReportCard, encodeReignsChallengeQuery, parseReignsChallengeQuery } from '../src/reigns/share.ts';
import { ReignsCodexStore, SwipeStore } from '../src/reigns/store.ts';

const SLOT_A = 'reigns-ming.current-run.a.v1';
const SLOT_B = 'reigns-ming.current-run.b.v1';
const CODEX = 'reigns-ming.codex.v1';
const CONTENT = 'ming-1';

function memoryStorage() {
  const values = new Map();
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value); },
  };
}

function makeRun(overrides = {}) {
  return {
    version: 1,
    runId: 'run-1',
    seed: 4385,
    prng: { algorithm: 'mulberry32-v1', state: 482921, draws: 7 },
    identityId: 'ID_MERCHANT',
    region: 'R_JIANGNAN',
    act: 1,
    turn: 2,
    totalTurns: 2,
    year: 1628,
    stats: { physique: 42, silver: 56, network: 31, authority: 18 },
    relics: ['RL_LEDGER'],
    relicCharges: { RL_LEDGER: 0 },
    activeCombos: [],
    earnedTitleIds: [],
    flags: ['traded'],
    megaphoneCharge: 1,
    megaphoneChargeProgress: 2,
    megaphoneActiveThisCard: true,
    usedMegaphoneCount: 1,
    cardHistory: ['C_TAX', 'C_SALT'],
    cardCounts: { C_TAX: 1, C_SALT: 1 },
    pendingInjectedCards: ['C_TRADE'],
    currentCardId: 'C_MARKET',
    draftOffers: null,
    draftRerolledThisOffer: false,
    revivedOnce: false,
    pendingRevive: null,
    doubleReputationClaimed: false,
    challengeSource: null,
    lastOutcomeToast: '卖掉一篓盐。',
    lastOutcomeDelta: { silver: 5 },
    ended: null,
    ...overrides,
  };
}

function makeEnding(overrides = {}) {
  return {
    victory: false,
    deathId: 'D_SILVER_MIN',
    deathName: '家资耗尽',
    epitaph: '没有熬过这年冬天。',
    turnsSurvived: 31,
    maxAct: 2,
    finalYear: 1641,
    identityTitle: '江南盐商',
    relicIds: ['RL_LEDGER'],
    activeCombos: [],
    earnedTitles: [],
    newTitleIds: [],
    finalStats: { physique: 35, silver: 0, network: 51, authority: 15 },
    reputationEarned: 12,
    isNewDeath: false,
    ...overrides,
  };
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

test('快照交替写入，重开后选择最高代次，读取不会暴露可变缓存', () => {
  const storage = memoryStorage();
  const initial = new SwipeStore(storage, CONTENT);
  assert.equal(initial.status, 'empty');
  const a = makeRun();
  assert.equal(initial.writeRun(a), true);
  const previousA = storage.getItem(SLOT_A);
  assert.equal(storage.getItem(SLOT_B), null);

  const b = makeRun({ turn: 3, currentCardId: 'C_TRADE', revivedOnce: true });
  const reopened = new SwipeStore(storage, CONTENT);
  assert.equal(reopened.writeRun(b), true);
  assert.equal(storage.getItem(SLOT_A), previousA);
  assert.equal(JSON.parse(storage.getItem(SLOT_B)).generation, 2);
  const loaded = reopened.readRun();
  assert.deepEqual(loaded, { status: 'ready', run: b });
  loaded.run.stats.silver = 0;
  assert.equal(reopened.readRun().run.stats.silver, b.stats.silver);

  const c = makeRun({ turn: 4, currentCardId: null, draftOffers: ['RL_CAMERA'], draftRerolledThisOffer: true });
  assert.equal(reopened.writeRun(c), true);
  assert.equal(JSON.parse(storage.getItem(SLOT_A)).generation, 3);
  assert.equal(JSON.parse(storage.getItem(SLOT_B)).generation, 2);
  assert.deepEqual(new SwipeStore(storage, CONTENT).readRun(), { status: 'ready', run: c });
});

test('对局存档严格检查奇物次数、羁绊、称号和蓄力进度', () => {
  const storage = memoryStorage();
  const store = new SwipeStore(storage, CONTENT);
  const earnedTitles = [{ id: 'T_LEDGER', name: '活账本' }];
  const run = makeRun({
    activeCombos: ['CB_LEDGER'], earnedTitleIds: ['T_LEDGER'], currentCardId: null,
    ended: makeEnding({ activeCombos: ['CB_LEDGER'], earnedTitles, newTitleIds: ['T_LEDGER'] }),
  });
  assert.equal(store.writeRun(run), true);
  assert.deepEqual(new SwipeStore(storage, CONTENT).readRun(), { status: 'ready', run });

  for (const [field, value] of [
    ['relicCharges', undefined], ['relicCharges', []], ['relicCharges', new Date(0)],
    ['relicCharges', { RL_LEDGER: -1 }], ['relicCharges', { RL_LEDGER: Number.MAX_SAFE_INTEGER + 1 }],
    ['activeCombos', [2]], ['earnedTitleIds', null], ['megaphoneChargeProgress', 1.5],
    ['ended', { ...run.ended, activeCombos: null }], ['ended', { ...run.ended, newTitleIds: [false] }],
    ['ended', { ...run.ended, earnedTitles: ['T_LEDGER'] }],
    ['ended', { ...run.ended, earnedTitles: [{ id: 'T_LEDGER', name: 1 }] }],
  ]) {
    assert.equal(store.writeRun({ ...run, [field]: value }), false, field);
  }

  const invalid = { ...run, megaphoneChargeProgress: -1 };
  storage.setItem(SLOT_B, JSON.stringify({
    format: 1, generation: 2, contentVersion: CONTENT, run: invalid, checksum: sha256Json(invalid),
  }));
  assert.deepEqual(new SwipeStore(storage, CONTENT).readRun(), { status: 'ready', run });
});

test('对局快照校验 Phase 3 必填字段，以及复活和挑战的可选字段', () => {
  const storage = memoryStorage();
  const store = new SwipeStore(storage, CONTENT);
  const pendingRevive = { deathId: 'D_SILVER_MIN', deathName: '家资耗尽', epitaph: '没有熬过这年冬天。' };
  const run = makeRun({ currentCardId: null, pendingRevive, challengeSource: { seed: 0 } });
  assert.equal(store.writeRun(run), true);
  const ready = { status: 'ready', run };
  assert.deepEqual(new SwipeStore(storage, CONTENT).readRun(), ready);

  let priorSlot = null;
  for (const [field, value] of [
    ['draftRerolledThisOffer', undefined], ['draftRerolledThisOffer', 1],
    ['revivedOnce', undefined], ['revivedOnce', 'false'],
    ['doubleReputationClaimed', undefined], ['doubleReputationClaimed', null],
    ['pendingRevive', undefined], ['pendingRevive', []], ['pendingRevive', {}],
    ['pendingRevive', { ...pendingRevive, deathId: 123 }],
    ['pendingRevive', { ...pendingRevive, deathName: null }],
    ['pendingRevive', { ...pendingRevive, epitaph: false }],
    ['pendingRevive', { ...pendingRevive, triggerStat: 'luck' }],
    ['pendingRevive', { ...pendingRevive, triggerEdge: 'zero' }],
    ['challengeSource', undefined], ['challengeSource', []], ['challengeSource', {}],
    ['challengeSource', { seed: -1 }], ['challengeSource', { seed: 0.5 }], ['challengeSource', { seed: '0' }],
    ['challengeSource', { seed: Number.MAX_SAFE_INTEGER + 1 }],
    ['challengeSource', { seed: 0, identityId: '' }], ['challengeSource', { seed: 0, identityId: null }],
    ['challengeSource', { seed: 0, identityId: 1 }],
  ]) {
    const detail = `${field}: ${JSON.stringify(value)}`;
    const invalid = { ...run, [field]: value };
    assert.equal(store.writeRun(invalid), false, detail);
    assert.equal(storage.getItem(SLOT_B), priorSlot, detail);
    // Drop undefined before hashing so rejection on cold load is due to shape, not checksum.
    const persisted = JSON.parse(JSON.stringify(invalid));
    priorSlot = JSON.stringify({
      format: 1, generation: 2, contentVersion: CONTENT, run: persisted, checksum: sha256Json(persisted),
    });
    storage.setItem(SLOT_B, priorSlot);
    assert.deepEqual(new SwipeStore(storage, CONTENT).readRun(), ready, detail);
  }
});

test('待复活状态和挑战来源在两个存档槽中交替写入并可冷读', () => {
  const storage = memoryStorage();
  const store = new SwipeStore(storage, CONTENT);
  const a = makeRun({
    currentCardId: null,
    pendingRevive: { deathId: 'D_SILVER_MIN', deathName: '家资耗尽', epitaph: '没有熬过这年冬天。',
      triggerStat: 'silver', triggerEdge: 'min' },
    challengeSource: { seed: Number.MAX_SAFE_INTEGER, identityId: 'ID_MERCHANT' },
  });
  const b = makeRun({
    runId: 'run-2', turn: 3, currentCardId: null,
    pendingRevive: { deathId: 'D_LOST', deathName: '错过归期', epitaph: '没能走回家。', triggerEdge: 'card' },
    challengeSource: { seed: 0 },
  });
  assert.equal(store.writeRun(a), true);
  const slotA = storage.getItem(SLOT_A);
  assert.deepEqual(new SwipeStore(storage, CONTENT).readRun(), { status: 'ready', run: a });
  assert.equal(store.writeRun(b), true);
  assert.equal(storage.getItem(SLOT_A), slotA);
  assert.equal(JSON.parse(storage.getItem(SLOT_B)).generation, 2);
  assert.deepEqual(new SwipeStore(storage, CONTENT).readRun(), { status: 'ready', run: b });

  const c = makeRun({ ...b, pendingRevive: null, revivedOnce: true, ended: makeEnding(), doubleReputationClaimed: true });
  const slotB = storage.getItem(SLOT_B);
  assert.equal(store.writeRun(c), true);
  assert.equal(JSON.parse(storage.getItem(SLOT_A)).generation, 3);
  assert.equal(storage.getItem(SLOT_B), slotB);
  assert.deepEqual(new SwipeStore(storage, CONTENT).readRun(), { status: 'ready', run: c });
  storage.setItem(SLOT_A, '{');
  assert.deepEqual(new SwipeStore(storage, CONTENT).readRun(), { status: 'ready', run: b });
});

test('校验和错误或截断可回退；两槽都损坏时必须确认才能重开', () => {
  const storage = memoryStorage();
  const store = new SwipeStore(storage, CONTENT);
  const backup = makeRun();
  assert.equal(store.writeRun(backup), true);
  assert.equal(store.writeRun(makeRun({ turn: 3 })), true);
  const modified = JSON.parse(storage.getItem(SLOT_B));
  modified.run.stats.silver += 1;
  storage.setItem(SLOT_B, JSON.stringify(modified));
  assert.deepEqual(store.readRun(), { status: 'ready', run: backup });
  storage.setItem(SLOT_B, '{');
  assert.deepEqual(store.readRun(), { status: 'ready', run: backup });

  storage.setItem(SLOT_A, 'null');
  assert.deepEqual(store.readRun(), { status: 'damaged', run: null });
  assert.equal(store.writeRun(makeRun()), false);
  assert.deepEqual([...storage.values], [[SLOT_A, 'null'], [SLOT_B, '{']]);
  assert.equal(store.writeRun(makeRun(), true), true);
  assert.equal(store.readRun().status, 'ready');
});

test('版本不兼容保留原槽；降级时不能用旧备份覆盖新版本快照', () => {
  const storage = memoryStorage();
  assert.equal(new SwipeStore(storage, CONTENT).writeRun(makeRun()), true);
  const before = storage.getItem(SLOT_A);
  const upgraded = new SwipeStore(storage, 'ming-2');
  assert.deepEqual(upgraded.readRun(), { status: 'incompatible', run: null });
  assert.equal(upgraded.writeRun(makeRun()), false);
  assert.equal(storage.getItem(SLOT_A), before);
  assert.equal(storage.getItem(SLOT_B), null);

  const newer = makeRun({ runId: 'run-2' });
  assert.equal(upgraded.writeRun(newer, true), true);
  assert.equal(storage.getItem(SLOT_A), before);
  assert.deepEqual(upgraded.readRun(), { status: 'ready', run: newer });
  const downgraded = new SwipeStore(storage, CONTENT);
  assert.deepEqual(downgraded.readRun(), { status: 'incompatible', run: null });
  assert.equal(downgraded.writeRun(makeRun()), false);
  assert.deepEqual(upgraded.readRun().run, newer);
});

test('快照写回被截断时返回 false，保留上一个已确认的存档', () => {
  const storage = memoryStorage();
  const store = new SwipeStore(storage, CONTENT);
  const original = makeRun();
  assert.equal(store.writeRun(original), true);
  storage.setItem = (key, raw) => storage.values.set(key, raw.slice(0, -1));
  assert.equal(store.writeRun(makeRun({ turn: 3 })), false);
  assert.equal(store.status, 'unavailable');
  assert.deepEqual(new SwipeStore(storage, CONTENT).readRun(), { status: 'ready', run: original });
});

test('宿主读写抛错时存档不可用，不覆盖已存快照', () => {
  const storage = memoryStorage();
  const store = new SwipeStore(storage, CONTENT);
  const original = makeRun();
  assert.equal(store.writeRun(original), true);
  storage.setItem = () => { throw new Error('quota'); };
  assert.equal(store.writeRun(makeRun({ turn: 3 })), false);
  assert.deepEqual(store.readRun().run, original);
  storage.getItem = () => { throw new Error('offline'); };
  assert.deepEqual(store.readRun(), { status: 'unavailable', run: null });
  assert.equal(store.writeRun(makeRun(), true), false);
});

test('只读仍可读已有进度，但确认覆盖、清档和结局记账都不落盘', () => {
  const storage = memoryStorage();
  const original = makeRun();
  assert.equal(new SwipeStore(storage, CONTENT).writeRun(original), true);
  const raw = storage.getItem(SLOT_A);
  const readOnly = new SwipeStore(storage, CONTENT, ['RL_LEDGER'], true);
  assert.deepEqual(readOnly.readRun(), { status: 'ready', run: original });
  assert.deepEqual(readOnly.readCodex().codex.unlockedRelics, ['RL_LEDGER']);
  assert.equal(readOnly.writeRun(makeRun({ turn: 3 }), true), false);
  readOnly.clearRun();
  assert.ok(readOnly.recordEnding(makeEnding()).warning);
  assert.deepEqual([...storage.values], [[SLOT_A, raw]]);
});

test('明确清档只清两槽，保留局外统计', () => {
  const storage = memoryStorage();
  const store = new SwipeStore(storage, CONTENT);
  assert.equal(store.writeRun(makeRun()), true);
  assert.equal(store.writeRun(makeRun({ turn: 3 })), true);
  assert.equal(store.recordEnding(makeEnding()).warning, null);
  store.clearRun();
  const reopened = new SwipeStore(storage, CONTENT);
  assert.deepEqual(reopened.readRun(), { status: 'empty', run: null });
  assert.equal(reopened.readCodex().codex.runsCompleted, 1);
  assert.equal(reopened.recordEnding(makeEnding()).codex.runsCompleted, 1);
});

test('图鉴持久化胜场、最长与累计回合、声望和唯一结局；相同战报的不同局分别记账', () => {
  const storage = memoryStorage();
  const store = new ReignsCodexStore(storage, ['RL_LEDGER', 'RL_LEDGER']);
  const loss = makeEnding();
  const first = store.recordEnding(loss, 'run-1');
  assert.equal(first.warning, null);
  assert.equal(first.isNewDeath, true);
  const reopened = new ReignsCodexStore(storage);
  const retry = reopened.recordEnding({ ...loss, isNewDeath: true }, 'run-1');
  assert.deepEqual(retry, { codex: first.codex, isNewDeath: false, newTitleIds: [], warning: null });
  const repeatDeath = reopened.recordEnding(loss, 'run-2');
  assert.equal(repeatDeath.codex.runsCompleted, 2);
  assert.equal(repeatDeath.isNewDeath, false);

  const victory = makeEnding({ victory: true, deathId: 'D_VICTORY', turnsSurvived: 85, maxAct: 3, reputationEarned: 40 });
  assert.equal(reopened.recordEnding(victory, 'run-3').isNewDeath, true);
  assert.deepEqual(new ReignsCodexStore(storage).readCodex(), {
    warning: null,
    codex: {
      version: 1, runsCompleted: 3, victories: 1, bestTurns: 85, totalTurns: 147, reputation: 64,
      unlockedDeaths: ['D_SILVER_MIN', 'D_VICTORY'], unlockedRelics: ['RL_LEDGER'],
      unlockedCombos: [], unlockedTitles: [],
    },
  });

  const replay = new ReignsCodexStore(storage);
  const { codex } = replay.readCodex();
  for (const runId of ['run-1', undefined]) {
    assert.deepEqual(replay.recordEnding(loss, runId), { codex, isNewDeath: false, newTitleIds: [], warning: null });
  }
});

test('旧版 v1 图鉴补齐两类集合，保留声望、死因及结局回执', () => {
  const storage = memoryStorage();
  const ending = makeEnding();
  const { isNewDeath, activeCombos, earnedTitles, newTitleIds, ...oldEnding } = ending;
  const legacy = {
    version: 1, runsCompleted: 4, victories: 1, bestTurns: 83, totalTurns: 171, reputation: 73,
    unlockedDeaths: [ending.deathId], unlockedRelics: ['RL_LEDGER'],
  };
  const raw = JSON.stringify({ ...legacy, lastEndingHash: sha256Json(oldEnding) });
  storage.setItem(CODEX, raw);
  const store = new ReignsCodexStore(storage);
  const codex = { ...legacy, unlockedCombos: [], unlockedTitles: [] };
  assert.deepEqual(store.readCodex(), { codex, warning: null });
  assert.deepEqual(store.recordEnding(ending), { codex, isNewDeath: false, newTitleIds: [], warning: null });
  assert.equal(storage.getItem(CODEX), raw);

  storage.setItem(CODEX, JSON.stringify({ ...legacy, unlockedTitles: ['T_LEDGER'] }));
  assert.deepEqual(store.readCodex().codex, { ...codex, unlockedTitles: ['T_LEDGER'] });
});

test('Phase 2 图鉴无双倍声望回执也能读取，首次领取保留原图鉴和结局回执', () => {
  const storage = memoryStorage();
  const codex = {
    version: 1, runsCompleted: 4, victories: 1, bestTurns: 83, totalTurns: 171, reputation: 73,
    unlockedDeaths: ['D_SILVER_MIN'], unlockedRelics: ['RL_LEDGER'],
    unlockedCombos: ['CB_LEDGER'], unlockedTitles: ['T_LEDGER'],
  };
  const runId = 'run-phase-2';
  const hash = sha256Json(makeEnding());
  const receipt = { lastRecordedRunId: runId, lastEndingHash: hash, recordedEndings: [{ runId, hash }] };
  const raw = JSON.stringify({ ...codex, ...receipt, legacyMetadata: true });
  storage.setItem(CODEX, raw);

  const store = new ReignsCodexStore(storage);
  assert.deepEqual(store.readCodex(), { codex, warning: null });
  assert.equal(storage.getItem(CODEX), raw);

  const earned = { ...codex, reputation: 85 };
  assert.deepEqual(store.claimBonusReputation(runId, 12), { codex: earned, claimed: true, warning: null });
  const reopened = new ReignsCodexStore(storage);
  assert.deepEqual(reopened.readCodex(), { codex: earned, warning: null });
  assert.deepEqual(reopened.recordEnding(makeEnding(), runId), {
    codex: earned, isNewDeath: false, newTitleIds: [], warning: null,
  });
});

test('结局将羁绊和称号去重入册，重复战报不冒领声望或新称号', () => {
  const storage = memoryStorage();
  const ledger = { id: 'T_LEDGER', name: '活账本' };
  const lantern = { id: 'T_LANTERN', name: '夜路有光' };
  const first = makeEnding({ activeCombos: ['CB_LEDGER', 'CB_LEDGER'], earnedTitles: [ledger, ledger] });
  const recorded = new ReignsCodexStore(storage).recordEnding(first);
  assert.deepEqual(recorded.newTitleIds, [ledger.id]);
  const reopened = new ReignsCodexStore(storage);
  const retry = reopened.recordEnding({ ...first, isNewDeath: true, newTitleIds: recorded.newTitleIds });
  assert.deepEqual(retry, { codex: recorded.codex, isNewDeath: false, newTitleIds: [], warning: null });

  const second = makeEnding({ activeCombos: ['CB_LEDGER', 'CB_LANTERN'], earnedTitles: [ledger, lantern] });
  const next = reopened.recordEnding(second, 'run-2');
  assert.deepEqual(next.newTitleIds, [lantern.id]);
  assert.deepEqual(next.codex.unlockedCombos, ['CB_LEDGER', 'CB_LANTERN']);
  assert.deepEqual(next.codex.unlockedTitles, [ledger.id, lantern.id]);
  assert.equal(next.codex.reputation, 24);
  assert.deepEqual(new ReignsCodexStore(storage).readCodex(), { codex: next.codex, warning: null });
  assert.deepEqual(reopened.recordEnding({ ...second, newTitleIds: next.newTitleIds }, 'run-2'), {
    codex: next.codex, isNewDeath: false, newTitleIds: [], warning: null,
  });
});

test('奇物解锁扣减声望并经冷读确认，不丢失结局回执', () => {
  const storage = memoryStorage();
  const store = new SwipeStore(storage, CONTENT, ['RL_LEDGER']);
  const ending = makeEnding({ activeCombos: ['CB_LEDGER'], earnedTitles: [{ id: 'T_LEDGER', name: '活账本' }] });
  assert.equal(store.writeRun(makeRun({ ended: ending })), true);
  const { codex } = store.recordEnding(ending);
  const bought = { ...codex, reputation: 5, unlockedRelics: ['RL_LEDGER', 'RL_CAMERA'] };
  assert.deepEqual(store.unlockRelic('RL_CAMERA', 7), { codex: bought, unlocked: true, warning: null });
  const reopened = new SwipeStore(storage, CONTENT);
  assert.deepEqual(reopened.readCodex(), { codex: bought, warning: null });
  assert.deepEqual(reopened.recordEnding(ending), { codex: bought, isNewDeath: false, newTitleIds: [], warning: null });
});

test('声望不足、重复、非法参数或只读时不写入奇物解锁', () => {
  const storage = memoryStorage();
  const store = new SwipeStore(storage, CONTENT, ['RL_LEDGER']);
  const { codex } = store.recordEnding(makeEnding());
  let writes = 0;
  const setItem = storage.setItem;
  storage.setItem = (key, raw) => { writes += 1; setItem(key, raw); };
  for (const [id, cost] of [['RL_CAMERA', 13], ['RL_LEDGER', 0], ['', 0], ['RL_CAMERA', -1],
    ['RL_CAMERA', 1.5], ['RL_CAMERA', Number.MAX_SAFE_INTEGER + 1]]) {
    assert.deepEqual(store.unlockRelic(id, cost), { codex, unlocked: false, warning: null });
  }
  const readOnly = new SwipeStore(storage, CONTENT, [], true);
  assert.deepEqual(readOnly.unlockRelic('RL_CAMERA', 0), {
    codex, unlocked: false, warning: '当前为只读模式，无法解锁奇物。',
  });
  assert.equal(writes, 0);
});

test('双倍声望经回读持久化，不修改现有统计或结局回执', () => {
  const storage = memoryStorage();
  const store = new SwipeStore(storage, CONTENT, ['RL_LEDGER']);
  const ending = makeEnding({ activeCombos: ['CB_LEDGER'], earnedTitles: [{ id: 'T_LEDGER', name: '活账本' }] });
  const run = makeRun({ currentCardId: null, ended: ending });
  assert.equal(store.writeRun(run), true);
  const { codex } = store.recordEnding(ending);
  const before = JSON.parse(storage.getItem(CODEX));
  assert.equal(before.lastRecordedRunId, run.runId);

  const earned = { ...codex, reputation: 24 };
  assert.deepEqual(store.claimBonusReputation(run.runId, 12), { codex: earned, claimed: true, warning: null });
  assert.deepEqual(JSON.parse(storage.getItem(CODEX)), {
    ...before, reputation: 24, claimedBonusRunIds: [run.runId],
  });
  const reopened = new SwipeStore(storage, CONTENT);
  assert.deepEqual(reopened.readCodex(), { codex: earned, warning: null });
  assert.deepEqual(reopened.recordEnding(ending), { codex: earned, isNewDeath: false, newTitleIds: [], warning: null });
});

test('同一局不能重复领取，不同局可领取，结局记账和奇物解锁不会覆盖回执', () => {
  const storage = memoryStorage();
  const store = new ReignsCodexStore(storage);
  const first = store.claimBonusReputation('run-1', 3);
  assert.equal(first.claimed, true);
  assert.equal(first.codex.reputation, 3);
  const firstRaw = storage.getItem(CODEX);
  assert.deepEqual(store.claimBonusReputation('run-1', 10), { codex: first.codex, claimed: false, warning: null });
  assert.equal(storage.getItem(CODEX), firstRaw);

  const reopened = new ReignsCodexStore(storage);
  assert.equal(reopened.recordEnding(makeEnding(), 'run-2').codex.reputation, 15);
  const bought = reopened.unlockRelic('RL_CAMERA', 2);
  assert.equal(bought.unlocked, true);
  const earned = { ...bought.codex, reputation: 17 };
  assert.deepEqual(reopened.claimBonusReputation('run-2', 4), { codex: earned, claimed: true, warning: null });
  const cold = new ReignsCodexStore(storage);
  for (const runId of ['run-1', 'run-2']) {
    assert.deepEqual(cold.claimBonusReputation(runId, 10), { codex: earned, claimed: false, warning: null });
  }
});

test('图鉴最多保留最近 64 局的双倍声望回执', () => {
  const storage = memoryStorage();
  const store = new ReignsCodexStore(storage);
  const runIds = Array.from({ length: 65 }, (_, index) => `run-${index}`);
  for (const runId of runIds) assert.equal(store.claimBonusReputation(runId, 1).claimed, true);
  assert.deepEqual(JSON.parse(storage.getItem(CODEX)).claimedBonusRunIds, runIds.slice(1));
  const reopened = new ReignsCodexStore(storage);
  const duplicate = reopened.claimBonusReputation(runIds[1], 1);
  assert.equal(duplicate.claimed, false);
  assert.equal(duplicate.warning, null);
  assert.equal(duplicate.codex.reputation, 65);
});

test('双倍声望在只读、非法参数或超过声望上限时不写入', () => {
  const storage = memoryStorage();
  const store = new SwipeStore(storage, CONTENT);
  const { codex } = store.recordEnding(makeEnding());
  let writes = 0;
  const setItem = storage.setItem;
  storage.setItem = (key, raw) => { writes += 1; setItem(key, raw); };
  for (const [runId, amount] of [
    ['', 12], [null, 12], [1, 12], ['run-1', 0], ['run-1', -1], ['run-1', 1.5],
    ['run-1', NaN], ['run-1', Infinity], ['run-1', '12'], ['run-1', Number.MAX_SAFE_INTEGER + 1],
  ]) {
    assert.deepEqual(store.claimBonusReputation(runId, amount), { codex, claimed: false, warning: null });
  }
  const overflow = store.claimBonusReputation('run-1', Number.MAX_SAFE_INTEGER);
  assert.equal(overflow.claimed, false);
  assert.deepEqual(overflow.codex, codex);
  assert.ok(overflow.warning);
  const readOnly = new SwipeStore(storage, CONTENT, [], true);
  assert.deepEqual(readOnly.claimBonusReputation('run-1', 12), {
    codex, claimed: false, warning: '当前为只读模式，无法领取双倍声望。',
  });
  assert.equal(writes, 0);
});

function failCodexWrite(storage, failure, corrupt = (codex) => ({ ...codex, reputation: 1 })) {
  const { getItem, setItem } = storage;
  let rejectReadBack = false;
  storage.setItem = (key, raw) => {
    if (key !== CODEX) return setItem(key, raw);
    if (failure === '抛错') throw new Error('quota');
    if (failure === '截断') return setItem(key, raw.slice(0, -1));
    if (failure === '回读合法 JSON 但内容不匹配') return setItem(key, JSON.stringify(corrupt(JSON.parse(raw))));
    setItem(key, raw);
    rejectReadBack = true;
  };
  storage.getItem = (key) => {
    if (key === CODEX && rejectReadBack) throw new Error('read-back failed');
    return getItem(key);
  };
  return { getItem, setItem };
}

for (const failure of ['抛错', '截断', '回读合法 JSON 但内容不匹配', '落盘后回读抛错']) {
  test(`奇物落盘${failure}时不丢失原图鉴，恢复后只扣费一次`, () => {
    const storage = memoryStorage();
    const store = new ReignsCodexStore(storage, ['RL_LEDGER']);
    const { codex } = store.recordEnding(makeEnding());
    const { getItem, setItem } = failCodexWrite(storage, failure);

    const rejected = store.unlockRelic('RL_CAMERA', 7);
    assert.equal(rejected.unlocked, false);
    assert.ok(rejected.warning);
    assert.deepEqual(rejected.codex, codex);
    storage.getItem = getItem;
    const reopened = new ReignsCodexStore(storage);
    assert.deepEqual(reopened.readCodex(), { codex, warning: null });

    storage.setItem = setItem;
    const bought = { ...codex, reputation: 5, unlockedRelics: ['RL_LEDGER', 'RL_CAMERA'] };
    assert.deepEqual(reopened.unlockRelic('RL_CAMERA', 7), { codex: bought, unlocked: true, warning: null });
    assert.deepEqual(new ReignsCodexStore(storage).readCodex(), { codex: bought, warning: null });
  });

  test(`双倍声望落盘${failure}时保留原图鉴和回执，恢复后只领取一次`, () => {
    const storage = memoryStorage();
    const store = new ReignsCodexStore(storage, ['RL_LEDGER']);
    store.recordEnding(makeEnding(), 'run-1');
    const original = store.claimBonusReputation('run-1', 12);
    assert.equal(original.claimed, true);
    const { codex } = original;
    // A correct balance alone is insufficient: it must be stored with the idempotency receipt.
    const { getItem, setItem } = failCodexWrite(storage, failure, (data) => ({ ...data, claimedBonusRunIds: [] }));

    const rejected = store.claimBonusReputation('run-2', 5);
    assert.equal(rejected.claimed, false);
    assert.ok(rejected.warning);
    assert.deepEqual(rejected.codex, codex);
    storage.getItem = getItem;
    const reopened = new ReignsCodexStore(storage);
    assert.deepEqual(reopened.readCodex(), { codex, warning: null });
    storage.setItem = setItem;
    assert.deepEqual(reopened.claimBonusReputation('run-1', 12), { codex, claimed: false, warning: null });

    const earned = { ...codex, reputation: 29 };
    assert.deepEqual(reopened.claimBonusReputation('run-2', 5), { codex: earned, claimed: true, warning: null });
    const cold = new ReignsCodexStore(storage);
    assert.deepEqual(cold.claimBonusReputation('run-2', 5), { codex: earned, claimed: false, warning: null });
  });
}

test('空图鉴的首次双倍声望落盘内容不匹配时，不会被冷读当作已领取', () => {
  const storage = memoryStorage();
  const store = new ReignsCodexStore(storage);
  const { codex } = store.readCodex();
  const { setItem } = failCodexWrite(storage, '回读合法 JSON 但内容不匹配');

  const rejected = store.claimBonusReputation('run-1', 12);
  assert.equal(rejected.claimed, false);
  assert.ok(rejected.warning);
  assert.deepEqual(rejected.codex, codex);
  const reopened = new ReignsCodexStore(storage);
  assert.deepEqual(reopened.readCodex(), { codex, warning: null });

  storage.setItem = setItem;
  assert.deepEqual(reopened.claimBonusReputation('run-1', 12), {
    codex: { ...codex, reputation: 12 }, claimed: true, warning: null,
  });
});

test('图鉴读写异常返回告警，不能以未确认的写入或空图鉴覆盖已有统计', () => {
  const storage = memoryStorage();
  const store = new ReignsCodexStore(storage);
  const first = store.recordEnding(makeEnding(), 'run-1');
  const saved = storage.getItem(CODEX);
  storage.setItem = () => { throw new Error('permission'); };
  const failure = store.recordEnding(makeEnding({ deathId: 'D_OTHER' }), 'run-2');
  assert.ok(failure.warning);
  assert.equal(failure.isNewDeath, false);
  assert.deepEqual(failure.codex, first.codex);
  assert.equal(storage.getItem(CODEX), saved);

  storage.values.set(CODEX, '{');
  assert.ok(store.readCodex().warning);
  assert.ok(store.recordEnding(makeEnding(), 'run-2').warning);
  assert.equal(storage.getItem(CODEX), '{');
  storage.getItem = () => { throw new Error('offline'); };
  assert.ok(store.readCodex().warning);
});

test('180 张历史的快照写盘并冷读，平均单次往返低于 2ms CPU', (t) => {
  const storage = memoryStorage();
  const store = new SwipeStore(storage, CONTENT);
  const cardHistory = Array.from({ length: 180 }, (_, index) => `C_MING_EVENT_${index}`);
  const run = makeRun({
    turn: 180, totalTurns: 180, act: 3, cardHistory,
    cardCounts: Object.fromEntries(cardHistory.map((id) => [id, 1])),
  });
  const roundTrip = () => {
    assert.equal(store.writeRun(run), true);
    return new SwipeStore(storage, CONTENT).readRun();
  };
  for (let index = 0; index < 32; index++) roundTrip();
  const samples = 96;
  const start = threadCpuUsage();
  for (let index = 0; index < samples; index++) assert.equal(roundTrip().status, 'ready');
  const { user, system } = threadCpuUsage(start);
  const averageMs = (user + system) / (samples * 1000);
  t.diagnostic(`180 张历史、${samples} 次写盘并冷读：均值 ${averageMs.toFixed(3)} ms CPU`);
  assert.ok(averageMs < 2, `平均单次存取为 ${averageMs.toFixed(3)} ms CPU`);
  assert.deepEqual(store.readRun().run, run);
});

test('战报挑战参数支持零种子、转义身份和无身份的链接', () => {
  const identityId = '客商&seed=99%';
  const query = Object.fromEntries(new URLSearchParams(encodeReignsChallengeQuery(0, identityId)));
  assert.deepEqual(query, { sv: '2', scene: 'reigns', seed: '0', identityId });
  assert.deepEqual(parseReignsChallengeQuery(query), { seed: 0, identityId });
  const seed = Number.MAX_SAFE_INTEGER;
  const seedOnly = Object.fromEntries(new URLSearchParams(encodeReignsChallengeQuery(seed, '')));
  assert.deepEqual(parseReignsChallengeQuery(seedOnly), { seed });
});

test('战报挑战拒绝其他协议、含混数字及无效身份字段', () => {
  const header = { sv: '2', scene: 'reigns' };
  for (const seed of [undefined, 5, '', '-1', '1.2', '1e3', ' 1', '01', '9007199254740992']) {
    assert.equal(parseReignsChallengeQuery({ ...header, seed }), null);
  }
  assert.equal(parseReignsChallengeQuery({ ...header, sv: '1', seed: '5' }), null);
  assert.equal(parseReignsChallengeQuery({ ...header, scene: 'story', seed: '5' }), null);
  assert.equal(parseReignsChallengeQuery({ ...header, seed: '5', identityId: ['ID_MERCHANT'] }), null);
  assert.throws(() => encodeReignsChallengeQuery(Infinity, 'ID_MERCHANT'), RangeError);
});

test('战报展示主称号和羁绊数量，长称号不挤占羁绊或正文', () => {
  const painted = new Map();
  const context = {
    fillRect() {},
    get fontSize() { return Number(this.font.match(/(\d+)px/)[1]); },
    measureText(text) { return { width: [...text].length * this.fontSize }; },
    fillText(text, x, y, maxWidth = Infinity) {
      const width = Math.min(this.measureText(text).width, maxWidth);
      const left = this.textAlign === 'right' ? x - width : x;
      painted.set(text, { left, right: left + width, y, bottom: y + this.fontSize });
    },
  };
  const canvas = { getContext: () => context };
  const name = '账本没丢铺子还在'.repeat(3);
  const ending = makeEnding({
    earnedTitles: [{ id: 'T_LEDGER', name }, { id: 'T_LANTERN', name: '夜路有光' }],
    activeCombos: ['CB_LEDGER', 'CB_LANTERN'],
  });
  const result = drawReignsReportCard({ createCanvas: () => canvas }, ending, ['账本']);
  assert.deepEqual([result.width, result.height], [750, 600]);
  const brand = painted.get(GAME_NAME);
  const badge = painted.get(`称号：${name}`);
  const combo = painted.get('本局战报 · 羁绊：2 项');
  const epitaph = painted.get(ending.epitaph);
  assert.ok(brand && badge && combo && epitaph);
  assert.ok(brand.right < combo.left && combo.right <= result.width);
  assert.ok(badge.left >= 0 && badge.right <= result.width);
  assert.ok(combo.bottom < badge.y && badge.bottom < epitaph.y);
  assert.equal(painted.has('称号：夜路有光'), false);
  assert.equal(painted.has(`身份：${ending.identityTitle}`), true);

  painted.clear();
  drawReignsReportCard({ createCanvas: () => canvas }, makeEnding(), []);
  assert.equal([...painted.keys()].some((text) => text.startsWith('称号：') || text.includes('羁绊：')), false);
  assert.equal(painted.has(ending.epitaph), true);
});
