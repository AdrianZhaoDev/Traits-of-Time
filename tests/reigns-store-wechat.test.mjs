import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { threadCpuUsage } from 'node:process';
import test from 'node:test';
import { createContext, runInContext } from 'node:vm';
import { encodeReignsChallengeQuery, parseReignsChallengeQuery } from '../src/reigns/share.ts';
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
    flags: ['traded'],
    megaphoneCharge: 1,
    megaphoneActiveThisCard: true,
    usedMegaphoneCount: 1,
    cardHistory: ['C_TAX', 'C_SALT'],
    cardCounts: { C_TAX: 1, C_SALT: 1 },
    pendingInjectedCards: ['C_TRADE'],
    currentCardId: 'C_MARKET',
    draftOffers: null,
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

  const b = makeRun({ turn: 3, currentCardId: 'C_TRADE' });
  const reopened = new SwipeStore(storage, CONTENT);
  assert.equal(reopened.writeRun(b), true);
  assert.equal(storage.getItem(SLOT_A), previousA);
  assert.equal(JSON.parse(storage.getItem(SLOT_B)).generation, 2);
  const loaded = reopened.readRun();
  assert.deepEqual(loaded, { status: 'ready', run: b });
  loaded.run.stats.silver = 0;
  assert.equal(reopened.readRun().run.stats.silver, b.stats.silver);

  const c = makeRun({ turn: 4, currentCardId: null, draftOffers: ['RL_CAMERA'] });
  assert.equal(reopened.writeRun(c), true);
  assert.equal(JSON.parse(storage.getItem(SLOT_A)).generation, 3);
  assert.equal(JSON.parse(storage.getItem(SLOT_B)).generation, 2);
  assert.deepEqual(new SwipeStore(storage, CONTENT).readRun(), { status: 'ready', run: c });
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
  assert.deepEqual(retry, { codex: first.codex, isNewDeath: false, warning: null });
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
    },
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
