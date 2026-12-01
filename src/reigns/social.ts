import type { GamePlatform } from '../platform';
import { drawReignsReportCard, encodeReignsChallengeQuery, parseReignsChallengeQuery } from './share';
import type {
  ReignsChallengeInvite, ReignsRewardPlacement, ReignsRewardResult, ReignsSharePayload, ReignsShareResult,
  ReignsSocialPort,
} from './types';

declare const __WECHAT_REWARDED_AD_UNIT_ID__: string;

type Query = Record<string, unknown>;
type Launch = { query?: Query; scene?: number };
type WechatShare = { title: string; query: string; imageUrl: string };
type ShareCanvas = HTMLCanvasElement & { toTempFilePathSync?(options: { fileType: 'png' }): string };
type RewardListener = (ready: boolean) => void;
type AdClose = (value?: { isEnded?: boolean }) => void;
type Ad = {
  load(): Promise<void>;
  show(): Promise<void>;
  onClose(cb: AdClose): void;
  offClose?(cb: AdClose): void;
  onError(cb: () => void): void;
  offError?(cb: () => void): void;
  destroy?(): void;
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
  createRewardedVideoAd?(options: { adUnitId: string; multiton?: boolean; disableFallbackSharePage?: boolean }): Ad;
  reportEvent?(event: string, fields: Record<string, string | number>): void;
};

const directMenu = { menus: ['shareAppMessage'] };
const shareMenus = { menus: ['shareAppMessage', 'shareTimeline'] };
const eventName = /^[a-z][a-z0-9_]{0,63}$/;
const reportField = /^(mode|seed|identity|elapsed_s|within_30s|victory|turns|death_id|combos|megaphone_uses|placement|status|amount)$/;
const reportValue = /^[A-Za-z0-9_-]{0,64}$/;

function webQuery(host: Window): Query {
  const query: Query = Object.create(null);
  for (const [key, value] of new URL(host.location.href).searchParams) {
    query[key] = key in query ? null : value;
  }
  return query;
}

function shareTitle({ summary }: ReignsSharePayload): string {
  return `${summary.deathName} · 第${summary.maxAct}幕 · 存活 ${summary.turnsSurvived} 回合`;
}

function rewardVideo(wx: Wechat | undefined, adUnitId: string) {
  type Slot = { ad: Ad; close: AdClose; error: () => void; resolve?: (result: ReignsRewardResult) => void };
  const listeners = new Set<RewardListener>();
  let slot: Slot | undefined;
  let ready = false;
  let disposed = false;

  function notify(cb: RewardListener) {
    try { cb(ready); } catch { /* 单个监听者不能阻塞广告结算或其他监听者。 */ }
  }

  function setReady(next: boolean) {
    if (ready === next) return;
    ready = next;
    for (const cb of listeners) {
      if (disposed || ready !== next) break;
      notify(cb);
    }
  }

  function retire(current: Slot, result: ReignsRewardResult) {
    if (slot !== current) return;
    // 先断开槽位，注销或销毁时同步触发的旧回调也不能结算。
    slot = undefined;
    const resolve = current.resolve;
    current.resolve = undefined;
    try { current.ad.offClose?.(current.close); } catch { /* 继续销毁。 */ }
    try { current.ad.offError?.(current.error); } catch { /* 继续销毁。 */ }
    try { current.ad.destroy?.(); } catch { /* 继续结算。 */ }
    resolve?.(result);
    setReady(false);
    // 播放结束换槽；预加载失败不立即重试，以免无库存时反复请求。
    if (resolve) preload();
  }

  function preload() {
    if (disposed || slot || typeof wx?.createRewardedVideoAd !== 'function' || !/^adunit-[\da-f]{16}$/.test(adUnitId)) return;
    let ad: Ad;
    try {
      ad = wx.createRewardedVideoAd({ adUnitId, multiton: true, disableFallbackSharePage: true });
    } catch {
      try { ad = wx.createRewardedVideoAd({ adUnitId }); } catch { return; }
    }
    const current: Slot = {
      ad,
      close(value) {
        if (current.resolve) retire(current, value?.isEnded === true ? 'completed' : 'cancelled');
      },
      error() { retire(current, 'unavailable'); },
    };
    slot = current;
    try {
      ad.onError(current.error);
      if (slot !== current) return;
      ad.onClose(current.close);
      if (slot !== current) return;
      void ad.load().then(() => { if (slot === current) setReady(true); }, current.error);
    } catch {
      current.error();
    }
  }

  preload();
  return {
    get ready() { return ready; },
    onRewardAvailability(cb: RewardListener) {
      if (!disposed) {
        listeners.add(cb);
        notify(cb);
      }
      return () => { listeners.delete(cb); };
    },
    watchReward(_placement: ReignsRewardPlacement): Promise<ReignsRewardResult> {
      const current = slot;
      if (disposed || !ready || !current || current.resolve) return Promise.resolve('unavailable');
      // 微信 ES2020 宿主通过 executor 保存原生回调的结算入口。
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
      if (slot) retire(slot, 'unavailable');
    },
  };
}

export function createReignsSocialPlatform(
  platform: GamePlatform, launchedAt = Date.now(), options?: { adUnitId?: string },
): ReignsSocialPort {
  const wx = platform.kind === 'wechat' ? (globalThis as typeof globalThis & { wx?: Wechat }).wx : undefined;
  const host = platform.kind === 'web' ? platform.canvas.ownerDocument?.defaultView : null;
  const navigation = host?.navigator;
  const adUnitId = options?.adUnitId ?? (typeof __WECHAT_REWARDED_AD_UNIT_ID__ === 'string' ? __WECHAT_REWARDED_AD_UNIT_ID__ : '');
  const reward = rewardVideo(wx, adUnitId);
  const seen = new Set<string>();
  const challenges = new Set<(invite: ReignsChallengeInvite) => void>();
  let pending: ReignsChallengeInvite | null = null;
  let disposed = false;
  let sharing = false;
  let menuRegistered = false;
  let menuShare: { payload: ReignsSharePayload; data: WechatShare } | undefined;

  function receive(query?: Query, explicitEntry = false) {
    if (disposed || !query) return;
    const incoming = parseReignsChallengeQuery(query);
    if (!incoming || (pending?.seed === incoming.seed && pending.identityId === incoming.identityId)) return;
    let key: string;
    try { key = encodeReignsChallengeQuery(incoming.seed, incoming.identityId ?? ''); } catch { return; }
    if (!explicitEntry && seen.has(key)) return;
    seen.add(key);
    pending = incoming;
    for (const cb of challenges) cb({ ...incoming });
  }

  // 仅聊天卡入口可以重开已处理的微信挑战，正常回前台仍按参数去重。
  const show = (launch: Launch) => {
    const scene = launch?.scene;
    receive(launch?.query, scene === 1007 || scene === 1008 || scene === 1044 || scene === 1096);
  };
  const pop = () => { if (host && !disposed) receive(webQuery(host), true); };
  const menu = (): Partial<WechatShare> => menuShare ? { ...menuShare.data } : {};
  function hideShareMenu() {
    menuShare = undefined;
    try { wx?.hideShareMenu?.(shareMenus); } catch { /* 宿主可能不支持此菜单。 */ }
  }

  if (host) {
    receive(webQuery(host));
    host.addEventListener('popstate', pop);
  } else if (wx) {
    try { receive(wx.getLaunchOptionsSync?.()?.query); } catch { /* 启动参数不可用不阻止开局。 */ }
    try { wx.onShow?.(show); } catch { /* 宿主可能不支持此监听。 */ }
    hideShareMenu();
  }

  function prepareWechatShare(payload: ReignsSharePayload): WechatShare | undefined {
    // 同种子也可能打出不同战报，只复用已设置的这一份结果。
    if (menuShare?.payload === payload) return menuShare.data;
    const query = encodeReignsChallengeQuery(payload.seed, payload.identityId);
    const canvas = drawReignsReportCard(platform, payload.summary, payload.relicNames) as ShareCanvas;
    const imageUrl = canvas.toTempFilePathSync?.({ fileType: 'png' });
    if (imageUrl) return { title: shareTitle(payload), query, imageUrl };
  }

  function setCurrentShare(payload: ReignsSharePayload | null) {
    if (disposed || !wx) return;
    try {
      if (payload && wx.onShareAppMessage && wx.showShareMenu) {
        const data = prepareWechatShare(payload);
        if (data) {
          menuShare = { payload, data };
          if (!menuRegistered) {
            wx.onShareAppMessage(menu);
            menuRegistered = true;
          }
          wx.showShareMenu(directMenu);
          return;
        }
      }
    } catch { /* 战报或菜单不可用时也要清掉旧邀请。 */ }
    hideShareMenu();
  }

  async function shareReport(payload: ReignsSharePayload): Promise<ReignsShareResult> {
    if (disposed || sharing) return 'unavailable';
    sharing = true;
    try {
      if (typeof wx?.shareAppMessage === 'function') {
        const outgoing = prepareWechatShare(payload);
        if (!outgoing) return 'unavailable';
        wx.shareAppMessage({ ...outgoing });
        return 'opened';
      }
      if (!host || !navigation) return 'unavailable';
      const url = new URL(host.location.href);
      url.search = encodeReignsChallengeQuery(payload.seed, payload.identityId);
      url.hash = '';
      const link = url.href;
      if (typeof navigation.share === 'function') {
        const plain: ShareData = { title: shareTitle(payload), text: payload.summary.epitaph, url: link };
        let outgoing = plain;
        if (typeof navigation.canShare === 'function') {
          try {
            // 同步导出以保留用户激活；只接收文本的平台也能看到挑战链接。
            const encoded = drawReignsReportCard(platform, payload.summary, payload.relicNames).toDataURL('image/png').split(',')[1];
            const bytes = Uint8Array.from(atob(encoded), character => character.charCodeAt(0));
            const file = new File([bytes], 'reigns-report.png', { type: 'image/png' });
            const withImage = { ...plain, text: `${plain.text}\n${link}`, files: [file] };
            if (navigation.canShare(withImage)) outgoing = withImage;
          } catch { /* 图片不可用时仍可分享文字和链接。 */ }
        }
        try {
          await navigation.share(outgoing);
          return 'opened';
        } catch (error) {
          if (error && typeof error === 'object' && 'name' in error && error.name === 'AbortError') return 'cancelled';
          if (disposed) return 'unavailable';
        }
      }
      if (typeof navigation.clipboard?.writeText !== 'function') return 'unavailable';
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
    get canShare() {
      return !disposed && (typeof wx?.shareAppMessage === 'function' || typeof navigation?.share === 'function'
        || typeof navigation?.clipboard?.writeText === 'function');
    },
    get rewardReady() { return !disposed && reward.ready; },
    getPendingChallenge: () => pending ? { ...pending } : null,
    onChallenge(cb) {
      if (!disposed) challenges.add(cb);
      return () => { challenges.delete(cb); };
    },
    clearPendingChallenge(invite) {
      if (pending?.seed === invite.seed && pending.identityId === invite.identityId) pending = null;
    },
    setCurrentShare,
    shareReport,
    onRewardAvailability: reward.onRewardAvailability,
    watchReward: reward.watchReward,
    reportEvent(event, fields = {}) {
      if (disposed || typeof event !== 'string' || !eventName.test(event)) return;
      try {
        if (typeof wx?.reportEvent !== 'function') return;
        const approved: Record<string, string | number> = {};
        for (const [key, value] of Object.entries(fields)) {
          if (!reportField.test(key)) continue;
          if (typeof value === 'number' ? Number.isFinite(value) : typeof value === 'string' && reportValue.test(value)) {
            approved[key] = value;
          }
        }
        wx.reportEvent(event, approved);
      } catch { /* 埋点失败不影响游戏。 */ }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      reward.dispose();
      challenges.clear();
      seen.clear();
      pending = null;
      hideShareMenu();
      try { wx?.offShow?.(show); } catch { /* 已禁止处理旧回调。 */ }
      try { if (menuRegistered) wx?.offShareAppMessage?.(menu); } catch { /* 已清掉旧邀请。 */ }
      host?.removeEventListener('popstate', pop);
    },
  };
}
