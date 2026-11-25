import type { RecordStorage } from './game/presentation/LifetimeRecords';
import type { StoryInvite, StoryPlatform } from './story-platform';

const STORAGE_KEY = 'time-travel.case-trial.v1';
const shanghaiDay = (time: number) => Math.floor((time + 8 * 3_600_000) / 86_400_000);
type Cohort = 'a' | 'b' | 'direct';
interface Enrollment {
  firstAt: number;
  audience: 'new' | 'existing';
  firstChoiceAt: number | null;
  lastDay: number;
  source: 'direct' | 'friend';
  cohort: Cohort;
  generation: number;
  parentDay: number | null;
  arm: 'control' | 'video';
  secondStart: boolean;
}

function isEnrollment(data: unknown): data is Enrollment {
  if (!data || typeof data !== 'object') return false;
  const row = data as Partial<Enrollment>;
  return typeof row.firstAt === 'number' && Number.isSafeInteger(row.firstAt) && row.firstAt > 0
    && (row.audience === 'new' || row.audience === 'existing')
    && (row.firstChoiceAt === null || typeof row.firstChoiceAt === 'number' && Number.isSafeInteger(row.firstChoiceAt))
    && Number.isInteger(row.lastDay) && (row.source === 'direct' || row.source === 'friend')
    && (row.cohort === 'a' || row.cohort === 'b' || row.cohort === 'direct')
    && typeof row.generation === 'number' && Number.isInteger(row.generation) && row.generation >= 0
    && (row.parentDay === null || Number.isInteger(row.parentDay))
    && (row.arm === 'control' || row.arm === 'video') && typeof row.secondStart === 'boolean';
}

/** One enrollment per installation, across cold launches. Only cohort buckets leave the device. */
export class StoryTrial {
  private constructor(private readonly storage: RecordStorage, private readonly port: StoryPlatform,
    private readonly row: Enrollment) {}

  static open(storage: RecordStorage, port: StoryPlatform, invite: StoryInvite | null, existingLife: boolean): StoryTrial | null {
    try {
      const raw = storage.getItem(STORAGE_KEY);
      if (raw !== null) {
        const row: unknown = JSON.parse(raw);
        if (!isEnrollment(row)) return null;
        return new StoryTrial(storage, port, row);
      }
      const row: Enrollment = { firstAt: port.launchedAt, audience: existingLife ? 'existing' : 'new', firstChoiceAt: null, lastDay: -1,
        source: invite ? 'friend' : 'direct', cohort: existingLife ? 'direct' : invite?.cohort ?? port.recruitChannel ?? 'direct',
        generation: invite?.generation ?? 0, parentDay: invite?.parentDay ?? null,
        arm: Math.random() < 0.5 ? 'control' : 'video', secondStart: false };
      const trial = new StoryTrial(storage, port, row);
      if (!trial.save()) return null;
      trial.event('trial_entry');
      return trial;
    } catch { return null; }
  }

  get adsEnabled(): boolean { return this.row.arm === 'video'; }

  shareAttribution(): Pick<StoryInvite, 'cohort' | 'generation' | 'parentDay'> {
    return { cohort: this.row.cohort, generation: this.row.generation + 1,
      parentDay: this.row.firstChoiceAt === null ? undefined : shanghaiDay(this.row.firstChoiceAt) };
  }

  visit(): void {
    const today = shanghaiDay(Date.now());
    if (this.row.lastDay >= today) return;
    this.row.lastDay = today;
    if (this.save()) this.event('trial_visit', { day_offset: today - shanghaiDay(this.row.firstAt) });
  }

  start(mode: 'case' | 'life', automatic = false): void {
    this.event('story_start', { mode });
    if (!automatic) this.countSecondStart(mode);
  }

  private countSecondStart(mode: 'case' | 'life'): void {
    if (this.row.firstChoiceAt !== null && !this.row.secondStart && shanghaiDay(Date.now()) === shanghaiDay(this.row.firstAt)) {
      this.row.secondStart = true;
      if (this.save()) this.event('trial_second', { mode });
    }
  }

  choice(mode: 'case' | 'life', startedByInvite = false): void {
    if (this.row.firstChoiceAt !== null) {
      if (startedByInvite) this.countSecondStart(mode);
      return;
    }
    const now = Date.now();
    const day = shanghaiDay(now);
    this.row.firstChoiceAt = now;
    if (!this.save()) return;
    const age = this.row.parentDay === null ? -1 : day - this.row.parentDay;
    this.event('trial_activate', { mode, activation_day: day, elapsed_s: Math.max(0, Math.ceil((now - this.row.firstAt) / 1000)),
      parent_day: this.row.parentDay ?? -1, within_7d: Number(this.row.source === 'friend' && age >= 0 && age < 7) });
  }

  event(name: string, fields: Record<string, string | number> = {}): void {
    try { this.port.report(name, { first_day: shanghaiDay(this.row.firstAt), source: this.row.source,
      audience: this.row.audience, cohort: this.row.cohort, gen: this.row.generation, arm: this.row.arm, ...fields }); } catch { /* Reporting must not interrupt a life. */ }
  }

  private save(): boolean {
    try { this.storage.setItem(STORAGE_KEY, JSON.stringify(this.row)); return true; } catch { return false; }
  }
}
