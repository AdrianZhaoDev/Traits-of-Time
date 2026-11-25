import type { ContentBundle } from './game/core/types/content.generated';
import type { SessionSave } from './game/application/GameSession';
import { createFlashlightCase, createLifeFork, type ForkOption, type ForkResult, type StoryFork } from './game/application/StoryFork';
import type { RecordStorage } from './game/presentation/LifetimeRecords';
import type { StoryInvite, StoryPlatform, StoryShare } from './story-platform';
import { StoryTrial } from './story-trial';

export interface StoryPanel {
  mode: 'case' | 'replay';
  title: string;
  situation: string;
  choices: readonly ForkOption[];
  result: ForkResult | null;
  friend: ForkResult | null;
  fromFriend: boolean;
}

interface EndedLife {
  id: string;
  save: SessionSave;
  fork?: StoryFork | null;
  unlocked: boolean;
}

const PASS_KEY = 'time-travel.ending-replay.v1';

/** Owns temporary story branches. CurrentLifeStore, lifetime records and inheritance are never its ports. */
export class StoryPlay {
  readonly edition: string;
  panel: StoryPanel | null = null;
  trial: StoryTrial | null = null;
  private caseFork: StoryFork | null = null;
  private active: StoryFork | null = null;
  private invite: StoryInvite | null = null;
  private ending: EndedLife | null = null;
  private adReady = false;
  private watching: object | null = null;
  private payload: StoryShare | null = null;
  private readonly cleanups: (() => void)[] = [];

  constructor(private readonly bundle: ContentBundle, private readonly fingerprint: string,
    private readonly port: StoryPlatform | undefined, private readonly storage: RecordStorage) {
    this.edition = `f1-${fingerprint.slice(0, 12)}`;
  }

  connect(readOnly: boolean, existingLife: boolean, receive: (invite: StoryInvite) => void, changed: () => void): void {
    if (!this.port) return;
    const invite = this.port.getInvite();
    if (!readOnly) {
      this.trial = StoryTrial.open(this.storage, this.port, invite?.edition === this.edition ? invite : null, existingLife);
      this.trial?.visit();
      if (this.trial?.adsEnabled) this.cleanups.push(this.port.onRewardAvailability(ready => {
        if (this.adReady === ready) return;
        this.adReady = ready;
        this.prepareReplay();
        changed();
      }));
    }
    this.cleanups.push(this.port.onInvite(receive));
    if (invite) receive(invite);
  }

  get canShare(): boolean { return !!this.port?.canShare && this.payload !== null; }
  get unlocked(): boolean { return this.ending?.unlocked === true; }
  get rewardState(): 'hidden' | 'ready' | 'loading' {
    if (this.watching) return 'loading';
    return this.ending?.fork && (this.adReady || this.ending.unlocked) ? 'ready' : 'hidden';
  }

  openCase(invite: StoryInvite | null): boolean {
    if (invite && invite.edition !== this.edition) return false;
    const fork = this.caseFork ??= createFlashlightCase(this.bundle, this.fingerprint);
    if (invite && !fork.choices.some(choice => choice.id === invite.choice)) return false;
    this.leave();
    this.invite = invite;
    this.present('case', fork);
    this.trial?.start('case', !!invite);
    return true;
  }

  private present(mode: StoryPanel['mode'], fork: StoryFork): void {
    this.active = fork;
    this.panel = { mode, title: fork.title, situation: fork.situation, choices: fork.choices,
      result: null, friend: null, fromFriend: this.invite !== null };
  }

  choose(id: string): boolean {
    const panel = this.panel;
    const fork = this.active;
    if (!panel || panel.result || !fork || !fork.choices.some(choice => choice.id === id)) return false;
    const result = fork.resolve(id);
    const friend = this.invite ? (this.invite.choice === id ? result : fork.resolve(this.invite.choice)) : null;
    this.panel = { ...panel, result, friend };
    if (panel.mode === 'case') {
      this.trial?.choice('case', !!this.invite);
      const attribution = this.trial?.shareAttribution() ?? { generation: (this.invite?.generation ?? 0) + 1 };
      this.payload = { invite: { edition: this.edition, choice: id, ...attribution }, title: `明末手电案，我选了「${result.label}」`, result: result.conclusion };
      this.port?.setCurrentShare?.(this.payload);
    }
    this.trial?.event('story_result', { mode: panel.mode, choice: id });
    return true;
  }

  async share(): Promise<string> {
    const payload = this.payload;
    if (!this.canShare || !this.port || !payload) return '当前环境无法转发案件。';
    this.trial?.event('story_share_tap');
    const status = await this.port.share(payload);
    this.trial?.event('story_share_ui', { status });
    if (payload !== this.payload) return '';
    if (status === 'copied') return '同案链接已复制。';
    if (status === 'unavailable') return '此处无法转发。你仍可以继续玩。';
    return '';
  }

  leave(): void {
    if (this.payload) this.port?.setCurrentShare?.(null);
    if (this.invite) this.port?.closeInvite(this.invite);
    this.invite = null;
    this.active = null;
    this.panel = null;
    this.payload = null;
  }

  setEnding(id: string, save: SessionSave): void {
    if (!this.trial?.adsEnabled || this.ending?.id === id) return;
    let unlocked = false;
    try { unlocked = this.storage.getItem(PASS_KEY) === id; } catch { /* The in-memory grant can still serve this session. */ }
    this.ending = { id, save, unlocked };
    this.prepareReplay();
  }

  private prepareReplay(): void {
    const ending = this.ending;
    if (!ending || ending.fork !== undefined || !(this.adReady || ending.unlocked)) return;
    ending.fork = createLifeFork(this.bundle, this.fingerprint, ending.save);
  }

  async watchReplay(changed: () => void, stillAtEnding: () => boolean): Promise<string | null> {
    const ending = this.ending;
    if (this.rewardState !== 'ready' || !ending?.fork || !this.port) return null;
    if (!ending.unlocked) {
      const ticket = {};
      this.watching = ticket;
      changed();
      this.trial?.event('replay_ad_tap');
      const result = await this.port.watchReward().catch(() => 'unavailable' as const);
      this.trial?.event('replay_ad_close', { status: result });
      if (this.watching !== ticket || this.ending !== ending) return null;
      this.watching = null;
      if (!stillAtEnding()) return null;
      if (result !== 'completed') return result === 'cancelled' ? '视频已关闭，可以继续查看人生报告。' : '暂时没有可观看的视频，可以直接重开人生。';
      ending.unlocked = true;
      try { this.storage.setItem(PASS_KEY, ending.id); } catch { /* Grant remains valid until this life is closed. */ }
    }
    this.leave();
    this.present('replay', ending.fork);
    return '';
  }

  cancelWatch(): void { this.watching = null; }

  resetLife(): void {
    this.cancelWatch();
    this.leave();
    this.ending = null;
  }

  dispose(): void {
    this.resetLife();
    for (const cleanup of this.cleanups) cleanup();
    this.port?.dispose();
  }
}
