import assert from 'node:assert/strict';
import test from 'node:test';
import { StoryTrial } from '../src/story-trial.ts';

const day = 86_400_000;
const storage = () => {
  const values = new Map();
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
};

test('首触归因跨启动保留，只把首次剧情选择和主动的第二局计入转化', t => {
  const launchedAt = Date.UTC(2026, 10, 1, 5);
  const today = Math.floor((launchedAt + 8 * 3_600_000) / day);
  t.mock.timers.enable({ apis: ['Date'], now: launchedAt + 30_001 });
  const events = [];
  const port = { launchedAt, recruitChannel: 'a', report: (name, fields) => events.push({ name, fields }) };
  const local = storage();
  const trial = StoryTrial.open(local, port, { cohort: 'b', generation: 2, parentDay: today - 6 }, false);
  trial.visit();
  trial.start('case', true);
  trial.choice('case', true);
  const repeat = StoryTrial.open(local, port, null, true);
  assert.equal(repeat.adsEnabled, trial.adsEnabled);
  assert.deepEqual(repeat.shareAttribution(), { cohort: 'b', generation: 3, parentDay: today });
  repeat.visit();
  repeat.start('case', true);
  assert.equal(events.some(event => event.name === 'trial_second'), false);
  repeat.choice('case', true);
  repeat.start('life');
  t.mock.timers.tick(day);
  repeat.visit();
  repeat.visit();
  const activated = events.filter(event => event.name === 'trial_activate');
  assert.equal(activated.length, 1);
  assert.deepEqual(activated[0].fields, { first_day: today, source: 'friend', audience: 'new', cohort: 'b', gen: 2,
    arm: trial.adsEnabled ? 'video' : 'control', mode: 'case', activation_day: today, elapsed_s: 31, parent_day: today - 6, within_7d: 1 });
  assert.equal(events.filter(event => event.name === 'trial_entry').length, 1);
  assert.equal(events.filter(event => event.name === 'trial_second').length, 1);
  assert.deepEqual(events.filter(event => event.name === 'trial_visit').map(event => event.fields.day_offset), [0, 1]);
  const expired = StoryTrial.open(storage(), port, { generation: 4, cohort: 'b', parentDay: today - 6 }, false);
  expired.choice('case', true);
  assert.equal(events.at(-1).fields.within_7d, 0);
  StoryTrial.open(storage(), port, null, true);
  assert.equal(events.at(-1).fields.audience, 'existing');
  assert.equal(events.at(-1).fields.cohort, 'direct');
});
