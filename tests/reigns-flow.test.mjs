import assert from 'node:assert/strict';
import test from 'node:test';
import { SwipeEngine } from '../src/reigns/engine.ts';
import {
  bundle, commit, envelope, EXIT_SEED, GLUE, initialRun, inviteFor, LIGHTER,
  memoryStorage, newGame, REFRESH, replayEngine, seedCodex, SLOT_A, WIN_INPUTS, WIN_SEED,
} from './fixtures/reigns-route-a.mjs';

function eventsFrom(controller) {
  const events = [];
  controller.subscribe((_, event) => { if (event) events.push(event); });
  return events;
}

test('行内反馈可预览但不可抢先提交；传旧键无效，确认不写盘也不重抽', () => {
  const { controller, storage, store } = newGame();
  const events = eventsFrom(controller);
  controller.startNewRun(WIN_SEED);
  commit(controller, WIN_INPUTS[0], false);
  const first = controller.snapshot.feedback;
  assert.equal(first.presentation, 'modal');
  assert.equal(first.next, 'draft');
  assert.equal(controller.snapshot.nextPreviewCard, null);
  controller.dismissInlineFeedback(first.outcome.key);
  assert.equal(controller.snapshot.feedback, first);
  controller.ackFeedback(first.outcome.key);
  commit(controller, WIN_INPUTS[1]);
  const previousCard = controller.snapshot.activeCard;
  commit(controller, 'clearance', false);

  const { activeCard, feedback, nextPreviewCard, run, recentOutcomes } = controller.snapshot;
  assert.equal(feedback.presentation, 'inline');
  assert.equal(activeCard, null);
  assert.notEqual(nextPreviewCard.key, previousCard.key);
  assert.equal(store.readRun().run.currentCardId, nextPreviewCard.card.id);
  assert.deepEqual(recentOutcomes.at(-1), {
    turn: 2, speakerName: previousCard.card.speakerName, choiceLabel: previousCard.megaphone.clearance.choice.label,
    resultText: feedback.outcome.resultText, delta: feedback.outcome.delta,
  });

  const writes = storage.writes.length;
  controller.swipeCard(nextPreviewCard.key, 'left');
  controller.openMegaphone(nextPreviewCard.key);
  controller.useMegaphoneChoice(nextPreviewCard.key, 'dance');
  controller.dismissInlineFeedback(first.outcome.key);
  assert.equal(controller.snapshot.feedback, feedback);
  assert.equal(controller.snapshot.run, run);
  assert.equal(storage.writes.length, writes);

  events.length = 0;
  controller.dismissInlineFeedback(feedback.outcome.key);
  assert.equal(controller.snapshot.feedback, null);
  assert.equal(controller.snapshot.nextPreviewCard, null);
  assert.equal(controller.snapshot.activeCard, nextPreviewCard);
  assert.deepEqual(events.map(event => [event.kind, event.cardId]), [['card_drawn', nextPreviewCard.card.id]]);
  assert.equal(storage.writes.length, writes);
});

test('Boss 接普通牌仍须确认；日志只保留最近五次结算，冷读保留且重开清空', () => {
  const { controller, storage } = newGame();
  controller.startNewRun(WIN_SEED);
  for (const input of WIN_INPUTS.slice(0, 4)) commit(controller, input);
  const boss = controller.snapshot.activeCard;
  assert.equal(boss.card.isBoss, true);
  commit(controller, WIN_INPUTS[4], false);
  const bossFeedback = controller.snapshot.feedback;
  assert.equal(bossFeedback.next, 'card');
  assert.equal(bossFeedback.wasBoss, true);
  assert.equal(bossFeedback.presentation, 'modal');
  assert.equal(controller.snapshot.nextPreviewCard, null);
  controller.dismissInlineFeedback();
  assert.equal(controller.snapshot.feedback, bossFeedback);
  controller.ackFeedback(boss.key);
  for (const input of WIN_INPUTS.slice(5, 9)) commit(controller, input);

  const { recentOutcomes } = controller.snapshot;
  assert.deepEqual(recentOutcomes.map(({ turn }) => turn), [3, 4, 5, 6, 7]);
  assert.equal(recentOutcomes[1].choiceLabel, boss.left.label);
  controller.dispose();
  const { controller: cold } = newGame({ storage });
  cold.continueRun();
  assert.deepEqual(cold.snapshot.recentOutcomes, recentOutcomes);
  cold.startNewRun(WIN_SEED);
  cold.confirmRestart();
  assert.deepEqual(cold.snapshot.recentOutcomes, []);
});

test('旧 v2 存档没有回合日志也能继续，从下一次提交开始记录', () => {
  const storage = memoryStorage();
  const oldRun = replayEngine(initialRun(WIN_SEED), WIN_INPUTS.slice(0, 4));
  delete oldRun.recentOutcomes;
  storage.bytes.set(SLOT_A, envelope(oldRun));
  const { controller } = newGame({ storage });
  controller.continueRun();
  assert.deepEqual(controller.snapshot.recentOutcomes, []);
  commit(controller, WIN_INPUTS[4]);
  assert.deepEqual(controller.snapshot.recentOutcomes.map(({ turn }) => turn), [4]);
});

test('危险属性含 15 和 85，不把相邻的 16 和 84 算进来', () => {
  const initialStats = { physique: 15, silver: 16, network: 84, authority: 85 };
  const content = { ...bundle, identities: bundle.identities.map(identity => ({ ...identity, initialStats })) };
  const { controller } = newGame({ content });
  controller.startNewRun(WIN_SEED);
  assert.deepEqual(controller.snapshot.dangerStats, ['physique', 'authority']);
  controller.goHome();
  assert.deepEqual(controller.snapshot.dangerStats, []);
  controller.continueRun();
  assert.deepEqual(controller.snapshot.dangerStats, ['physique', 'authority']);
});

test('喊话羁绊上报实际参与的奇物并暂停；后续金牌仅加标记、不强制弹窗', () => {
  const { controller } = newGame();
  const events = eventsFrom(controller);
  const calculator = 'CARD_MODERN_CALCULATOR';
  controller.startNewRun(EXIT_SEED);
  commit(controller, 'left');
  commit(controller, calculator);
  const card = controller.snapshot.activeCard;
  events.length = 0;
  commit(controller, 'dance', false);
  const { feedback } = controller.snapshot;
  const combo = bundle.combos.find(({ id }) => id === 'COMBO_STREET_STAR');
  assert.equal(feedback.next, 'card');
  assert.equal(feedback.presentation, 'modal');
  assert.equal(feedback.wasBoss, false);
  assert.equal(controller.snapshot.nextPreviewCard, null);
  assert.deepEqual(feedback.combosActivatedDetails, [{ id: combo.id, name: combo.name, summary: combo.summary, relicIds: [calculator] }]);
  assert.deepEqual(events.find(event => event.kind === 'megaphone'), { kind: 'megaphone', mode: 'dance', line: card.megaphone.dance.line });
  assert.deepEqual(events.find(event => event.kind === 'combo_activated'), {
    kind: 'combo_activated', comboId: combo.id, comboName: combo.name, titleId: combo.titleId, name: combo.name, relicIds: [calculator],
  });
  controller.ackFeedback(card.key);
  assert.equal(controller.snapshot.activeCard.isGolden, true);
  commit(controller, 'right', false);
  assert.equal(controller.snapshot.feedback.wasGolden, true);
  assert.equal(controller.snapshot.feedback.presentation, 'inline');
});

test('锁属性只在写盘后派发技能信号；劫持报告实际分支和标签', () => {
  const hijacked = 'N_GLUE_CICADA';
  const content = { ...bundle, cards: bundle.cards.map(card => card.isBoss || card.id === bundle.manifest.opening_card_id
    ? card : { ...card, weight: Number(card.id === hijacked) }) };
  const { controller, storage } = newGame({ content });
  const events = eventsFrom(controller);
  controller.startNewRun(8);
  commit(controller, 'left');
  commit(controller, GLUE);
  const card = controller.snapshot.activeCard;
  const action = { kind: 'lock_stat', relicId: GLUE, stat: 'physique' };
  assert.equal(card.card.id, hijacked);
  storage.writeFault = () => true;
  controller.useRelic(card.key, action);
  assert.equal(events.some(event => event.kind === 'relic_skill'), false);
  storage.writeFault = null;
  controller.retryStorage();
  controller.useRelic(card.key, action);
  assert.deepEqual(events.filter(event => event.kind === 'relic_skill'), [{ kind: 'relic_skill', action }]);
  assert.equal(controller.snapshot.run.statLock.stat, 'physique');
  commit(controller, 'left', false);
  assert.equal(controller.snapshot.feedback.hijackRelicId, GLUE);
  assert.deepEqual(events.filter(event => event.kind === 'hijack_triggered'), [{ kind: 'hijack_triggered', relicId: GLUE }]);
  assert.equal(controller.snapshot.recentOutcomes.at(-1).choiceLabel, card.left.label);
  assert.equal(controller.snapshot.recentOutcomes.at(-1).delta.physique ?? 0, 0);
});

test('重抽奇物给出技能信号和新牌键，不增加回合历史', () => {
  const { controller } = newGame();
  const events = eventsFrom(controller);
  controller.startNewRun(WIN_SEED);
  commit(controller, 'left');
  commit(controller, LIGHTER);
  const { activeCard, recentOutcomes } = controller.snapshot;
  const action = { kind: 'redraw_normal', relicId: LIGHTER };
  controller.useRelic(activeCard.key, action);
  assert.notEqual(controller.snapshot.activeCard.key, activeCard.key);
  assert.deepEqual(controller.snapshot.recentOutcomes, recentOutcomes);
  assert.deepEqual(events.filter(event => event.kind === 'relic_skill'), [{ kind: 'relic_skill', action }]);
});

test('已解锁的京师门房、江南代班掌柜可指定；确认后持久化，不覆盖同身份挑战', () => {
  const clerk = 'ID_CAPITAL_CLERK';
  const mc = 'ID_JIANGNAN_MC';
  const storage = memoryStorage();
  seedCodex(storage, { reputation: 800 });
  const { controller } = newGame({ storage });
  controller.startNewRun(WIN_SEED, clerk);
  controller.setPreferredIdentityId('ID_UNKNOWN');
  assert.equal(controller.snapshot.run, null);
  assert.equal(controller.preferredIdentityId, null);
  assert.equal(storage.writes.length, 0);

  controller.openOverlay('codex');
  for (const id of [REFRESH, 'TAL_A_GATE_CLERK', 'TAL_A_MARKET_MC']) controller.buyTalent(id);
  controller.closeOverlay();
  controller.startNewRun(WIN_SEED, clerk);
  assert.equal(controller.snapshot.run.identityId, clerk);
  controller.startNewRun(WIN_SEED, mc);
  controller.closeOverlay();
  assert.equal(controller.snapshot.run.identityId, clerk);
  assert.equal(controller.preferredIdentityId, clerk);
  controller.dispose();

  const { controller: cold, store } = newGame({ storage });
  assert.equal(cold.preferredIdentityId, clerk);
  cold.startNewRun(WIN_SEED);
  cold.confirmRestart();
  assert.equal(cold.snapshot.run.identityId, clerk);
  cold.setPreferredIdentityId(mc);
  assert.equal(store.readCodex().codex.preferredIdentityId, mc);
  assert.equal(cold.snapshot.run.identityId, clerk);
  cold.startNewRun(WIN_SEED);
  cold.confirmRestart();
  assert.equal(cold.snapshot.run.identityId, mc);
  const invite = inviteFor(WIN_SEED);
  cold.startChallengeRun(invite);
  cold.confirmRestart();
  assert.equal(cold.snapshot.run.identityId, invite.identityId);
  assert.equal(cold.preferredIdentityId, mc);

  cold.startNewRun(WIN_SEED, null);
  cold.confirmRestart();
  const { unlockedTalentIds } = cold.snapshot.codex;
  assert.equal(cold.snapshot.run.identityId, SwipeEngine.rollIdentity(WIN_SEED, bundle, unlockedTalentIds).id);
  assert.equal(newGame({ storage }).controller.preferredIdentityId, null);
});
