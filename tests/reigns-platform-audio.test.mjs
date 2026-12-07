import assert from 'node:assert/strict';
import test from 'node:test';
import { GameAudio } from '../src/audio.ts';
import { createPlatform } from '../src/platform.ts';
import { SwipeStore } from '../src/reigns/store.ts';
import { bundle, canvasHost, initialRun, installGlobals, memoryStorage, SLOT_A } from './fixtures/reigns-route-a.mjs';

const AUDIO_SETTINGS = 'time-travel.audio-settings.v1';

function nativeAudio(t, storage = memoryStorage()) {
  const voices = [];
  installGlobals(t, { wx: {
    createInnerAudioContext() {
      const voice = {
        plays: 0,
        play() { this.plays++; },
        pause() {}, stop() {}, seek() {}, destroy() {}, onError() {},
      };
      voices.push(voice);
      return voice;
    },
  } });
  const platform = { kind: 'wechat', storage, asset: path => path, onVisibility: () => () => {} };
  const audio = new GameAudio(platform);
  t.after(() => audio.dispose());
  return { audio, voices, platform };
}

test('微信循环音轨只在换曲或暂停恢复时重新调用 play', t => {
  const { audio, voices: [music, ambience] } = nativeAudio(t);
  audio.playMusic('home');
  audio.playAmbience('R_SHANBEI');
  assert.equal(music.plays, 0);
  audio.unlock();
  for (let i = 0; i < 4; i++) {
    audio.playMusic('home');
    audio.playAmbience('R_SHANBEI');
  }
  assert.deepEqual([music.plays, ambience.plays], [1, 1]);
  audio.playMusic('life');
  assert.equal(music.src, 'audio/music/life.mp3');
  assert.deepEqual([music.plays, ambience.plays], [2, 1]);
  audio.setExternalSuspend(true);
  audio.playMusic('life');
  audio.playAmbience('R_CAPITAL');
  assert.deepEqual([music.plays, ambience.plays], [2, 1]);
  audio.setExternalSuspend(false);
  assert.deepEqual([music.plays, ambience.plays], [3, 2]);
  assert.equal(ambience.src, 'audio/ambience/capital.mp3');
  audio.setVolume('music', 0);
  audio.setVolume('music', 0.5);
  assert.deepEqual([music.plays, ambience.plays], [4, 2]);
});

test('压低仅作用于音乐和环境音，重复触发延时并渐复至最新音量；危险心跳可立即停止', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_000 });
  const { audio, voices: [music, ambience, cue] } = nativeAudio(t);
  audio.playMusic('life');
  audio.playAmbience('R_CAPITAL');
  audio.unlock();
  audio.playCue('tap');
  const cueVolume = cue.volume;
  const ambientBase = ambience.volume;

  audio.duckMusic();
  assert.equal(music.volume, 0.45 ** 2 * 0.35);
  assert.equal(ambience.volume, ambientBase * 0.35);
  t.mock.timers.tick(500);
  audio.duckMusic(0.4, 750);
  audio.setVolume('music', 0.6);
  t.mock.timers.tick(500);
  assert.equal(music.volume, 0.6 ** 2 * 0.4);
  t.mock.timers.tick(350);
  assert.ok(music.volume > 0.6 ** 2 * 0.4 && music.volume < 0.6 ** 2);
  t.mock.timers.tick(400);
  assert.equal(music.volume, 0.6 ** 2);
  assert.equal(ambience.volume, ambientBase);
  assert.equal(cue.volume, cueVolume);

  audio.setDangerHeartbeat(true);
  assert.ok(ambience.volume > 0 && ambience.volume < ambientBase);
  assert.equal(music.volume, 0.6 ** 2);
  t.mock.timers.tick(500);
  audio.setDangerHeartbeat(true);
  assert.equal(ambience.volume, ambientBase);
  t.mock.timers.tick(500);
  assert.ok(ambience.volume < ambientBase);
  audio.setDangerHeartbeat(false);
  assert.equal(ambience.volume, ambientBase);
  t.mock.timers.tick(1_000);
  assert.equal(ambience.volume, ambientBase);
  assert.deepEqual([music.plays, ambience.plays, cue.plays], [1, 1, 1]);
});

test('旧声音设置默认允许震动，切换后新实例读回该偏好和原音量', t => {
  const storage = memoryStorage();
  const volumes = { music: 0.7, effects: 0, ambience: 0.4 };
  storage.setItem(AUDIO_SETTINGS, JSON.stringify(volumes));
  const { audio, platform } = nativeAudio(t, storage);
  assert.equal(audio.vibrateEnabled, true);
  audio.setVibrateEnabled(false);
  audio.dispose();

  const cold = new GameAudio(platform);
  t.after(() => cold.dispose());
  assert.deepEqual(cold.getSettings(), { ...volumes, vibrateEnabled: false });
  cold.setVolume('effects', 0.2);
  assert.deepEqual(JSON.parse(storage.getItem(AUDIO_SETTINGS)), { ...volumes, effects: 0.2, vibrateEnabled: false });
});

test('微信视口限制高 DPR，存储异常不被当作空档或写入成功', t => {
  let pixelRatio = 4;
  const storage = memoryStorage();
  installGlobals(t, { wx: {
    createCanvas: () => canvasHost(),
    getWindowInfo: () => ({ windowWidth: 390, windowHeight: 844, pixelRatio }),
    getStorageSync: key => storage.getItem(key) ?? '',
    setStorageSync: (key, value) => storage.setItem(key, value),
  } });
  const platform = createPlatform();
  assert.equal(platform.getViewport().pixelRatio, 2.5);
  assert.deepEqual([platform.canvas.width, platform.canvas.height], [975, 2110]);
  pixelRatio = 2;
  assert.equal(platform.getViewport().pixelRatio, 2);
  pixelRatio = 0;
  assert.equal(platform.getViewport().pixelRatio, 1);

  const store = new SwipeStore(platform.storage, bundle);
  const original = initialRun(4);
  const replacement = initialRun(1);
  assert.equal(store.writeRun(original), true);
  const writes = storage.writes.length;
  storage.readFault = key => key === SLOT_A;
  assert.equal(store.readRun().status, 'unavailable');
  assert.equal(store.writeRun(replacement, true), false);
  assert.equal(storage.writes.length, writes);
  storage.readFault = null;
  storage.writeFault = () => true;
  assert.equal(store.writeRun(replacement, true), false);
  assert.equal(store.readRun().run.runId, original.runId);
});
