export const SWIPE_STATS = ['physique', 'silver', 'network', 'authority'] as const;
export type SwipeStat = typeof SWIPE_STATS[number];
export const SWIPE_STAT_LABELS: Readonly<Record<SwipeStat, string>> = {
  physique: '体魄', silver: '银粮', network: '人脉', authority: '官威',
};
export const MEGAPHONE_MODES = ['clearance', 'dance', 'pitch'] as const;
export type MegaphoneMode = typeof MEGAPHONE_MODES[number];
export const PORTRAIT_KEYS = ['edict', 'magistrate', 'clerk', 'merchant', 'farmer', 'doctor', 'patrol',
  'soldier', 'kid', 'bandit', 'taoist', 'beggar', 'craftsman', 'scholar'] as const;
export type PortraitKey = typeof PORTRAIT_KEYS[number];
export const EXPRESSIONS = ['neutral', 'panic', 'sweat', 'smirk', 'blank', 'shout'] as const;
export type Expression = typeof EXPRESSIONS[number];
export type Act = 1 | 2 | 3;
export type CardSide = 'left' | 'right';
export type ChoiceAction = { side: CardSide } | { side: 'megaphone'; mode: MegaphoneMode };
export type InteractionKey = string;
export type StatEdge = { stat: SwipeStat; edge: 'min' | 'max' };
export type ArcId = 'glue' | 'corn' | 'flash' | 'duck' | 'bowl' | 'notice';

export type StatDelta = Partial<Record<SwipeStat, number>>;

export type SwipeStats = Record<SwipeStat, number>;

export type RegionId = 'R_SHANBEI' | 'R_CAPITAL' | 'R_JIANGNAN';

export type SwipeScreen = 'home' | 'game';

export type SwipeOverlay =
  | 'relicDraft'
  | 'relicDetail'
  | 'megaphone'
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

export interface ChoiceRisk {
  kind: 'overreach' | 'foreshadow';
  when: SwipeCondition;
  chancePct: number;
  deathId: string;
  warning: string;
  failureText: string;
  failureDelta: StatDelta;
}

export interface SwipeChoice {
  label: string;
  delta: StatDelta;
  previewHint?: 'normal' | 'hidden';
  resultText: string;
  resultExpression?: Expression;
  addFlags?: string[];
  removeFlags?: string[];
  injectCardIds?: string[];
  risk?: ChoiceRisk;
}

export interface RelicHijackRule {
  relicId: string;
  side: CardSide;
  overrideChoice: SwipeChoice;
  hintBanner: string;
  requiresComboId?: string;
}

export interface MegaphoneOverride {
  line: string;
  choice: SwipeChoice;
}

export interface SwipeCardDef {
  id: string;
  act?: Act;
  region?: RegionId;
  isBoss?: boolean;
  isGolden?: boolean;
  yearLabel?: string;
  tags: string[];
  speakerName: string;
  portraitKey: PortraitKey;
  prompt: string;
  left: SwipeChoice;
  right: SwipeChoice;
  hijacks?: RelicHijackRule[];
  megaphoneOverrides?: Partial<Record<MegaphoneMode, MegaphoneOverride>>;
  expression?: { idle: Expression; left?: Expression; right?: Expression;
    megaphone?: Partial<Record<MegaphoneMode, Expression>> };
  injectionOnly?: true;
  arc?: { id: ArcId; beat: 1 | 2 | 3 | 4; length: 3 | 4 };
  condition?: SwipeCondition;
  weight: number;
  cooldownCards?: number;
  maxPerRun?: number;
}

export interface GuardTag { tag: string; stat: SwipeStat; scaleNegativeDelta: number }
export interface BoostTag { tag: string; stat: SwipeStat; scalePositiveDelta: number }
export interface RelicPassiveHooks {
  guardTag?: GuardTag;
  boostTag?: BoostTag;
  charges?: { initial: number; max: number; label: string };
  hijackWeightMultiplier?: number;
}

export type RelicRule =
  | { kind: 'precise_preview' }
  | { kind: 'risk_scan'; tags: string[] }
  | { kind: 'protect_edge'; stat: 'physique'; edge: 'min'; restore: 24 }
  | { kind: 'redraw_normal' }
  | { kind: 'lock_stat'; commits: 2 }
  | { kind: 'add_delta'; when?: SwipeCondition; tags?: string[]; every?: number;
      mode?: MegaphoneMode; delta: StatDelta; toast: string }
  | { kind: 'pickup_charge'; amount: 1 }
  | { kind: 'charge_progress'; tags: string[]; amount: 1 };
export type VectorRelicIcon = 'tape_measure' | 'radio' | 'rubber_stamp' | 'thermos' | 'carbon_paper'
  | 'tally_counter' | 'insulated_bag' | 'spare_cell' | 'folding_sign' | 'earplugs';
export type RelicAction = { kind: 'redraw_normal'; relicId: string }
  | { kind: 'lock_stat'; relicId: string; stat: SwipeStat };
export type RelicActionView = { action: RelicAction; enabled: boolean; reason: string | null };

export interface RelicDef {
  id: string;
  name: string;
  shortName: string;
  rarity: 'N' | 'R' | 'SR' | 'SSR';
  icon: string;
  summary: string;
  passiveHooks?: RelicPassiveHooks;
  rules?: RelicRule[];
  unlockCost: number;
}

export interface ComboEffects {
  megaphoneChargeIntervalOverride?: number;
  bonusRelicCharges?: Record<string, number>;
  guardTags?: GuardTag[];
  boostTags?: BoostTag[];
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
  avatarKey: PortraitKey;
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
  modes: Record<MegaphoneMode, {
    name: string; description: string;
    fallbackTemplates: Record<string, MegaphoneOverride>; defaultFallback: MegaphoneOverride;
  }>;
}

export type TalentId = 'TAL_A_CAP' | 'TAL_A_HEADSTART' | 'TAL_A_DRAFT_REFRESH' | 'TAL_A_EXTRA_SLOT'
  | 'TAL_A_GATE_CLERK' | 'TAL_A_MARKET_MC';
export type TalentEffect = { kind: 'charge_cap'; amount: 1 } | { kind: 'initial_charge'; amount: 1 }
  | { kind: 'free_draft_reroll'; amount: 1 } | { kind: 'extra_starter_pick'; amount: 1 }
  | { kind: 'unlock_identity'; identityId: string };
export interface TalentDef {
  id: TalentId; name: string; summary: string; cost: number; requires: TalentId[]; effect: TalentEffect;
}

export interface ReignsManifest {
  schema_version: 2;
  content_id: 'reigns_ming';
  content_version: string;
  total_cards_target: 30;
  opening_card_id: string;
  relic_draft_turns: [2, 6, 14];
  boss_schedule: Array<{ turn: number; card_id: string; year: number; act: Act }>;
  talents: TalentDef[];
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

export type DeltaTraceStep = {
  source: 'base' | 'hijack' | 'megaphone' | 'relic' | 'combo' | 'lock' | 'rounding' | 'clamp' | 'protect_edge';
  id?: string; delta: StatDelta;
};
export interface ChoiceProjection {
  successStats: SwipeStats;
  successDelta: StatDelta;
  successEdges: StatEdge[];
  protectedBy: string | null;
  scriptedDeathPct: number;
  trace?: { steps: DeltaTraceStep[]; rawEdges: StatEdge[] };
}
export type ChoiceImpact = { kind: 'exact'; delta: StatDelta }
  | { kind: 'signal'; marks: Partial<Record<SwipeStat, { direction: 'up' | 'down'; size: 'small' | 'large' | 'hidden' }>> };
export interface ChoiceView {
  label: string;
  impact: ChoiceImpact;
  boundary: StatEdge[];
  risk: { warning: string; armed: boolean; chancePct?: number } | null;
  protectedBy: string | null;
}
export interface ActiveCardView {
  key: InteractionKey;
  card: Pick<SwipeCardDef, 'id' | 'arc' | 'isBoss' | 'yearLabel' | 'tags' | 'speakerName' | 'portraitKey' | 'prompt' | 'expression'>;
  isGolden: boolean;
  left: ChoiceView;
  right: ChoiceView;
  activeHijack: { relicId: string; relicName: string; side: CardSide; banner: string } | null;
  megaphone: Record<MegaphoneMode, { line: string; choice: ChoiceView }>;
  charge: number;
  chargeMax: number;
  relicActions: RelicActionView[];
}

export interface PendingReviveState {
  deathId: string;
  deathName: string;
  epitaph: string;
  triggerStat?: SwipeStat;
  triggerEdge?: 'min' | 'max' | 'card';
}

export interface ReignsChallengeInvite {
  version: 3; contentVersion: string; seed: number; identityId: string;
}

export type ReignsShareResult = 'opened' | 'copied' | 'cancelled' | 'unavailable';
export type ReignsRewardResult = 'completed' | 'cancelled' | 'unavailable' | 'error';
export type ReignsRewardPlacement = 'revive' | 'draft_offer' | 'megaphone_recharge' | 'double_reputation';
export type RewardRequest = { placement: 'draft_offer'; key: InteractionKey; option: 'reroll' | 'take_all' }
  | { placement: Exclude<ReignsRewardPlacement, 'draft_offer'>; key: InteractionKey };
export type RewardOffer = { request: RewardRequest; status: 'ready' | 'no_inventory' | 'claimed'; reason: string | null };
export type ShownSurface = { kind: 'home' } | { kind: 'first_card'; key: InteractionKey }
  | { kind: 'reward_offer'; request: RewardRequest };

export interface ReignsBulletinModel {
  masthead: '大明奇葩号外';
  avatar: { key: PortraitKey; expression: Expression };
  stamp: { id: string; text: string; kind: 'exit' | 'victory' };
  epitaph: string; identityTitle: string; finalYear: number; turnsSurvived: number;
  finalStats: Readonly<SwipeStats>; relicNames: readonly string[];
  challengeLine: '敢用同一身份，撑过第30幕吗？';
}
export interface ReignsSharePayload { key: InteractionKey; invite: ReignsChallengeInvite; board: ReignsBulletinModel }
export type ReignsShareMenuContext = { kind: 'home' } | { kind: 'run'; invite: ReignsChallengeInvite }
  | { kind: 'ending'; payload: ReignsSharePayload };

export interface ReignsSocialPort {
  readonly canShare: boolean;
  readonly rewardReady: boolean;
  readonly rewardConfigured?: boolean;
  readonly launchedAt: number;
  getPendingChallenge(): ReignsChallengeInvite | null;
  onChallenge(cb: (invite: ReignsChallengeInvite) => void): () => void;
  clearPendingChallenge(invite: ReignsChallengeInvite): void;
  setCurrentShare(context: ReignsShareMenuContext): void;
  shareReport(payload: ReignsSharePayload): Promise<ReignsShareResult>;
  onRewardAvailability(cb: (ready: boolean) => void): () => void;
  ensureRewardPreloaded?(): void;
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
  maxAct: Act;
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

export interface RunRules {
  unlockedRelicIds: string[];
  talentIds: TalentId[];
}
export interface InitialRunOptions {
  runId: string; seed: number; identityId: string; rules: RunRules; challengeSource: ReignsChallengeInvite | null;
}
export interface DraftState {
  turn: 2 | 6 | 14;
  offers: string[];
  picksLeft: 1 | 2;
  picksMade: 0 | 1;
  rerolled: boolean;
  rewardUsed: boolean;
}
export interface ChoiceOutcome {
  key: InteractionKey;
  cardId: string;
  turn: number;
  action: ChoiceAction;
  speakerName: string;
  portraitKey: PortraitKey;
  expression: Expression;
  resultText: string;
  delta: StatDelta;
  statsAfter: SwipeStats;
  kind: 'standard' | 'highlight' | 'peril';
  notes: string[];
  deathId: string | null;
}
export interface ComboActivatedDetail { id: string; name: string; summary: string; relicIds: string[] }
export interface FeedbackView {
  outcome: ChoiceOutcome;
  next: 'card' | 'draft' | 'revive' | 'ending';
  presentation: 'inline' | 'modal';
  combosActivatedDetails?: ComboActivatedDetail[];
  wasBoss?: boolean;
  wasGolden?: boolean;
  hijackRelicId?: string | null;
}
export const RECENT_OUTCOME_LIMIT = 5;
export interface RecentOutcome {
  turn: number; speakerName: string; choiceLabel: string; resultText: string; delta: StatDelta;
}
export interface DraftView { key: InteractionKey; state: DraftState; canFreeReroll: boolean }
export interface TalentView { id: TalentId; status: 'owned' | 'ready' | 'locked' | 'unaffordable' | 'read_only'; missing: TalentId[] }
export type RngState = { algorithm: 'mulberry32-v1'; state: number; draws: number };
export interface SwipeRunSnapshot {
  version: 2;
  runId: string; seed: number;
  prng: RngState; draftPrng: RngState; riskPrng: RngState;
  identityId: string; region: RegionId; act: Act; turn: number; totalTurns: 30; year: number;
  rules: RunRules;
  stats: SwipeStats;
  relics: string[]; relicCharges: Record<string, number>;
  activeCombos: string[]; earnedTitleIds: string[]; flags: string[];
  megaphoneCharge: number; megaphoneChargeProgress: number; usedMegaphoneCount: number;
  emergencyRechargeUsed: boolean;
  cardHistory: string[]; cardCounts: Record<string, number>; pendingInjectedCards: string[];
  currentCardId: string | null;
  draft: DraftState | null;
  redrawnThisTurn: boolean;
  statLock: { stat: SwipeStat; remaining: 1 | 2 } | null;
  freeDraftRerolls: 0 | 1;
  revivedOnce: boolean; pendingRevive: PendingReviveState | null;
  challengeSource: ReignsChallengeInvite | null;
  lastOutcome: ChoiceOutcome | null;
  recentOutcomes?: RecentOutcome[];
  ended: SwipeEndingSummary | null;
}

export interface ReignsCodexSnapshot {
  version: 2;
  runsCompleted: number;
  victories: number;
  bestTurns: number;
  totalTurns: number;
  reputation: number;
  unlockedDeaths: string[];
  unlockedRelics: string[];
  unlockedCombos: string[];
  unlockedTitles: string[];
  unlockedTalentIds: TalentId[];
  preferredIdentityId?: string | null;
}

export type SaveReadStatus = 'empty' | 'ready' | 'damaged' | 'incompatible' | 'unavailable';

export interface LegacyEndingRecord {
  runId: string; seed: number; identityId: string; summary: SwipeEndingSummary;
}
export interface RunReadResult {
  status: SaveReadStatus; run: SwipeRunSnapshot | null; legacyEnding: LegacyEndingRecord | null;
}
export type CodexReadResult = {
  codex: ReignsCodexSnapshot; warning: string | null;
  endingRecorded: boolean; bonusClaimed: boolean;
};

export interface SwipeAppSnapshot {
  screen: SwipeScreen;
  overlay: SwipeOverlay | null;
  saveStatus: SaveReadStatus;
  readOnlyReason: string | null;
  notice: string;
  busy: boolean;
  canShare: boolean;
  rewardReady: boolean;
  rewardConfigured: boolean;
  pendingChallenge: ReignsChallengeInvite | null;
  identity: IdentityStarterDef | null;
  legacyEnding: LegacyEndingRecord | null;
  run: SwipeRunSnapshot | null;
  activeCard: ActiveCardView | null;
  nextPreviewCard: ActiveCardView | null;
  dangerStats: SwipeStat[];
  recentOutcomes: RecentOutcome[];
  feedback: FeedbackView | null;
  endingReport: ReignsBulletinModel | null;
  draft: DraftView | null;
  talents: TalentView[];
  rewardOffers: RewardOffer[];
  selectedRelicDetailId: string | null;
  codex: ReignsCodexSnapshot;
  content: ReignsContentBundle;
}

export type SwipeUiEvent =
  | { kind: 'card_drawn'; cardId: string; act: Act; region: RegionId }
  | { kind: 'choice_committed'; outcome: ChoiceOutcome }
  | { kind: 'relic_picked'; relicId: string }
  | { kind: 'combo_activated'; comboId: string; comboName: string; titleId: string; name: string; relicIds: string[] }
  | { kind: 'relic_unlocked'; relicId: string; cost: number }
  | { kind: 'relic_used'; action: RelicAction }
  | { kind: 'relic_skill'; action: RelicAction }
  | { kind: 'megaphone'; mode: MegaphoneMode; line: string }
  | { kind: 'hijack_triggered'; relicId: string }
  | { kind: 'talent_purchased'; talentId: TalentId; cost: number }
  | { kind: 'reward_granted'; request: RewardRequest }
  | { kind: 'revived' }
  | { kind: 'draft_rerolled'; source: 'free' | 'reward' }
  | { kind: 'bonus_reputation_claimed'; amount: number }
  | { kind: 'died'; deathId: string }
  | { kind: 'victory' };

export interface SwipeStoragePort {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface SwipeStorePort {
  readonly status: SaveReadStatus;
  readRun(): RunReadResult;
  writeRun(run: SwipeRunSnapshot, overwriteAcknowledged?: boolean): boolean;
  clearRun(): void;
  readCodex(runId?: string): CodexReadResult;
  recordEnding(ending: SwipeEndingSummary, runId: string): {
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
  buyTalent(id: TalentId): { codex: ReignsCodexSnapshot; purchased: boolean; warning: string | null };
  setPreferredIdentityId(identityId: string | null): { codex: ReignsCodexSnapshot; warning: string | null };
  claimBonusReputation(runId: string, amount: number): {
    codex: ReignsCodexSnapshot;
    claimed: boolean;
    warning: string | null;
  };
}

export interface SwipeControllerPort {
  readonly snapshot: SwipeAppSnapshot;
  readonly preferredIdentityId: string | null;
  subscribe(listener: (snapshot: SwipeAppSnapshot, event: SwipeUiEvent | null) => void): () => void;
  startNewRun(seed?: number, identityId?: string | null): void;
  setPreferredIdentityId(identityId: string | null): void;
  startChallengeRun(invite: ReignsChallengeInvite): void;
  dismissChallenge(): void;
  continueRun(): void;
  openMegaphone(key: InteractionKey): void;
  swipeCard(key: InteractionKey, side: CardSide): void;
  useMegaphoneChoice(key: InteractionKey, mode: MegaphoneMode): void;
  useRelic(key: InteractionKey, action: RelicAction): void;
  ackFeedback(key: InteractionKey): void;
  dismissInlineFeedback(key?: InteractionKey): void;
  reportSurfaceShown(surface: ShownSurface): void;
  pickDraftRelic(key: InteractionKey, relicId: string): void;
  rerollDraftForFree(key: InteractionKey): void;
  declineRevive(key: InteractionKey): void;
  openLegacyEnding(): void;
  watchReward(request: RewardRequest): Promise<void>;
  buyTalent(id: TalentId): void;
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
