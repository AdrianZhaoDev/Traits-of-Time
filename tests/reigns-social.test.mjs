import assert from 'node:assert/strict';
import test from 'node:test';
import { createReignsSocialPlatform, encodeReignsChallengeQuery, parseReignsChallengeQuery } from '../src/reigns/social.ts';
import {
  AD_UNIT_ID, canvasHost, CODEX, commit, EXIT_INPUTS, EXIT_SEED, installGlobals, inviteFor,
  memoryStorage, newGame, SLOT_A, SLOT_B, wechatHost,
} from './fixtures/reigns-route-a.mjs';

const invite = inviteFor(42);
const base = 'https://example.test/game/';
const queryFor = value => Object.fromEntries(new URLSearchParams(encodeReignsChallengeQuery(value)));
const challengeUrl = `${base}?${encodeReignsChallengeQuery(invite)}`;

function wechat(t, { wx = wechatHost(), createCanvas = canvasHost, adUnitId = AD_UNIT_ID, launchedAt = 111, rewardTimeoutMs } = {}) {
  installGlobals(t, { wx });
  const social = createReignsSocialPlatform({ kind: 'wechat', createCanvas }, launchedAt, { adUnitId, rewardTimeoutMs });
  t.after(() => social.dispose());
  return { social, wx };
}

function web(t, { href = base, navigator = {}, createCanvas = canvasHost } = {}) {
  const host = Object.assign(new EventTarget(), { location: { href }, navigator });
  const canvas = { ownerDocument: { defaultView: host } };
  const social = createReignsSocialPlatform({ kind: 'web', canvas, createCanvas });
  t.after(() => social.dispose());
  return { social, host };
}

function game(t, social, storage) {
  const session = newGame({ social, storage });
  t.after(() => session.controller.dispose());
  return session;
}

function ending(controller, seed = EXIT_SEED) {
  controller.startNewRun(seed);
  if (controller.snapshot.overlay === 'restart') controller.confirmRestart();
  for (const input of EXIT_INPUTS) commit(controller, input);
  if (controller.snapshot.overlay === 'revivePrompt') controller.declineRevive(controller.snapshot.rewardOffers[0].request.key);
  assert.equal(controller.snapshot.overlay, 'ending');
}

function payload() {
  const { controller } = newGame();
  ending(controller);
  const { endingReport: board } = controller.snapshot;
  return { key: 'web-ending', invite, board };
}

async function makeReady(social, ad) {
  ad.loaded();
  await Promise.resolve();
  assert.equal(social.rewardReady, true);
}

test('v3 同身份挑战严格往返，种子端点可用且不宽松转换', () => {
  for (const seed of [0, 42, 0xffffffff]) {
    const value = inviteFor(seed);
    assert.equal(encodeReignsChallengeQuery(value), `sv=3&scene=reigns&cv=${value.contentVersion}&seed=${seed}&identityId=${value.identityId}`);
    assert.deepEqual(parseReignsChallengeQuery(queryFor(value)), value);
  }
  for (const seed of ['', '01', '-0', '-1', '1e2', '+1', '1.0', ' 1', '0x2a', '4294967296', '%34%32', 42, null]) {
    assert.equal(parseReignsChallengeQuery({ ...queryFor(invite), seed }), null, String(seed));
  }
  for (const change of [{ sv: '2' }, { sv: 3 }, { scene: 'other' }, { cv: '' }, { cv: '.x' }, { cv: 'a%2Fb' }, { cv: 'x'.repeat(65) },
    { identityId: 'id_x' }, { identityId: 'ID/X' }, { identityId: 'I'.repeat(65) }]) {
    assert.equal(parseReignsChallengeQuery({ ...queryFor(invite), ...change }), null, JSON.stringify(change));
  }
  for (const change of [{ version: 2 }, { seed: 2 ** 32 }, { seed: -1 }, { seed: 1.5 }, { seed: NaN }, { seed: '42' }, { identityId: 'id_x' }, { contentVersion: '!' }]) {
    assert.throws(() => encodeReignsChallengeQuery({ ...invite, ...change }), RangeError);
  }
});

test('微信冷启动、普通回前台与点击聊天卡重入分别处理；旧 v2 和坏 seed 不取代邀请', t => {
  const wx = wechatHost();
  wx.getLaunchOptionsSync = () => ({ scene: 1007, query: queryFor(invite) });
  const { social } = wechat(t, { wx });
  const { controller, store } = game(t, social);
  assert.equal(social.launchedAt, 111);
  assert.deepEqual(controller.snapshot.pendingChallenge, invite);
  controller.startChallengeRun(controller.snapshot.pendingChallenge);
  const run = store.readRun().run;
  assert.equal(run.seed, invite.seed);
  assert.equal(run.identityId, invite.identityId);
  assert.equal(controller.snapshot.pendingChallenge, null);
  wx.show({ scene: 1001, query: queryFor(invite) });
  assert.equal(controller.snapshot.pendingChallenge, null);
  wx.show({ scene: 1007, query: queryFor(invite) });
  assert.deepEqual(controller.snapshot.pendingChallenge, invite);
  for (const bad of [{ sv: '2' }, { seed: '000' }, { seed: '4294967296' }]) wx.show({ scene: 1007, query: { ...queryFor(invite), ...bad } });
  assert.deepEqual(controller.snapshot.pendingChallenge, invite);
  controller.dismissChallenge();
  assert.equal(social.getPendingChallenge(), null);
  assert.deepEqual(store.readRun().run, run);
});

test('有效语法的过期版本和未知身份由控制器拒绝：冷、暖启动都不改当前档', t => {
  const { storage, controller: original } = newGame();
  original.startNewRun(4);
  const raw = [...storage.bytes];
  const wx = wechatHost();
  const expired = { ...invite, contentVersion: '0.3.0-phase3' };
  const removed = { ...invite, identityId: 'ID_REMOVED' };
  wx.getLaunchOptionsSync = () => ({ scene: 1007, query: queryFor(expired) });
  const { social } = wechat(t, { wx });
  const { controller } = game(t, social, storage);
  assert.equal(controller.snapshot.pendingChallenge, null);
  assert.match(controller.snapshot.notice, /挑战已过期或身份不可用/);
  wx.show({ scene: 1008, query: queryFor(removed) });
  assert.equal(social.getPendingChallenge(), null);
  controller.startChallengeRun(removed);
  assert.equal(controller.snapshot.overlay, null);
  assert.deepEqual([...storage.bytes], raw);
});

test('Web 冷启动与 popstate 读取连结，拒绝重复的任一协议键', t => {
  const { social, host } = web(t, { href: `${challengeUrl}&seed=0` });
  assert.equal(social.getPendingChallenge(), null);
  const seen = [];
  social.onChallenge(value => seen.push(value));
  for (const [key, value] of Object.entries(queryFor(invite))) {
    host.location.href = `${challengeUrl}&${key}=${value}`;
    host.dispatchEvent(new Event('popstate'));
  }
  assert.deepEqual(seen, []);
  host.location.href = challengeUrl;
  host.dispatchEvent(new Event('popstate'));
  assert.deepEqual(seen, [invite]);
  social.clearPendingChallenge(invite);
  host.dispatchEvent(new Event('popstate'));
  assert.deepEqual(seen, [invite, invite]);
  social.dispose();
  host.location.href = `${base}?${encodeReignsChallengeQuery(inviteFor(3))}`;
  host.dispatchEvent(new Event('popstate'));
  assert.deepEqual(seen, [invite, invite]);
});

test('转发海报失败时不复用旧图，仍发本期文字；导出恢复后可重试', async t => {
  let exports = 0;
  const { social, wx } = wechat(t, { adUnitId: '', createCanvas() {
    return Object.assign(canvasHost(), { toTempFilePathSync(options) {
      assert.deepEqual(options, { fileType: 'png' });
      if (++exports >= 2 && exports <= 4) throw new Error('temp file failed');
      return `wxfile://tmp/report-${exports}.png`;
    } });
  } });
  const { controller } = game(t, social);
  const menu = wx.menu;
  const home = menu();
  assert.deepEqual(home, { title: '穿越了这次我带大喇叭逆袭' });
  controller.startNewRun(EXIT_SEED);
  const currentInvite = inviteFor(EXIT_SEED, controller.snapshot.run.identityId);
  assert.deepEqual(menu(), { title: '同身份开新局｜敢撑过第30幕吗？', query: encodeReignsChallengeQuery(currentInvite) });
  for (const input of EXIT_INPUTS.slice(0, -1)) commit(controller, input);
  commit(controller, EXIT_INPUTS.at(-1), false);
  assert.equal(controller.snapshot.feedback.next, 'ending');
  assert.equal(controller.snapshot.feedback.presentation, 'modal');
  assert.match(menu().title, /同身份开新局/);
  assert.equal(exports, 0);
  controller.ackFeedback(controller.snapshot.feedback.outcome.key);
  const first = menu();
  assert.match(first.title, /大明奇葩号外.*第6幕/);
  assert.equal(first.imageUrl, 'wxfile://tmp/report-1.png');
  assert.equal(first.query, encodeReignsChallengeQuery(currentInvite));
  await controller.shareEndingReport();
  assert.deepEqual(wx.shares, [first]);
  assert.match(controller.snapshot.notice, /已调起/);
  assert.equal(exports, 1);
  controller.goHome();
  assert.deepEqual(menu(), home);

  // 第二期用不同种子和身份。致退场牌走真实存档；换局清掉上期 PNG 缓存。
  controller.startNewRun(4);
  controller.confirmRestart();
  commit(controller, 'right');
  while (controller.snapshot.overlay === 'relicDraft' || controller.snapshot.activeCard) {
    commit(controller, controller.snapshot.draft?.state.offers[0] ?? 'left');
  }
  assert.equal(controller.snapshot.overlay, 'ending');
  const second = menu();
  assert.match(second.title, /大明奇葩号外/);
  assert.notEqual(second.query, first.query);
  assert.deepEqual(parseReignsChallengeQuery(Object.fromEntries(new URLSearchParams(second.query))), inviteFor(4, controller.snapshot.run.identityId));
  assert.equal(second.imageUrl, undefined);
  await controller.shareEndingReport();
  assert.deepEqual(wx.shares, [first, second]);
  assert.match(controller.snapshot.notice, /已调起/);
  await controller.shareEndingReport();
  const recovered = { ...second, imageUrl: 'wxfile://tmp/report-5.png' };
  assert.deepEqual(wx.shares, [first, second, recovered]);
  assert.deepEqual(menu(), recovered);
  assert.equal(exports, 5);
  assert.deepEqual(wx.menus, [{ menus: ['shareAppMessage'] }]);
  assert.equal(wx.menu, menu);
});

test('Web 支持文件时分享信封与 PNG，不支持文件时保留文字链接', async t => {
  const shares = [];
  let filesSupported = true;
  let exports = 0;
  const { social } = web(t, { href: `${base}?utm_source=local#old`, navigator: {
    canShare: data => filesSupported && data.files[0].type === 'image/png', share: async data => { shares.push(data); },
  }, createCanvas() {
    return Object.assign(canvasHost(), { toDataURL(type) {
      assert.equal(type, 'image/png');
      if (++exports === 1) throw new Error('encoder unavailable');
      return 'data:image/png;base64,iVBORw0KGgo=';
    } });
  } });
  const report = payload();
  assert.equal(await social.shareReport(report), 'opened');
  assert.equal(shares.shift().files, undefined);
  assert.equal(await social.shareReport(report), 'opened');
  assert.equal(shares[0].url, challengeUrl);
  assert.ok(shares[0].text.endsWith(challengeUrl));
  assert.deepEqual(new Uint8Array(await shares[0].files[0].arrayBuffer()), Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10));
  filesSupported = false;
  assert.equal(await social.shareReport(report), 'opened');
  assert.equal(shares[1].url, challengeUrl);
  assert.equal(shares[1].text, report.board.epitaph);
  assert.equal('files' in shares[1], false);
});

test('Web 并发与主动取消都不复制；非取消失败才复制完整邀请', async t => {
  const copied = [];
  let rejectShare;
  const navigator = { share: () => new Promise((_, reject) => { rejectShare = reject; }), clipboard: { async writeText(link) { copied.push(link); } } };
  const { social } = web(t, { navigator });
  const report = payload();
  const cancelled = social.shareReport(report);
  assert.equal(await social.shareReport(report), 'unavailable');
  rejectShare(new DOMException('close', 'AbortError'));
  assert.equal(await cancelled, 'cancelled');
  assert.deepEqual(copied, []);
  const failed = social.shareReport(report);
  rejectShare(new Error('OS rejected the data'));
  assert.equal(await failed, 'copied');
  assert.deepEqual(copied, [challengeUrl]);
  delete navigator.share;
  assert.equal(await social.shareReport(report), 'copied');
  navigator.clipboard.writeText = async () => { throw new Error('permission denied'); };
  assert.equal(await social.shareReport(report), 'unavailable');
  navigator.share = () => new Promise((_, reject) => { rejectShare = reject; });
  const disposed = social.shareReport(report);
  social.dispose();
  rejectShare(new Error('late failure'));
  assert.equal(await disposed, 'unavailable');
  assert.deepEqual(copied, [challengeUrl, challengeUrl]);
});

const targets = [
  { placement: 'revive', overlay: 'revivePrompt', reach(controller) {
    controller.startNewRun(EXIT_SEED);
    for (const input of EXIT_INPUTS) commit(controller, input);
  }, check(before, after) {
    assert.equal(after.run.revivedOnce, true);
    assert.equal(after.run.pendingRevive, null);
    assert.equal(after.run.turn, before.run.turn + 1);
    assert.equal(after.run.stats.silver, 75);
    assert.equal(after.run.megaphoneCharge, before.run.megaphoneCharge + 1);
    return 1;
  } },
  { placement: 'draft_offer', option: 'reroll', overlay: 'relicDraft', reach: firstDraft, check(before, after) {
    assert.equal(after.run.turn, 2);
    assert.equal(after.run.draft.rewardUsed, true);
    assert.equal(after.run.draft.rerolled, true);
    assert.ok(after.run.draft.offers.every(id => !before.run.draft.offers.includes(id)));
    assert.deepEqual(after.run.relics, []);
    assert.deepEqual(after.run.prng, before.run.prng);
    assert.deepEqual(after.run.riskPrng, before.run.riskPrng);
    return 1;
  } },
  { placement: 'draft_offer', option: 'take_all', overlay: 'relicDraft', reach: firstDraft, check(before, after) {
    assert.deepEqual(after.run.relics, before.run.draft.offers);
    assert.equal(after.run.turn, 2);
    assert.equal(after.run.draft, null);
    assert.ok(after.activeCard);
    return 3;
  } },
  { placement: 'megaphone_recharge', overlay: 'megaphone', reach(controller) {
    controller.startNewRun(4);
    commit(controller, 'clearance');
    commit(controller, controller.snapshot.draft.state.offers[0]);
    commit(controller, 'right');
    assert.equal(controller.snapshot.run.megaphoneCharge, 0);
    controller.openMegaphone(controller.snapshot.activeCard.key);
  }, check(before, after) {
    const expected = { ...before.run, megaphoneCharge: 1, emergencyRechargeUsed: true };
    assert.deepEqual(after.run, expected);
    assert.equal(after.overlay, 'megaphone');
    return 1;
  } },
  { placement: 'double_reputation', overlay: 'ending', reach: ending, check(before, after) {
    const amount = before.run.ended.reputationEarned;
    assert.deepEqual(after.run, before.run);
    assert.equal(after.codex.reputation, before.codex.reputation + amount);
    return amount;
  } },
];

function firstDraft(controller) {
  controller.startNewRun(4);
  commit(controller, 'left');
}

async function readyTarget(t, target) {
  const { social, wx } = wechat(t);
  const session = game(t, social);
  await makeReady(social, wx.ads[0]);
  target.reach(session.controller);
  const before = session.controller.snapshot;
  assert.equal(before.overlay, target.overlay);
  const offer = before.rewardOffers.find(({ request }) => request.placement === target.placement && request.option === target.option);
  assert.equal(offer?.status, 'ready');
  return { social, wx, ...session, before, request: offer.request, ad: wx.ads[0] };
}

function reportEvents(wx, name) {
  return wx.events.filter(({ event }) => event === `reigns_reward_${name}`).map(({ fields }) => fields);
}

for (const target of targets) {
  const label = [target.placement, target.option].filter(Boolean).join('/');
  for (const [signal, expected] of [['closed-early', 'cancelled'], ['empty', 'cancelled'], ['show-failed', 'unavailable'], ['no-inventory', 'no_inventory']]) {
    test(`${label}：${signal} 不发放、不写入，正常路径仍可用`, async t => {
      const { wx, controller, storage, store, before, request, ad } = await readyTarget(t, target);
      const writes = storage.writes.length;
      const saved = store.readRun().run;
      if (signal === 'show-failed') ad.showError = new Error('render failed');
      if (signal === 'no-inventory') ad.error();
      const playing = controller.watchReward(request);
      if (signal === 'closed-early') ad.close({ isEnded: false });
      if (signal === 'empty') ad.close();
      await playing;
      assert.equal(controller.snapshot.busy, false);
      assert.equal(controller.snapshot.overlay, target.overlay);
      assert.equal(controller.snapshot.run, before.run);
      assert.deepEqual(controller.snapshot.codex, before.codex);
      assert.deepEqual(store.readRun().run, saved);
      assert.equal(storage.writes.length, writes);
      assert.equal(ad.showCount, Number(signal !== 'no-inventory'));
      assert.deepEqual(reportEvents(wx, 'granted'), []);
      assert.deepEqual(reportEvents(wx, 'result').map(fields => fields.status), signal === 'no-inventory' ? [] : [expected]);
      const offer = controller.snapshot.rewardOffers.find(entry => entry.request.placement === request.placement && entry.request.option === request.option);
      assert.equal(offer.status, 'no_inventory');
      assert.match(offer.reason, /不影响正常游玩/);
    });
  }

  test(`${label}：拒绝过时键，回前台不重开，并发/重复回调仅发放一次`, async t => {
    const { wx, social, controller, storage, store, before, request, ad } = await readyTarget(t, target);
    const writes = storage.writes.length;
    const grant = { placement: target.placement, ...(target.option && { option: target.option }) };
    await controller.watchReward({ ...request, key: 'previous-instance' });
    if (target.placement === 'draft_offer') await controller.watchReward({ ...request, option: 'invalid' });
    assert.equal(ad.showCount, 0);
    assert.deepEqual(reportEvents(wx, 'start'), []);
    controller.reportSurfaceShown({ kind: 'reward_offer', request });
    controller.reportSurfaceShown({ kind: 'reward_offer', request });
    assert.deepEqual(reportEvents(wx, 'offer'), [{ ...grant, status: 'ready' }]);
    const late = ad.close;
    const lateError = ad.error;
    const playing = controller.watchReward(request);
    assert.equal(controller.snapshot.busy, true);
    await controller.watchReward(request);
    wx.show({ scene: 1001, query: queryFor(invite) });
    wx.show({ scene: 1001, query: queryFor(invite) });
    controller.startChallengeRun(invite);
    controller.closeOverlay();
    assert.deepEqual(controller.snapshot.pendingChallenge, invite);
    assert.equal(controller.snapshot.overlay, target.overlay);
    assert.equal(controller.snapshot.run, before.run);
    assert.equal(storage.writes.length, writes);
    late({ isEnded: true });
    await playing;
    assert.equal(controller.snapshot.busy, false);
    const amount = target.check(before, controller.snapshot);
    const after = controller.snapshot;
    const saved = store.readRun().run;
    const afterWrites = storage.writes.length;
    assert.equal(ad.destroyed, true);
    assert.equal(wx.ads.length, 2);
    await makeReady(social, wx.ads[1]);
    late({ isEnded: true });
    lateError(new Error('old slot'));
    await controller.watchReward(request);
    assert.equal(wx.ads[1].showCount, 0);
    assert.deepEqual(store.readRun().run, saved);
    assert.equal(controller.snapshot.run, after.run);
    assert.equal(controller.snapshot.codex.reputation, after.codex.reputation);
    assert.equal(storage.writes.length, afterWrites);
    assert.deepEqual(reportEvents(wx, 'start'), [{ ...grant, status: 'ready' }]);
    assert.deepEqual(reportEvents(wx, 'result'), [{ ...grant, amount, status: 'completed' }]);
    assert.deepEqual(reportEvents(wx, 'granted'), [{ ...grant, amount, status: 'granted' }]);
    if (target.placement === 'double_reputation') assert.ok(storage.writes.slice(writes).every(({ key }) => key !== SLOT_A && key !== SLOT_B));
    else assert.equal(afterWrites, writes + 1);
  });

  for (const failure of ['write-failed', 'read-after-write-failed']) test(`${label}：${failure} 后重读同一笔，不要求再看`, async t => {
    const { wx, controller, storage, store, before, request, ad } = await readyTarget(t, target);
    const targetKey = key => target.placement === 'double_reputation' ? key === CODEX : key === SLOT_A || key === SLOT_B;
    storage.writeFault = key => {
      if (!targetKey(key)) return false;
      if (failure === 'write-failed') return true;
      storage.readFault = value => value === key;
      return false;
    };
    const playing = controller.watchReward(request);
    ad.close({ isEnded: true });
    await playing;
    assert.equal(controller.snapshot.overlay, 'saveFailure');
    assert.equal(controller.snapshot.run, before.run);
    assert.deepEqual(controller.snapshot.codex, before.codex);
    assert.deepEqual(reportEvents(wx, 'result').map(({ status }) => status), ['save_failed']);
    assert.deepEqual(reportEvents(wx, 'granted'), []);
    assert.match(controller.snapshot.notice, /不用重看/);
    await controller.watchReward(request);
    assert.equal(wx.ads[1].showCount, 0);
    const writes = storage.writes.length;
    storage.readFault = storage.writeFault = null;
    controller.retryStorage();
    assert.notEqual(controller.snapshot.overlay, 'saveFailure');
    target.check(before, controller.snapshot);
    assert.equal(reportEvents(wx, 'granted').length, 1);
    if (failure === 'read-after-write-failed') assert.equal(storage.writes.length, writes);
    const after = storage.writes.length;
    const cold = store.readCodex(before.run.runId);
    controller.retryStorage();
    assert.equal(storage.writes.length, after);
    assert.deepEqual(store.readCodex(before.run.runId), cold);
    assert.equal(reportEvents(wx, 'granted').length, 1);
  });

  test(`${label}：销毁控制器后到达的结束回调不能写盘`, async t => {
    const { wx, controller, storage, request, ad } = await readyTarget(t, target);
    const bytes = [...storage.bytes];
    const writes = storage.writes.length;
    const playing = controller.watchReward(request);
    controller.dispose();
    ad.close({ isEnded: true });
    await playing;
    assert.deepEqual([...storage.bytes], bytes);
    assert.equal(storage.writes.length, writes);
    assert.deepEqual(reportEvents(wx, 'granted'), []);
  });
}

for (const target of targets.filter(({ placement, option }) => placement === 'double_reputation' || option === 'reroll')) {
  test(`${target.placement}：完播存档失败回首页，重读仅补发一次且无需重看`, async t => {
    const { social, wx, controller, storage, store, before, request, ad } = await readyTarget(t, target);
    storage.writeFault = () => true;
    const playing = controller.watchReward(request);
    controller.goHome();
    assert.equal(controller.snapshot.screen, 'game');
    ad.close({ isEnded: true });
    await playing;
    assert.equal(controller.snapshot.overlay, 'saveFailure');
    const { notice } = controller.snapshot;
    assert.match(notice, /不用重看/);
    if (target.placement === 'double_reputation') assert.equal(store.status, 'ready');

    controller.goHome();
    assert.equal(controller.snapshot.screen, 'home');
    assert.equal(controller.snapshot.overlay, null);
    assert.equal(controller.snapshot.saveStatus, 'unavailable');
    assert.equal(controller.snapshot.notice, notice);

    storage.writeFault = null;
    const writes = storage.writes.length;
    await makeReady(social, wx.ads[1]);
    wx.show({ scene: 1001, query: queryFor(invite) });
    assert.deepEqual(controller.snapshot.pendingChallenge, invite);
    controller.startChallengeRun(invite);
    controller.startNewRun(42);
    controller.confirmRestart();
    controller.continueRun();
    await controller.watchReward(request);
    assert.equal(controller.snapshot.screen, 'home');
    assert.equal(controller.snapshot.overlay, null);
    assert.equal(controller.snapshot.saveStatus, 'unavailable');
    assert.equal(controller.snapshot.notice, notice);
    assert.deepEqual(controller.snapshot.run, before.run);
    assert.equal(storage.writes.length, writes);
    assert.deepEqual(reportEvents(wx, 'granted'), []);

    controller.retryStorage();
    const after = controller.snapshot;
    assert.equal(after.saveStatus, 'ready');
    assert.equal(after.run.runId, before.run.runId);
    const amount = target.check(before, after);
    if (target.placement === 'double_reputation') {
      assert.equal(store.readCodex(after.run.runId).codex.reputation, before.codex.reputation + amount);
    } else {
      assert.deepEqual(store.readRun().run, after.run);
    }
    const settledWrites = storage.writes.length;
    controller.retryStorage();
    assert.equal(storage.writes.length, settledWrites);
    assert.deepEqual(reportEvents(wx, 'granted').map(entry => entry.amount), [amount]);
    assert.equal(ad.showCount, 1);
    assert.equal(wx.ads[1].showCount, 0);
  });
}

test('旧基础库回退基础广告配置；预载失败和无效位不反复请求 SDK', async t => {
  const wx = wechatHost({ rejectExtendedOptions: true });
  wx.getSystemInfoSync = () => ({ SDKVersion: '2.0.4' });
  const { social } = wechat(t, { wx });
  assert.deepEqual(wx.calls, [{ adUnitId: AD_UNIT_ID, multiton: true, disableFallbackSharePage: true }, { adUnitId: AD_UNIT_ID }]);
  const first = wx.ads[0];
  first.loadFailed(new Error('no inventory'));
  await Promise.resolve();
  assert.equal(first.destroyed, false);
  assert.equal(social.rewardReady, false);
  assert.equal(await social.watchReward('revive'), 'unavailable');
  assert.equal(wx.ads.length, 1);
  installGlobals(t, { __WECHAT_REWARDED_AD_UNIT_ID__: AD_UNIT_ID });
  const disabled = createReignsSocialPlatform({ kind: 'wechat' }, 0, { adUnitId: 'invalid' });
  assert.equal(await disabled.watchReward('revive'), 'unavailable');
  assert.equal(wx.ads.length, 1);
  disabled.dispose();
});

test('广告未回调则解除待救忙态，不发奖励；多例旧关闭回调不能补发', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { wx, social } = wechat(t, { rewardTimeoutMs: 100 });
  const { controller, store } = game(t, social);
  const ad = wx.ads[0];
  await makeReady(social, ad);
  controller.startNewRun(EXIT_SEED);
  for (const input of EXIT_INPUTS.slice(0, -1)) commit(controller, input);
  commit(controller, EXIT_INPUTS.at(-1), false);
  const { feedback } = controller.snapshot;
  assert.equal(feedback.next, 'revive');
  assert.equal(feedback.presentation, 'modal');
  controller.dismissInlineFeedback();
  assert.equal(controller.snapshot.feedback, feedback);
  controller.ackFeedback(feedback.outcome.key);

  const { run, rewardOffers: [{ request }] } = controller.snapshot;
  const staleClose = ad.close;
  const playing = controller.watchReward(request);
  t.mock.timers.tick(99);
  assert.equal(controller.snapshot.busy, true);
  t.mock.timers.tick(1);
  await playing;
  assert.equal(controller.snapshot.busy, false);
  assert.match(controller.snapshot.notice, /未能确认视频播完/);
  assert.equal(ad.destroyed, true);
  await makeReady(social, wx.ads[1]);
  staleClose({ isEnded: true });
  assert.deepEqual(store.readRun().run, run);
  assert.deepEqual(reportEvents(wx, 'result').map(({ status }) => status), ['error']);
  assert.deepEqual(reportEvents(wx, 'granted'), []);
  controller.declineRevive(request.key);
  assert.equal(controller.snapshot.overlay, 'ending');
});

test('单例超时后仍可游玩，等旧广告退出才重新报价且始终不销毁单例', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const wx = wechatHost({ rejectExtendedOptions: true });
  const create = wx.createRewardedVideoAd.bind(wx);
  wx.createRewardedVideoAd = options => 'multiton' in options || !wx.ads.length ? create(options) : wx.ads[0];
  const { social } = wechat(t, { wx, rewardTimeoutMs: 100 });
  const ad = wx.ads[0];
  await makeReady(social, ad);
  const playing = social.watchReward('revive');
  t.mock.timers.tick(100);
  assert.equal(await playing, 'error');
  assert.equal(await social.watchReward('draft_offer'), 'unavailable');
  assert.equal(ad.showCount, 1);
  ad.close({ isEnded: true });
  await makeReady(social, ad);
  const next = social.watchReward('draft_offer');
  ad.close({ isEnded: true });
  assert.equal(await next, 'completed');
  social.dispose();
  assert.equal(ad.destroyed, false);
});

test('适配器销毁时卸载菜单与 onShow，播放中的奖励和旧槽均不再有效', async t => {
  const { wx, social } = wechat(t);
  const ad = wx.ads[0];
  await makeReady(social, ad);
  const closed = ad.close;
  const playing = social.watchReward('revive');
  social.dispose();
  assert.equal(await playing, 'unavailable');
  assert.equal(ad.destroyed, true);
  assert.equal(wx.show, undefined);
  assert.equal(wx.menu, undefined);
  closed({ isEnded: true });
  assert.equal(wx.ads.length, 1);
  assert.equal(await social.watchReward('revive'), 'unavailable');
});

test('实际首屏与首牌可见事件去重；首选埋点只记已提交且 15/30 秒边界正确', t => {
  const { wx, social } = wechat(t, { adUnitId: '', launchedAt: 1000 });
  const { controller, storage } = game(t, social);
  t.mock.method(Date, 'now', () => 16_000);
  controller.reportSurfaceShown({ kind: 'home' });
  controller.reportSurfaceShown({ kind: 'home' });
  controller.startNewRun(4);
  const key = controller.snapshot.activeCard.key;
  controller.reportSurfaceShown({ kind: 'first_card', key: 'old' });
  controller.reportSurfaceShown({ kind: 'first_card', key });
  controller.reportSurfaceShown({ kind: 'first_card', key });
  storage.writeFault = () => true;
  controller.swipeCard(key, 'left');
  assert.deepEqual(wx.events.filter(({ event }) => event === 'reigns_first_choice'), []);
  controller.retryStorage();
  storage.writeFault = null;
  commit(controller, 'left');
  controller.swipeCard(key, 'left');
  assert.deepEqual(wx.events.map(({ event, fields }) => [event, fields]), [
    ['reigns_home_ready', { elapsed_s: 15 }], ['reigns_run_start', { mode: 'normal', seed: 4, identity: controller.snapshot.run.identityId }],
    ['reigns_first_card_ready', { elapsed_s: 15, identity: controller.snapshot.run.identityId }],
    ['reigns_first_choice', { elapsed_s: 15, within_15s: 1, within_30s: 1 }],
  ]);
});

test('漏斗上报只保留安全白名单字段，宿主异常不阻断', t => {
  const { wx, social } = wechat(t, { adUnitId: '' });
  social.reportEvent('bad event', { seed: 42 });
  social.reportEvent('reigns_reward_result', { placement: 'draft_offer', option: 'take_all', status: 'completed', amount: 3,
    within_15s: 1, within_30s: 1, elapsed_s: Infinity, identity: '不合法', seed: NaN, death_id: null,
    mode: 'a'.repeat(65), victory: true, prompt: 'private data', openid: 'PII' });
  assert.deepEqual(wx.events, [{ event: 'reigns_reward_result', fields: { placement: 'draft_offer', option: 'take_all', status: 'completed', amount: 3, within_15s: 1, within_30s: 1 } }]);
  wx.reportEvent = () => { throw new Error('host error'); };
  social.reportEvent('reigns_reward_granted', { placement: 'draft_offer' });
});
