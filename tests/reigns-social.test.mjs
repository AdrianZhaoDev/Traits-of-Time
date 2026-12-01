import assert from 'node:assert/strict';
import test from 'node:test';
import { parseReignsChallengeQuery } from '../src/reigns/share.ts';
import { createReignsSocialPlatform } from '../src/reigns/social.ts';

const invite = { seed: 42, identityId: 'ID_SCHOLAR' };
const query = { sv: '2', scene: 'reigns', seed: '42', identityId: invite.identityId };
const base = 'https://example.test/game/';
const challengeUrl = `${base}?${new URLSearchParams(query)}`;
const adUnitId = 'adunit-0123456789abcdef';
const payload = {
  ...invite,
  summary: {
    victory: false,
    deathId: 'D_FAMINE',
    deathName: '没熬过荒年',
    epitaph: '你留了一袋粮给家里。',
    turnsSurvived: 18,
    maxAct: 2,
    finalYear: 1631,
    identityTitle: '落第书生',
    relicIds: ['RELIC_RADIO'],
    activeCombos: [],
    earnedTitles: [],
    newTitleIds: [],
    finalStats: { physique: 0, silver: 29, network: 60, authority: 11 },
    reputationEarned: 12,
    isNewDeath: true,
  },
  relicNames: ['收音机'],
};

function web(t, { href = base, navigator = {}, createCanvas } = {}) {
  const host = Object.assign(new EventTarget(), { location: { href }, navigator });
  const social = createReignsSocialPlatform({ kind: 'web', canvas: { ownerDocument: { defaultView: host } }, createCanvas });
  t.after(() => social.dispose());
  return { host, social };
}

function replaceGlobal(t, name, value) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, name, previous);
    else delete globalThis[name];
  });
}

function wechat(t, wx, { createCanvas, launchedAt, adUnitId } = {}) {
  replaceGlobal(t, 'wx', wx);
  const social = createReignsSocialPlatform({ kind: 'wechat', createCanvas }, launchedAt, { adUnitId });
  t.after(() => social.dispose());
  return social;
}

function reportCanvas() {
  const drawn = [];
  const canvas = {
    getContext: () => ({
      fillRect() {},
      measureText: text => ({ width: Array.from(text).length * 12 }),
      fillText: text => drawn.push(text),
    }),
  };
  return { drawn, canvas };
}

function videos({ legacyOptions = false } = {}) {
  const ads = [];
  const calls = [];
  return {
    ads, calls,
    createRewardedVideoAd(options) {
      calls.push(options);
      if (legacyOptions && ('multiton' in options || 'disableFallbackSharePage' in options)) {
        throw new TypeError('旧基础库不接受附加选项');
      }
      const ad = {
        showCalls: 0,
        destroyed: false,
        load() { return new Promise((resolve, reject) => { this.resolveLoad = resolve; this.rejectLoad = reject; }); },
        async show() { this.showCalls++; },
        onError(cb) { this.error = cb; },
        offError(cb) { if (cb === this.error) this.error = undefined; },
        onClose(cb) { this.close = cb; },
        offClose(cb) { if (cb === this.close) this.close = undefined; },
        destroy() { this.destroyed = true; },
      };
      ads.push(ad);
      return ad;
    },
  };
}

async function finishLoad(ad) {
  ad.resolveLoad();
  await Promise.resolve();
}

test('微信冷启动读取同种子邀请与真实启动时间', t => {
  const social = wechat(t, { getLaunchOptionsSync: () => ({ query }) }, { launchedAt: 123 });
  assert.equal(social.launchedAt, 123);
  const pending = social.getPendingChallenge();
  assert.deepEqual(pending, invite);
  pending.seed = 1;
  assert.deepEqual(social.getPendingChallenge(), invite);
});

test('微信忽略非法冷暖启动参数', t => {
  let show;
  const social = wechat(t, {
    getLaunchOptionsSync: () => ({ query: { ...query, seed: '9007199254740992' } }),
    onShow(cb) { show = cb; },
  });
  const arrivals = [];
  social.onChallenge(value => arrivals.push(value));
  for (const fields of [{ sv: '1' }, { scene: 'story' }, { seed: '-1' }, { identityId: '' }, { identityId: '\ud800' }]) {
    show({ query: { ...query, ...fields }, scene: 1007 });
  }
  assert.equal(social.getPendingChallenge(), null);
  assert.deepEqual(arrivals, []);
});

test('微信仅在聊天卡显式重入后再派发已处理的同参数挑战', t => {
  let show;
  const social = wechat(t, {
    getLaunchOptionsSync: () => ({ query }),
    onShow(cb) { show = cb; },
  });
  const arrivals = [];
  const unsubscribe = social.onChallenge(value => arrivals.push(value));
  show({ query, scene: 1007 });
  social.clearPendingChallenge({ ...invite, identityId: 'ID_OTHER' });
  assert.deepEqual(social.getPendingChallenge(), invite);
  assert.deepEqual(arrivals, []);
  social.clearPendingChallenge(invite);
  show({ query, scene: 1001 });
  show({ query });
  assert.equal(social.getPendingChallenge(), null);

  for (const scene of [1007, 1008, 1044, 1096]) {
    show({ query, scene });
    show({ query, scene });
    assert.deepEqual(social.getPendingChallenge(), invite);
    social.clearPendingChallenge(invite);
  }
  assert.deepEqual(arrivals, [invite, invite, invite, invite]);

  const alternative = { seed: 42, identityId: 'ID_OTHER' };
  show({ query: { ...query, identityId: alternative.identityId }, scene: 1001 });
  social.clearPendingChallenge(invite);
  assert.deepEqual(social.getPendingChallenge(), alternative);
  unsubscribe();
  show({ query, scene: 1007 });
  assert.deepEqual(arrivals, [invite, invite, invite, invite, alternative]);
});

test('Web 冷启动与 popstate 解析挑战，重复的协议键不被采信', t => {
  const { host, social } = web(t, { href: challengeUrl });
  const arrivals = [];
  social.onChallenge(value => arrivals.push(value));
  assert.deepEqual(social.getPendingChallenge(), invite);
  social.clearPendingChallenge(invite);
  for (const href of [`${challengeUrl}&seed=42`, `${challengeUrl}&identityId=ID_OTHER`]) {
    host.location.href = href;
    host.dispatchEvent(new Event('popstate'));
    assert.equal(social.getPendingChallenge(), null);
  }
  host.location.href = `${base}?sv=2&scene=reigns&seed=43`;
  host.dispatchEvent(new Event('popstate'));
  host.dispatchEvent(new Event('popstate'));
  assert.deepEqual(arrivals, [{ seed: 43 }]);
  social.clearPendingChallenge({ seed: 43 });
  host.location.href = challengeUrl;
  host.dispatchEvent(new Event('popstate'));
  assert.deepEqual(arrivals, [{ seed: 43 }, invite]);
});

test('Web 原生分享取消不复制链接，分享中的并发请求不再开面板', async t => {
  let cancel;
  let opens = 0;
  let copies = 0;
  const { social } = web(t, {
    navigator: {
      share() { opens++; return new Promise((_, reject) => { cancel = reject; }); },
      clipboard: { async writeText() { copies++; } },
    },
  });
  assert.equal(social.canShare, true);
  const first = social.shareReport(payload);
  assert.equal(await social.shareReport(payload), 'unavailable');
  cancel(new DOMException('取消', 'AbortError'));
  assert.equal(await first, 'cancelled');
  assert.equal(opens, 1);
  assert.equal(copies, 0);
});

test('Web 没有原生分享时复制可完整还原身份的挑战链接', async t => {
  let copied;
  const { social } = web(t, {
    href: `${base}?unrelated=1#report`,
    navigator: { clipboard: { async writeText(link) { copied = new URL(link); } } },
  });
  const identityId = '书生%/&#';
  assert.equal(social.canShare, true);
  assert.equal(await social.shareReport({ ...payload, identityId }), 'copied');
  assert.equal(copied.pathname, '/game/');
  assert.equal(copied.hash, '');
  assert.equal(copied.searchParams.has('unrelated'), false);
  assert.deepEqual(parseReignsChallengeQuery(Object.fromEntries(copied.searchParams)), { seed: 42, identityId });
});

test('Web 在 canShare 接受时附带 PNG，拒绝文件时仍分享链接', async t => {
  const { canvas } = reportCanvas();
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j7NwAAAAASUVORK5CYII=';
  let mime;
  canvas.toDataURL = type => { mime = type; return `data:image/png;base64,${png}`; };
  let outgoing;
  let acceptsFile = true;
  const { social } = web(t, {
    createCanvas: () => canvas,
    navigator: {
      canShare(data) { return acceptsFile && data.files?.length === 1; },
      async share(data) { outgoing = data; },
    },
  });
  assert.equal(await social.shareReport(payload), 'opened');
  assert.equal(mime, 'image/png');
  assert.deepEqual([canvas.width, canvas.height], [750, 600]);
  assert.equal(outgoing.url, challengeUrl);
  assert.ok(outgoing.text.includes(challengeUrl));
  assert.equal(outgoing.files[0].type, 'image/png');
  assert.deepEqual(Buffer.from(await outgoing.files[0].arrayBuffer()), Buffer.from(png, 'base64'));

  acceptsFile = false;
  assert.equal(await social.shareReport(payload), 'opened');
  assert.equal(outgoing.url, challengeUrl);
  assert.equal(outgoing.files, undefined);
});

test('Web 非取消分享错误回退剪贴板，剪贴板也不可用时不伪报成功', async t => {
  let copies = 0;
  const { social } = web(t, {
    navigator: {
      async share() { throw new DOMException('分享不可用', 'NotAllowedError'); },
      clipboard: {
        async writeText(link) {
          assert.equal(link, challengeUrl);
          if (++copies > 1) throw new Error('剪贴板不可用');
        },
      },
    },
  });
  assert.equal(await social.shareReport(payload), 'copied');
  assert.equal(await social.shareReport(payload), 'unavailable');
  const unsupported = web(t).social;
  assert.equal(unsupported.canShare, false);
  assert.equal(await unsupported.shareReport(payload), 'unavailable');
});

test('微信菜单与主动转发复用真实战报，并在清空后不再返回旧邀请', async t => {
  const { canvas, drawn } = reportCanvas();
  const exports = [];
  canvas.toTempFilePathSync = options => {
    exports.push(options);
    return 'wxfile://report.png';
  };
  let menu;
  let visible;
  let outgoing;
  const social = wechat(t, {
    onShareAppMessage(cb) { menu = cb; },
    showShareMenu({ menus }) { visible = menus; },
    hideShareMenu({ menus }) { visible = menus.includes('shareAppMessage') ? [] : visible; },
    shareAppMessage(data) { outgoing = data; },
  }, { createCanvas: () => canvas });
  social.setCurrentShare(payload);
  assert.deepEqual(visible, ['shareAppMessage']);
  assert.equal(await social.shareReport(payload), 'opened');
  assert.deepEqual(menu(), outgoing);
  assert.equal(outgoing.imageUrl, 'wxfile://report.png');
  assert.ok(outgoing.title.includes(payload.summary.deathName));
  assert.ok(outgoing.title.includes(String(payload.summary.turnsSurvived)));
  assert.deepEqual(parseReignsChallengeQuery(Object.fromEntries(new URLSearchParams(outgoing.query))), invite);
  assert.deepEqual([canvas.width, canvas.height], [750, 600]);
  assert.ok(drawn.includes(payload.summary.epitaph));
  assert.ok(drawn.some(text => text.includes(payload.relicNames[0])));
  assert.deepEqual(exports, [{ fileType: 'png' }]);

  social.setCurrentShare(null);
  assert.deepEqual(visible, []);
  assert.deepEqual(menu(), {});
});

test('微信更换战报失败时不保留上次分享', async t => {
  let menu;
  let hidden;
  const { canvas } = reportCanvas();
  const social = wechat(t, {
    onShareAppMessage(cb) { menu = cb; },
    showShareMenu() {},
    hideShareMenu({ menus }) { hidden = menus; },
    shareAppMessage() { throw new Error('分享失败'); },
  }, { createCanvas: () => canvas });
  canvas.toTempFilePathSync = () => 'wxfile://report.png';
  social.setCurrentShare(payload);
  assert.equal(menu().imageUrl, 'wxfile://report.png');
  assert.equal(await social.shareReport(payload), 'unavailable');
  canvas.toTempFilePathSync = () => { throw new Error('导图失败'); };
  social.setCurrentShare({ ...payload, summary: { ...payload.summary, turnsSurvived: 4 } });
  assert.deepEqual(menu(), {});
  assert.deepEqual(hidden, ['shareAppMessage', 'shareTimeline']);
});

test('旧基础库支持激励视频时仍加载，扩展 options 被拒绝后用基础 options', async t => {
  const wx = videos({ legacyOptions: true });
  wx.getAppBaseInfo = () => ({ SDKVersion: '3.6.0' });
  const social = wechat(t, wx, { adUnitId });
  const availability = [];
  social.onRewardAvailability(ready => availability.push(ready));
  assert.equal(await social.watchReward('revive'), 'unavailable');
  assert.deepEqual(wx.calls, [{ adUnitId, multiton: true, disableFallbackSharePage: true }, { adUnitId }]);
  await finishLoad(wx.ads[0]);
  assert.equal(social.rewardReady, true);
  const watching = social.watchReward('revive');
  assert.equal(social.rewardReady, false);
  assert.equal(wx.ads[0].showCalls, 1);
  assert.equal(await social.watchReward('double_reputation'), 'unavailable');
  wx.ads[0].close({ isEnded: true });
  assert.equal(await watching, 'completed');
  assert.equal(wx.ads[0].destroyed, true);
  await finishLoad(wx.ads[1]);
  assert.deepEqual(availability, [false, true, false, true]);
});

test('未提供 SDKVersion 仍按宏广告位加载，关闭后旧槽的奖励和错误回调失效', async t => {
  replaceGlobal(t, '__WECHAT_REWARDED_AD_UNIT_ID__', adUnitId);
  const wx = videos();
  const social = wechat(t, wx);
  const availability = [];
  const other = [];
  social.onRewardAvailability(ready => availability.push(ready));
  const unsubscribe = social.onRewardAvailability(ready => other.push(ready));
  const [first] = wx.ads;
  assert.equal(wx.calls[0].adUnitId, adUnitId);
  await finishLoad(first);
  const watching = social.watchReward('draft_reroll');
  const { close: oldClose, error: oldError } = first;
  oldClose({ isEnded: false });
  assert.equal(await watching, 'cancelled');
  assert.equal(first.close, undefined);
  assert.equal(first.error, undefined);
  assert.equal(first.destroyed, true);
  unsubscribe();

  const second = wx.ads[1];
  await finishLoad(second);
  const next = social.watchReward('double_reputation');
  oldClose({ isEnded: true });
  oldError();
  second.close();
  assert.equal(await next, 'cancelled');
  assert.deepEqual(availability, [false, true, false, true, false]);
  assert.deepEqual(other, [false, true, false]);
});

test('显式无效广告位不会使用有效宏兜底或调用微信广告 API', async t => {
  replaceGlobal(t, '__WECHAT_REWARDED_AD_UNIT_ID__', adUnitId);
  const wx = videos();
  const social = wechat(t, wx, { adUnitId: 'adunit-invalid' });
  assert.equal(social.rewardReady, false);
  assert.equal(await social.watchReward('revive'), 'unavailable');
  assert.deepEqual(wx.calls, []);
});

test('广告预加载失败保持不可用并销毁槽位，不连续发起加载', async t => {
  const wx = videos();
  const social = wechat(t, wx, { adUnitId });
  const [ad] = wx.ads;
  ad.rejectLoad(new Error('无库存'));
  await Promise.resolve();
  assert.equal(social.rewardReady, false);
  assert.equal(await social.watchReward('revive'), 'unavailable');
  assert.equal(ad.destroyed, true);
  assert.equal(wx.calls.length, 1);
});

test('广告展示失败和播放中 onError 均不发奖励，释放旧槽并预加载', async t => {
  const wx = videos();
  const social = wechat(t, wx, { adUnitId });
  const [first] = wx.ads;
  first.show = async () => { throw new Error('展示失败'); };
  await finishLoad(first);
  assert.equal(await social.watchReward('revive'), 'unavailable');
  assert.equal(first.destroyed, true);
  const second = wx.ads[1];
  await finishLoad(second);
  const watching = social.watchReward('revive');
  second.error();
  assert.equal(await watching, 'unavailable');
  assert.equal(second.destroyed, true);
  await finishLoad(wx.ads[2]);
  assert.equal(social.rewardReady, true);
});

test('微信漏斗上报只保留白名单中的安全值，并吞掉宿主异常', t => {
  const reported = [];
  const social = wechat(t, {
    reportEvent(event, fields) { reported.push({ event, fields }); throw new Error('API 暂不可用'); },
  });
  const approved = {
    mode: 'challenge', seed: 42, identity: 'I'.repeat(64), elapsed_s: 6.5, within_30s: 1,
    victory: 0, turns: 18, death_id: 'D_FAMINE', combos: 0, megaphone_uses: 2,
    placement: 'double_reputation', status: 'completed', amount: 12,
  };
  social.reportEvent('reigns_end', { ...approved, session_id: 'private', constructor: 'private' });
  social.reportEvent('reigns_end', { mode: '<script>', seed: NaN, amount: Infinity, identity: 'x'.repeat(65), status: true });
  for (const event of ['Reigns_end', 'reigns-end', 'reigns_end\n', 'a'.repeat(65)]) social.reportEvent(event, approved);
  assert.deepEqual(reported, [{ event: 'reigns_end', fields: approved }, { event: 'reigns_end', fields: {} }]);
});

test('微信 dispose 注销启动和菜单监听，并拒绝正在播放及后续奖励请求', async t => {
  let show;
  let removedShow;
  let menu;
  let removedMenu;
  let directShares = 0;
  let reported = 0;
  const wx = videos();
  const { canvas } = reportCanvas();
  canvas.toTempFilePathSync = () => 'wxfile://report.png';
  const social = wechat(t, {
    ...wx,
    getLaunchOptionsSync: () => ({ query }),
    onShow(cb) { show = cb; },
    offShow(cb) { removedShow = cb; },
    onShareAppMessage(cb) { menu = cb; },
    offShareAppMessage(cb) { removedMenu = cb; },
    showShareMenu() {},
    shareAppMessage() { directShares++; },
    reportEvent() { reported++; },
  }, { adUnitId, createCanvas: () => canvas });
  const arrivals = [];
  const availability = [];
  social.onChallenge(value => arrivals.push(value));
  social.onRewardAvailability(ready => availability.push(ready));
  social.setCurrentShare(payload);
  const [ad] = wx.ads;
  await finishLoad(ad);
  const watching = social.watchReward('revive');
  const { close, error } = ad;
  social.dispose();
  close({ isEnded: true });
  error();
  show({ scene: 1007, query: { ...query, seed: '99' } });
  social.setCurrentShare(payload);
  social.reportEvent('reigns_end');

  assert.equal(removedShow, show);
  assert.equal(removedMenu, menu);
  assert.deepEqual(menu(), {});
  assert.equal(social.getPendingChallenge(), null);
  assert.deepEqual(arrivals, []);
  assert.equal(social.canShare, false);
  assert.equal(await social.shareReport(payload), 'unavailable');
  assert.equal(directShares, 0);
  assert.equal(reported, 0);
  assert.equal(await watching, 'unavailable');
  assert.equal(await social.watchReward('draft_reroll'), 'unavailable');
  assert.equal(social.rewardReady, false);
  assert.deepEqual(availability, [false, true, false]);
  assert.equal(ad.destroyed, true);
  assert.equal(wx.calls.length, 1);
});

test('Web dispose 移除 popstate，进行中的分享失败后不会再复制', async t => {
  let failShare;
  let copies = 0;
  const { host, social } = web(t, {
    navigator: {
      share() { return new Promise((_, reject) => { failShare = reject; }); },
      clipboard: { async writeText() { copies++; } },
    },
  });
  const remove = t.mock.method(host, 'removeEventListener');
  const pending = social.shareReport(payload);
  social.dispose();
  failShare(new Error('分享失败'));
  host.location.href = challengeUrl;
  host.dispatchEvent(new Event('popstate'));
  assert.equal(remove.mock.calls[0].arguments[0], 'popstate');
  assert.equal(social.getPendingChallenge(), null);
  assert.equal(await pending, 'unavailable');
  assert.equal(await social.shareReport(payload), 'unavailable');
  assert.equal(copies, 0);
});
