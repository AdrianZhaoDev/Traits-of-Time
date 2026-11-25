import assert from 'node:assert/strict';
import test from 'node:test';
import { GameSession } from '../src/game/application/GameSession.ts';
import { createFlashlightCase, createLifeFork } from '../src/game/application/StoryFork.ts';
import { GameEngine } from '../src/game/core/engine/GameEngine.ts';
import { sha256Json } from '../src/game/core/persistence/JsonDigest.ts';
import { loadContent } from '../tools/content-io.mjs';

const safe = 'flashlight_break_safe';
const robbery = 'flashlight_robbery';

test('同案可复算两条真实结果', async () => {
  const bundle = await loadContent();
  const fingerprint = sha256Json(bundle);
  const fork = createFlashlightCase(bundle, fingerprint);
  const safeResult = fork.resolve(safe);
  const robberyResult = fork.resolve(robbery);
  assert.match(safeResult.text, /把查案记录交给巡丁/);
  assert.match(robberyResult.text, /没能逃出去，最终丧命/);
  assert.equal(robberyResult.conclusion, bundle.events.find(event => event.id === 'E_MOD_FLASHLIGHT_BREAKTHROUGH')
    .stages.find(stage => stage.id === 'flashlight_break_robbery_escape').failure.text);
  assert.deepEqual(fork.resolve(safe), safeResult);
  assert.deepEqual(createFlashlightCase(bundle, fingerprint).resolve(robbery), robberyResult);
});

test('人生分歧只回放最后一处未选路线，保留原存档', async () => {
  const bundle = await loadContent();
  const fingerprint = sha256Json(bundle);
  const session = new GameSession(new GameEngine(bundle, fingerprint), {
    hash: sha256Json, persist: async () => {}, load: async () => null,
  });
  await session.initialize(2);
  await session.command({ type: 'selectCard', cardId: 'CARD_MODERN_FLASHLIGHT' });
  await session.command({ type: 'choose', optionId: 'study_path' });
  const decision = await session.advanceToDecision('查案');
  assert.equal(decision.pending?.event_id, 'E_MOD_FLASHLIGHT_BREAKTHROUGH');
  assert.equal(createLifeFork(bundle, fingerprint, session.exportSave()), null);
  await session.command({ type: 'choose', optionId: robbery });
  const ending = await session.advanceToDecision('追赶');
  assert.equal(ending.state.status, 'ENDED');
  const save = session.exportSave();
  const before = sha256Json(save);
  const fork = createLifeFork(bundle, fingerprint, save);
  assert.ok(fork);
  assert.deepEqual(fork.choices.map(option => option.id), decision.pending.options
    .filter(option => option.available && option.id !== robbery).map(option => option.id));
  assert.deepEqual(fork.resolve(safe), createFlashlightCase(bundle, fingerprint).resolve(safe));
  assert.equal(sha256Json(save), before);
  assert.equal(sha256Json(session.exportSave()), before);
});
