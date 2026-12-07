import type { GamePlatform } from '../platform';
import { drawReignsReportCard } from './share';
import type {
  ReignsChallengeInvite, ReignsRewardPlacement, ReignsRewardResult, ReignsSharePayload, ReignsShareResult,
  ReignsShareMenuContext, ReignsSocialPort,
} from './types';

declare const __WECHAT_REWARDED_AD_UNIT_ID__: string;

type Query = Record<string, unknown>;
type Launch = { query?: Query; scene?: number };
type WechatShare = { title: string; query?: string; imageUrl?: string };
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
  createRewardedVideoAd?(options: { adUnitId: string; multiton?: boolean; disableFallbackSharePage?: boolean }): Ad;
  reportEvent?(event: string, fields: Record<string, string | number>): void;
};

const directMenu = { menus: ['shareAppMessage'] };
const homeShare: WechatShare = { title: '穿越了这次我带大喇叭逆袭' };
const eventName = /^[a-z][a-z0-9_]{0,63}$/;
const reportField = /^(mode|seed|identity|elapsed_s|within_15s|within_30s|victory|turns|death_id|combos|megaphone_uses|placement|option|status|amount)$/;
const reportValue = /^[A-Za-z0-9_-]{0,64}$/;

const contentVersionPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const identityPattern = /^[A-Z][A-Z0-9_]{0,63}$/;

export function encodeReignsChallengeQuery(invite: ReignsChallengeInvite): string {
  const { version, contentVersion, identityId, seed } = invite;
  if (version !== 3 || !Number.isInteger(seed) || seed < 0 || seed > 0xffffffff
    || typeof contentVersion !== 'string' || !contentVersionPattern.test(contentVersion)
    || typeof identityId !== 'string' || !identityPattern.test(identityId)) throw new RangeError('无效的同身份挑战。');
  return `sv=3&scene=reigns&cv=${encodeURIComponent(contentVersion)}&seed=${seed}&identityId=${encodeURIComponent(identityId)}`;
}

/** 微信查询和 URLSearchParams 已解码；这里不再次解码或宽松转换种子。 */
export function parseReignsChallengeQuery(query: Record<string, unknown>): ReignsChallengeInvite | null {
  const { sv, scene, cv, seed: raw, identityId } = query;
  if (sv !== '3' || scene !== 'reigns' || typeof raw !== 'string' || !/^(0|[1-9][0-9]{0,9})$/.test(raw)
    || typeof cv !== 'string' || !contentVersionPattern.test(cv)
    || typeof identityId !== 'string' || !identityPattern.test(identityId)) return null;
  const seed = Number(raw);
  return seed <= 0xffffffff ? { version: 3, contentVersion: cv, seed, identityId } : null;
}

function sameInvite(a: ReignsChallengeInvite | null, b: ReignsChallengeInvite): boolean {
  return a !== null && a.version === b.version && a.contentVersion === b.contentVersion && a.seed === b.seed && a.identityId === b.identityId;
}

function webQuery(host: Window): Query {
  const query: Query = Object.create(null);
  for (const [key, value] of new URL(host.location.href).searchParams) {
    query[key] = key in query ? null : value;
  }
  return query;
}

function shareTitle({ board }: ReignsSharePayload): string {
  return `${board.masthead}｜${board.stamp.text}｜撑到第${board.turnsSurvived}幕`;
}

const PRELOAD_RETRY_COOLDOWN_MS = 30_000;
const REWARD_TIMEOUT_MS = 45_000;

function rewardVideo(wx: Wechat | undefined, adUnitId: string, timeoutMs: number) {
  type Slot = {
    ad: Ad; multiton: boolean; close: AdClose; error: () => void;
    resolve?: (result: ReignsRewardResult) => void; timer?: ReturnType<typeof setTimeout>; timedOut?: true;
  };
  const configured = typeof wx?.createRewardedVideoAd === 'function' && /^adunit-[\da-f]{16}$/.test(adUnitId);
  const listeners = new Set<RewardListener>();
  let slot: Slot | undefined;
  let ready = false;
  let disposed = false;
  let lastFailureAt = 0;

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
    clearTimeout(current.timer);
    try { current.ad.offClose?.(current.close); } catch { /* 槽已断开，旧回调不会结算。 */ }
    try { current.ad.offError?.(current.error); } catch { /* 槽已断开，旧回调不会结算。 */ }
    if (current.multiton) {
      try { current.ad.destroy?.(); } catch { /* 继续结算。 */ }
    }
    resolve?.(result);
    setReady(false);
    // 播放结束换槽；预加载失败记录冷却时间，避免无库存时立即循环请求，但冷却后可恢复。
    if (resolve || current.timedOut) {
      preload();
    } else if (!disposed) {
      lastFailureAt = Date.now();
    }
  }

  function preload() {
    if (disposed || slot || !configured || typeof wx?.createRewardedVideoAd !== 'function') return;
    let ad: Ad;
    let multiton = false;
    try {
      ad = wx.createRewardedVideoAd({ adUnitId, multiton: true, disableFallbackSharePage: true });
      multiton = true;
    } catch {
      try { ad = wx.createRewardedVideoAd({ adUnitId }); } catch { lastFailureAt = Date.now(); return; }
    }
    const current: Slot = {
      ad,
      multiton,
      close(value) {
        if (current.resolve || current.timedOut) retire(current, value?.isEnded === true ? 'completed' : 'cancelled');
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
    get configured() { return configured; },
    get ready() { return ready; },
    ensurePreloaded() {
      if (disposed || !configured || slot || ready) return;
      if (Date.now() - lastFailureAt < PRELOAD_RETRY_COOLDOWN_MS) return;
      preload();
    },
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
        current.timer = setTimeout(() => {
          if (slot !== current) return;
          if (current.multiton) { retire(current, 'error'); return; }
          // 单例的旧关闭事件没有播放编号；先解锁游戏，但等原播放退出才重新报价。
          current.timedOut = true;
          current.resolve = undefined;
          resolve('error');
        }, timeoutMs);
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
  platform: GamePlatform, launchedAt = Date.now(), options?: { adUnitId?: string; rewardTimeoutMs?: number },
): ReignsSocialPort {
  const wx = platform.kind === 'wechat' ? (globalThis as typeof globalThis & { wx?: Wechat }).wx : undefined;
  const host = platform.kind === 'web' ? platform.canvas.ownerDocument?.defaultView : null;
  const navigation = host?.navigator;
  const adUnitId = options?.adUnitId ?? (typeof __WECHAT_REWARDED_AD_UNIT_ID__ === 'string' ? __WECHAT_REWARDED_AD_UNIT_ID__ : '');
  const reward = rewardVideo(wx, adUnitId, options?.rewardTimeoutMs ?? REWARD_TIMEOUT_MS);
  const seen = new Set<string>();
  const challenges = new Set<(invite: ReignsChallengeInvite) => void>();
  let pending: ReignsChallengeInvite | null = null;
  let disposed = false;
  let sharing = false;
  let menuRegistered = false;
  let menuShare = homeShare;
  let menuReport: ReignsSharePayload | undefined;
  let cached: { key: string; imageUrl?: string; file?: File } | undefined;

  function receive(query?: Query, explicitEntry = false) {
    if (disposed || !query) return;
    const incoming = parseReignsChallengeQuery(query);
    if (!incoming || sameInvite(pending, incoming)) return;
    const key = encodeReignsChallengeQuery(incoming);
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
  const menu = (): WechatShare => {
    if (menuReport && !menuShare.imageUrl) {
      const { imageUrl } = prepareReport(menuReport);
      if (imageUrl) menuShare = { ...menuShare, imageUrl };
    }
    return { ...menuShare };
  };

  if (host) {
    receive(webQuery(host));
    host.addEventListener('popstate', pop);
  } else if (wx) {
    try { receive(wx.getLaunchOptionsSync?.()?.query); } catch { /* 启动参数不可用不阻止开局。 */ }
    try { wx.onShow?.(show); } catch { /* 宿主可能不支持此监听。 */ }
    try {
      if (wx.onShareAppMessage) {
        wx.onShareAppMessage(menu);
        menuRegistered = true;
      }
    } catch { /* 无转发回调的宿主仍可用主动分享。 */ }
    try { wx.showShareMenu?.(directMenu); } catch { /* 不影响开局。 */ }
  }

  function prepareReport(payload: ReignsSharePayload) {
    if (cached?.key === payload.key) return cached;
    const result: NonNullable<typeof cached> = { key: payload.key };
    cached = undefined;
    try {
      if (wx) {
        const canvas = drawReignsReportCard(platform, payload.board) as ShareCanvas;
        result.imageUrl = canvas.toTempFilePathSync?.({ fileType: 'png' }) || undefined;
      } else if (typeof navigation?.share === 'function' && typeof navigation.canShare === 'function') {
        const data = drawReignsReportCard(platform, payload.board).toDataURL('image/png');
        const encoded = data.startsWith('data:image/png;base64,') && data.split(',')[1];
        if (encoded) {
          const bytes = Uint8Array.from(atob(encoded), character => character.charCodeAt(0));
          result.file = new File([bytes], 'reigns-report.png', { type: 'image/png' });
        }
      }
    } catch { /* 微信菜单和 Web 可继续发当前挑战文字。 */ }
    if (result.imageUrl || result.file) cached = result;
    return result;
  }

  function setCurrentShare(context: ReignsShareMenuContext) {
    if (disposed) return;
    menuShare = homeShare;
    menuReport = undefined;
    if (context.kind === 'home') return;
    if (context.kind === 'run') {
      cached = undefined;
      menuShare = { title: '同身份开新局｜敢撑过第30幕吗？', query: encodeReignsChallengeQuery(context.invite) };
      return;
    }
    const { payload } = context;
    menuReport = payload;
    const { imageUrl } = prepareReport(payload);
    menuShare = { title: shareTitle(payload), query: encodeReignsChallengeQuery(payload.invite), ...(imageUrl && { imageUrl }) };
  }

  async function shareReport(payload: ReignsSharePayload): Promise<ReignsShareResult> {
    if (disposed || sharing) return 'unavailable';
    sharing = true;
    try {
      const query = encodeReignsChallengeQuery(payload.invite);
      if (typeof wx?.shareAppMessage === 'function') {
        const { imageUrl } = prepareReport(payload);
        wx.shareAppMessage({ title: shareTitle(payload), query, ...(imageUrl && { imageUrl }) });
        return 'opened';
      }
      if (!host || !navigation) return 'unavailable';
      const url = new URL(host.location.href);
      url.search = query;
      url.hash = '';
      const link = url.href;
      if (typeof navigation.share === 'function') {
        const plain: ShareData = { title: shareTitle(payload), text: payload.board.epitaph, url: link };
        let outgoing = plain;
        const { file } = prepareReport(payload);
        if (file && typeof navigation.canShare === 'function') {
          try {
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
    get rewardConfigured() { return !disposed && reward.configured; },
    getPendingChallenge: () => pending ? { ...pending } : null,
    onChallenge(cb) {
      if (!disposed) challenges.add(cb);
      return () => { challenges.delete(cb); };
    },
    clearPendingChallenge(invite) {
      if (sameInvite(pending, invite)) pending = null;
    },
    setCurrentShare,
    shareReport,
    onRewardAvailability: reward.onRewardAvailability,
    ensureRewardPreloaded: reward.ensurePreloaded,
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
      menuShare = homeShare;
      menuReport = undefined;
      cached = undefined;
      try { wx?.offShow?.(show); } catch { /* 已禁止处理旧回调。 */ }
      try { if (menuRegistered) wx?.offShareAppMessage?.(menu); } catch { /* 已清掉旧邀请。 */ }
      host?.removeEventListener('popstate', pop);
    },
  };
}
