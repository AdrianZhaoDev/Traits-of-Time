import { sha256Json } from '../game/core/persistence/JsonDigest';
import type {
  PendingReviveState, ReignsChallengeInvite, ReignsCodexSnapshot, SaveReadStatus, StatDelta,
  SwipeEndingSummary, SwipeRunSnapshot, SwipeStat, SwipeStats, SwipeStoragePort, SwipeStorePort,
} from './types';

const RUN_KEYS = ['reigns-ming.current-run.a.v1', 'reigns-ming.current-run.b.v1'] as const;
const CODEX_KEY = 'reigns-ming.codex.v1';
const CODEX_BACKUP_KEY = 'reigns-ming.codex.backup.v1';
const BONUS_RECEIPT_LIMIT = 64;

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
type EndingRecord = CodexRead & { isNewDeath: boolean; newTitleIds: string[] };
type RelicUnlock = CodexRead & { unlocked: boolean };
type BonusClaim = CodexRead & { claimed: boolean };
type EndingStamp = { runId?: string; hash: string };
type CodexReceipt = {
  lastRecordedRunId?: string;
  lastEndingHash?: string;
  recordedEndings?: EndingStamp[];
  claimedBonusRunIds?: string[];
};
type CodexCollections = Pick<ReignsCodexSnapshot, 'unlockedCombos' | 'unlockedTitles'>;
type CodexData = Omit<ReignsCodexSnapshot, keyof CodexCollections> & Partial<CodexCollections> & CodexReceipt;
type CodexLoad = CodexRead & { raw: string | null; recovered: boolean; receipt: CodexReceipt };
type CodexBackup = { raw: string | null; expected: string; checksum: string };

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && value >= 0 && Number.isSafeInteger(value);
}

function isCountMap(value: unknown): value is Record<string, number> {
  if (!isObject(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return (prototype === Object.prototype || prototype === null) && Object.values(value).every(isCount);
}

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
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

function isStat(value: unknown): value is SwipeStat {
  return value === 'physique' || value === 'silver' || value === 'network' || value === 'authority';
}

function isDelta(value: unknown): value is StatDelta {
  if (!isObject(value)) return false;
  for (const key of Object.keys(value)) {
    if (!isStat(key) || !Number.isFinite(value[key])) return false;
  }
  return true;
}

function isEnding(value: unknown): value is SwipeEndingSummary {
  return isObject(value) && typeof value.victory === 'boolean' && typeof value.deathId === 'string'
    && typeof value.deathName === 'string' && typeof value.epitaph === 'string' && isCount(value.turnsSurvived)
    && isAct(value.maxAct) && Number.isSafeInteger(value.finalYear) && typeof value.identityTitle === 'string'
    && isStringList(value.relicIds) && isStringList(value.activeCombos) && isStringList(value.newTitleIds)
    && Array.isArray(value.earnedTitles) && value.earnedTitles.every(
      (title) => isObject(title) && typeof title.id === 'string' && typeof title.name === 'string',
    )
    && isStats(value.finalStats) && isCount(value.reputationEarned)
    && typeof value.isNewDeath === 'boolean';
}

function isPendingRevive(value: unknown): value is PendingReviveState {
  return isObject(value) && typeof value.deathId === 'string' && typeof value.deathName === 'string'
    && typeof value.epitaph === 'string' && (value.triggerStat === undefined || isStat(value.triggerStat))
    && (value.triggerEdge === undefined || value.triggerEdge === 'min' || value.triggerEdge === 'max' || value.triggerEdge === 'card');
}

function isChallengeInvite(value: unknown): value is ReignsChallengeInvite {
  return isObject(value) && isCount(value.seed)
    && (value.identityId === undefined || isNonEmptyString(value.identityId));
}

function isRun(value: unknown): value is SwipeRunSnapshot {
  return isObject(value) && value.version === 1 && typeof value.runId === 'string' && Number.isSafeInteger(value.seed)
    && isObject(value.prng) && value.prng.algorithm === 'mulberry32-v1' && Number.isSafeInteger(value.prng.state)
    && isCount(value.prng.draws) && typeof value.identityId === 'string'
    && (value.region === 'R_SHANBEI' || value.region === 'R_CAPITAL' || value.region === 'R_JIANGNAN')
    && isAct(value.act) && isCount(value.turn) && isCount(value.totalTurns) && Number.isSafeInteger(value.year)
    && isStats(value.stats) && isStringList(value.relics) && isCountMap(value.relicCharges)
    && isStringList(value.activeCombos) && isStringList(value.earnedTitleIds) && isStringList(value.flags)
    && isCount(value.megaphoneCharge) && isCount(value.megaphoneChargeProgress)
    && typeof value.megaphoneActiveThisCard === 'boolean'
    && isCount(value.usedMegaphoneCount) && isStringList(value.cardHistory)
    && isCountMap(value.cardCounts)
    && isStringList(value.pendingInjectedCards) && isNullableString(value.currentCardId)
    && (value.draftOffers === null || isStringList(value.draftOffers))
    && typeof value.draftRerolledThisOffer === 'boolean' && typeof value.revivedOnce === 'boolean'
    && (value.pendingRevive === null || isPendingRevive(value.pendingRevive))
    && typeof value.doubleReputationClaimed === 'boolean'
    && (value.challengeSource === null || isChallengeInvite(value.challengeSource))
    && isNullableString(value.lastOutcomeToast)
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

function isCodex(value: unknown): value is CodexData {
  return isObject(value) && value.version === 1 && isCount(value.runsCompleted) && isCount(value.victories)
    && isCount(value.bestTurns) && isCount(value.totalTurns) && isCount(value.reputation)
    && isStringList(value.unlockedDeaths) && isStringList(value.unlockedRelics)
    && (value.unlockedCombos === undefined || isStringList(value.unlockedCombos))
    && (value.unlockedTitles === undefined || isStringList(value.unlockedTitles))
    && (value.lastRecordedRunId === undefined || typeof value.lastRecordedRunId === 'string')
    && (value.lastEndingHash === undefined || typeof value.lastEndingHash === 'string')
    && (value.recordedEndings === undefined || (Array.isArray(value.recordedEndings) && value.recordedEndings.every(
      (entry) => isObject(entry) && typeof entry.hash === 'string'
        && (entry.runId === undefined || typeof entry.runId === 'string'),
    )))
    && (value.claimedBonusRunIds === undefined || (Array.isArray(value.claimedBonusRunIds)
      && value.claimedBonusRunIds.length <= BONUS_RECEIPT_LIMIT && value.claimedBonusRunIds.every(isNonEmptyString)));
}

function isCodexBackup(value: unknown): value is CodexBackup {
  return isObject(value) && isNullableString(value.raw) && typeof value.expected === 'string'
    && typeof value.checksum === 'string';
}

function parseStored<T>(raw: string | null, validate: (value: unknown) => value is T): T | null {
  if (!raw) return null;
  try {
    const data: unknown = JSON.parse(raw);
    return validate(data) ? data : null;
  } catch {
    return null;
  }
}

export class ReignsCodexStore {
  private readonly defaultRelics: string[];

  constructor(private readonly storage: SwipeStoragePort, defaultUnlockedRelics: string[] = [], private readonly readOnly = false) {
    this.defaultRelics = [...new Set(defaultUnlockedRelics)];
  }

  private emptyCodex(): ReignsCodexSnapshot {
    return {
      version: 1, runsCompleted: 0, victories: 0, bestTurns: 0, totalTurns: 0, reputation: 0,
      unlockedDeaths: [], unlockedRelics: [...this.defaultRelics], unlockedCombos: [], unlockedTitles: [],
    };
  }

  private load(): CodexLoad {
    let raw: string | null;
    let recovered = false;
    try {
      raw = this.storage.getItem(CODEX_KEY) || null;
      const backup = parseStored(this.storage.getItem(CODEX_BACKUP_KEY), isCodexBackup);
      // A failed write can leave valid JSON with the wrong balance. Only the planned bytes supersede the backup.
      if (backup && raw !== backup.raw && (raw === null || sha256Json(raw) !== backup.expected)
        && sha256Json([backup.raw, backup.expected]) === backup.checksum) {
        raw = backup.raw;
        recovered = true;
      }
    } catch {
      return { codex: this.emptyCodex(), raw: null, recovered: false, receipt: {}, warning: '无法读取本机图鉴。' };
    }
    const data = parseStored(raw, isCodex);
    if (data) {
      const {
        version, runsCompleted, victories, bestTurns, totalTurns, reputation,
        unlockedDeaths, unlockedRelics, unlockedCombos = [], unlockedTitles = [],
        lastRecordedRunId, lastEndingHash, recordedEndings, claimedBonusRunIds,
      } = data;
      for (const id of this.defaultRelics) {
        if (!unlockedRelics.includes(id)) unlockedRelics.push(id);
      }
      return {
        codex: {
          version, runsCompleted, victories, bestTurns, totalTurns, reputation,
          unlockedDeaths, unlockedRelics, unlockedCombos, unlockedTitles,
        },
        raw, recovered, receipt: { lastRecordedRunId, lastEndingHash, recordedEndings, claimedBonusRunIds }, warning: null,
      };
    }
    return {
      codex: this.emptyCodex(), raw, recovered, receipt: {},
      warning: raw === null ? null : '本机图鉴无法识别，原记录已保留。',
    };
  }

  private writeVerified(key: string, raw: string): boolean {
    this.storage.setItem(key, raw);
    return (this.storage.getItem(key) ?? '') === raw;
  }

  private writeCodex(previous: CodexLoad, next: ReignsCodexSnapshot, receipt: CodexReceipt): boolean {
    let replacing = false;
    try {
      const raw = JSON.stringify({ ...next, ...receipt });
      // Also back up an empty codex on the first claim: a malformed write can leave valid JSON behind.
      if (previous.raw !== null || previous.recovered || receipt.claimedBonusRunIds !== undefined) {
        // Restore a good primary before replacing the only good backup.
        if (previous.recovered && !this.writeVerified(CODEX_KEY, previous.raw ?? '')) return false;
        const expected = sha256Json(raw);
        const backup = JSON.stringify({ raw: previous.raw, expected, checksum: sha256Json([previous.raw, expected]) });
        if (!this.writeVerified(CODEX_BACKUP_KEY, backup)) return false;
      }
      replacing = true;
      if (this.writeVerified(CODEX_KEY, raw)) return true;
    } catch {
      // Report a failure unless the new codex was confirmed by a read-back.
    }
    if (replacing) {
      try {
        this.storage.setItem(CODEX_KEY, previous.raw ?? '');
      } catch {
        // The verified backup still holds the previous codex if the primary cannot be restored.
      }
    }
    return false;
  }

  readCodex(): CodexRead {
    const { codex, warning } = this.load();
    return { codex, warning };
  }

  /** Supply a run ID to distinguish two separate lives that end the same way. */
  recordEnding(ending: SwipeEndingSummary, runId?: string): EndingRecord {
    const previous = this.load();
    const { codex, warning, receipt } = previous;
    if (warning || this.readOnly) {
      return { codex, isNewDeath: false, newTitleIds: [], warning: warning ?? '当前只能查看图鉴，不能写入结局。' };
    }
    const { lastRecordedRunId, lastEndingHash } = receipt;
    const recorded = receipt.recordedEndings
      ?? (lastEndingHash === undefined ? [] : [{ runId: lastRecordedRunId, hash: lastEndingHash }]);
    if (runId !== undefined && (lastRecordedRunId === runId || recorded.some((entry) => entry.runId === runId))) {
      return { codex, isNewDeath: false, newTitleIds: [], warning: null };
    }
    try {
      // New-unlock badges are receipts, not part of the ending used to identify a retry.
      // Empty Phase 2 collections keep the Phase 1 fingerprint comparable.
      const { isNewDeath: _death, newTitleIds: _titles, activeCombos, earnedTitles, ...result } = ending;
      const endingHash = sha256Json({
        ...result,
        ...(activeCombos.length > 0 ? { activeCombos } : {}),
        ...(earnedTitles.length > 0 ? { earnedTitles } : {}),
      });
      if (recorded.some((entry) => (runId === undefined || entry.runId === undefined) && entry.hash === endingHash)) {
        return { codex, isNewDeath: false, newTitleIds: [], warning: null };
      }

      const isNewDeath = !codex.unlockedDeaths.includes(ending.deathId);
      const unlockedCombos = new Set(codex.unlockedCombos);
      for (const id of activeCombos) unlockedCombos.add(id);
      const unlockedTitles = new Set(codex.unlockedTitles);
      const newTitleIds: string[] = [];
      for (const { id } of earnedTitles) {
        if (unlockedTitles.has(id)) continue;
        unlockedTitles.add(id);
        newTitleIds.push(id);
      }
      const next: ReignsCodexSnapshot = {
        ...codex,
        runsCompleted: codex.runsCompleted + 1,
        victories: codex.victories + Number(ending.victory),
        bestTurns: Math.max(codex.bestTurns, ending.turnsSurvived),
        totalTurns: codex.totalTurns + ending.turnsSurvived,
        reputation: codex.reputation + ending.reputationEarned,
        unlockedDeaths: isNewDeath ? [...codex.unlockedDeaths, ending.deathId] : codex.unlockedDeaths,
        unlockedCombos: [...unlockedCombos],
        unlockedTitles: [...unlockedTitles],
      };
      if (this.writeCodex(previous, next, {
        ...receipt,
        lastRecordedRunId: runId, lastEndingHash: endingHash,
        recordedEndings: [...recorded, { runId, hash: endingHash }],
      })) {
        return { codex: next, isNewDeath, newTitleIds, warning: null };
      }
    } catch {
      // The caller only sees committed statistics after read-back confirmation.
    }
    return { codex, isNewDeath: false, newTitleIds: [], warning: '无法确认结局已记入图鉴，请重新读取记录。' };
  }

  unlockRelic(relicId: string, cost: number): RelicUnlock {
    const previous = this.load();
    const { codex, warning, receipt } = previous;
    if (this.readOnly) return { codex, unlocked: false, warning: '当前为只读模式，无法解锁奇物。' };
    if (warning || typeof relicId !== 'string' || relicId.trim().length === 0 || !isCount(cost)
      || codex.unlockedRelics.includes(relicId) || codex.reputation < cost) {
      return { codex, unlocked: false, warning };
    }

    const next = { ...codex, reputation: codex.reputation - cost, unlockedRelics: [...codex.unlockedRelics, relicId] };
    if (this.writeCodex(previous, next, receipt)) {
      return { codex: next, unlocked: true, warning: null };
    }
    return { codex, unlocked: false, warning: '无法确认奇物已解锁，请重新读取图鉴。' };
  }

  claimBonusReputation(runId: string, amount: number): BonusClaim {
    const previous = this.load();
    const { codex, warning, receipt } = previous;
    if (this.readOnly) return { codex, claimed: false, warning: '当前为只读模式，无法领取双倍声望。' };
    if (warning || !isNonEmptyString(runId) || !isCount(amount) || amount === 0) {
      return { codex, claimed: false, warning };
    }

    const priorClaims = receipt.claimedBonusRunIds;
    if (priorClaims?.includes(runId)) return { codex, claimed: false, warning: null };
    const reputation = codex.reputation + amount;
    if (!Number.isSafeInteger(reputation)) {
      return { codex, claimed: false, warning: '领取后会超过声望上限，无法领取双倍声望。' };
    }

    const claimedBonusRunIds = priorClaims?.slice(1 - BONUS_RECEIPT_LIMIT) ?? [];
    claimedBonusRunIds.push(runId);
    const next = { ...codex, reputation };
    if (this.writeCodex(previous, next, { ...receipt, claimedBonusRunIds })) {
      return { codex: next, claimed: true, warning: null };
    }
    return { codex, claimed: false, warning: '无法确认双倍声望已领取，请重新读取图鉴。' };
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
      return { codex, isNewDeath: false, newTitleIds: [], warning: warning ?? '无法读取本局存档，结局未记入图鉴。' };
    }
    return this.codex.recordEnding(ending, head === null ? undefined : this.slots[head].runId);
  }

  unlockRelic(relicId: string, cost: number): RelicUnlock { return this.codex.unlockRelic(relicId, cost); }

  claimBonusReputation(runId: string, amount: number): BonusClaim {
    return this.codex.claimBonusReputation(runId, amount);
  }
}
