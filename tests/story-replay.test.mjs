import assert from 'node:assert/strict';
import test from 'node:test';
import { GameController } from '../src/controller.ts';
import { CurrentLifeStore } from '../src/game/application/CurrentLifeStore.ts';
import { GameSession } from '../src/game/application/GameSession.ts';
import { GameEngine } from '../src/game/core/engine/GameEngine.ts';
import { sha256Json } from '../src/game/core/persistence/JsonDigest.ts';
import { loadContent } from '../tools/content-io.mjs';

test('离开报告后的旧视频回调不能解锁，完整观看仅解锁这局的独立回放', async t => {
  const values = new Map();
  const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  const bundle = await loadContent();
  const store = new CurrentLifeStore(storage);
  assert.equal(store.read(() => {}).status, 'empty');
  const session = new GameSession(new GameEngine(bundle, sha256Json(bundle)), {
    hash: sha256Json, persist: async save => store.write(save, 'ended-2'),
    load: async () => { const read = store.read(() => {}); return read.status === 'ready' ? read.save : null; },
  });
  await session.initialize(2);
  await session.command({ type: 'selectCard', cardId: 'CARD_MODERN_FLASHLIGHT' });
  await session.command({ type: 'choose', optionId: 'study_path' });
  await session.advanceToDecision('查案');
  await session.command({ type: 'choose', optionId: 'flashlight_robbery' });
  assert.equal((await session.advanceToDecision('追赶')).state.status, 'ENDED');

  t.mock.method(Math, 'random', () => 0.75);
  let complete;
  let videos = 0;
  const port = { launchedAt: Date.now(), canShare: false, getInvite: () => null, onInvite: () => () => {}, report() {}, dispose() {},
    onRewardAvailability(cb) { cb(true); return () => {}; },
    watchReward() { videos++; return new Promise(resolve => { complete = resolve; }); } };
  const controller = new GameController(storage, null, port);
  controller.continueLife();
  const original = () => [...values].filter(([key]) => key.includes('current-life') || key.includes('lifetime-records'));
  const before = original();
  const stale = controller.watchEndingReplay();
  assert.equal(controller.snapshot.rewardReplay, 'loading');
  controller.close();
  controller.open('ending');
  complete('completed');
  await stale;
  assert.equal(controller.snapshot.overlay, 'ending');
  assert.equal(controller.snapshot.replayUnlocked, false);
  const second = controller.watchEndingReplay();
  complete('completed');
  await second;
  assert.equal(controller.snapshot.story.mode, 'replay');
  assert.ok(!controller.snapshot.story.choices.some(option => option.id === 'flashlight_robbery'));
  controller.chooseStory('flashlight_break_safe');
  assert.match(controller.snapshot.story.result.text, /查案记录交给巡丁/);
  controller.leaveStory();
  controller.dispose();
  const restored = new GameController(storage, null, { ...port, onRewardAvailability(cb) { cb(false); return () => {}; } });
  restored.continueLife();
  await restored.watchEndingReplay();
  assert.equal(restored.snapshot.story.mode, 'replay');
  assert.equal(videos, 2);
  assert.deepEqual(original(), before);
  restored.dispose();
});
