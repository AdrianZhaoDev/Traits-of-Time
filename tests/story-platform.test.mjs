import assert from 'node:assert/strict';
import test from 'node:test';
import { createStoryPlatform } from '../src/story-platform.ts';

const invite = { edition: 'f1-117dab38726c', choice: 'flashlight_break_safe', generation: 1, parentDay: 20001, cohort: 'b' };
const payload = { invite, title: '你会怎么查这桩案？', result: '你描下鞋印，又请邻居核对了发现的线索。' };
const query = { sv: '1', scene: 'story', ...invite, generation: '1', parentDay: '20001' };

function web(href, navigator = {}) {
  const window = new EventTarget();
  Object.assign(window, { location: { href }, navigator });
  return createStoryPlatform({
    kind: 'web', canvas: { ownerDocument: { defaultView: window } },
  });
}

function wechat(t, runtime, platform = {}) {
  const previous = globalThis.wx;
  globalThis.wx = runtime;
  t.after(() => { if (previous === undefined) delete globalThis.wx; else globalThis.wx = previous; });
  const story = createStoryPlatform({ kind: 'wechat', ...platform });
  t.after(() => story.dispose());
  return story;
}

test('Web 原生转发取消不复制链接，并发调用不会再打开面板', async () => {
  let cancel;
  let copies = 0;
  let opened = 0;
  const story = web('https://example.test/game/?trial=a', {
    share() { opened++; return new Promise((_, reject) => { cancel = reject; }); },
    clipboard: { async writeText() { copies++; } },
  });
  const share = story.share(payload);
  assert.equal(await story.share(payload), 'unavailable');
  cancel(new DOMException('cancel', 'AbortError'));
  assert.equal(await share, 'cancelled');
  assert.equal(opened, 1);
  assert.equal(copies, 0);
  assert.equal(story.recruitChannel, 'a');
});

test('Web 剪贴板链接可还原来源，不沿用独立招募参数', async () => {
  let link;
  const story = web('https://example.test/game/?trial=a&cohort=direct&parentDay=40', {
    clipboard: { async writeText(value) { link = value; } },
  });
  assert.equal(await story.share(payload), 'copied');
  assert.equal(new URL(link).searchParams.has('trial'), false);
  assert.deepEqual(web(link).getInvite(), invite);
  assert.equal(web(link).recruitChannel, undefined);
  assert.equal(web(`${link}&generation=2`).getInvite(), null);
  const blocked = web(link, { clipboard: { async writeText() { throw new DOMException('denied', 'NotAllowedError'); } } });
  assert.equal(await blocked.share(payload), 'unavailable');
  assert.equal(await blocked.watchReward(), 'unavailable');
});

test('微信校验冷暖启动，重复前台通知不重置案件，离开后可再点聊天卡', t => {
  let show;
  const story = wechat(t, {
    getLaunchOptionsSync: () => ({ query }),
    onShow(cb) { show = cb; },
  });
  const arrivals = [];
  story.onInvite(value => arrivals.push(value));
  assert.deepEqual(story.getInvite(), invite);
  show({ query });
  show({ query: { ...query, generation: '1.5' } });
  show({ query: { ...query, parentDay: '-1' } });
  show({ query: { ...query, scene: 'other' } });
  show({ query: { ...query, edition: 'unknown' } });
  show({ query: { ...query, choice: 'fake_choice' } });
  show({ query: { ...query, choice: 'flashlight_robbery', generation: '2' } });
  show({ query });
  assert.deepEqual(arrivals, [{ ...invite, choice: 'flashlight_robbery', generation: 2 }]);
  story.closeInvite(arrivals[0]);
  show({ query, scene: 1001 });
  show({ query, scene: 1007 });
  show({ query, scene: 1007 });
  assert.deepEqual(arrivals, [{ ...invite, choice: 'flashlight_robbery', generation: 2 }, invite]);
  story.dispose();
  show({ query: { ...query, generation: '3' } });
  assert.equal(arrivals.length, 2);
});

test('微信菜单复用真实结果分享图，离开案件后不携带旧邀请', async t => {
  let menu;
  let outgoing;
  let menuVisible = false;
  const drawn = [];
  const canvas = {
    getContext: () => ({
      fillRect() {}, save() {}, restore() {}, translate() {}, rotate() {}, scale() {},
      measureText: text => ({ width: Array.from(text).length * 37 }),
      fillText: text => drawn.push(text),
    }),
    toTempFilePathSync() { return 'wxfile://story.png'; },
  };
  const story = wechat(t, {
    onShareAppMessage(cb) { menu = cb; },
    showShareMenu() { menuVisible = true; },
    hideShareMenu() { menuVisible = false; },
    shareAppMessage(options) { outgoing = options; },
  }, { createCanvas: () => canvas });
  story.setCurrentShare(payload);
  assert.equal(menuVisible, true);
  assert.equal(await story.share(payload), 'opened');
  assert.deepEqual(menu(), outgoing);
  assert.equal(canvas.width / canvas.height, 5 / 4);
  assert.equal(drawn.slice(drawn.indexOf('我的选择结果') + 1).join(''), payload.result);
  assert.deepEqual(Object.fromEntries(new URLSearchParams(outgoing.query)), query);
  story.setCurrentShare(null);
  assert.equal(menuVisible, false);
  assert.deepEqual(menu(), {});
});

test('激励视频预加载后才可播放，关掉、旧回调及销毁不能补发奖励', async t => {
  const name = '__WECHAT_REWARDED_AD_UNIT_ID__';
  const previous = globalThis[name];
  globalThis[name] = 'adunit-0123456789abcdef';
  t.after(() => { if (previous === undefined) delete globalThis[name]; else globalThis[name] = previous; });
  const ads = [];
  const story = wechat(t, {
    getAppBaseInfo: () => ({ SDKVersion: '3.7.7' }),
    createRewardedVideoAd(options) {
      assert.equal(options.disableFallbackSharePage, true);
      const ad = {
        load() { return new Promise(resolve => { this.loaded = resolve; }); },
        show() { return Promise.resolve(); },
        onClose(cb) { this.close = cb; }, offClose() {},
        onError(cb) { this.error = cb; }, offError() {}, destroy() {},
      };
      ads.push(ad);
      return ad;
    },
  });
  assert.equal(ads.length, 0, '没有订阅视频的对照组不会预加载广告');
  const availability = [];
  story.onRewardAvailability(ready => availability.push(ready));
  assert.equal(await story.watchReward(), 'unavailable');
  ads[0].loaded();
  await Promise.resolve();
  const first = story.watchReward();
  assert.equal(await story.watchReward(), 'unavailable');
  ads[0].close();
  assert.equal(await first, 'cancelled');
  ads[1].loaded();
  await Promise.resolve();
  const second = story.watchReward();
  ads[0].close({ isEnded: false });
  ads[1].close({ isEnded: true });
  assert.equal(await second, 'completed');
  ads[2].loaded();
  await Promise.resolve();
  const third = story.watchReward();
  story.dispose();
  ads[2].close({ isEnded: true });
  assert.equal(await third, 'unavailable');
  assert.deepEqual(availability, [false, true, false, true, false, true, false]);
});
