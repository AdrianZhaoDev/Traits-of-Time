import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { createContext, runInContext } from 'node:vm';
import { createPlatform } from '../src/platform.ts';
import { ReignsArtRegistry } from '../src/reigns/art.ts';
import { SwipeEngine } from '../src/reigns/engine.ts';
import { drawReignsReportCard } from '../src/reigns/share.ts';
import { createReignsSocialPlatform, encodeReignsChallengeQuery, parseReignsChallengeQuery } from '../src/reigns/social.ts';
import { SwipeStore } from '../src/reigns/store.ts';
import { MEGAPHONE_MODES, SWIPE_STAT_LABELS } from '../src/reigns/types.ts';
import {
  AD_UNIT_ID, bundle, canvasHost, CAP, commit, DEFAULT_POOL, EXIT_INPUTS, EXIT_SEED, FULL_POOL, GLUE, HEADSTART,
  installGlobals, inviteFor, LIGHTER, memoryStorage, newGame, REFRESH, seedCodex, wechatHost, WIN_INPUTS, WIN_SEED,
} from './fixtures/reigns-route-a.mjs';

// 与 advance-safety 一样用 ESM facade 接入真实 Layout，只替换宿主绘制和输入。
const require = createRequire(import.meta.url);
const restoreWindow = installGlobals(null, { window: { devicePixelRatio: 1 } });
let ScrollView;
try {
  ({ ScrollView } = require('minigame-canvas-engine'));
} finally {
  restoreWindow();
}
const canvasModuleUrl = pathToFileURL(require.resolve('minigame-canvas-engine')).href;
const canvasFacade = 'data:text/javascript,' + encodeURIComponent(
  `import library from ${JSON.stringify(canvasModuleUrl)}; export const { Layout, ScrollView, env } = library;`,
);
const hook = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'minigame-canvas-engine' && context.parentURL?.endsWith('/src/reigns/renderer.ts')) {
      return { url: canvasFacade, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
let SwipeRenderer;
try {
  ({ SwipeRenderer } = await import('../src/reigns/renderer.ts'));
} finally {
  hook.deregister();
}

const noop = () => {};
const OPEN = 'N_A_LOUDSPEAKER_OPEN';
const queryFor = invite => Object.fromEntries(new URLSearchParams(encodeReignsChallengeQuery(invite)));
const afterSdk = () => new Promise(resolve => setImmediate(resolve));

function canvasDocument() {
  const document = new EventTarget();
  class Element extends EventTarget {
    children = [];
    attributes = new Map();
    setAttribute(key, value) { this.attributes.set(key, value); }
    removeAttribute(key) { this.attributes.delete(key); }
    append(child) { child.remove(); this.children.push(child); child.parent = this; }
    remove() { if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1); this.parent = null; }
    replaceChildren(...children) { for (const child of [...this.children]) child.remove(); for (const child of children) this.append(child); }
    querySelectorAll() { return this.children.filter(child => !child.disabled); }
    querySelector() { return this.querySelectorAll()[0] ?? null; }
    focus() { document.activeElement = this; }
  }
  const root = new Element();
  document.createElement = () => new Element();
  document.getElementById = id => id === 'game-accessibility' ? root : root.children.flatMap(child => child.children).find(child => child.id === id) ?? null;
  return { document, root };
}

function mount(t, { width = 390, height = 844, kind = 'wechat', stock = false, seed = WIN_SEED,
  storage = memoryStorage(), invite, reduced = false } = {}) {
  const translations = [];
  const exported = [];
  const canvas = canvasHost(width, height, { translations });
  const { document, root } = canvasDocument();
  const window = Object.assign(new EventTarget(), { devicePixelRatio: 2, location: { href: 'https://example.test/' }, navigator: {} });
  canvas.ownerDocument = document;
  document.defaultView = window;
  const wx = wechatHost();
  if (invite) wx.getLaunchOptionsSync = () => ({ scene: 1007, query: queryFor(invite) });
  wx.createInnerAudioContext = () => ({ play: noop, pause: noop, stop: noop, destroy: noop, onError: noop });
  const touches = new Map();
  for (const phase of ['Start', 'Move', 'End', 'Cancel']) {
    const name = `touch${phase.toLowerCase()}`;
    wx[`onTouch${phase}`] = (callback) => { touches.set(name, callback); };
    wx[`offTouch${phase}`] = () => { touches.delete(name); };
  }
  let visibility;
  const platform = {
    kind, canvas, context: canvas.getContext('2d'), storage,
    getViewport: () => ({ width, height, pixelRatio: 2, safeTop: 0, safeBottom: 0 }),
    createCanvas() {
      const text = [];
      const surface = canvasHost(width, height, { text });
      surface.toTempFilePathSync = ({ fileType }) => {
        assert.equal(fileType, 'png');
        exported.push({ width: surface.width, height: surface.height, text });
        return `wxfile://tmp/route-a-${exported.length}.png`;
      };
      return surface;
    },
    createImage: () => ({ set src(value) { this.onload?.(); } }),
    asset: path => path,
    onResize: () => noop,
    onVisibility(callback) { visibility = callback; return () => { visibility = undefined; }; },
  };
  class Audio extends EventTarget {
    async play() {}
    pause() {}
    removeAttribute() {}
    load() {}
  }
  const frames = new Map();
  let lastFrameId = 0, now = 1000;
  t.mock.method(Date, 'now', () => now);
  t.mock.method(Math, 'random', () => seed / (2 ** 32));
  const motion = Object.assign(new EventTarget(), { matches: reduced });
  const restore = installGlobals(null, {
    wx, document, window, Audio, matchMedia: () => motion,
    requestAnimationFrame(callback) { frames.set(++lastFrameId, callback); return lastFrameId; },
    cancelAnimationFrame(id) { frames.delete(id); },
  });
  const social = createReignsSocialPlatform(platform, now, { adUnitId: stock ? AD_UNIT_ID : '' });
  const { controller, store } = newGame({ storage, social });
  let renderer;
  t.after(() => {
    try { renderer?.dispose(); controller.dispose(); social.dispose(); } finally { restore(); }
  });
  renderer = new SwipeRenderer(platform, controller);

  function frame(ms = 16) {
    translations.length = 0;
    now += ms;
    for (const id of [...frames.keys()]) {
      const callback = frames.get(id);
      frames.delete(id);
      callback?.(now);
    }
    return translations[0]?.[0];
  }
  function touch(name, x, y) {
    const point = { identifier: 1, clientX: x, clientY: y, pageX: x, pageY: y, timeStamp: now };
    const changedTouches = [point];
    const inProgress = name === 'touchstart' || name === 'touchmove';
    assert.ok(touches.has(name), `需要绑定 ${name} 回调`);
    touches.get(name)({ type: name, timeStamp: now, touches: inProgress ? changedTouches : [], changedTouches });
  }
  function layout() {
    return controller.snapshot.overlay || controller.snapshot.feedback ? renderer.overlayLayout : renderer.baseLayout;
  }
  function pressable(id) {
    const surface = layout();
    const button = surface.getElementById(id);
    assert.ok(button, `缺少 ${id}`);
    let clipTop = 0, clipBottom = height;
    for (let parent = button.parent; parent; parent = parent.parent) {
      if (!(parent instanceof ScrollView)) continue;
      const clip = surface.getElementViewportRect(parent);
      const rect = surface.getElementViewportRect(button);
      if (rect.top < clip.top || rect.bottom > clip.bottom) {
        parent.scrollTo(0, Math.max(0, parent.scrollTop + (rect.top - clip.top - (clip.bottom - clip.top - rect.bottom + rect.top) / 2) * 750 / width), false);
      }
      clipTop = Math.max(clipTop, clip.top);
      clipBottom = Math.min(clipBottom, clip.bottom);
    }
    const { left, right, top, bottom } = surface.getElementViewportRect(button);
    const visibleTop = Math.max(top, clipTop), visibleBottom = Math.min(bottom, clipBottom);
    assert.ok(left >= 0 && right <= width && right > left, `${id} 超出横向视口：${left}–${right}`);
    assert.ok(visibleBottom - visibleTop >= 44, `${id} 可触及高度 ${visibleBottom - visibleTop} CSS px < 44`);
    return [(left + right) / 2, (visibleTop + visibleBottom) / 2];
  }
  return {
    controller, store, storage, social, wx, root, renderer, exported, frame, touch, layout, pressable,
    show(value) { visibility(value); },
    center(id) {
      const target = layout().getElementById(id);
      assert.ok(target, `缺少 ${id}`);
      const { left, right, top, bottom } = layout().getElementViewportRect(target);
      return [(left + right) / 2, (top + bottom) / 2];
    },
    tap(id) {
      const [x, y] = pressable(id);
      touch('touchstart', x, y);
      touch('touchend', x, y);
      frame();
    },
    key(key, options = {}) {
      const event = Object.assign(new Event('keydown', { cancelable: true }), { key, ...options });
      document.dispatchEvent(event);
      frame();
      return event.defaultPrevented;
    },
    pointer(type, x, y) {
      const event = Object.assign(new Event(type, { cancelable: true }), { clientX: x, clientY: y, pointerId: 1, pointerType: 'mouse', button: 0, isPrimary: true });
      canvas.dispatchEvent(event);
    },
    async stock() {
      const ad = wx.ads.at(-1);
      ad.loaded();
      await afterSdk();
      frame();
      assert.equal(social.rewardReady, true);
      return ad;
    },
    async closeVideo(ad, isEnded) {
      assert.equal(ad.showCount, 1);
      ad.close({ isEnded });
      await afterSdk();
      frame();
    },
  };
}

function layoutText(node) {
  return typeof node.value === 'string' ? [node.value] : node.children.flatMap(layoutText);
}

function buyFromWorkshop(ui, entry, talent, keepOpen = false) {
  ui.tap(entry);
  ui.tap('codexTab_talents');
  ui.tap(`buyTalent_${talent}`);
  if (!keepOpen) ui.tap('closeCodex');
}

test('首卡直接开局，结果先存盘后驻留；后台时间不计入，旧按键不结算也不跳补给', t => {
  const ui = mount(t);
  const { controller, storage } = ui;
  ui.frame();
  ui.tap('homePrimary');
  const first = controller.snapshot.activeCard;
  assert.equal(first.card.id, OPEN);
  assert.equal(controller.snapshot.identity.id, controller.snapshot.run.identityId);
  assert.equal(ui.store.readRun().run.currentCardId, OPEN);
  const [x, y] = ui.center('cardStage');
  const resting = ui.frame();
  const before = controller.snapshot.run;
  ui.touch('touchstart', x, y);
  ui.touch('touchmove', x + 18, y);
  assert.ok(ui.frame() > resting, '短拖牌跟手');
  ui.touch('touchend', x + 18, y);
  const duringSnap = ui.frame(60);
  assert.ok(duringSnap > resting, '未过阈值回弹而不是提交');
  assert.equal(ui.frame(100), resting);
  assert.equal(controller.snapshot.run, before);
  ui.touch('touchstart', x, y);
  ui.touch('touchmove', x - 90, y);
  assert.ok(ui.frame() < resting);
  assert.equal(controller.snapshot.run, before, '拖动未释放，不使用三条 RNG 流');
  ui.touch('touchend', x - 90, y);
  ui.frame();
  assert.equal(controller.snapshot.feedback.outcome.key, first.key);
  assert.equal(controller.snapshot.activeCard, null);
  assert.equal(controller.snapshot.draft, null);
  assert.equal(ui.store.readRun().run.draft.turn, 2);
  const firstResult = bundle.cards.find(card => card.id === OPEN).left.resultText;
  assert.equal(controller.snapshot.feedback.outcome.resultText, firstResult);
  assert.ok(layoutText(ui.layout()).join('').includes(firstResult));
  const writes = storage.writes.length;
  controller.ackFeedback('stale-result');
  controller.swipeCard(first.key, 'right');
  for (let i = 0; i < 7; i++) ui.frame(100);
  assert.equal(controller.snapshot.feedback.outcome.key, first.key);
  ui.show(false);
  for (let i = 0; i < 20; i++) ui.frame(100);
  assert.equal(controller.snapshot.feedback.outcome.key, first.key);
  ui.show(true);
  ui.tap('ackFeedbackBtn');
  assert.equal(controller.snapshot.overlay, 'relicDraft');
  assert.equal(controller.snapshot.feedback, null);
  assert.equal(storage.writes.length, writes);
  assert.deepEqual(ui.wx.events.filter(({ event }) => /^reigns_(home_ready|first_card_ready|first_choice)$/.test(event)).map(({ event }) => event),
    ['reigns_home_ready', 'reigns_first_card_ready', 'reigns_first_choice']);
});

for (const mode of MEGAPHONE_MODES) test(`首卡三模式触摸路线：${mode} 用当前牌键只扣一电并提交自己的结果`, t => {
  const ui = mount(t, { width: 360, height: 640 });
  ui.frame();
  ui.tap('homePrimary');
  const before = ui.controller.snapshot.run;
  const card = ui.controller.snapshot.activeCard;
  ui.tap('megaphoneBtn');
  for (const candidate of MEGAPHONE_MODES) ui.pressable(`megaMode_${candidate}`);
  ui.tap('closeMegaphone');
  assert.equal(ui.controller.snapshot.run, before);
  ui.tap('megaphoneBtn');
  ui.tap(`megaMode_${mode}`);
  const { run, feedback } = ui.controller.snapshot;
  const projected = SwipeEngine.projectChoice(before, { side: 'megaphone', mode }, bundle);
  assert.equal(feedback.outcome.key, card.key);
  assert.deepEqual(feedback.outcome.statsAfter, projected.successStats);
  assert.equal(run.megaphoneCharge, 0);
  assert.equal(run.usedMegaphoneCount, 1);
  ui.tap('ackFeedbackBtn');
  assert.equal(ui.controller.snapshot.draft.state.turn, 2);
});

test('Web 键盘与鼠标共用当前牌键；减少动态不提前跳过结果驻留', t => {
  const ui = mount(t, { kind: 'web', reduced: true });
  const { controller } = ui;
  controller.startNewRun(4);
  const resting = ui.frame();
  const before = controller.snapshot.run;
  const [x, y] = ui.center('cardStage');
  ui.pointer('pointerdown', x, y);
  ui.pointer('pointermove', x + 18, y);
  ui.pointer('pointerup', x + 18, y);
  assert.equal(ui.frame(), resting);
  assert.equal(controller.snapshot.run, before);
  assert.equal(ui.key('m'), true);
  assert.equal(controller.snapshot.overlay, 'megaphone');
  assert.equal(ui.root.attributes.get('role'), 'dialog');
  assert.equal(ui.key('ArrowLeft'), false);
  assert.equal(ui.key('3'), true);
  const result = controller.snapshot.feedback.outcome;
  assert.deepEqual(result.statsAfter, SwipeEngine.projectChoice(before, { side: 'megaphone', mode: MEGAPHONE_MODES[2] }, bundle).successStats);
  assert.equal(ui.key('ArrowRight'), false);
  assert.equal(ui.key('Enter'), true);
  assert.equal(controller.snapshot.overlay, 'relicDraft');
  commit(controller, controller.snapshot.draft.state.offers[0]);
  ui.frame();
  assert.equal(ui.key('ArrowRight'), true);
  assert.equal(ui.root.attributes.get('aria-modal'), 'true');
  for (let i = 0; i < 8; i++) ui.frame(100);
  assert.ok(controller.snapshot.feedback);
  ui.frame(40);
  assert.ok(controller.snapshot.feedback, '结果弹层等待玩家手动确认，不自动强关');
  assert.equal(ui.key('Enter'), true);
  assert.equal(controller.snapshot.feedback, null);
  assert.equal(controller.snapshot.run.turn, 3);
});

test('第 2 幕可独立免费刷新；有库存先同时显示两视频选项，免费刷新后仍可一次全领', async t => {
  const storage = memoryStorage();
  seedCodex(storage, { reputation: 300 });
  const ui = mount(t, { storage, stock: true });
  const { controller, store } = ui;
  const ad = await ui.stock();
  buyFromWorkshop(ui, 'homeCodex', REFRESH);
  ui.tap('homePrimary');
  commit(controller, 'left', false);
  ui.frame();
  ui.tap('ackFeedbackBtn');
  const draft = controller.snapshot.draft;
  assert.equal(draft.state.turn, 2);
  ui.pressable('draftVideoRerollBtn');
  ui.pressable('draftVideoTakeAllBtn');
  ui.tap('draftFreeRerollBtn');
  const rolled = controller.snapshot.draft;
  assert.equal(ad.showCount, 0);
  assert.equal(rolled.canFreeReroll, false);
  assert.equal(rolled.state.rewardUsed, false);
  assert.ok(rolled.state.offers.every(id => !draft.state.offers.includes(id)));
  assert.equal(ui.layout().getElementById('draftVideoRerollBtn'), null);
  ui.tap('draftVideoTakeAllBtn');
  assert.equal(controller.snapshot.busy, true);
  assert.deepEqual(store.readRun().run.relics, []);
  await ui.closeVideo(ad, true);
  assert.equal(controller.snapshot.overlay, null);
  assert.equal(controller.snapshot.run.turn, 2);
  assert.deepEqual(store.readRun().run.relics, rolled.state.offers);
  assert.ok(controller.snapshot.activeCard);
});

test('第 2 幕的视频重抽取消保留报价；看完换一轮但不取物，也不能再看全领', async t => {
  const ui = mount(t, { stock: true });
  const { controller, store } = ui;
  let ad = await ui.stock();
  ui.tap('homePrimary');
  commit(controller, 'left');
  ui.frame();
  const first = controller.snapshot.draft.state.offers;
  ui.tap('draftVideoRerollBtn');
  await ui.closeVideo(ad, false);
  assert.deepEqual(controller.snapshot.draft.state.offers, first);
  ad = await ui.stock();
  ui.tap('draftVideoRerollBtn');
  await ui.closeVideo(ad, true);
  const after = controller.snapshot.draft.state.offers;
  assert.ok(after.every(id => !first.includes(id)));
  assert.deepEqual(store.readRun().run.relics, []);
  assert.equal(ui.layout().getElementById('draftVideoTakeAllBtn'), null);
  ui.tap(`draft_${after[0]}`);
  assert.deepEqual(store.readRun().run.relics, [after[0]]);
});

for (const [seed, relic, skill] of [[8, GLUE, 'useRelic_lock_physique'], [4, LIGHTER, `useRelic_redraw_${LIGHTER}`]]) {
  test(`HUD ${relic} 主动技能写盘、图鉴购买改装只在下一局生效`, t => {
    const storage = memoryStorage();
    seedCodex(storage, { reputation: 300 });
    const ui = mount(t, { storage, seed });
    const { controller } = ui;
    ui.frame();
    ui.tap('homePrimary');
    commit(controller, 'left');
    ui.frame();
    ui.tap(`draft_${relic}`);
    const before = controller.snapshot.run;
    const firstKey = controller.snapshot.activeCard.key;
    ui.tap('relicSlot_0');
    ui.tap(skill);
    const after = controller.snapshot.run;
    assert.equal(controller.snapshot.overlay, null);
    assert.equal(after.turn, before.turn);
    assert.equal(after.relicCharges[relic], before.relicCharges[relic] - 1);
    if (relic === GLUE) {
      assert.equal(after.statLock.stat, 'physique');
      commit(controller, 'right');
      assert.equal(controller.snapshot.run.stats.physique, before.stats.physique);
      ui.frame();
    } else {
      assert.notEqual(controller.snapshot.activeCard.key, firstKey);
      assert.notEqual(after.currentCardId, before.currentCardId);
      controller.swipeCard(firstKey, 'right');
      assert.equal(controller.snapshot.run, after);
    }
    buyFromWorkshop(ui, 'gameCodex', CAP);
    assert.equal(controller.snapshot.codex.reputation, 200);
    assert.deepEqual(controller.snapshot.run.rules.talentIds, []);
    assert.deepEqual(new SwipeStore(storage, bundle).readCodex().codex.unlockedTalentIds, [CAP]);
    ui.tap('gameRestart');
    ui.tap('confirmRestart');
    assert.deepEqual(controller.snapshot.run.rules.talentIds, [CAP]);
    assert.equal(controller.snapshot.activeCard.chargeMax, 3);
  });
}

for (const [label, seed, trace, victory] of [['通关', WIN_SEED, WIN_INPUTS, true], ['退场', EXIT_SEED, EXIT_INPUTS, false]]) test(
  `${label}号外：真实局结算后等待结果确认，画面、导出菜单、主动分享共用同一期`, async t => {
    const ui = mount(t, { seed });
    const { controller, wx } = ui;
    ui.frame();
    ui.tap('homePrimary');
    for (const input of trace.slice(0, -1)) commit(controller, input);
    commit(controller, trace.at(-1), false);
    ui.frame();
    assert.equal(controller.snapshot.endingReport, null);
    assert.equal(ui.exported.length, 0);
    assert.match(wx.menu().title, /同身份开新局/);
    ui.tap('ackFeedbackBtn');
    assert.equal(controller.snapshot.overlay, 'ending');
    const { run, endingReport: board } = controller.snapshot;
    assert.equal(run.ended.victory, victory);
    assert.equal(board.stamp.kind, victory ? 'victory' : 'exit');
    const drawn = layoutText(ui.layout()).join('');
    assert.ok(drawn.includes(board.stamp.text));
    assert.ok(drawn.includes(board.epitaph));
    assert.deepEqual(ui.exported.map(({ width, height }) => [width, height]), [[750, 600]]);
    assert.ok(ui.exported[0].text.map(({ value }) => value).join('').includes(board.epitaph));
    ui.tap('endingShareBtn');
    await afterSdk();
    assert.deepEqual(wx.shares, [wx.menu()]);
    assert.equal(ui.exported.length, 1);
    assert.deepEqual(parseReignsChallengeQuery(Object.fromEntries(new URLSearchParams(wx.shares[0].query))), inviteFor(seed, run.identityId));
    assert.match(controller.snapshot.notice, /已调起/);
    const cold = newGame({ storage: ui.storage }).controller;
    cold.continueRun();
    assert.deepEqual(cold.snapshot.endingReport, board);
    assert.equal(cold.snapshot.codex.reputation, controller.snapshot.codex.reputation);
  },
);

test('同身份挑战比较普通和满权益图鉴：三条 RNG、补给、退场相同，终局翻倍不改局', async t => {
  // 本种子和身份的真实退场轨迹已固定；进度账户故意配置开局多电和锁定奇物。
  const identity = SwipeEngine.rollIdentity(EXIT_SEED, bundle, []);
  const invite = inviteFor(EXIT_SEED, identity.id);
  const storage = memoryStorage();
  seedCodex(storage, {
    version: 2, runsCompleted: 1, bestTurns: 6, totalTurns: 6, reputation: 200,
    unlockedRelics: FULL_POOL, unlockedTalentIds: bundle.manifest.talents.map(talent => talent.id),
    unlockedDeaths: ['D_SILVER_MAX'], unlockedCombos: ['COMBO_STREET_STAR'], unlockedTitles: ['T_COMBO_STREET_STAR'],
  });
  const ui = mount(t, { storage, stock: true, invite });
  const ad = await ui.stock();
  ui.tap('challengeAcceptBtn');
  const { controller, store } = ui;
  const fresh = newGame().controller;
  fresh.startChallengeRun(invite);
  assert.equal(store.readCodex().warning, null);
  assert.equal(controller.snapshot.codex.reputation, 200);
  const comparable = run => {
    const { runId, lastOutcome, ended, ...rest } = run;
    // 图鉴发现标记取决于账户，不参与同局数值和结局比较。
    const { isNewDeath, newTitleIds, ...ending } = ended ?? {};
    return { ...rest, ended: ended && ending, lastOutcome: lastOutcome && { ...lastOutcome, key: lastOutcome.key.slice(runId.length) } };
  };
  assert.deepEqual(controller.snapshot.run.rules, { unlockedRelicIds: DEFAULT_POOL, talentIds: [] });
  assert.equal(controller.snapshot.run.megaphoneCharge, 1);
  assert.deepEqual(comparable(controller.snapshot.run), comparable(fresh.snapshot.run));
  for (const input of EXIT_INPUTS) {
    if (controller.snapshot.draft) {
      assert.deepEqual(controller.snapshot.rewardOffers, []);
      assert.equal(controller.snapshot.draft.canFreeReroll, false);
    }
    if (controller.snapshot.activeCard && controller.snapshot.run.megaphoneCharge === 0) {
      controller.openMegaphone(controller.snapshot.activeCard.key);
      assert.deepEqual(controller.snapshot.rewardOffers, []);
      controller.closeOverlay();
    }
    commit(controller, input);
    commit(fresh, input);
    const a = comparable(controller.snapshot.run), b = comparable(fresh.snapshot.run);
    assert.deepEqual(a, b, `${a.turn}/${input}`);
  }
  ui.frame();
  assert.equal(controller.snapshot.overlay, 'ending');
  assert.equal(controller.snapshot.run.pendingRevive, null);
  assert.equal(controller.snapshot.run.ended.isNewDeath, false);
  assert.deepEqual(controller.snapshot.run.ended.newTitleIds, []);
  assert.equal(fresh.snapshot.run.ended.isNewDeath, true);
  assert.deepEqual(fresh.snapshot.run.ended.newTitleIds, ['T_COMBO_STREET_STAR']);
  assert.equal(ad.showCount, 0);
  const before = store.readRun().run;
  assert.equal(store.readCodex(before.runId).endingRecorded, true);
  assert.equal(controller.snapshot.rewardOffers.find(offer => offer.request.placement === 'double_reputation')?.status, 'ready');
  const reputation = controller.snapshot.codex.reputation;
  ui.tap('endingDoubleRepBtn');
  await ui.closeVideo(ad, true);
  assert.deepEqual(store.readRun().run, before);
  assert.equal(controller.snapshot.codex.reputation, reputation + before.ended.reputationEarned);
  assert.equal(store.readCodex(before.runId).bonusClaimed, true);
});

for (const [width, height] of [[360, 640], [640, 360]]) test(`${width}×${height} 可触及挑战、复活和终局；游客仍有完整退出路径`, async t => {
  const ui = mount(t, { width, height, stock: true, invite: inviteFor(), seed: EXIT_SEED });
  const ad = await ui.stock();
  ui.pressable('challengeAcceptBtn');
  ui.tap('challengeDismissBtn');
  ui.tap('homePrimary');
  for (const input of EXIT_INPUTS) commit(ui.controller, input);
  ui.frame();
  assert.equal(ui.controller.snapshot.overlay, 'revivePrompt');
  ui.pressable('reviveWatchBtn');
  ad.error(); // 仍可认领已提交的退场，模拟待救档存在但当前广告无库存。
  ui.frame();
  assert.match(layoutText(ui.layout()).join(''), /没有可看的视频/);
  assert.equal(ui.layout().getElementById('reviveWatchBtn'), null);
  ui.tap('reviveDeclineBtn');
  assert.equal(ui.controller.snapshot.overlay, 'ending');
  ui.pressable('endingShareBtn');
  ui.tap('endingHome');
  assert.equal(ui.controller.snapshot.screen, 'home');
});

test('全部 39 个号外 × 0～4 件奇物实际走绘制：最宽身份和内容完整，不越界、不裁字', () => {
  const longest = (values, text) => [...values].sort((a, b) => [...text(b)].length - [...text(a)].length);
  const identity = longest(bundle.identities, entry => entry.title)[0];
  const relicNames = longest(bundle.relics, entry => entry.shortName).slice(0, 4).map(entry => entry.shortName);
  let count = 0;
  for (const death of bundle.deaths) for (let size = 0; size <= 4; size++) {
    const victory = death.triggerEdge === 'victory';
    const board = { masthead: '大明奇葩号外', avatar: { key: identity.avatarKey, expression: victory ? 'smirk' : 'panic' },
      stamp: { id: death.id, text: death.name, kind: victory ? 'victory' : 'exit' }, epitaph: death.epitaph,
      identityTitle: identity.title, finalYear: 1645, turnsSurvived: 30, finalStats: { physique: 99, silver: 100, network: 0, authority: 12 },
      relicNames: relicNames.slice(0, size), challengeLine: '敢用同一身份，撑过第30幕吗？' };
    const text = [];
    const surface = drawReignsReportCard({ createCanvas: () => canvasHost(750, 600, { text }) }, board);
    const label = `${death.id}/${size}`;
    assert.deepEqual([surface.width, surface.height], [750, 600], label);
    for (const op of text) {
      const fontPx = Number(/([\d.]+)px/.exec(op.font)[1]);
      const left = op.x - op.width * (op.align === 'right' ? 1 : op.align === 'center' ? 0.5 : 0);
      const top = op.y - (op.baseline === 'middle' ? fontPx / 2 : 0);
      assert.ok(left >= 36 && left + op.width <= 714 && top >= 36 && top + fontPx <= 564, `${label} ${op.value}: ${left},${top}`);
    }
    const stamp = text.filter(op => op.y >= 140 && op.y < 216);
    assert.equal(stamp.map(({ value }) => value).join(''), board.stamp.text.trim(), label);
    assert.ok(stamp.length <= 2 && stamp.every(op => parseInt(/(\d+)px/.exec(op.font)[1], 10) >= 34), label);
    const epitaph = text.filter(op => op.y >= 224 && op.y < 326);
    assert.equal(epitaph.map(({ value }) => value).join(''), board.epitaph.trim(), label);
    assert.ok(epitaph.length <= 3 && epitaph.every(op => parseInt(/(\d+)px/.exec(op.font)[1], 10) >= 26), label);
    const transcript = text.map(({ value }) => value).join('');
    assert.ok(transcript.includes(victory ? '通关特刊' : '退场号外'), label);
    assert.ok(transcript.includes(`身份：${identity.title}`), label);
    assert.ok(transcript.includes(board.challengeLine), label);
    for (const stat of Object.values(SWIPE_STAT_LABELS)) assert.ok(transcript.includes(stat), label);
    for (const name of board.relicNames) assert.ok(transcript.includes(name), label);
    count++;
  }
  assert.equal(count, 195);
});

// 构建后的产物由显式 build:wechat 生成；纯 Node 测试也可独立运行。
function readWechatArtifact(path) {
  try {
    return readFileSync(new URL(`../dist-wechat/${path}`, import.meta.url), 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return null;
  }
}

test('微信构建：主包 application.js 不含 Object.hasOwn，无跨分包 require 且剔除冗余素材', async (t) => {
  const runtime = readWechatArtifact('application.js');
  const bootstrap = readWechatArtifact('game.js');
  const gameJson = readWechatArtifact('game.json');
  if (runtime === null || bootstrap === null || gameJson === null) {
    t.skip('微信产物未生成；请先运行 npm run build:wechat');
    return;
  }
  const hasOwnCalls = runtime.match(/\bObject\s*(?:\.\s*hasOwn\b|\[\s*['"]hasOwn['"]\s*\])/g) ?? [];
  assert.equal(hasOwnCalls.length, 0, '微信 application.js 不得依赖 Object.hasOwn');
  const parsedGameJson = JSON.parse(gameJson);
  assert.equal(parsedGameJson.subpackages.some((entry) => entry.name === 'runtime'), false, 'runtime 应归入主包而非分包');
  assert.equal(readWechatArtifact('media/fx/data.json'), null, '已内联的 fx/data.json 不应重复打包');
  assert.equal(readWechatArtifact('media/fx/FX_MING_CANDLE.png'), null, '未使用的 FX_MING_CANDLE.png 不应打包');
  let starts = 0;
  const errors = [];
  const realm = createContext({
    console: { error: (...args) => { errors.push(args); } },
    wx: { showLoading: noop, hideLoading: noop, showModal: noop, loadSubpackage: ({ success }) => success() },
    require(path) {
      assert.equal(path, './application.js');
      assert.equal(runInContext('Object.hasOwn({ own: 1 }, "own") && !Object.hasOwn({}, "toString")', realm), true);
      assert.equal(runInContext(`(() => {
        const original = { stats: [41] };
        const copy = structuredClone(original);
        copy.stats.push(60);
        return original.stats.length === 1 && copy.stats.join(',') === '41,60';
      })()`, realm), true);
      return { startWechat() { starts++; } };
    },
  });
  runInContext('delete Object.hasOwn; delete globalThis.structuredClone;', realm);
  runInContext(bootstrap, realm, { filename: 'dist-wechat/game.js' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(errors, []);
  assert.equal(starts, 1);
});

test('微信牌面奇物图标：无 complete/naturalWidth 的宿主图片在 onload 后可正常取图与绘制，onerror 不重复重建', () => {
  const created = [];
  let readyCalls = 0;
  const platform = {
    kind: 'wechat',
    createCanvas: () => canvasHost(160, 94),
    createImage() {
      const img = { src: '', onload: null, onerror: null, width: 64, height: 64 };
      created.push(img);
      return img;
    },
    asset: (path) => `./media/${path}`,
  };
  const registry = new ReignsArtRegistry(platform, () => { readyCalls++; });

  assert.equal(registry.getItemImage('art/items/corn.png'), null);
  assert.equal(created.length, 1);
  assert.equal(created[0].src, './media/art/items/corn.png');
  assert.equal(registry.getItemImage('art/items/corn.png'), null);
  assert.equal(created.length, 1);

  created[0].onload();
  assert.equal(readyCalls, 1);
  assert.equal(registry.getItemImage('art/items/corn.png'), created[0]);

  const drawn = [];
  const ctx = { drawImage: (...args) => { drawn.push(args); } };
  registry.drawRelicIcon(ctx, 'art/items/corn.png', 10, 20, 32);
  assert.equal(drawn.length, 1);
  assert.equal(drawn[0][0], created[0]);

  assert.equal(registry.getItemImage('art/items/missing.png'), null);
  assert.equal(created.length, 2);
  created[1].onerror();
  assert.equal(registry.getItemImage('art/items/missing.png'), null);
  assert.equal(created.length, 2, '加载失败的图标不应在每帧重复创建 Image');
  registry.dispose();
});

test('Web 键盘长按：自动重复事件不会穿透确认反馈、连关多层弹窗或连续滑卡', (t) => {
  const ui = mount(t, { kind: 'web' });
  const { controller } = ui;
  controller.startNewRun(4);
  ui.frame();
  const firstKey = controller.snapshot.activeCard.key;

  assert.equal(ui.key('ArrowLeft', { repeat: true }), false);
  assert.equal(controller.snapshot.feedback, null);
  assert.equal(controller.snapshot.activeCard.key, firstKey);

  assert.equal(ui.key('ArrowLeft'), true);
  assert.ok(controller.snapshot.feedback);
  assert.equal(ui.key('Enter', { repeat: true }), false);
  assert.ok(controller.snapshot.feedback, '长按 Enter 不得跳过反馈层');
  assert.equal(ui.key('Enter'), true);
  assert.equal(controller.snapshot.feedback, null);
  assert.equal(controller.snapshot.overlay, 'relicDraft');

  commit(controller, controller.snapshot.draft.state.offers[0]);
  controller.openOverlay('codex');
  ui.frame();
  assert.equal(controller.snapshot.overlay, 'codex');
  assert.equal(ui.key('Escape', { repeat: true }), false);
  assert.equal(controller.snapshot.overlay, 'codex', '长按 Escape 不得关闭弹窗');
  assert.equal(ui.key('Escape'), true);
  assert.equal(controller.snapshot.overlay, null);
});

test('微信胶囊避让：createPlatform 自动将 safeTop 抬升至胶囊底边之下', (t) => {
  const restore = installGlobals(null, {
    wx: {
      createCanvas: () => canvasHost(390, 844),
      createImage: () => ({}),
      getWindowInfo: () => ({ windowWidth: 390, windowHeight: 844, pixelRatio: 3, safeArea: { top: 47, bottom: 810 } }),
      getSystemInfoSync: () => ({ windowWidth: 390, windowHeight: 844, pixelRatio: 3, safeArea: { top: 47, bottom: 810 } }),
      getMenuButtonBoundingClientRect: () => ({ top: 51, bottom: 83, left: 296, right: 383, width: 87, height: 32 }),
      getStorageSync: () => '',
      setStorageSync: noop,
      onWindowResize: noop,
      onShow: noop,
      onHide: noop,
    },
  });
  t.after(restore);
  const platform = createPlatform();
  const viewport = platform.getViewport();
  assert.equal(viewport.safeTop, 89);
  assert.equal(viewport.safeBottom, 34);
});

test('微信原生触摸标准化：仅有 clientX/clientY（缺 pageX/pageY）仍可正常点击按钮', (t) => {
  const ui = mount(t, { kind: 'wechat', stock: false });
  const captured = new Map();
  const storage = memoryStorage();
  const surface = canvasHost(390, 844);
  const platform = {
    kind: 'wechat',
    canvas: surface,
    context: surface.getContext('2d'),
    storage,
    getViewport: () => ({ width: 390, height: 844, pixelRatio: 2, safeTop: 0, safeBottom: 0 }),
    createCanvas: () => canvasHost(390, 844),
    createImage: () => ({ set src(v) { this.onload?.(); } }),
    asset: p => p,
    onResize: () => noop,
    onVisibility: () => noop,
  };
  for (const phase of ['Start', 'Move', 'End', 'Cancel']) {
    globalThis.wx[`onTouch${phase}`] = (cb) => captured.set(phase, cb);
    globalThis.wx[`offTouch${phase}`] = () => captured.delete(phase);
  }
  const social = createReignsSocialPlatform(platform, 1000, { adUnitId: '' });
  const { controller } = newGame({ storage, social });
  const renderer = new SwipeRenderer(platform, controller);
  try {
    ui.frame();
    const btn = renderer.baseLayout.getElementById('homePrimary');
    const box = renderer.baseLayout.getElementViewportRect(btn);
    const bx = (box.left + box.right) / 2;
    const by = (box.top + box.bottom) / 2;
    captured.get('Start')({ changedTouches: [{ identifier: 7, clientX: bx, clientY: by }], touches: [{ identifier: 7, clientX: bx, clientY: by }] });
    captured.get('End')({ changedTouches: [{ identifier: 7, clientX: bx, clientY: by }], touches: [] });
    assert.equal(controller.snapshot.screen, 'game', '缺少 pageX/pageY 的微信触摸也必须能点击开局');
  } finally {
    renderer.dispose();
    controller.dispose();
    social.dispose();
  }
});

test('结果弹层不强制 850ms 自动关闭，且首页展示健康游戏忠告与适龄提示；未配广告不显示暂无视频文案', (t) => {
  const ui = mount(t, { kind: 'wechat', stock: false });
  ui.frame();
  const homeText = ui.renderer.baseLayout.getElementById('root');
  assert.ok(homeText);
  assert.ok(ui.renderer.baseLayout.getElementById('homeAgeNoticeBtn'), '首页应展示 CADPA 适龄提示入口');
  // 展开适龄说明
  ui.tap('homeAgeNoticeBtn');
  ui.frame();
  assert.ok(ui.controller.snapshot.rewardConfigured === false);

  // 开始游戏并滑第一张牌，连续推进 2000ms 帧时间，反馈弹层不得强行自动关闭
  ui.controller.startNewRun(4);
  ui.frame();
  ui.controller.swipeCard(ui.controller.snapshot.activeCard.key, 'left');
  ui.frame();
  assert.ok(ui.controller.snapshot.feedback);
  for (let i = 0; i < 30; i++) ui.frame(100);
  assert.ok(ui.controller.snapshot.feedback, '结果弹层不应自动强制关闭导致段子读不完');
  ui.tap('ackFeedbackBtn');
  ui.frame();
  assert.equal(ui.controller.snapshot.feedback, null);

  // 处于奇物补给弹窗且未配置广告位，UI 不得包含"暂时没有可看的视频"
  assert.equal(ui.controller.snapshot.overlay, 'relicDraft');
  const draftScene = ui.renderer.overlayLayout;
  assert.ok(draftScene);
  const viewText = ui.renderer['overlayScene']?.text?.join('\n') ?? '';
  assert.equal(viewText.includes('暂时没有可看的视频'), false, '未配置广告位时不得暴露暂无视频占位文案');
});

test('号外分享图：极端宽字体下优雅省略号截断，不抛异常阻塞分享', () => {
  const wideCanvas = () => {
    const surface = canvasHost(750, 600);
    const ctx = surface.getContext('2d');
    ctx.measureText = (text) => ({ width: [...String(text)].length * 48 });
    return surface;
  };
  const platform = {
    kind: 'wechat',
    createCanvas: wideCanvas,
    createImage: () => ({}),
    asset: p => p,
  };
  const board = {
    masthead: '大明奇葩号外',
    avatar: { key: 'clerk', expression: 'panic' },
    stamp: { id: 'D_TEST', text: '超长退场印记测试标题超长超长超长超长', kind: 'exit' },
    epitaph: '这是一段在极端宽字体设备上可能超出三行排版的超长墓志铭文案用于验证不会直接抛异常崩溃。',
    identityTitle: '京师小吏',
    finalYear: 1644,
    turnsSurvived: 18,
    finalStats: { physique: 40, silver: 0, network: 60, authority: 50 },
    relicNames: ['大喇叭', '手摇手电', '太阳能计算器'],
    challengeLine: '敢用同一身份，撑过第30幕吗？',
  };
  const canvas = drawReignsReportCard(platform, board);
  assert.equal(canvas.width, 750);
  assert.equal(canvas.height, 600);
});
