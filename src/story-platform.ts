import type { GamePlatform } from './platform';
import { fonts, ink } from './ui';

export interface StoryInvite {
  edition: string;
  choice: string;
  generation: number;
  parentDay?: number;
  cohort?: 'a' | 'b' | 'direct';
}

export interface StoryShare { invite: StoryInvite; title: string; result: string }

type ShareResult = 'opened' | 'copied' | 'cancelled' | 'unavailable';
type RewardResult = 'completed' | 'cancelled' | 'unavailable';

export interface StoryPlatform {
  readonly canShare: boolean;
  readonly launchedAt: number;
  readonly recruitChannel?: 'a' | 'b';
  getInvite(): StoryInvite | null;
  onInvite(cb: (invite: StoryInvite) => void): () => void;
  closeInvite(invite: StoryInvite): void;
  setCurrentShare?(payload: StoryShare | null): void;
  share(payload: StoryShare): Promise<ShareResult>;
  onRewardAvailability(cb: (ready: boolean) => void): () => void;
  watchReward(): Promise<RewardResult>;
  report(event: string, fields: Record<string, string | number>): void;
  dispose(): void;
}

declare const __WECHAT_REWARDED_AD_UNIT_ID__: string;

type Query = Record<string, unknown>;
type Launch = { query?: Query; scene?: number };
type WechatShare = { title: string; query: string; imageUrl: string };
type Close = (value?: { isEnded?: boolean }) => void;
type Ad = {
  load(): Promise<void>;
  show(): Promise<void>;
  onClose(cb: Close): void;
  offClose(cb: Close): void;
  onError(cb: () => void): void;
  offError(cb: () => void): void;
  destroy(): void;
};
type Wechat = {
  getLaunchOptionsSync?(): Launch;
  onShow?(cb: (launch: Launch) => void): void;
  offShow?(cb: (launch: Launch) => void): void;
  shareAppMessage?(options: WechatShare): void;
  onShareAppMessage?(cb: () => Partial<WechatShare>): void;
  offShareAppMessage?(cb: () => Partial<WechatShare>): void;
  showShareMenu?(options: { menus: string[] }): void;
  hideShareMenu?(options: { menus: string[] }): void;
  getAppBaseInfo?(): { SDKVersion?: string };
  getSystemInfoSync?(): { SDKVersion?: string };
  createRewardedVideoAd?(options: { adUnitId: string; multiton: boolean; disableFallbackSharePage: boolean }): Ad;
  reportEvent?(event: string, fields: Record<string, string | number>): void;
};

type ShareCanvas = HTMLCanvasElement & { toTempFilePathSync?(options: { fileType: 'png' }): string };
const id = /^[A-Za-z0-9_-]{1,64}$/;
const editionId = /^f1-[\da-f]{12}$/;
const forwardMenu = { menus: ['shareAppMessage', 'shareTimeline'] };
const directMenu = { menus: ['shareAppMessage'] };

// 舍弃重复参数。微信传入已解码的 query 对象，浏览器用同一份字段协议。
function webQuery(host: Window): Query {
  const query: Query = Object.create(null);
  for (const [key, value] of new URL(host.location.href).searchParams) {
    query[key] = key in query ? null : value;
  }
  return query;
}

function decimal(value: unknown): number | undefined {
  if (typeof value !== 'string' || !/^(0|[1-9]\d{0,15})$/.test(value)) return;
  const number = Number(value);
  if (Number.isSafeInteger(number)) return number;
}

function parseInvite(query?: Query): StoryInvite | null {
  if (query?.sv !== '1' || query.scene !== 'story') return null;
  const { edition, choice, cohort } = query;
  const generation = decimal(query.generation);
  const parentDay = decimal(query.parentDay);
  if (typeof edition !== 'string' || !editionId.test(edition) || generation === undefined) return null;
  if (choice !== 'flashlight_break_safe' && choice !== 'flashlight_robbery') return null;
  if ('parentDay' in query && parentDay === undefined) return null;
  if (cohort !== undefined && cohort !== 'a' && cohort !== 'b' && cohort !== 'direct') return null;
  return { edition, choice, generation, ...(parentDay === undefined ? {} : { parentDay }), ...(cohort === undefined ? {} : { cohort }) };
}

function inviteParams(invite: StoryInvite): Record<string, string> {
  return {
    sv: '1', scene: 'story', edition: invite.edition, choice: invite.choice, generation: String(invite.generation),
    ...(invite.parentDay === undefined ? {} : { parentDay: String(invite.parentDay) }),
    ...(invite.cohort === undefined ? {} : { cohort: invite.cohort }),
  };
}

function encodeQuery(query: Record<string, string>): string {
  return Object.entries(query).map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&');
}

function textWrap(context: CanvasRenderingContext2D, text: string, width: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    let line = '';
    for (const character of paragraph) {
      if (line && context.measureText(line + character).width > width) {
        lines.push(line);
        line = character;
      } else {
        line += character;
      }
    }
    lines.push(line);
  }
  return lines;
}

function drawShareCard(platform: GamePlatform, payload: StoryShare, flashlight?: HTMLImageElement): ShareCanvas {
  const canvas: ShareCanvas = platform.createCanvas();
  canvas.width = 750;
  canvas.height = 600;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法绘制案件分享图。');
  ctx.fillStyle = ink.paper;
  ctx.fillRect(0, 0, 750, 600);
  ctx.fillStyle = ink.sun;
  ctx.fillRect(0, 0, 750, 146);
  ctx.fillStyle = ink.text;
  ctx.save();
  ctx.translate(646, 54);
  ctx.rotate(0.6);
  ctx.fillRect(-12, -21, 24, 23);
  ctx.fillRect(-9, 7, 18, 13);
  ctx.restore();
  ctx.save();
  ctx.translate(585, 89);
  for (const angle of [-0.7, 0, 0.7]) {
    ctx.save();
    ctx.rotate(angle);
    ctx.fillRect(-3, -23, 6, 24);
    ctx.restore();
  }
  ctx.fillRect(-3, 0, 6, 9);
  ctx.restore();
  if (flashlight) {
    ctx.drawImage(flashlight, 652, 20, 82, 100);
  } else {
    ctx.save();
    ctx.translate(701, 79);
    ctx.rotate(-0.65);
    ctx.fillStyle = ink.accent;
    ctx.fillRect(-37, -15, 22, 30);
    ctx.fillRect(-15, -9, 48, 18);
    ctx.fillStyle = ink.surface;
    ctx.fillRect(-39, -13, 5, 26);
    ctx.restore();
  }
  ctx.textBaseline = 'top';
  ctx.fillStyle = ink.text;
  ctx.font = `bold 35px ${fonts.title}`;
  const title = textWrap(ctx, payload.title, 508);
  const titleStep = Math.min(43, 107 / title.length);
  if (titleStep < 36) {
    ctx.save();
    ctx.translate(44, 19);
    ctx.scale(1, titleStep / 43);
    title.forEach((line, index) => ctx.fillText(line, 0, index * 43));
    ctx.restore();
  } else {
    title.forEach((line, index) => ctx.fillText(line, 44, 24 + index * titleStep));
  }
  ctx.fillStyle = ink.accent;
  ctx.font = `bold 27px ${fonts.title}`;
  ctx.fillText('我的选择结果', 44, 181);
  ctx.fillStyle = ink.text;
  let size = 37;
  let lines: string[];
  do {
    ctx.font = `${size}px ${fonts.body}`;
    lines = textWrap(ctx, payload.result, 662);
    if (lines.length * (size + 12) <= 323) break;
    size -= 1;
  } while (size >= 25);
  if (size < 25) throw new Error('案件结果超出分享图可读范围。');
  lines.forEach((line, index) => ctx.fillText(line, 44, 229 + index * (size + 12)));
  return canvas;
}

function supportsVideoOnly(wx: Wechat): boolean {
  const version = wx.getAppBaseInfo?.().SDKVersion ?? wx.getSystemInfoSync?.().SDKVersion;
  if (!version || !/^\d+\.\d+\.\d+$/.test(version)) return false;
  const [major, minor, patch] = version.split('.').map(Number);
  return major > 3 || (major === 3 && (minor > 7 || (minor === 7 && patch >= 7)));
}

function rewardVideo(wx?: Wechat) {
  const adUnitId = typeof __WECHAT_REWARDED_AD_UNIT_ID__ === 'string' ? __WECHAT_REWARDED_AD_UNIT_ID__ : '';
  const listeners = new Set<(ready: boolean) => void>();
  type Slot = { ad: Ad; close: Close; error: () => void; resolve?: (result: RewardResult) => void };
  let slot: Slot | undefined;
  let ready = false;
  let disposed = false;

  function setReady(next: boolean) {
    if (ready === next) return;
    ready = next;
    for (const cb of listeners) {
      if (ready !== next || disposed) break;
      cb(next);
    }
  }

  function retire(current: Slot, result: RewardResult, replenish: boolean) {
    if (slot !== current) return;
    slot = undefined;
    try { current.ad.offClose(current.close); } catch { /* Older host can omit teardown. */ }
    try { current.ad.offError(current.error); } catch { /* Slot identity also fences callbacks. */ }
    try { current.ad.destroy(); } catch { /* Continue settling even if teardown fails. */ }
    current.resolve?.(result);
    setReady(false);
    if (replenish) preload();
  }

  function preload() {
    if (disposed || slot || !wx?.createRewardedVideoAd || !/^adunit-[\da-f]{16}$/.test(adUnitId)) return;
    try {
      if (!supportsVideoOnly(wx)) return;
      const ad = wx.createRewardedVideoAd({ adUnitId, multiton: true, disableFallbackSharePage: true });
      const current: Slot = {
        ad,
        close(value) {
          if (current.resolve) retire(current, value?.isEnded === true ? 'completed' : 'cancelled', true);
        },
        error() { retire(current, 'unavailable', false); },
      };
      slot = current;
      ad.onError(current.error);
      ad.onClose(current.close);
      if (slot !== current) return;
      void ad.load().then(() => {
        if (slot === current && !disposed) setReady(true);
      }, current.error);
    } catch {
      if (slot) retire(slot, 'unavailable', false);
    }
  }

  return {
    onRewardAvailability(cb: (ready: boolean) => void) {
      if (!disposed) { listeners.add(cb); preload(); }
      cb(ready);
      return () => { listeners.delete(cb); };
    },
    watchReward(): Promise<RewardResult> {
      const current = slot;
      if (!current || disposed || !ready || current.resolve) return Promise.resolve('unavailable');
      // 微信 ES2020 宿主没有 Promise.withResolvers。
      return new Promise(resolve => {
        current.resolve = resolve;
        setReady(false);
        if (slot !== current) return;
        try { void current.ad.show().catch(current.error); } catch { current.error(); }
      });
    },
    dispose() {
      disposed = true;
      listeners.clear();
      if (slot) retire(slot, 'unavailable', false);
    },
  };
}

export function createStoryPlatform(platform: GamePlatform, launchedAt = Date.now()): StoryPlatform {
  const environment = globalThis as typeof globalThis & { wx?: Wechat };
  const wx = platform.kind === 'wechat' ? environment.wx : undefined;
  const host = platform.kind === 'web' ? platform.canvas.ownerDocument?.defaultView : null;
  const navigation = host?.navigator;
  const startup = wx?.getLaunchOptionsSync?.()?.query ?? (host ? webQuery(host) : undefined);
  const trial = startup?.trial;
  let invite = parseInvite(startup);
  let activeKey = invite ? encodeQuery(inviteParams(invite)) : null;
  const seen = new Set<string>(activeKey ? [activeKey] : []);
  const listeners = new Set<(invite: StoryInvite) => void>();
  const reward = rewardVideo(wx);
  let disposed = false;
  let sharing = false;
  let menuShare: WechatShare | undefined;
  let menuResult: string | undefined;
  let flashlight: HTMLImageElement | undefined;
  if (wx?.shareAppMessage || (typeof navigation?.share === 'function' && typeof navigation.canShare === 'function')) {
    try {
      const image = platform.createImage();
      image.onload = () => { if (!disposed) flashlight = image; };
      image.src = platform.asset('art/items/flashlight.png');
    } catch { /* The share card also has a drawn flashlight. */ }
  }

  function receive(query?: Query, explicitEntry = false) {
    if (disposed) return;
    const incoming = parseInvite(query);
    if (!incoming) return;
    const key = encodeQuery(inviteParams(incoming));
    if (seen.has(key) && (!explicitEntry || activeKey === key)) return;
    seen.add(key);
    activeKey = key;
    invite = incoming;
    for (const cb of listeners) cb({ ...incoming });
  }

  // 微信单聊、群聊和带 shareTicket 的聊天卡都允许玩家主动重进已离开的案件。
  const show = (launch: Launch) => receive(launch?.query,
    launch?.scene === 1007 || launch?.scene === 1008 || launch?.scene === 1044 || launch?.scene === 1096);
  const pop = () => { if (host) receive(webQuery(host), true); };
  const menu = (): Partial<WechatShare> => !disposed && menuShare ? { ...menuShare } : {};
  wx?.onShow?.(show);
  host?.addEventListener('popstate', pop);
  try { wx?.hideShareMenu?.(forwardMenu); } catch { /* Menu is optional. */ }
  let menuRegistered = false;

  function prepareWechatShare(payload: StoryShare, query: string): WechatShare | undefined {
    if (menuShare?.query === query && menuShare.title === payload.title && menuResult === payload.result) return menuShare;
    const imageUrl = drawShareCard(platform, payload, flashlight).toTempFilePathSync?.({ fileType: 'png' });
    if (imageUrl) return { title: payload.title, query, imageUrl };
  }

  function setCurrentShare(payload: StoryShare | null) {
    if (disposed || !wx?.shareAppMessage || !wx.onShareAppMessage || !wx.showShareMenu || !wx.hideShareMenu) return;
    try {
      const params = payload && inviteParams(payload.invite);
      const outgoing = payload && params && parseInvite(params) && payload.title.trim() && payload.result.trim()
        ? prepareWechatShare(payload, encodeQuery(params)) : undefined;
      menuShare = outgoing;
      menuResult = outgoing ? payload?.result : undefined;
      if (outgoing) {
        if (!menuRegistered) {
          wx.onShareAppMessage(menu);
          menuRegistered = true;
        }
        wx.showShareMenu(directMenu);
        return;
      }
    } catch { /* 隐藏不可用的菜单结果。 */ }
    menuShare = undefined;
    menuResult = undefined;
    try { wx.hideShareMenu(forwardMenu); } catch { /* 菜单是可选能力。 */ }
  }

  async function share(payload: StoryShare): Promise<ShareResult> {
    if (disposed || sharing) return 'unavailable';
    const params = inviteParams(payload.invite);
    if (!parseInvite(params) || !payload.title.trim() || !payload.result.trim()) return 'unavailable';
    sharing = true;
    try {
      if (wx?.shareAppMessage) {
        const outgoing = prepareWechatShare(payload, encodeQuery(params));
        if (!outgoing) return 'unavailable';
        wx.shareAppMessage({ ...outgoing });
        return 'opened';
      }
      if (!host || !navigation) return 'unavailable';
      const url = new URL(host.location.href);
      url.search = encodeQuery(params);
      url.hash = '';
      const link = url.href;
      if (navigation.share) {
        const plain = { title: payload.title, text: payload.result, url: link };
        let data: ShareData = plain;
        if (navigation.canShare) {
          try {
            // Keep transient activation and include the link even in targets that only read text.
            const encoded = drawShareCard(platform, payload, flashlight).toDataURL('image/png').split(',')[1];
            const bytes = Uint8Array.from(atob(encoded), char => char.charCodeAt(0));
            const file = new File([bytes], 'story-result.png', { type: 'image/png' });
            const withImage = { ...plain, text: `${plain.text}\n${link}`, files: [file] };
            if (navigation.canShare(withImage)) data = withImage;
          } catch { /* Text and link are independently shareable. */ }
        }
        try {
          await navigation.share(data);
          return 'opened';
        } catch (error) {
          if (error && typeof error === 'object' && 'name' in error && error.name === 'AbortError') return 'cancelled';
          if (disposed) return 'unavailable';
        }
      }
      if (!navigation.clipboard?.writeText) return 'unavailable';
      await navigation.clipboard.writeText(link);
      return 'copied';
    } catch {
      return 'unavailable';
    } finally {
      sharing = false;
    }
  }

  return {
    launchedAt,
    get canShare() { return !disposed && Boolean(wx?.shareAppMessage || navigation?.share || navigation?.clipboard?.writeText); },
    recruitChannel: !invite && (trial === 'a' || trial === 'b') ? trial : undefined,
    getInvite: () => !disposed && invite ? { ...invite } : null,
    onInvite(cb) {
      if (!disposed) listeners.add(cb);
      return () => { listeners.delete(cb); };
    },
    closeInvite(value) {
      if (activeKey !== encodeQuery(inviteParams(value))) return;
      activeKey = null;
      invite = null;
    },
    setCurrentShare,
    share,
    onRewardAvailability: reward.onRewardAvailability,
    watchReward: reward.watchReward,
    report(event, fields) {
      if (disposed || !wx?.reportEvent || !/^[a-z][a-z0-9_]{0,63}$/.test(event)) return;
      const approved: Record<string, string | number> = {};
      for (const [key, value] of Object.entries(fields)) {
        if (!/^(first_day|source|cohort|gen|arm|audience|mode|day_offset|activation_day|elapsed_s|parent_day|within_7d|choice|status)$/.test(key)) continue;
        if (typeof value === 'number' ? Number.isFinite(value) : id.test(value)) approved[key] = value;
      }
      try { wx.reportEvent(event, approved); } catch { /* 上报失败不影响当前案件。 */ }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      reward.dispose();
      listeners.clear();
      seen.clear();
      invite = null;
      flashlight = undefined;
      menuShare = undefined;
      menuResult = undefined;
      wx?.offShow?.(show);
      host?.removeEventListener('popstate', pop);
      try {
        if (menuRegistered) wx?.offShareAppMessage?.(menu);
        wx?.hideShareMenu?.(forwardMenu);
      } catch { /* Optional APIs vary by host. */ }
    },
  };
}
