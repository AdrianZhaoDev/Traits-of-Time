import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { createContext, runInContext } from 'node:vm';
import { SwipeController } from '../src/reigns/controller.ts';
import { getReignsMingContent } from '../src/reigns/loader.ts';
import { SwipeStore } from '../src/reigns/store.ts';
import { SwipeViewBuilder } from '../src/reigns/view.ts';

function installGlobals(values) {
  const descriptors = Object.entries(values).map(([key, value]) => {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
    return [key, previous];
  });
  return () => {
    for (const [key, previous] of descriptors) {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else delete globalThis[key];
    }
  };
}

// 与 advance-safety 一样用 ESM facade 接入真实 Layout，只替换宿主绘制和输入。
const require = createRequire(import.meta.url);
const restoreWindow = installGlobals({ window: { devicePixelRatio: 1 } });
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

const { bundle } = getReignsMingContent();
const starterRelics = bundle.relics.filter((relic) => relic.unlockCost === 0).map((relic) => relic.id);
const WINNING_SEED = 0;
// 种子 0 的真实内容通关回放；L/R 为滑牌，M 为先激活再喊话。
const WINNING_INPUTS = 'LLLMLLLLLRRLLLLLLRRRRLMLRRRRMR';
const DRAFT_PICKS = new Map([
  [0, 'CARD_MODERN_CORN'],
  [6, 'CARD_MODERN_GLUE'],
  [14, 'CARD_MODERN_FLASHLIGHT'],
]);

function memoryStorage() {
  const bytes = new Map();
  return {
    getItem(key) { return bytes.get(key) ?? null; },
    setItem(key, value) { bytes.set(key, value); },
  };
}

function newController(storage = memoryStorage()) {
  return new SwipeController(bundle, new SwipeStore(storage, bundle.manifest.content_version, starterRelics));
}

test('真实内容：确定性开局、两次补给、时代 Boss、喇叭、冷读档与通关重开', () => {
  const storage = memoryStorage();
  let resumed = newController(storage);
  const continuous = newController();
  for (const controller of [resumed, continuous]) {
    assert.equal(controller.snapshot.screen, 'home');
    assert.equal(controller.snapshot.saveStatus, 'empty');
    controller.startNewRun(WINNING_SEED);
    assert.equal(controller.snapshot.screen, 'identity');
    assert.equal(controller.snapshot.rolledIdentity.id, 'ID_JIANGNAN_GENTRY');
    controller.confirmIdentity();
  }

  function operate(action) {
    action(resumed);
    action(continuous);
    assert.deepEqual(resumed.snapshot.run, continuous.snapshot.run);
    assert.deepEqual(resumed.snapshot.activeCard, continuous.snapshot.activeCard);
  }

  function reload() {
    const before = resumed.snapshot;
    resumed = newController(storage);
    assert.equal(resumed.snapshot.screen, 'home');
    assert.equal(resumed.snapshot.saveStatus, 'ready');
    resumed.continueRun();
    assert.equal(resumed.snapshot.screen, 'game');
    assert.equal(resumed.snapshot.overlay, before.overlay);
    assert.deepEqual(resumed.snapshot.run, before.run);
    assert.deepEqual(resumed.snapshot.activeCard, before.activeCard);
  }

  assert.equal(WINNING_INPUTS.length, bundle.manifest.total_cards_target);
  const bosses = [];
  const drafts = [];
  for (const [index, input] of Array.from(WINNING_INPUTS).entries()) {
    const turn = index + 1;
    if (resumed.snapshot.overlay === 'relicDraft') {
      const { run } = resumed.snapshot;
      drafts.push(run.turn);
      assert.deepEqual([...run.draftOffers].sort(), starterRelics.filter((id) => !run.relics.includes(id)).sort());
      assert.equal(resumed.snapshot.activeCard, null);
      reload();
      operate((controller) => controller.pickDraftRelic(DRAFT_PICKS.get(run.turn)));
      assert.equal(resumed.snapshot.overlay, null);
      assert.equal(resumed.snapshot.run.cardHistory.length, turn);
    }

    const { run, activeCard } = resumed.snapshot;
    assert.equal(run.turn, turn);
    assert.ok(activeCard, `第 ${turn} 幕必须有可操作的牌`);
    if (activeCard.card.isBoss) bosses.push({ turn, card_id: activeCard.card.id, year: run.year, act: run.act });
    if (input === 'M') {
      assert.ok(activeCard.canUseMegaphone);
      operate((controller) => controller.activateMegaphone());
      assert.equal(resumed.snapshot.activeCard.megaphoneActive, true);
      assert.equal(resumed.snapshot.activeCard.card.id, activeCard.card.id);
      assert.equal(resumed.snapshot.run.megaphoneCharge, run.megaphoneCharge);
      if (turn === 4) reload();
      operate((controller) => controller.useMegaphoneChoice());
      assert.equal(resumed.snapshot.run.megaphoneCharge, run.megaphoneCharge - 1);
      assert.equal(resumed.snapshot.run.usedMegaphoneCount, run.usedMegaphoneCount + 1);
      assert.equal(resumed.snapshot.run.megaphoneActiveThisCard, false);
    } else {
      operate((controller) => controller.swipeCard(input === 'L' ? 'left' : 'right'));
    }
  }
  assert.deepEqual(drafts, [0, 6, 14]);
  assert.deepEqual(bosses, bundle.manifest.boss_schedule);
  assert.equal(resumed.snapshot.overlay, 'ending');
  assert.equal(resumed.snapshot.activeCard, null);
  const { isNewDeath, ...ending } = resumed.snapshot.run.ended;
  assert.equal(isNewDeath, true);
  assert.equal(ending.victory, true);
  assert.equal(ending.deathId, 'D_VICTORY_1645');
  assert.equal(ending.turnsSurvived, 30);
  assert.equal(ending.finalYear, 1645);
  assert.deepEqual(ending.relicIds, [...DRAFT_PICKS.values()]);
  const { codex } = resumed.snapshot;
  assert.equal(codex.runsCompleted, 1);
  assert.equal(codex.victories, 1);
  assert.equal(codex.reputation, 60);
  assert.deepEqual(codex.unlockedDeaths, [ending.deathId]);

  resumed = newController(storage);
  const previousRun = resumed.snapshot.run;
  resumed.continueRun();
  assert.equal(resumed.snapshot.overlay, 'ending');
  // 新解锁提示只在首次记入图鉴时展示，持久化的是结算和图鉴记录。
  const { isNewDeath: _badge, ...restoredEnding } = resumed.snapshot.run.ended;
  assert.deepEqual(restoredEnding, ending);
  assert.deepEqual(resumed.snapshot.codex, codex);

  const restartSeed = 1;
  resumed.startNewRun(restartSeed);
  assert.equal(resumed.snapshot.overlay, 'restart');
  resumed.closeOverlay();
  assert.equal(resumed.snapshot.overlay, 'ending');
  assert.deepEqual(newController(storage).snapshot.run, previousRun);
  resumed.startNewRun(restartSeed);
  resumed.confirmRestart();
  assert.equal(resumed.snapshot.screen, 'identity');
  assert.deepEqual(newController(storage).snapshot.run, previousRun);
  resumed.confirmIdentity();
  assert.equal(resumed.snapshot.overlay, 'relicDraft');
  assert.equal(resumed.snapshot.run.seed, restartSeed);
  assert.notEqual(resumed.snapshot.run.runId, previousRun.runId);
  assert.equal(resumed.snapshot.run.ended, null);
  assert.deepEqual(resumed.snapshot.run.relics, []);
  reload();
  assert.deepEqual(resumed.snapshot.codex, codex);
});

function viewSnapshots() {
  const controller = newController();
  const states = { home: controller.snapshot };
  controller.startNewRun(WINNING_SEED);
  states.identity = controller.snapshot;
  controller.confirmIdentity();
  states.draft = controller.snapshot;
  for (const [index, input] of Array.from(WINNING_INPUTS).entries()) {
    const { run } = controller.snapshot;
    if (run.draftOffers) controller.pickDraftRelic(DRAFT_PICKS.get(run.turn));
    if (index === 13) states.game = controller.snapshot;
    if (input === 'M') {
      controller.activateMegaphone();
      if (index >= 13) states.shout ??= controller.snapshot;
      controller.useMegaphoneChoice();
    } else controller.swipeCard(input === 'L' ? 'left' : 'right');
  }
  states.ending = controller.snapshot;
  controller.goHome();
  states.savedHome = controller.snapshot;
  for (const overlay of ['codex', 'sound', 'restart', 'saveFailure']) {
    states[overlay] = { ...states.game, overlay };
  }
  states.relicDetail = { ...states.game, overlay: 'relicDetail', selectedRelicDetailId: states.game.run.relics[0] };
  return states;
}

function freezeData(value) {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freezeData(child);
    Object.freeze(value);
  }
  return value;
}

function recordingPort(initialSnapshot) {
  const calls = [];
  const listeners = new Set();
  let snapshot = freezeData(structuredClone(initialSnapshot));
  const controller = Object.freeze({
    get snapshot() { return snapshot; },
    subscribe(listener) {
      listeners.add(listener);
      listener(snapshot, null);
      return () => { listeners.delete(listener); };
    },
    ...Object.fromEntries([
      'startNewRun', 'continueRun', 'confirmIdentity', 'pickDraftRelic', 'swipeCard', 'activateMegaphone',
      'useMegaphoneChoice', 'openRelicDetail', 'openOverlay', 'closeOverlay', 'requestRestart',
      'confirmRestart', 'retryStorage', 'goHome', 'notify',
    ].map((name) => [name, (...args) => { calls.push([name, ...args]); }])),
  });
  return {
    controller,
    calls,
    publish(next) {
      snapshot = freezeData(structuredClone(next));
      for (const listener of listeners) listener(snapshot, null);
    },
  };
}

const noop = () => {};

function headlessCanvas(width, height, translations) {
  const canvas = Object.assign(new EventTarget(), {
    width, height, style: {}, setPointerCapture: noop,
    getBoundingClientRect: () => ({ left: 0, top: 0, width, height }),
  });
  const context = new Proxy({
    canvas,
    font: '',
    measureText(text) {
      const size = Number(/([\d.]+)px/.exec(this.font)?.[1] ?? 16);
      return { width: Array.from(String(text)).length * size * 0.8 };
    },
    translate(x, y) { translations?.push([x, y]); },
    createLinearGradient: () => ({ addColorStop: noop }),
  }, { get: (target, key) => key in target ? target[key] : noop });
  canvas.getContext = () => context;
  return canvas;
}

function mountRenderer(t, port, width, height, kind = 'wechat') {
  const translations = [];
  const canvas = headlessCanvas(width, height, translations);
  const platform = {
    kind, canvas, context: canvas.getContext('2d'),
    getViewport: () => ({ width, height, pixelRatio: 2, safeTop: 0, safeBottom: 0 }),
    createCanvas: () => headlessCanvas(width, height),
    createImage: () => ({ set src(value) { this.onload?.(); } }),
    asset: (path) => path,
    storage: memoryStorage(),
    onResize: () => noop,
    onVisibility: () => noop,
  };
  const touches = new Map();
  const wx = { createInnerAudioContext: () => ({ play: noop, pause: noop, stop: noop, destroy: noop, onError: noop }) };
  for (const phase of ['Start', 'Move', 'End', 'Cancel']) {
    const name = `touch${phase.toLowerCase()}`;
    wx[`onTouch${phase}`] = (callback) => { touches.set(name, callback); };
    wx[`offTouch${phase}`] = () => { touches.delete(name); };
  }

  // 键盘绑定需要辅助功能根节点；Web 键盘测试只发送键，不推进绘制帧。
  const document = Object.assign(new EventTarget(), {
    getElementById: (id) => id === 'game-accessibility' ? { replaceChildren: noop } : null,
    createElement: () => ({ setAttribute: noop }),
  });
  class Audio extends EventTarget {
    async play() {}
    pause() {}
    removeAttribute() {}
    load() {}
  }
  const frames = new Map();
  let lastFrameId = 0;
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const restore = installGlobals({
    wx, document, Audio, window: new EventTarget(), matchMedia: undefined,
    requestAnimationFrame(callback) {
      frames.set(++lastFrameId, callback);
      return lastFrameId;
    },
    cancelAnimationFrame(id) { frames.delete(id); },
  });
  let renderer;
  t.after(() => {
    try { renderer?.dispose(); } finally { restore(); }
  });
  renderer = new SwipeRenderer(platform, port.controller);
  return {
    platform,
    renderer,
    drawFrame(elapsed = 16) {
      translations.length = 0;
      now += elapsed;
      for (const id of [...frames.keys()]) {
        const callback = frames.get(id);
        frames.delete(id);
        callback?.(now);
      }
      return translations[0]?.[0];
    },
    touch(name, x, y) {
      const point = { identifier: 1, clientX: x, clientY: y, pageX: x, pageY: y, timeStamp: now };
      const changedTouches = [point];
      const onScreen = name === 'touchstart' || name === 'touchmove';
      assert.ok(touches.has(name), `需要绑定 ${name} 回调`);
      touches.get(name)({ type: name, timeStamp: now, touches: onScreen ? changedTouches : [], changedTouches });
    },
    key(key) {
      const event = Object.assign(new Event('keydown', { cancelable: true }), { key });
      document.dispatchEvent(event);
      assert.equal(event.defaultPrevented, true, `键盘操作 ${key} 应被消费`);
    },
  };
}

const audio = { getSettings: () => ({ music: 0.45, effects: 0.65, ambience: 0.3 }) };

for (const [width, height, scrolls] of [[360, 640, false], [390, 844, false], [640, 360, true]]) {
  test(`${width}×${height}：游戏 HUD、滚动回退和 44 CSS px 命中高度`, (t) => {
    const states = viewSnapshots();
    const port = recordingPort(states.game);
    const { platform, renderer, drawFrame } = mountRenderer(t, port, width, height);
    const view = new SwipeViewBuilder(port.controller, audio, platform, noop);
    const logicalHeight = Math.round(750 * height / width);
    const minHitHeight = Math.ceil(44 * 750 / width);
    const { baseLayout, overlayLayout } = renderer;
    const statIds = ['physique', 'silver', 'network', 'authority'].map((stat) => `statCol_${stat}`);
    const gameIds = [...statIds, 'megaphoneBtn', 'relicSlot_0', 'relicSlot_1', 'relicSlot_2', 'cardStage'];
    for (const [screen, state] of Object.entries(states)) {
      port.publish(state);
      drawFrame();
      const overlay = Boolean(state.overlay);
      const layout = overlay ? overlayLayout : baseLayout;
      const scene = overlay
        ? view.overlay(port.controller.snapshot, logicalHeight, 0, 0)
        : view.base(port.controller.snapshot, logicalHeight, 0, 0);
      assert.ok(scene.actions.length, `${screen} 有可命中的控件`);
      for (const { id } of scene.actions) {
        const target = layout.getElementById(id);
        assert.ok(target, `${screen}/${id} 在布局树中有命中目标`);
        const { height: hitHeight } = target.layoutBox;
        assert.ok(hitHeight >= minHitHeight, `${screen}/${id} 命中高度 ${hitHeight} < ${minHitHeight}`);
      }
      if (screen === 'game' || screen === 'shout') {
        for (const id of gameIds) assert.ok(baseLayout.getElementById(id), `缺少主屏 ${id}`);
        const gameScroll = baseLayout.getElementById('gameScroll');
        if (scrolls) {
          assert.ok(gameScroll instanceof ScrollView);
          assert.deepEqual(scene.scrollIds, ['gameScroll']);
        } else {
          assert.ok(!gameScroll);
          assert.deepEqual(scene.scrollIds, []);
          const footer = baseLayout.getElementById('gameRestart');
          assert.ok(baseLayout.getElementViewportRect(footer).bottom <= height, '竖屏不滚动时也能触及底部重开按钮');
        }
      }
    }
  });
}

test('视图按钮只向控制器端口派发，不修改冻结的局内快照', () => {
  const states = viewSnapshots();
  const port = recordingPort(states.home);
  const platform = { getViewport: () => ({ width: 360 }), asset: (path) => path };
  const view = new SwipeViewBuilder(port.controller, audio, platform, noop);
  for (const [state, id] of [
    ['home', 'homePrimary'], ['savedHome', 'homePrimary'], ['identity', 'confirmIdentity'],
    ['draft', 'draft_CARD_MODERN_CORN'], ['game', 'megaphoneBtn'], ['game', 'relicSlot_0'],
    ['shout', 'useMegaphoneBtn'], ['game', 'gameRestart'], ['restart', 'cancelRestart'],
    ['restart', 'confirmRestart'], ['ending', 'endingHome'],
  ]) {
    port.publish(states[state]);
    const snapshot = port.controller.snapshot;
    const scene = snapshot.overlay ? view.overlay(snapshot, 1333, 0, 0) : view.base(snapshot, 1333, 0, 0);
    const control = scene.actions.find((action) => action.id === id);
    assert.ok(control && !control.disabled, `可操作的 ${state}/${id}`);
    control.invoke();
  }
  assert.deepEqual(port.calls, [
    ['startNewRun'], ['continueRun'], ['confirmIdentity'], ['pickDraftRelic', 'CARD_MODERN_CORN'],
    ['activateMegaphone'], ['openRelicDetail', 'CARD_MODERN_CORN'], ['useMegaphoneChoice'],
    ['requestRestart'], ['closeOverlay'], ['confirmRestart'], ['goHome'],
  ]);
});

test('微信触摸：短拖回到原位且不出牌，越阈值释放只派发一次左滑', (t) => {
  const port = recordingPort(viewSnapshots().game);
  const { renderer, touch, drawFrame } = mountRenderer(t, port, 360, 640);
  const restingX = drawFrame();
  assert.ok(Number.isFinite(restingX));
  const stage = renderer.baseLayout.getElementById('cardStage');
  const rect = renderer.baseLayout.getElementViewportRect(stage);
  const x = (rect.left + rect.right) / 2;
  const y = (rect.top + rect.bottom) / 2;
  touch('touchstart', x, y);
  touch('touchmove', x + 18, y);
  const shortDragX = drawFrame();
  assert.ok(shortDragX > restingX, '拖动中的前景牌应随手指移动');
  touch('touchend', x + 18, y);
  const snappingX = drawFrame(60);
  assert.ok(restingX < snappingX && snappingX < shortDragX, '松手后前景牌应向原位回弹');
  assert.equal(drawFrame(160), restingX);
  assert.deepEqual(port.calls, []);

  touch('touchstart', x, y);
  touch('touchmove', x - 90, y);
  assert.ok(drawFrame() < restingX);
  assert.deepEqual(port.calls, [], '未释放手指不得结算');
  touch('touchend', x - 90, y);
  drawFrame(160);
  assert.deepEqual(port.calls, [['swipeCard', 'left']]);
  drawFrame();
  assert.deepEqual(port.calls, [['swipeCard', 'left']], '后续帧不能重复结算');
});

test('Web 键盘：方向键和 m 只委托给控制器，等控制器发布已激活快照后才能喊话', (t) => {
  const { game, shout } = viewSnapshots();
  const port = recordingPort(game);
  const { key } = mountRenderer(t, port, 390, 844, 'web');
  key('ArrowLeft');
  key('ArrowRight');
  key('m');
  key('m');
  assert.deepEqual(port.calls, [
    ['swipeCard', 'left'], ['swipeCard', 'right'], ['activateMegaphone'], ['activateMegaphone'],
  ]);
  port.publish(shout);
  key('m');
  assert.deepEqual(port.calls.at(-1), ['useMegaphoneChoice']);
  assert.equal(port.calls.length, 5);
});

function readWechatArtifact(path) {
  try {
    return readFileSync(new URL(`../dist-wechat/${path}`, import.meta.url), 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return null;
  }
}

test('微信构建：应用包不含 Object.hasOwn，入口加载前已注入两项兼容兜底', async (t) => {
  const runtime = readWechatArtifact('runtime/application.js');
  const bootstrap = readWechatArtifact('game.js');
  if (runtime === null || bootstrap === null) {
    t.skip('微信产物未生成；请先运行 npm run build:wechat');
    return;
  }
  const hasOwnCalls = runtime.match(/\bObject\s*(?:\.\s*hasOwn\b|\[\s*['"]hasOwn['"]\s*\])/g) ?? [];
  assert.equal(hasOwnCalls.length, 0, '微信 application.js 不得依赖 Object.hasOwn');
  let starts = 0;
  const errors = [];
  const realm = createContext({
    console: { error: (...args) => { errors.push(args); } },
    wx: { showLoading: noop, hideLoading: noop, showModal: noop, loadSubpackage: ({ success }) => success() },
    require(path) {
      assert.equal(path, './runtime/application.js');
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
