import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { createContext, runInContext } from 'node:vm';
import { SwipeController } from '../src/reigns/controller.ts';
import { getReignsMingContent } from '../src/reigns/loader.ts';
import { createReignsSocialPlatform } from '../src/reigns/social.ts';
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
// Phase 2 种子 0：第 6 幕凑齐百工巧匠，随后抽出两张金卡。L/R 为滑牌，M 为激活后喊话。
const WINNING_INPUTS = 'LLRLLRMRRLLRLRMRRRLLRMRLLRLRRM';
const DRAFT_PICKS = new Map([
  [0, 'CARD_MODERN_GLUE'],
  [6, 'CARD_MODERN_FLASHLIGHT'],
  [14, 'CARD_MODERN_CORN'],
]);
const crafterCombo = bundle.combos.find(({ id }) => id === 'COMBO_MASTER_CRAFTER');
const crafterTitle = bundle.titles.find(({ id }) => id === 'T_COMBO_MASTER_CRAFTER');

function memoryStorage() {
  const bytes = new Map();
  return {
    getItem(key) { return bytes.get(key) ?? null; },
    setItem(key, value) { bytes.set(key, value); },
  };
}

function newController(storage = memoryStorage(), social, content = bundle) {
  return new SwipeController(content, new SwipeStore(storage, content.manifest.content_version, starterRelics), null, social);
}

function replayWinningInputs(controller, inputs = WINNING_INPUTS) {
  for (const input of inputs) {
    const { turn, draftOffers } = controller.snapshot.run;
    if (draftOffers) controller.pickDraftRelic(DRAFT_PICKS.get(turn));
    if (input === 'M') {
      controller.activateMegaphone();
      controller.useMegaphoneChoice();
    } else controller.swipeCard(input === 'L' ? 'left' : 'right');
  }
}

function winningController(storage, social) {
  const controller = newController(storage, social);
  controller.startNewRun(WINNING_SEED);
  controller.confirmIdentity();
  replayWinningInputs(controller);
  assert.equal(controller.snapshot.run.ended?.victory, true);
  return controller;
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
  assert.deepEqual(resumed.snapshot.run, continuous.snapshot.run);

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
      if (run.turn === 0) {
        assert.deepEqual(run.draftOffers, ['CARD_NATIVE_BOWL', 'CARD_MODERN_FLASHLIGHT', 'CARD_MODERN_GLUE']);
      } else {
        assert.deepEqual([...run.draftOffers].sort(), starterRelics.filter((id) => !run.relics.includes(id)).sort());
      }
      assert.equal(resumed.snapshot.activeCard, null);
      reload();
      operate((controller) => controller.pickDraftRelic(DRAFT_PICKS.get(run.turn)));
      assert.equal(resumed.snapshot.overlay, null);
      assert.equal(resumed.snapshot.run.cardHistory.length, turn);
      if (turn === 6) reload();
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
      if (turn === 7) reload();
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
  const { isNewDeath, newTitleIds, ...ending } = resumed.snapshot.run.ended;
  assert.equal(isNewDeath, true);
  assert.equal(ending.victory, true);
  assert.equal(ending.deathId, 'D_VICTORY_1645');
  assert.equal(ending.turnsSurvived, 30);
  assert.equal(ending.finalYear, 1645);
  assert.deepEqual(ending.relicIds, [...DRAFT_PICKS.values()]);
  assert.deepEqual(ending.activeCombos, [crafterCombo.id]);
  assert.ok(newTitleIds.includes(crafterTitle.id));
  assert.deepEqual(newTitleIds, ending.earnedTitles.map(({ id }) => id));
  const { codex } = resumed.snapshot;
  assert.equal(codex.runsCompleted, 1);
  assert.equal(codex.victories, 1);
  assert.equal(codex.reputation, 75);
  assert.deepEqual(codex.unlockedDeaths, [ending.deathId]);
  assert.deepEqual(codex.unlockedCombos, ending.activeCombos);
  assert.deepEqual(codex.unlockedTitles, newTitleIds);

  resumed = newController(storage);
  const previousRun = resumed.snapshot.run;
  resumed.continueRun();
  assert.equal(resumed.snapshot.overlay, 'ending');
  // 新解锁提示只在首次记入图鉴时展示，持久化的是结算和图鉴记录。
  const { isNewDeath: restoredDeathBadge, newTitleIds: restoredTitleBadges, ...restoredEnding } = resumed.snapshot.run.ended;
  assert.equal(restoredDeathBadge, false);
  assert.deepEqual(restoredTitleBadges, []);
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
      'useMegaphoneChoice', 'unlockRelic', 'openRelicDetail', 'openOverlay', 'closeOverlay', 'requestRestart',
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

function headlessCanvas(width, height, { translations, drawnText } = {}) {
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
    fillText(text) { drawnText?.push(String(text)); },
    createLinearGradient: () => ({ addColorStop: noop }),
  }, { get: (target, key) => key in target ? target[key] : noop });
  canvas.getContext = () => context;
  return canvas;
}

function mountRenderer(t, controllerOrFactory, width, height, kind = 'wechat', wechatHost = {}) {
  const translations = [];
  const drawnText = [];
  const canvas = headlessCanvas(width, height, { translations, drawnText });
  const platform = {
    kind, canvas, context: canvas.getContext('2d'),
    getViewport: () => ({ width, height, pixelRatio: 2, safeTop: 0, safeBottom: 0 }),
    createCanvas: () => headlessCanvas(width, height, { drawnText }),
    createImage: () => ({ set src(value) { this.onload?.(); } }),
    asset: (path) => path,
    storage: memoryStorage(),
    onResize: () => noop,
    onVisibility: () => noop,
  };
  const touches = new Map();
  const wx = { ...wechatHost, createInnerAudioContext: () => ({ play: noop, pause: noop, stop: noop, destroy: noop, onError: noop }) };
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
  const controller = typeof controllerOrFactory === 'function' ? controllerOrFactory(platform) : controllerOrFactory;
  renderer = new SwipeRenderer(platform, controller);

  function drawFrame(elapsed = 16) {
    translations.length = 0;
    drawnText.length = 0;
    now += elapsed;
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
    const onScreen = name === 'touchstart' || name === 'touchmove';
    assert.ok(touches.has(name), `需要绑定 ${name} 回调`);
    touches.get(name)({ type: name, timeStamp: now, touches: onScreen ? changedTouches : [], changedTouches });
  }

  function center(layout, id) {
    const target = layout.getElementById(id);
    assert.ok(target, `缺少触控目标 ${id}`);
    const { left, right, top, bottom } = layout.getElementViewportRect(target);
    return [(left + right) / 2, (top + bottom) / 2];
  }
  return {
    platform,
    controller,
    renderer,
    drawnText,
    drawFrame,
    touch,
    tap(id) {
      const layout = controller.snapshot.overlay ? renderer.overlayLayout : renderer.baseLayout;
      const [x, y] = center(layout, id);
      touch('touchstart', x, y);
      touch('touchend', x, y);
      drawFrame();
    },
    swipe(side) {
      const [x, y] = center(renderer.baseLayout, 'cardStage');
      const endX = x + (side === 'left' ? -90 : 90);
      touch('touchstart', x, y);
      touch('touchmove', endX, y);
      touch('touchend', endX, y);
      drawFrame(160);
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
    const { platform, renderer, drawFrame } = mountRenderer(t, port.controller, width, height);
    const view = new SwipeViewBuilder(port.controller, audio, platform, noop);
    const logicalHeight = Math.round(750 * height / width);
    const minHitHeight = 44;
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
        const { top, bottom } = layout.getElementViewportRect(target);
        assert.ok(bottom - top >= minHitHeight, `${screen}/${id} 命中高度 ${bottom - top} CSS px < ${minHitHeight}`);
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
    ['draft', 'draft_CARD_MODERN_GLUE'], ['game', 'megaphoneBtn'], ['game', 'relicSlot_0'],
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
    ['startNewRun'], ['continueRun'], ['confirmIdentity'], ['pickDraftRelic', 'CARD_MODERN_GLUE'],
    ['activateMegaphone'], ['openRelicDetail', 'CARD_MODERN_GLUE'], ['useMegaphoneChoice'],
    ['requestRestart'], ['closeOverlay'], ['confirmRestart'], ['goHome'],
  ]);
});

test('微信触摸：短拖回到原位且不出牌，越阈值释放只派发一次左滑', (t) => {
  const port = recordingPort(viewSnapshots().game);
  const { renderer, touch, drawFrame } = mountRenderer(t, port.controller, 360, 640);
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
  const { key } = mountRenderer(t, port.controller, 390, 844, 'web');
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

function layoutText(element) {
  return typeof element.value === 'string' ? [element.value] : element.children.flatMap(layoutText);
}

test('图鉴三页签：工坊点按解锁扣除声望，冷读档保留奇物和羁绊称号', (t) => {
  const storage = memoryStorage();
  const controller = winningController(storage);
  const before = controller.snapshot.codex;
  controller.goHome();
  const { renderer, drawFrame, tap } = mountRenderer(t, controller, 390, 844);
  const { overlayLayout } = renderer;
  drawFrame();
  tap('homeCodex');
  assert.equal(controller.snapshot.overlay, 'codex');
  assert.ok(layoutText(overlayLayout).includes('作死图鉴：0 / 36 · 通关结局：已达成'));

  tap('codexTab_relics');
  assert.ok(layoutText(overlayLayout).includes('现代与本土奇物库：4 / 8'));
  const relic = bundle.relics.find(({ id }) => id === 'CARD_MODERN_CALCULATOR');
  const unlockId = `unlockRelic_${relic.id}`;
  assert.ok(!before.unlockedRelics.includes(relic.id));
  const button = overlayLayout.getElementById(unlockId);
  assert.ok(button, '尚未解锁的计算器应有解锁按钮');
  const { top, bottom } = overlayLayout.getElementViewportRect(button);
  assert.ok(bottom - top >= 44, '工坊解锁按钮至少有 44 CSS px 命中高度');
  const workshop = overlayLayout.getElementById('panel_codex');
  assert.ok(workshop instanceof ScrollView);
  const box = workshop.layoutBox;
  const target = button.layoutBox;
  workshop.scrollTo(0, workshop.scrollTop + target.absoluteY - box.absoluteY - (box.height - target.height) / 2, false);
  tap(unlockId);

  const { codex } = controller.snapshot;
  assert.equal(codex.reputation, before.reputation - relic.unlockCost);
  assert.deepEqual(codex.unlockedRelics, [...before.unlockedRelics, relic.id]);
  assert.deepEqual(newController(storage).snapshot.codex, codex);
  assert.ok(!overlayLayout.getElementById(unlockId), '已解锁词条不应再显示购买按钮');
  assert.ok(layoutText(overlayLayout).includes('现代与本土奇物库：5 / 8'));

  overlayLayout.getElementById('panel_codex').scrollTo(0, 0, false);
  tap('codexTab_combos');
  const entries = layoutText(overlayLayout);
  assert.ok(entries.includes('双词条羁绊：1 / 5'));
  assert.ok(entries.includes(`★ ${crafterCombo.name}（已发现）`));
  assert.ok(entries.includes(`逆袭称号录：${codex.unlockedTitles.length} / 20`));
  assert.ok(entries.includes(`《${crafterTitle.name}》`));
  assert.ok(entries.includes(crafterTitle.description));
});

test('局内羁绊：第 6 幕点选第二件奇物，按队列渲染两张金卡并记入结局', (t) => {
  const controller = newController();
  controller.startNewRun(WINNING_SEED);
  const activations = [];
  t.after(controller.subscribe((_snapshot, event) => {
    if (event?.kind === 'combo_activated') activations.push(event);
  }));
  const { renderer, drawFrame, drawnText, tap, swipe } = mountRenderer(t, controller, 390, 844);
  drawFrame();
  tap('confirmIdentity');
  tap(`draft_${DRAFT_PICKS.get(0)}`);
  replayWinningInputs(controller, WINNING_INPUTS.slice(0, 5));
  drawFrame();
  assert.equal(controller.snapshot.overlay, 'relicDraft');
  assert.equal(controller.snapshot.run.turn, 6);
  assert.deepEqual(controller.snapshot.run.activeCombos, []);
  assert.deepEqual(controller.snapshot.run.pendingInjectedCards, []);
  tap(`draft_${DRAFT_PICKS.get(6)}`);

  const [firstGold, secondGold] = crafterCombo.injectCardIds;
  assert.deepEqual(activations, [{ kind: 'combo_activated', comboId: crafterCombo.id, comboName: crafterCombo.name, titleId: crafterTitle.id }]);
  assert.equal(controller.snapshot.activeCard.card.id, firstGold);
  assert.equal(controller.snapshot.activeCard.isGolden, true);
  assert.deepEqual(controller.snapshot.run.pendingInjectedCards, [secondGold]);
  assert.ok(drawnText.includes('★ 羁绊金卡'), '当前牌应绘制金卡角标');
  assert.ok(drawnText.includes(controller.snapshot.activeCard.card.speakerName), '金卡应绘制当前发言人');
  assert.ok(drawnText.includes(`激活羁绊「${crafterCombo.name}」。`), '局内底部横幅应绘制羁绊激活提示');

  swipe('right');
  assert.equal(controller.snapshot.activeCard.card.id, secondGold);
  assert.equal(controller.snapshot.activeCard.isGolden, true);
  assert.deepEqual(controller.snapshot.run.pendingInjectedCards, []);
  assert.ok(drawnText.includes('★ 羁绊金卡'), '第二张注入牌仍应绘制为金卡');
  replayWinningInputs(controller, WINNING_INPUTS.slice(6));
  drawFrame();
  assert.equal(controller.snapshot.overlay, 'ending');
  assert.equal(controller.snapshot.run.ended.victory, true);
  const ending = layoutText(renderer.overlayLayout);
  assert.ok(ending.includes('激活羁绊') && ending.includes(crafterCombo.name));
  assert.ok(ending.some((line) => line.includes(`【新】《${crafterTitle.name}》`)));
  assert.equal(activations.length, 1, '后续结算不应重复派发已激活羁绊');
});

test('充能奇物：点开药片详情并右滑用药，槽位和详情随余量减少', (t) => {
  const storage = memoryStorage();
  const controller = winningController(storage);
  const relicId = 'CARD_MODERN_ANTIBIOTIC';
  controller.unlockRelic(relicId);
  controller.startNewRun(18); // 首张为 N_MED_APOTHECARY，持有药片时右滑介入。
  controller.confirmRestart();
  controller.confirmIdentity();
  const { drawFrame, drawnText, tap, swipe } = mountRenderer(t, controller, 390, 844);
  drawFrame();
  tap(`draft_${relicId}`);
  assert.equal(controller.snapshot.run.relicCharges[relicId], 3);
  assert.equal(controller.snapshot.activeCard.card.id, 'N_MED_APOTHECARY');
  const { activeHijack } = controller.snapshot.activeCard;
  assert.equal(activeHijack?.relicId, relicId);
  assert.equal(activeHijack.side, 'right');
  assert.equal(activeHijack.consumesCharge, true);

  function checkCharges(remaining) {
    assert.ok(drawnText.includes(`抗生素·${remaining}`), '随身槽位应绘制当前药片数');
    tap('relicSlot_0');
    assert.equal(controller.snapshot.overlay, 'relicDetail');
    assert.equal(controller.snapshot.selectedRelicDetailId, relicId);
    assert.ok(drawnText.includes(`当前余量：${remaining} / 4 药片`), '详情弹窗应绘制当前与最大余量');
    tap('closeRelicDetail');
    assert.equal(controller.snapshot.overlay, null);
  }

  checkCharges(3);
  swipe('right');
  assert.equal(controller.snapshot.run.turn, 2);
  assert.equal(controller.snapshot.run.relicCharges[relicId], 2);
  assert.equal(newController(storage).snapshot.run.relicCharges[relicId], 2);
  checkCharges(2);
});

function controlledSocial(invite = null) {
  const rewards = [];
  const shares = [];
  const events = [];
  return {
    rewards, shares, events,
    port: {
      canShare: true,
      rewardReady: true,
      launchedAt: Date.now(),
      getPendingChallenge: () => invite,
      onChallenge: () => noop,
      clearPendingChallenge: () => { invite = null; },
      setCurrentShare: noop,
      onRewardAvailability: () => noop,
      watchReward(placement) {
        const { promise, resolve } = Promise.withResolvers();
        rewards.push({ placement, resolve });
        return promise;
      },
      shareReport(payload) {
        const { promise, resolve } = Promise.withResolvers();
        shares.push({ payload, resolve });
        return promise;
      },
      reportEvent: (...args) => { events.push(args); },
      dispose: noop,
    },
  };
}

async function resolveSocialRequest(ui, request, result) {
  request.resolve(result);
  await new Promise((resolve) => setImmediate(resolve));
  ui.drawFrame();
}

function assertReachableButton({ controller, renderer, platform }, id) {
  const layout = controller.snapshot.overlay ? renderer.overlayLayout : renderer.baseLayout;
  const button = layout.getElementById(id);
  assert.ok(button, `缺少 ${id}`);
  const { width, height } = platform.getViewport();
  let clipTop = 0;
  let clipBottom = height;
  for (let parent = button.parent; parent; parent = parent.parent) {
    if (!(parent instanceof ScrollView)) continue;
    const box = parent.layoutBox;
    const target = button.layoutBox;
    if (target.absoluteY < box.absoluteY || target.absoluteY + target.height > box.absoluteY + box.height) {
      parent.scrollTo(0, parent.scrollTop + target.absoluteY - box.absoluteY - (box.height - target.height) / 2, false);
    }
    const clip = layout.getElementViewportRect(parent);
    clipTop = Math.max(clipTop, clip.top);
    clipBottom = Math.min(clipBottom, clip.bottom);
  }
  const { left, right, top, bottom } = layout.getElementViewportRect(button);
  const visibleHeight = Math.min(bottom, clipBottom) - Math.max(top, clipTop);
  assert.ok(left >= 0 && right <= width && right > left, `${id} 超出横向视口：${left}–${right}`);
  assert.ok(visibleHeight >= 44, `${id} 可触及高度 ${visibleHeight} CSS px < 44`);
}

// 只限定牌库的三次抉择，四维结算、抽牌、复活和存档均走生产路径。
const { speakerName, portraitKey, prompt } = bundle.cards[0];
const crisisContent = {
  ...bundle,
  megaphone: { ...bundle.megaphone, initialCharge: 0 },
  cards: [
    ['IT_FIRST_DEATH', { physique: -100, silver: 100, network: -100, authority: 100 }],
    ['IT_AFTER_REVIVE', { physique: 2 }],
    ['IT_SECOND_DEATH', { silver: -100 }],
  ].map(([id, delta], index) => ({
    id, speakerName, portraitKey, prompt, tags: [], weight: 1,
    condition: { op: 'compare', field: 'turn', comparator: 'eq', value: index + 1 },
    left: { label: '接受', resultText: '接受了对方的提议。', delta },
    right: { label: '拒绝', resultText: '拒绝了对方的提议。', delta: {} },
  })),
};

test('Phase 3 复活：取消视频保留绝境，完整播放拉回四维并续电，二次死亡直接结算', async (t) => {
  const social = controlledSocial();
  const controller = newController(undefined, social.port, crisisContent);
  const ui = mountRenderer(t, controller, 390, 844);
  const { overlayLayout, baseLayout } = ui.renderer;
  controller.startNewRun(WINNING_SEED);
  ui.drawFrame();
  ui.tap('confirmIdentity');
  ui.tap(`draft_${DRAFT_PICKS.get(0)}`);
  ui.swipe('left');

  const { run: pending } = controller.snapshot;
  assert.equal(controller.snapshot.overlay, 'revivePrompt');
  assert.equal(pending.pendingRevive.deathId, 'D_PHYSIQUE_MIN');
  assert.deepEqual(pending.stats, { physique: 0, silver: 100, network: 0, authority: 100 });
  assert.equal(pending.ended, null);
  assertReachableButton(ui, 'reviveWatchBtn');
  assertReachableButton(ui, 'reviveDeclineBtn');

  ui.tap('reviveWatchBtn');
  assert.deepEqual(social.rewards.map(({ placement }) => placement), ['revive']);
  assert.equal(controller.snapshot.busy, true);
  await resolveSocialRequest(ui, social.rewards[0], 'cancelled');
  assert.equal(controller.snapshot.overlay, 'revivePrompt');
  assert.deepEqual(controller.snapshot.run, pending);
  assert.equal(controller.snapshot.run.revivedOnce, false);
  assert.match(controller.snapshot.notice, /视频未看完/);

  ui.tap('reviveWatchBtn');
  assert.deepEqual(social.rewards.map(({ placement }) => placement), ['revive', 'revive']);
  await resolveSocialRequest(ui, social.rewards[1], 'completed');
  const { run: revived } = controller.snapshot;
  assert.equal(controller.snapshot.screen, 'game');
  assert.equal(controller.snapshot.overlay, null);
  assert.equal(revived.revivedOnce, true);
  assert.equal(revived.pendingRevive, null);
  assert.deepEqual(revived.stats, { physique: 25, silver: 75, network: 25, authority: 75 });
  assert.equal(revived.megaphoneCharge, pending.megaphoneCharge + 1);
  assert.ok(layoutText(baseLayout).includes(`📢 喇叭 ${revived.megaphoneCharge}/${crisisContent.megaphone.maxCharge}`));
  assert.ok(!overlayLayout.getElementById('reviveWatchBtn'));
  assert.equal(controller.snapshot.activeCard.card.id, 'IT_AFTER_REVIVE');

  ui.swipe('left');
  assert.equal(controller.snapshot.activeCard.card.id, 'IT_SECOND_DEATH');
  assert.equal(controller.snapshot.run.stats.physique, 27);
  ui.swipe('left');
  assert.equal(controller.snapshot.overlay, 'ending');
  assert.equal(controller.snapshot.run.ended.deathId, 'D_SILVER_MIN');
  assert.ok(!overlayLayout.getElementById('reviveWatchBtn'));
});

test('Phase 3 补给：第 6 幕看完视频换入新候选，同轮不再提供重抽按钮', async (t) => {
  const social = controlledSocial();
  const controller = winningController(undefined, social.port);
  const calculator = 'CARD_MODERN_CALCULATOR';
  // 解锁第 5 件奇物，确保第 6 幕有一件尚未展示过的可用候选。
  controller.unlockRelic(calculator);
  controller.startNewRun(WINNING_SEED);
  controller.confirmRestart();
  controller.confirmIdentity();
  replayWinningInputs(controller, WINNING_INPUTS.slice(0, 5));
  const ui = mountRenderer(t, controller, 390, 844);
  const { overlayLayout } = ui.renderer;
  ui.drawFrame();

  const { run: before } = controller.snapshot;
  assert.equal(controller.snapshot.overlay, 'relicDraft');
  assert.equal(before.turn, 6);
  assert.ok(!overlayLayout.getElementById(`draft_${calculator}`));
  assertReachableButton(ui, 'draftRerollBtn');
  ui.tap('draftRerollBtn');
  assert.deepEqual(social.rewards.map(({ placement }) => placement), ['draft_reroll']);
  await resolveSocialRequest(ui, social.rewards[0], 'completed');

  const { run } = controller.snapshot;
  assert.equal(controller.snapshot.overlay, 'relicDraft');
  assert.equal(run.turn, before.turn);
  assert.equal(run.draftRerolledThisOffer, true);
  assert.ok(run.draftOffers.includes(calculator));
  for (const id of run.draftOffers) assert.ok(overlayLayout.getElementById(`draft_${id}`), `候选未渲染：${id}`);
  assert.ok(!overlayLayout.getElementById('draftRerollBtn'));
  assert.ok(layoutText(overlayLayout).some((line) => line.includes('本轮已刷新候选')));
  assertReachableButton(ui, `draft_${calculator}`);
  ui.tap(`draft_${calculator}`);
  assert.equal(controller.snapshot.overlay, null);
  assert.ok(controller.snapshot.run.relics.includes(calculator));
});

test('Phase 3 结局：双倍声望落盘，分享战报按结果反馈并上报', async (t) => {
  const storage = memoryStorage();
  const social = controlledSocial();
  const controller = winningController(storage, social.port);
  const { run, codex } = controller.snapshot;
  const { reputationEarned, victory, turnsSurvived, relicIds } = run.ended;
  const ui = mountRenderer(t, controller, 390, 844);
  const { overlayLayout } = ui.renderer;
  ui.drawFrame();

  assert.equal(controller.snapshot.overlay, 'ending');
  assert.equal(codex.reputation, reputationEarned);
  assertReachableButton(ui, 'endingDoubleRepBtn');
  assertReachableButton(ui, 'endingShareBtn');
  ui.tap('endingDoubleRepBtn');
  assert.deepEqual(social.rewards.map(({ placement }) => placement), ['double_reputation']);
  await resolveSocialRequest(ui, social.rewards[0], 'completed');

  assert.equal(controller.snapshot.codex.reputation, reputationEarned * 2);
  assert.equal(controller.snapshot.run.doubleReputationClaimed, true);
  const { codex: restoredCodex, run: restoredRun } = newController(storage).snapshot;
  assert.equal(restoredCodex.reputation, reputationEarned * 2);
  assert.equal(restoredRun.doubleReputationClaimed, true);
  assert.ok(!overlayLayout.getElementById('endingDoubleRepBtn'));
  assert.ok(layoutText(overlayLayout).some((line) => line.includes('已领取本局双倍声望加成')));

  const payload = {
    seed: run.seed, identityId: run.identityId, summary: run.ended,
    relicNames: relicIds.map((id) => bundle.relics.find((relic) => relic.id === id).name),
  };
  const outcomes = [
    ['cancelled', '已取消分享'],
    ['copied', '挑战链接已复制，发给好友同局比拼！'],
  ];
  for (const [index, [status, message]] of outcomes.entries()) {
    ui.tap('endingShareBtn');
    assert.equal(social.shares.length, index + 1);
    assert.deepEqual(social.shares[index].payload, payload);
    await resolveSocialRequest(ui, social.shares[index], status);
    assert.equal(controller.snapshot.overlay, 'ending');
    assert.ok(layoutText(overlayLayout).includes(message), `分享结果未渲染：${status}`);
  }
  assert.deepEqual(social.events.filter(([name]) => name === 'reigns_share_result'), outcomes.map(([status]) => [
    'reigns_share_result', { status, victory: Number(victory), turns: turnsSurvived },
  ]));
});

// 种子超出 32 位，且锁定的陕北身份不同于低 32 位相同的普通开局。
const challenge = { seed: 4294967296, identityId: 'ID_SHANBEI_REFUGEE' };

test('Phase 3 同局挑战：微信聊天卡冷暖启动均可锁定原种子和身份', (t) => {
  const query = Object.fromEntries(new URLSearchParams(`sv=2&scene=reigns&seed=${challenge.seed}&identityId=${challenge.identityId}`));
  let onShow;
  const ui = mountRenderer(t, (platform) => {
    const social = createReignsSocialPlatform(platform, Date.now(), { adUnitId: '' });
    const controller = newController(platform.storage, social);
    t.after(() => { controller.dispose(); social.dispose(); });
    return controller;
  }, 390, 844, 'wechat', {
    getLaunchOptionsSync: () => ({ scene: 1007, query }),
    onShow: (callback) => { onShow = callback; },
  });
  const { controller, renderer: { baseLayout } } = ui;

  function assertChallengeCard() {
    ui.drawFrame();
    assert.equal(controller.snapshot.screen, 'home');
    assert.deepEqual(controller.snapshot.pendingChallenge, challenge);
    assert.ok(layoutText(baseLayout).includes(`命运种子 #${challenge.seed} · 身份：陕北流民`));
    assertReachableButton(ui, 'challengeAcceptBtn');
    assertReachableButton(ui, 'challengeDismissBtn');
  }

  function confirmChallengeIdentity() {
    assert.equal(controller.snapshot.screen, 'identity');
    assert.equal(controller.snapshot.rolledIdentity.id, challenge.identityId);
    assert.equal(controller.snapshot.pendingChallenge, null);
    ui.tap('confirmIdentity');
    const { run } = controller.snapshot;
    assert.equal(controller.snapshot.screen, 'game');
    assert.equal(controller.snapshot.overlay, 'relicDraft');
    assert.equal(run.seed, challenge.seed);
    assert.equal(run.identityId, challenge.identityId);
    assert.deepEqual(run.challengeSource, challenge);
    return run;
  }

  assertChallengeCard();
  ui.tap('challengeAcceptBtn');
  const coldRun = confirmChallengeIdentity();
  controller.goHome();
  onShow({ scene: 1001, query });
  ui.drawFrame();
  assert.ok(!baseLayout.getElementById('challengeAcceptBtn'), '普通回前台不应重弹已处理邀请');

  onShow({ scene: 1008, query });
  assertChallengeCard();
  ui.tap('challengeDismissBtn');
  assert.equal(controller.snapshot.pendingChallenge, null);
  assert.ok(!baseLayout.getElementById('challengeAcceptBtn'));

  onShow({ scene: 1008, query });
  assertChallengeCard();
  ui.tap('challengeAcceptBtn');
  assert.equal(controller.snapshot.overlay, 'restart');
  ui.tap('confirmRestart');
  assert.deepEqual(newController(ui.platform.storage).snapshot.run, coldRun, '确认新身份前不得覆盖当前局');
  assert.notEqual(confirmChallengeIdentity().runId, coldRun.runId);
});

for (const [width, height] of [[360, 640], [640, 360]]) {
  test(`Phase 3 ${width}×${height}：首页挑战、复活和双按钮结局均可触达`, (t) => {
    const social = controlledSocial(challenge);
    const controller = newController(undefined, social.port, crisisContent);
    const ui = mountRenderer(t, controller, width, height);
    const { baseLayout, overlayLayout } = ui.renderer;
    ui.drawFrame();
    assert.ok(layoutText(baseLayout).some((line) => line.includes('好友发来同局命运挑战')));
    assertReachableButton(ui, 'challengeAcceptBtn');
    assertReachableButton(ui, 'challengeDismissBtn');
    ui.tap('challengeDismissBtn');
    assert.ok(!baseLayout.getElementById('challengeDismissBtn'));

    controller.startNewRun(WINNING_SEED);
    controller.confirmIdentity();
    controller.pickDraftRelic(DRAFT_PICKS.get(0));
    controller.swipeCard('left');
    ui.drawFrame();
    assert.equal(controller.snapshot.overlay, 'revivePrompt');
    assert.ok(layoutText(overlayLayout).includes('绝境危机 · 时空喊停'));
    assertReachableButton(ui, 'reviveWatchBtn');
    assertReachableButton(ui, 'reviveDeclineBtn');
    ui.tap('reviveDeclineBtn');

    assert.equal(controller.snapshot.overlay, 'ending');
    assert.ok(layoutText(overlayLayout).includes('此生落幕 · 墓志铭'));
    assert.ok(overlayLayout.getElementById('endingShareBtn') && overlayLayout.getElementById('endingDoubleRepBtn'));
    assertReachableButton(ui, 'endingDoubleRepBtn');
    assertReachableButton(ui, 'endingShareBtn');
  });
}

// 构建后的产物由显式 build:wechat 生成；纯 Node 测试也可独立运行。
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
