export type SwipeStat = 'physique' | 'silver' | 'network' | 'authority';

export type StatDelta = Partial<Record<SwipeStat, number>>;

export type SwipeStats = Record<SwipeStat, number>;

export type RegionId = 'R_SHANBEI' | 'R_CAPITAL' | 'R_JIANGNAN';

export type SwipeScreen = 'home' | 'identity' | 'game';

export type SwipeOverlay =
  | 'relicDraft'
  | 'relicDetail'
  | 'codex'
  | 'sound'
  | 'restart'
  | 'saveFailure'
  | 'revivePrompt'
  | 'ending';

export type SwipeCondition =
  | { op: 'all' | 'any'; conditions: SwipeCondition[] }
  | { op: 'not'; condition: SwipeCondition }
  | { op: 'has'; collection: 'relics' | 'flags' | 'combos'; id: string }
  | { op: 'is'; field: 'region' | 'caste' | 'identity'; value: string }
  | {
      op: 'compare';
      field: SwipeStat | 'act' | 'turn';
      comparator: 'eq' | 'ne' | 'lt' | 'lte' | 'gt' | 'gte';
      value: number;
    };

export interface SwipeChoice {
  label: string;
  delta: StatDelta;
  previewHint?: 'normal' | 'hidden';
  resultText: string;
  addFlags?: string[];
  removeFlags?: string[];
  injectCardIds?: string[];
  deathId?: string;
}

export interface RelicHijackRule {
  relicId: string;
  side: 'left' | 'right';
  overrideChoice: SwipeChoice;
  hintBanner: string;
  consumeCharge?: boolean;
  requiresComboId?: string;
}

export interface MegaphoneOverride {
  line: string;
  choice: SwipeChoice;
}

export interface SwipeCardDef {
  id: string;
  act?: 1 | 2 | 3;
  region?: RegionId;
  isBoss?: boolean;
  isGolden?: boolean;
  yearLabel?: string;
  tags: string[];
  speakerName: string;
  portraitKey: string;
  prompt: string;
  left: SwipeChoice;
  right: SwipeChoice;
  hijacks?: RelicHijackRule[];
  megaphoneOverride?: MegaphoneOverride;
  condition?: SwipeCondition;
  weight: number;
  cooldownCards?: number;
  maxPerRun?: number;
}

export interface RelicPassiveHooks {
  everyNCards?: { interval: number; delta: StatDelta; toast: string };
  guardTag?: { tag: string; scaleNegativeDelta: number };
  boostTag?: { tag: string; scalePositiveDelta: number; bonusDelta?: StatDelta };
  lowStatShield?: { stat: SwipeStat; max: number; blockTags: string[]; bonusDelta: StatDelta };
  charges?: { initial: number; max: number; label: string };
  hijackWeightMultiplier?: number;
}

export interface RelicDef {
  id: string;
  name: string;
  rarity: 'N' | 'R' | 'SR' | 'SSR';
  icon: string;
  summary: string;
  passiveHooks?: RelicPassiveHooks;
  unlockCost: number;
}

export interface ComboEffects {
  megaphoneChargeIntervalOverride?: number;
  bonusRelicCharges?: Record<string, number>;
  guardTags?: Array<{ tag: string; scaleNegativeDelta: number }>;
  boostTags?: Array<{ tag: string; scalePositiveDelta: number }>;
}

export interface ComboDef {
  id: string;
  name: string;
  summary: string;
  requireRelics: string[];
  requireAnyRelic?: string[];
  minMegaphoneUses?: number;
  injectCardIds: string[];
  titleId: string;
  effects?: ComboEffects;
}

export type TitleCategory = 'combo' | 'victory' | 'milestone' | 'relic';

export interface TitleDef {
  id: string;
  name: string;
  description: string;
  hint: string;
  category: TitleCategory;
  comboId?: string;
  requireVictory?: boolean;
  minTurns?: number;
  minMegaphoneUses?: number;
  condition?: SwipeCondition;
}

export interface DeathDef {
  id: string;
  name: string;
  epitaph: string;
  triggerStat?: SwipeStat;
  triggerEdge?: 'min' | 'max' | 'card' | 'victory';
}

export interface IdentityStarterDef {
  id: string;
  name: string;
  region: RegionId;
  caste: string;
  startYear: number;
  startAge: number;
  title: string;
  intro: string;
  initialStats: SwipeStats;
}

export interface MegaphoneConfig {
  name: string;
  initialCharge: number;
  maxCharge: number;
  chargeIntervalCards: number;
  crisisLowThreshold: number;
  crisisHighThreshold: number;
  fallbackTemplates: Record<string, MegaphoneOverride>;
  defaultFallback: MegaphoneOverride;
}

export interface ReignsManifest {
  schema_version: 1;
  content_id: string;
  content_version: string;
  total_cards_target: number;
  relic_draft_turns: number[];
  boss_schedule: Array<{ turn: number; card_id: string; year: number; act: 1 | 2 | 3 }>;
}

export interface ReignsContentBundle {
  manifest: ReignsManifest;
  identities: IdentityStarterDef[];
  relics: RelicDef[];
  combos: ComboDef[];
  titles: TitleDef[];
  deaths: DeathDef[];
  megaphone: MegaphoneConfig;
  cards: SwipeCardDef[];
}

export interface ActiveCardView {
  card: SwipeCardDef;
  isGolden: boolean;
  left: SwipeChoice;
  right: SwipeChoice;
  activeHijack: {
    relicId: string;
    relicName: string;
    side: 'left' | 'right';
    banner: string;
    consumesCharge?: boolean;
    chargeLabel?: string;
  } | null;
  megaphoneActive: boolean;
  canUseMegaphone: boolean;
  megaphoneChoice: SwipeChoice | null;
  megaphoneLine: string | null;
}

export interface PendingReviveState {
  deathId: string;
  deathName: string;
  epitaph: string;
  triggerStat?: SwipeStat;
  triggerEdge?: 'min' | 'max' | 'card';
}

export interface ReignsChallengeInvite {
  seed: number;
  identityId?: string;
}

export type ReignsShareResult = 'opened' | 'copied' | 'cancelled' | 'unavailable';
export type ReignsRewardResult = 'completed' | 'cancelled' | 'unavailable';
export type ReignsRewardPlacement = 'revive' | 'draft_reroll' | 'double_reputation';

export interface ReignsSharePayload {
  seed: number;
  identityId: string;
  summary: SwipeEndingSummary;
  relicNames: string[];
}

export interface ReignsSocialPort {
  readonly canShare: boolean;
  readonly rewardReady: boolean;
  readonly launchedAt: number;
  getPendingChallenge(): ReignsChallengeInvite | null;
  onChallenge(cb: (invite: ReignsChallengeInvite) => void): () => void;
  clearPendingChallenge(invite: ReignsChallengeInvite): void;
  setCurrentShare(payload: ReignsSharePayload | null): void;
  shareReport(payload: ReignsSharePayload): Promise<ReignsShareResult>;
  onRewardAvailability(cb: (ready: boolean) => void): () => void;
  watchReward(placement: ReignsRewardPlacement): Promise<ReignsRewardResult>;
  reportEvent(event: string, fields?: Record<string, string | number>): void;
  dispose(): void;
}

export interface SwipeEndingSummary {
  victory: boolean;
  deathId: string;
  deathName: string;
  epitaph: string;
  turnsSurvived: number;
  maxAct: 1 | 2 | 3;
  finalYear: number;
  identityTitle: string;
  relicIds: string[];
  activeCombos: string[];
  earnedTitles: Array<{ id: string; name: string }>;
  newTitleIds: string[];
  finalStats: SwipeStats;
  reputationEarned: number;
  isNewDeath: boolean;
}

export interface SwipeRunSnapshot {
  version: 1;
  runId: string;
  seed: number;
  prng: { algorithm: 'mulberry32-v1'; state: number; draws: number };
  identityId: string;
  region: RegionId;
  act: 1 | 2 | 3;
  turn: number;
  totalTurns: number;
  year: number;
  stats: SwipeStats;
  relics: string[];
  relicCharges: Record<string, number>;
  activeCombos: string[];
  earnedTitleIds: string[];
  flags: string[];
  megaphoneCharge: number;
  megaphoneChargeProgress: number;
  megaphoneActiveThisCard: boolean;
  usedMegaphoneCount: number;
  cardHistory: string[];
  cardCounts: Record<string, number>;
  pendingInjectedCards: string[];
  currentCardId: string | null;
  draftOffers: string[] | null;
  draftRerolledThisOffer: boolean;
  revivedOnce: boolean;
  pendingRevive: PendingReviveState | null;
  doubleReputationClaimed: boolean;
  challengeSource: ReignsChallengeInvite | null;
  lastOutcomeToast: string | null;
  lastOutcomeDelta: StatDelta | null;
  ended: SwipeEndingSummary | null;
}

export interface ReignsCodexSnapshot {
  version: 1;
  runsCompleted: number;
  victories: number;
  bestTurns: number;
  totalTurns: number;
  reputation: number;
  unlockedDeaths: string[];
  unlockedRelics: string[];
  unlockedCombos: string[];
  unlockedTitles: string[];
}

export type SaveReadStatus = 'empty' | 'ready' | 'damaged' | 'incompatible' | 'unavailable';

export interface SwipeAppSnapshot {
  screen: SwipeScreen;
  overlay: SwipeOverlay | null;
  saveStatus: SaveReadStatus;
  readOnlyReason: string | null;
  notice: string;
  busy: boolean;
  canShare: boolean;
  rewardReady: boolean;
  pendingChallenge: ReignsChallengeInvite | null;
  rolledIdentity: IdentityStarterDef | null;
  run: SwipeRunSnapshot | null;
  activeCard: ActiveCardView | null;
  selectedRelicDetailId: string | null;
  codex: ReignsCodexSnapshot;
  content: ReignsContentBundle;
}

export type SwipeUiEvent =
  | { kind: 'card_drawn'; cardId: string; act: 1 | 2 | 3; region: RegionId }
  | { kind: 'swiped'; side: 'left' | 'right' | 'megaphone'; delta: StatDelta; hijackTriggered: boolean }
  | { kind: 'relic_picked'; relicId: string }
  | { kind: 'combo_activated'; comboId: string; comboName: string; titleId: string }
  | { kind: 'relic_unlocked'; relicId: string; cost: number }
  | { kind: 'megaphone_activated' }
  | { kind: 'revived' }
  | { kind: 'draft_rerolled' }
  | { kind: 'bonus_reputation_claimed'; amount: number }
  | { kind: 'died'; deathId: string }
  | { kind: 'victory' };

export interface SwipeStoragePort {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface SwipeStorePort {
  readonly status: SaveReadStatus;
  readRun(): { status: SaveReadStatus; run: SwipeRunSnapshot | null };
  writeRun(run: SwipeRunSnapshot, overwriteAcknowledged?: boolean): boolean;
  clearRun(): void;
  readCodex(): { codex: ReignsCodexSnapshot; warning: string | null };
  recordEnding(ending: SwipeEndingSummary): {
    codex: ReignsCodexSnapshot;
    isNewDeath: boolean;
    newTitleIds: string[];
    warning: string | null;
  };
  unlockRelic(relicId: string, cost: number): {
    codex: ReignsCodexSnapshot;
    unlocked: boolean;
    warning: string | null;
  };
  claimBonusReputation(runId: string, amount: number): {
    codex: ReignsCodexSnapshot;
    claimed: boolean;
    warning: string | null;
  };
}

export interface SwipeControllerPort {
  readonly snapshot: SwipeAppSnapshot;
  subscribe(listener: (snapshot: SwipeAppSnapshot, event: SwipeUiEvent | null) => void): () => void;
  startNewRun(seed?: number): void;
  startChallengeRun(seed: number, identityId?: string): void;
  dismissChallenge(): void;
  continueRun(): void;
  confirmIdentity(): void;
  pickDraftRelic(relicId: string): void;
  watchDraftRerollReward(): Promise<void>;
  swipeCard(side: 'left' | 'right'): void;
  activateMegaphone(): void;
  useMegaphoneChoice(): void;
  watchReviveReward(): Promise<void>;
  declineRevive(): void;
  watchDoubleReputationReward(): Promise<void>;
  shareEndingReport(): Promise<void>;
  unlockRelic(relicId: string): void;
  openRelicDetail(relicId: string): void;
  openOverlay(overlay: Exclude<SwipeOverlay, 'relicDetail'>): void;
  closeOverlay(): void;
  requestRestart(): void;
  confirmRestart(): void;
  retryStorage(): void;
  goHome(): void;
  notify(message: string): void;
  dispose(): void;
}

export interface ReignsValidationIssue {
  file: string;
  path: string;
  code: string;
  message: string;
}

export interface ReignsValidationResult {
  ok: boolean;
  issues: ReignsValidationIssue[];
}
