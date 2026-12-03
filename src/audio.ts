import type { GamePlatform } from "./platform";

export type AudioChannel = "music" | "effects" | "ambience";
export type AudioCue = "tap" | "reveal" | "choice" | "gain" | "achievement" | "death" | "item";
export interface AudioSettings {
  music: number;
  effects: number;
  ambience: number;
}

type MusicTrack = "home" | "life" | "ending";
const SETTINGS_KEY = "time-travel.audio-settings.v1";
const CHANNELS: readonly AudioChannel[] = ["music", "effects", "ambience"];
const AMBIENCE: Readonly<Record<string, string>> = {
  R_SHANBEI: "shanbei",
  R_CAPITAL: "capital",
  R_JIANGNAN: "jiangnan",
};
const CUE_GAIN: Readonly<Record<AudioCue, number>> = {
  tap: 0.7, reveal: 0.8, choice: 0.75, gain: 0.8,
  achievement: 0.8, death: 0.55, item: 0.8,
};
const VOICE_COUNT = 4;

interface NativeAudioContext {
  src: string;
  loop: boolean;
  volume: number;
  obeyMuteSwitch: boolean;
  play(): void;
  pause(): void;
  stop(): void;
  seek(position: number): void;
  destroy(): void;
  onError(cb: (error: unknown) => void): void;
  offError?: (cb: (error: unknown) => void) => void;
}

interface AudioEnvironment {
  wx?: {
    createInnerAudioContext(): NativeAudioContext;
    onAudioInterruptionBegin?: (cb: () => void) => void;
    offAudioInterruptionBegin?: (cb: () => void) => void;
    onAudioInterruptionEnd?: (cb: () => void) => void;
    offAudioInterruptionEnd?: (cb: () => void) => void;
  };
}

/** A fixed pool reuses players; a missing MP3 stays silent, never synthesized. */
class AudioVoice {
  private readonly web: HTMLAudioElement | null;
  private readonly native: NativeAudioContext | null;
  private source: string | null = null;
  private readonly failed = (error: unknown): void => {
    if (this.source) this.onFailure(this.source, error);
  };
  private readonly webFailed = (): void => this.failed(this.web?.error);
  private readonly playRejected = (error: unknown): void => {
    // Gesture policy and a superseded play() are not missing/corrupt files.
    if (error instanceof Error && (error.name === "NotAllowedError" || error.name === "AbortError")) return;
    this.failed(error);
  };

  constructor(
    platform: GamePlatform,
    loop: boolean,
    private readonly unavailable: Set<string>,
    private readonly onFailure: (source: string, error: unknown) => void,
  ) {
    if (platform.kind === "wechat") {
      // The native audio host is not described by the DOM TypeScript library.
      const environment = globalThis as typeof globalThis & AudioEnvironment;
      if (!environment.wx) throw new Error("微信音频环境不可用。");
      this.native = environment.wx.createInnerAudioContext();
      this.native.loop = loop;
      this.native.obeyMuteSwitch = true;
      this.native.onError(this.failed);
      this.web = null;
    } else {
      this.web = new Audio();
      this.web.preload = "none";
      this.web.loop = loop;
      this.web.addEventListener("error", this.webFailed);
      this.native = null;
    }
  }

  setSource(source: string | null): void {
    if (source === this.source) return;
    this.stop();
    this.source = source;
    if (this.web) {
      if (source) this.web.src = source;
      else this.web.removeAttribute("src");
    } else if (this.native && source) {
      this.native.src = source;
    }
  }

  setVolume(value: number): void {
    if (this.web) this.web.volume = value;
    if (this.native) this.native.volume = value;
  }

  play(restart = false): void {
    if (!this.source || this.unavailable.has(this.source)) return;
    if (this.web) {
      if (restart && this.web.readyState > 0) this.web.currentTime = 0;
      void this.web.play().catch(this.playRejected);
    } else if (this.native) {
      if (restart) {
        try { this.native.seek(0); } catch { /* 部分基础库未就绪时直接播放。 */ }
      }
      this.native.play();
    }
  }

  pause(): void {
    this.web?.pause();
    this.native?.pause();
  }

  stop(): void {
    if (this.web) {
      this.web.pause();
      if (this.web.readyState > 0) this.web.currentTime = 0;
    }
    this.native?.stop();
  }

  dispose(): void {
    this.stop();
    if (this.web) {
      this.web.removeEventListener("error", this.webFailed);
      this.web.removeAttribute("src");
      this.web.load();
    }
    if (this.native) {
      this.native.offError?.(this.failed);
      this.native.destroy();
    }
    this.source = null;
  }
}

export class GameAudio {
  private readonly settings: AudioSettings = { music: 0.45, effects: 0.65, ambience: 0.3 };
  private readonly lastAudible: AudioSettings = { music: 0.45, effects: 0.65, ambience: 0.3 };
  private readonly unavailable = new Set<string>();
  private readonly music: AudioVoice;
  private readonly ambience: AudioVoice;
  private readonly voices: AudioVoice[] = [];
  private readonly cueGains = new Float32Array(VOICE_COUNT).fill(1);
  private readonly unsubscribeVisibility: () => void;
  private readonly unsubscribeInterruption: () => void;
  private musicTrack: MusicTrack | null = null;
  private ambienceRegion: string | null = null;
  private nextVoice = 0;
  private unlocked = false;
  private visibilitySuspended = false;
  private interruptedSuspended = false;
  private externalSuspended = false;
  private disposed = false;
  private storageWarning = false;
  private readonly cueFailureCounts = new Map<string, number>();
  private readonly fileFailed = (source: string, error: unknown): void => {
    if (this.disposed || this.unavailable.has(source)) return;
    this.unavailable.add(source);
    console.warn(`音频文件不可用，保持静音：${source}`, error);
  };
  private readonly cueFailed = (source: string, error: unknown): void => {
    if (this.disposed || this.unavailable.has(source)) return;
    const count = (this.cueFailureCounts.get(source) ?? 0) + 1;
    this.cueFailureCounts.set(source, count);
    // 微信短音效快速复用时偶发瞬时解码错误，连续失败 3 次再静默该素材。
    if (this.platform.kind === "wechat" && count < 3) return;
    this.fileFailed(source, error);
  };

  constructor(private readonly platform: GamePlatform) {
    this.readSettings();
    this.music = new AudioVoice(platform, true, this.unavailable, this.fileFailed);
    this.ambience = new AudioVoice(platform, true, this.unavailable, this.fileFailed);
    for (let i = 0; i < VOICE_COUNT; i += 1) {
      this.voices.push(new AudioVoice(platform, false, this.unavailable, this.cueFailed));
    }
    this.unsubscribeVisibility = platform.onVisibility((visible) => {
      this.visibilitySuspended = !visible;
      this.syncSuspension();
    });
    const wx = platform.kind === "wechat" ? (globalThis as typeof globalThis & AudioEnvironment).wx : undefined;
    if (wx?.onAudioInterruptionBegin && wx?.onAudioInterruptionEnd) {
      const onBegin = (): void => {
        this.interruptedSuspended = true;
        this.syncSuspension();
      };
      const onEnd = (): void => {
        this.interruptedSuspended = false;
        this.syncSuspension();
      };
      wx.onAudioInterruptionBegin(onBegin);
      wx.onAudioInterruptionEnd(onEnd);
      this.unsubscribeInterruption = () => {
        wx.offAudioInterruptionBegin?.(onBegin);
        wx.offAudioInterruptionEnd?.(onEnd);
      };
    } else {
      this.unsubscribeInterruption = () => {};
    }
  }

  private get suspended(): boolean {
    return this.visibilitySuspended || this.interruptedSuspended || this.externalSuspended;
  }

  private syncSuspension(): void {
    if (this.disposed) return;
    if (this.suspended) {
      this.music.pause();
      this.ambience.pause();
      for (const voice of this.voices) voice.stop();
    } else {
      this.playCurrentLoops();
    }
  }

  /** Pause/resume game audio during external playback such as rewarded video ads. */
  setExternalSuspend(suspended: boolean): void {
    if (this.disposed || this.externalSuspended === suspended) return;
    this.externalSuspended = suspended;
    this.syncSuspension();
  }

  getSettings(): AudioSettings {
    return { ...this.settings };
  }

  /** Call synchronously from a real tap/key gesture before playing a cue. */
  unlock(): void {
    if (this.disposed) return;
    this.unlocked = true;
    this.playCurrentLoops();
  }

  playMusic(track: MusicTrack): void {
    if (this.disposed) return;
    this.musicTrack = track;
    this.music.setSource(this.platform.asset(`audio/music/${track}.mp3`));
    this.playCurrentLoops();
  }

  playAmbience(region: string | null): void {
    if (this.disposed) return;
    const file = region ? AMBIENCE[region] : undefined;
    this.ambienceRegion = file ? region : null;
    this.ambience.setSource(file ? this.platform.asset(`audio/ambience/${file}.mp3`) : null);
    this.playCurrentLoops();
  }

  playCue(cue: AudioCue): void {
    if (this.disposed || !this.unlocked || this.suspended || this.settings.effects <= 0) return;
    const index = this.nextVoice;
    this.nextVoice = (index + 1) % VOICE_COUNT;
    const voice = this.voices[index];
    voice.stop();
    voice.setSource(this.platform.asset(`audio/cues/${cue}.mp3`));
    this.cueGains[index] = CUE_GAIN[cue];
    voice.setVolume(this.settings.effects ** 2 * CUE_GAIN[cue]);
    voice.play(true);
  }

  setVolume(channel: AudioChannel, value: number): void {
    if (this.disposed || !Number.isFinite(value)) return;
    const volume = Math.max(0, Math.min(1, value));
    if (volume > 0) this.lastAudible[channel] = volume;
    this.settings[channel] = volume;
    try {
      this.platform.storage.setItem(SETTINGS_KEY, JSON.stringify(this.settings));
    } catch (error) {
      if (!this.storageWarning) console.warn("音量设置无法保存，仅在本次运行中生效。", error);
      this.storageWarning = true;
    }
    if (channel === "effects") {
      for (let i = 0; i < this.voices.length; i += 1) {
        this.voices[i].setVolume(volume ** 2 * this.cueGains[i]);
        if (volume === 0) this.voices[i].stop();
      }
    }
    this.playCurrentLoops();
  }

  toggleMute(channel?: AudioChannel): void {
    if (this.disposed) return;
    if (channel) {
      this.setVolume(channel, this.settings[channel] > 0 ? 0 : this.lastAudible[channel]);
      return;
    }
    const mute = CHANNELS.some((name) => this.settings[name] > 0);
    for (const name of CHANNELS) this.setVolume(name, mute ? 0 : this.lastAudible[name]);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.unsubscribeVisibility();
    this.unsubscribeInterruption();
    this.music.dispose();
    this.ambience.dispose();
    for (const voice of this.voices) voice.dispose();
  }

  private playCurrentLoops(): void {
    if (this.disposed || !this.unlocked || this.suspended) return;
    // Square slider values at the player boundary for perceptually useful travel.
    this.music.setVolume(this.settings.music ** 2);
    this.ambience.setVolume(this.settings.ambience ** 2);
    if (this.musicTrack && this.settings.music > 0) this.music.play();
    else this.music.pause();
    if (this.ambienceRegion && this.settings.ambience > 0) this.ambience.play();
    else this.ambience.pause();
  }

  private readSettings(): void {
    try {
      const raw = this.platform.storage.getItem(SETTINGS_KEY);
      if (!raw) return;
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
      for (const channel of CHANNELS) {
        const value: unknown = Object.getOwnPropertyDescriptor(parsed, channel)?.value;
        if (typeof value !== "number" || !Number.isFinite(value)) continue;
        this.settings[channel] = Math.max(0, Math.min(1, value));
        if (this.settings[channel] > 0) this.lastAudible[channel] = this.settings[channel];
      }
    } catch (error) {
      console.warn("无法读取音量设置，本次使用默认音量。", error);
    }
  }
}
