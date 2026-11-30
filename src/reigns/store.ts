import { sha256Json } from '../game/core/persistence/JsonDigest';
import type {
  ReignsCodexSnapshot, SaveReadStatus, StatDelta, SwipeEndingSummary,
  SwipeRunSnapshot, SwipeStats, SwipeStoragePort, SwipeStorePort,
} from './types';

const RUN_KEYS = ['reigns-ming.current-run.a.v1', 'reigns-ming.current-run.b.v1'] as const;
const CODEX_KEY = 'reigns-ming.codex.v1';

type SlotIndex = 0 | 1;
type Slot = {
  raw: string | null;
  status: Exclude<SaveReadStatus, 'unavailable'> | 'unchecked';
  generation: number;
  runId?: string;
};
const EMPTY_SLOT: Slot = { raw: null, status: 'empty', generation: 0 };

type RunEnvelope = { format: 1; generation: number; contentVersion: string; run: SwipeRunSnapshot; checksum: string };
type CodexRead = { codex: ReignsCodexSnapshot; warning: string | null };
type EndingRecord = CodexRead & { isNewDeath: boolean };
type EndingReceipt = { lastRecordedRunId?: string; lastEndingHash?: string };

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && value >= 0 && Number.isSafeInteger(value);
}

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}

function isAct(value: unknown): value is 1 | 2 | 3 {
  return value === 1 || value === 2 || value === 3;
}

function isStats(value: unknown): value is SwipeStats {
  return isObject(value) && Number.isFinite(value.physique) && Number.isFinite(value.silver)
    && Number.isFinite(value.network) && Number.isFinite(value.authority);
}

function isDelta(value: unknown): value is StatDelta {
  if (!isObject(value)) return false;
  for (const key of Object.keys(value)) {
    if (key !== 'physique' && key !== 'silver' && key !== 'network' && key !== 'authority') return false;
    if (!Number.isFinite(value[key])) return false;
  }
  return true;
}

function isEnding(value: unknown): value is SwipeEndingSummary {
  return isObject(value) && typeof value.victory === 'boolean' && typeof value.deathId === 'string'
    && typeof value.deathName === 'string' && typeof value.epitaph === 'string' && isCount(value.turnsSurvived)
    && isAct(value.maxAct) && Number.isSafeInteger(value.finalYear) && typeof value.identityTitle === 'string'
    && isStringList(value.relicIds) && isStats(value.finalStats) && isCount(value.reputationEarned)
    && typeof value.isNewDeath === 'boolean';
}

function isRun(value: unknown): value is SwipeRunSnapshot {
  return isObject(value) && value.version === 1 && typeof value.runId === 'string' && Number.isSafeInteger(value.seed)
    && isObject(value.prng) && value.prng.algorithm === 'mulberry32-v1' && Number.isSafeInteger(value.prng.state)
    && isCount(value.prng.draws) && typeof value.identityId === 'string'
    && (value.region === 'R_SHANBEI' || value.region === 'R_CAPITAL' || value.region === 'R_JIANGNAN')
    && isAct(value.act) && isCount(value.turn) && isCount(value.totalTurns) && Number.isSafeInteger(value.year)
    && isStats(value.stats) && isStringList(value.relics) && isStringList(value.flags)
    && isCount(value.megaphoneCharge) && typeof value.megaphoneActiveThisCard === 'boolean'
    && isCount(value.usedMegaphoneCount) && isStringList(value.cardHistory)
    && isObject(value.cardCounts) && Object.values(value.cardCounts).every(isCount)
    && isStringList(value.pendingInjectedCards) && isNullableString(value.currentCardId)
    && (value.draftOffers === null || isStringList(value.draftOffers)) && isNullableString(value.lastOutcomeToast)
    && (value.lastOutcomeDelta === null || isDelta(value.lastOutcomeDelta)) && (value.ended === null || isEnding(value.ended));
}

function inspectSlot(raw: string, contentVersion?: string): Slot {
  try {
    const value: unknown = JSON.parse(raw);
    if (isObject(value) && isCount(value.generation) && value.generation > 0 && typeof value.contentVersion === 'string') {
      const { generation, run } = value;
      if (isCount(value.format) && value.format > 1) return { raw, generation, status: 'incompatible' };
      if (value.format === 1 && typeof value.checksum === 'string' && isObject(run)) {
        if (contentVersion === undefined) return { raw, generation, status: 'unchecked' };
        if (sha256Json(run) !== value.checksum) return { raw, generation: 0, status: 'damaged' };
        if (value.contentVersion !== contentVersion) return { raw, generation, status: 'incompatible' };
        if (isRun(run)) return { raw, generation, status: 'ready', runId: run.runId };
      }
    }
  } catch {
    // A truncated or otherwise non-JSON slot does not invalidate the other slot.
  }
  return { raw, generation: 0, status: 'damaged' };
}

function isCodex(value: unknown): value is ReignsCodexSnapshot & EndingReceipt {
  return isObject(value) && value.version === 1 && isCount(value.runsCompleted) && isCount(value.victories)
    && isCount(value.bestTurns) && isCount(value.totalTurns) && isCount(value.reputation)
    && isStringList(value.unlockedDeaths) && isStringList(value.unlockedRelics)
    && (value.lastRecordedRunId === undefined || typeof value.lastRecordedRunId === 'string')
    && (value.lastEndingHash === undefined || typeof value.lastEndingHash === 'string');
}

export class ReignsCodexStore {
  private readonly defaultRelics: string[];

  constructor(private readonly storage: SwipeStoragePort, defaultUnlockedRelics: string[] = [], private readonly readOnly = false) {
    this.defaultRelics = [...new Set(defaultUnlockedRelics)];
  }

  private emptyCodex(): ReignsCodexSnapshot {
    return {
      version: 1, runsCompleted: 0, victories: 0, bestTurns: 0, totalTurns: 0, reputation: 0,
      unlockedDeaths: [], unlockedRelics: [...this.defaultRelics],
    };
  }

  private load(): CodexRead & EndingReceipt {
    let raw: string | null;
    try {
      raw = this.storage.getItem(CODEX_KEY);
    } catch {
      return { codex: this.emptyCodex(), warning: '无法读取本机图鉴。' };
    }
    if (!raw) return { codex: this.emptyCodex(), warning: null };
    try {
      const data: unknown = JSON.parse(raw);
      if (isCodex(data)) {
        const { lastRecordedRunId, lastEndingHash, ...codex } = data;
        for (const id of this.defaultRelics) {
          if (!codex.unlockedRelics.includes(id)) codex.unlockedRelics.push(id);
        }
        return { codex, lastRecordedRunId, lastEndingHash, warning: null };
      }
    } catch {
      // Do not replace an unreadable codex with new statistics.
    }
    return { codex: this.emptyCodex(), warning: '本机图鉴无法识别，原记录已保留。' };
  }

  readCodex(): CodexRead {
    const { codex, warning } = this.load();
    return { codex, warning };
  }

  /** Supply a run ID to distinguish two separate lives that end the same way. */
  recordEnding(ending: SwipeEndingSummary, runId?: string): EndingRecord {
    const { codex, warning, lastRecordedRunId, lastEndingHash } = this.load();
    if (warning || this.readOnly) {
      return { codex, isNewDeath: false, warning: warning ?? '当前只能查看图鉴，不能写入结局。' };
    }
    try {
      // The UI may have updated the new-death badge since the first submission.
      const { isNewDeath: _badge, ...result } = ending;
      const endingHash = sha256Json(result);
      const duplicate = runId !== undefined && lastRecordedRunId !== undefined
        ? runId === lastRecordedRunId
        : endingHash === lastEndingHash;
      if (duplicate) return { codex, isNewDeath: false, warning: null };

      const isNewDeath = !codex.unlockedDeaths.includes(ending.deathId);
      const next: ReignsCodexSnapshot = {
        ...codex,
        runsCompleted: codex.runsCompleted + 1,
        victories: codex.victories + Number(ending.victory),
        bestTurns: Math.max(codex.bestTurns, ending.turnsSurvived),
        totalTurns: codex.totalTurns + ending.turnsSurvived,
        reputation: codex.reputation + ending.reputationEarned,
        unlockedDeaths: isNewDeath ? [...codex.unlockedDeaths, ending.deathId] : codex.unlockedDeaths,
      };
      const raw = JSON.stringify({ ...next, lastRecordedRunId: runId, lastEndingHash: endingHash });
      this.storage.setItem(CODEX_KEY, raw);
      if (this.storage.getItem(CODEX_KEY) === raw) return { codex: next, isNewDeath, warning: null };
    } catch {
      // The caller only sees committed statistics after read-back confirmation.
    }
    return { codex, isNewDeath: false, warning: '无法确认结局已记入图鉴，请重新读取记录。' };
  }
}

export class SwipeStore implements SwipeStorePort {
  // Cache slot bytes and metadata, never the caller's mutable run object.
  private readonly slots: [Slot, Slot] = [EMPTY_SLOT, EMPTY_SLOT];
  private readonly codex: ReignsCodexStore;
  private readStatus: SaveReadStatus = 'empty';

  constructor(
    private readonly storage: SwipeStoragePort,
    private readonly contentVersion: string,
    defaultUnlockedRelics?: string[],
    private readonly readOnly = false,
  ) {
    this.codex = new ReignsCodexStore(storage, defaultUnlockedRelics, readOnly);
    this.scanSlots();
  }

  get status(): SaveReadStatus { return this.readStatus; }

  private readSlot(index: SlotIndex): Slot {
    // The port has no remove operation. An empty string clears a slot on either host.
    const raw = this.storage.getItem(RUN_KEYS[index]) || null;
    const previous = this.slots[index];
    if (raw === previous.raw) return previous;
    return this.slots[index] = raw === null ? EMPTY_SLOT : inspectSlot(raw);
  }

  private verifySlot(index: SlotIndex): Slot {
    const slot = this.slots[index];
    if (slot.status === 'unchecked' && slot.raw !== null) {
      return this.slots[index] = inspectSlot(slot.raw, this.contentVersion);
    }
    return slot;
  }

  private scanSlots(): SlotIndex | null {
    try {
      const a = this.readSlot(0);
      const b = this.readSlot(1);
      // Only the newest candidate needs a checksum unless we fall back or resolve a tie.
      let index: SlotIndex = a.generation > b.generation ? 0 : 1;
      const preferred = this.verifySlot(index);
      if (preferred.generation === 0 || (preferred.status === 'ready' && a.generation === b.generation)) {
        const other = index === 0 ? 1 : 0;
        const backup = this.verifySlot(other);
        if (backup.generation > 0 && (preferred.generation === 0 || backup.status === 'incompatible')) index = other;
      }
      const head = this.slots[index];
      // A newer intact but incompatible run must not be silently replaced after a downgrade.
      if (head.status === 'ready' || head.status === 'incompatible') {
        this.readStatus = head.status;
        return index;
      }
      this.readStatus = this.slots[0].status === 'damaged' || this.slots[1].status === 'damaged' ? 'damaged' : 'empty';
    } catch {
      this.readStatus = 'unavailable';
    }
    return null;
  }

  readRun(): { status: SaveReadStatus; run: SwipeRunSnapshot | null } {
    const index = this.scanSlots();
    const raw = index === null ? null : this.slots[index].raw;
    if (this.readStatus === 'ready' && raw !== null) {
      // scanSlots validated these exact bytes; parsing again gives the caller an independent snapshot.
      const saved: RunEnvelope = JSON.parse(raw);
      return { status: 'ready', run: saved.run };
    }
    return { status: this.readStatus, run: null };
  }

  writeRun(run: SwipeRunSnapshot, overwriteAcknowledged = false): boolean {
    if (this.readOnly) return false;
    const head = this.scanSlots();
    if (this.readStatus === 'unavailable') return false;
    if (overwriteAcknowledged !== true && (this.readStatus === 'damaged' || this.readStatus === 'incompatible')) return false;

    const target = head === 0 || (head === null && this.slots[0].status === 'damaged' && this.slots[1].status === 'empty') ? 1 : 0;
    const generation = head === null ? 1 : this.slots[head].generation + 1;
    if (!Number.isSafeInteger(generation) || !isRun(run)) return false;
    try {
      const saved: RunEnvelope = { format: 1, generation, contentVersion: this.contentVersion, run, checksum: sha256Json(run) };
      const raw = JSON.stringify(saved);
      this.storage.setItem(RUN_KEYS[target], raw);
      if (this.storage.getItem(RUN_KEYS[target]) === raw) {
        this.slots[target] = { raw, generation, status: 'ready', runId: run.runId };
        this.readStatus = 'ready';
        return true;
      }
    } catch {
      // A rejected write must leave the previous head available for recovery.
    }
    this.readStatus = 'unavailable';
    return false;
  }

  clearRun(): void {
    if (this.readOnly) return;
    const head = this.scanSlots();
    if (this.readStatus === 'unavailable') return;
    const first = head === 0 ? 1 : 0;
    const second = first === 0 ? 1 : 0;
    try {
      // Clear the backup first, so a failure cannot resurrect it or delete the good head first.
      for (const index of [first, second]) {
        if (this.slots[index].status === 'empty') continue;
        this.storage.setItem(RUN_KEYS[index], '');
        if (this.storage.getItem(RUN_KEYS[index])) {
          this.readStatus = 'unavailable';
          return;
        }
        this.slots[index] = EMPTY_SLOT;
      }
      this.readStatus = 'empty';
    } catch {
      this.readStatus = 'unavailable';
    }
  }

  readCodex(): CodexRead { return this.codex.readCodex(); }

  recordEnding(ending: SwipeEndingSummary): EndingRecord {
    const head = this.scanSlots();
    if (this.readStatus === 'unavailable') {
      const { codex, warning } = this.codex.readCodex();
      return { codex, isNewDeath: false, warning: warning ?? '无法读取本局存档，结局未记入图鉴。' };
    }
    return this.codex.recordEnding(ending, head === null ? undefined : this.slots[head].runId);
  }
}
