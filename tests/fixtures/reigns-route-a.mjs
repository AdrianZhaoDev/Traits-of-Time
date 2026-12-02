import assert from 'node:assert/strict';
import { sha256Json } from '../../src/game/core/persistence/JsonDigest.ts';
import { SwipeController } from '../../src/reigns/controller.ts';
import { cardKey, SwipeEngine } from '../../src/reigns/engine.ts';
import { getReignsMingContent } from '../../src/reigns/loader.ts';
import { SwipeStore } from '../../src/reigns/store.ts';

export const { bundle } = getReignsMingContent();
export const SLOT_A = 'reigns-ming.current-run.a.v1';
export const SLOT_B = 'reigns-ming.current-run.b.v1';
export const CODEX = 'reigns-ming.codex.v1';
export const BACKUP = 'reigns-ming.codex.backup.v1';
export const DEFAULT_POOL = bundle.relics.filter(relic => relic.unlockCost === 0).map(relic => relic.id).sort();
export const FULL_POOL = bundle.relics.map(relic => relic.id).sort();
export const GLUE = 'CARD_MODERN_GLUE';
export const LIGHTER = 'CARD_MODERN_LIGHTER';
export const DOCTOR = 'CARD_MODERN_ANTIBIOTIC';
export const RADIO = 'CARD_MODERN_RADIO';
export const REFRESH = 'TAL_A_DRAFT_REFRESH';
export const EXTRA = 'TAL_A_EXTRA_SLOT';
export const CAP = 'TAL_A_CAP';
export const HEADSTART = 'TAL_A_HEADSTART';

export function memoryStorage() {
  const bytes = new Map();
  const writes = [];
  return {
    bytes, writes,
    readFault: null,
    writeFault: null,
    getItem(key) {
      if (this.readFault?.(key)) throw new Error(`读失败：${key}`);
      return bytes.get(key) ?? null;
    },
    setItem(key, raw) {
      writes.push({ key, raw });
      if (this.writeFault?.(key, raw)) throw new Error(`写失败：${key}`);
      bytes.set(key, raw);
    },
  };
}

export function seedCodex(storage, fields = {}) {
  storage.bytes.set(CODEX, JSON.stringify({ version: 1, runsCompleted: 0, victories: 0, bestTurns: 0, totalTurns: 0,
    reputation: 0, ...fields }));
}

export function envelope(run, { format = 2, generation = 1, contentVersion = bundle.manifest.content_version } = {}) {
  const payload = { format, generation, contentVersion, run };
  return JSON.stringify({ ...payload, checksum: sha256Json(format === 1 ? run : payload) });
}

export function initialRun(seed = 4, { content = bundle, talents = [], pool = DEFAULT_POOL, runId = `fixture-${seed}`, invite = null } = {}) {
  const identityId = invite?.identityId ?? SwipeEngine.rollIdentity(seed, content, talents).id;
  return SwipeEngine.createInitialRun({ runId, seed, identityId, rules: { unlockedRelicIds: pool, talentIds: talents },
    challengeSource: invite }, content);
}

export function newGame({ storage = memoryStorage(), social, content = bundle, readOnlyReason = null } = {}) {
  const store = new SwipeStore(storage, content, readOnlyReason !== null);
  const controller = new SwipeController(content, store, readOnlyReason, social);
  return { storage, store, controller };
}

export function inviteFor(seed = 4, identityId = 'ID_CAPITAL_SOLDIER') {
  return { version: 3, seed, contentVersion: bundle.manifest.content_version, identityId };
}

// 生产牌库的合法序列；每个 CARD_ 为当前报价上的一次领取。
export const WIN_SEED = 4;
export const WIN_INPUTS = `clearance CARD_MODERN_RADIO right left right right CARD_MODERN_FLASHLIGHT right left clearance left right left left left CARD_MODERN_GLUE pitch left right left right left pitch right right right left dance right right right right clearance`.split(' ');
export const EXIT_SEED = 1;
export const EXIT_INPUTS = `right CARD_MODERN_CALCULATOR pitch left right left CARD_MODERN_FLASHLIGHT left`.split(' ');

export function replayEngine(run, inputs, content = bundle, allowRevive = false) {
  for (const input of inputs) {
    const next = input.startsWith('CARD_') ? SwipeEngine.pickDraftRelic(run, input, content)
      : SwipeEngine.applyChoice(run, cardKey(run), input === 'left' || input === 'right' ? { side: input } : { side: 'megaphone', mode: input }, content, allowRevive);
    assert.notEqual(next, run, `${run.seed}/${run.turn}/${run.currentCardId ?? 'draft'}/${input}`);
    run = next;
  }
  return run;
}

export function commit(controller, input, acknowledge = true) {
  const { activeCard, draft } = controller.snapshot;
  if (draft) {
    assert.ok(draft.state.offers.includes(input), `第 ${draft.state.turn} 幕未报价 ${input}`);
    controller.pickDraftRelic(draft.key, input);
    assert.notEqual(controller.snapshot.draft, draft);
    return;
  }
  assert.ok(activeCard, `没有可提交的牌：${input}`);
  if (input === 'left' || input === 'right') controller.swipeCard(activeCard.key, input);
  else {
    controller.openMegaphone(activeCard.key);
    controller.useMegaphoneChoice(activeCard.key, input);
  }
  assert.equal(controller.snapshot.feedback?.outcome.key, activeCard.key,
    `${controller.snapshot.run?.seed}/${activeCard.card.id}/${input}: ${controller.snapshot.notice}`);
  if (acknowledge) controller.ackFeedback(activeCard.key);
}

export function installGlobals(t, values) {
  const descriptors = [];
  for (const [key, value] of Object.entries(values)) {
    descriptors.push([key, Object.getOwnPropertyDescriptor(globalThis, key)]);
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  const restore = () => {
    for (const [key, previous] of descriptors) {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else delete globalThis[key];
    }
  };
  t?.after(restore);
  return restore;
}

export function canvasHost(width = 750, height = 600, { text = [], translations = [] } = {}) {
  const noop = () => {};
  const canvas = Object.assign(new EventTarget(), {
    width, height, style: {}, setPointerCapture: noop,
    getBoundingClientRect: () => ({ left: 0, top: 0, right: width, bottom: height, width, height }),
  });
  const context = new Proxy({
    canvas, font: '16px serif', textAlign: 'left', textBaseline: 'top',
    measureText(value) {
      const size = Number(/([\d.]+)px/.exec(this.font)?.[1] ?? 16);
      let width = 0;
      for (const c of String(value)) width += size * (/^[\x00-\x7f]$/.test(c) ? 0.6 : 1);
      return { width, actualBoundingBoxAscent: size * 0.8, actualBoundingBoxDescent: size * 0.2 };
    },
    translate(x, y) { translations.push([x, y]); },
    fillText(value, x, y) {
      text.push({ value: String(value), x, y, width: this.measureText(value).width, font: this.font, align: this.textAlign, baseline: this.textBaseline });
    },
    createLinearGradient: () => ({ addColorStop: noop }),
    createRadialGradient: () => ({ addColorStop: noop }),
  }, { get: (target, key) => key in target ? target[key] : noop });
  canvas.getContext = () => context;
  return canvas;
}

export const AD_UNIT_ID = 'adunit-0123456789abcdef';
export function wechatHost({ rejectExtendedOptions = false } = {}) {
  const ads = [];
  const calls = [];
  const menus = [];
  const shares = [];
  const events = [];
  return {
    ads, calls, menus, shares, events,
    showShareMenu(options) { menus.push(options); },
    hideShareMenu() { assert.fail('右上角转发菜单不能关闭'); },
    onShareAppMessage(cb) { this.menu = cb; },
    offShareAppMessage(cb) { if (this.menu === cb) this.menu = undefined; },
    shareAppMessage(payload) { shares.push(payload); },
    onShow(cb) { this.show = cb; },
    offShow(cb) { if (this.show === cb) this.show = undefined; },
    reportEvent(event, fields) { events.push({ event, fields }); },
    createRewardedVideoAd(options) {
      calls.push(options);
      if (rejectExtendedOptions && 'multiton' in options) throw new TypeError('旧基础库不支持扩展配置');
      const ad = {
        showCount: 0, destroyed: false, showError: null,
        load() { return new Promise((resolve, reject) => { this.loaded = resolve; this.loadFailed = reject; }); },
        async show() { this.showCount++; if (this.showError) throw this.showError; },
        onError(cb) { this.error = cb; },
        offError(cb) { if (this.error === cb) this.error = undefined; },
        onClose(cb) { this.close = cb; },
        offClose(cb) { if (this.close === cb) this.close = undefined; },
        destroy() { this.destroyed = true; },
      };
      ads.push(ad);
      return ad;
    },
  };
}
