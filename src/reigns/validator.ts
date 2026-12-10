import { EXPRESSIONS, MEGAPHONE_MODES, PORTRAIT_KEYS, SWIPE_STATS } from './types';
import type {
  CardSide, MegaphoneOverride, ReignsContentBundle, ReignsValidationIssue, ReignsValidationResult, SwipeCardDef, SwipeChoice, SwipeCondition,
} from './types';

const EDGES = ['min', 'max'] as const;
const ACTS = [1, 2, 3];
const REGIONS = ['R_SHANBEI', 'R_CAPITAL', 'R_JIANGNAN'];
const COMPARATORS = ['eq', 'ne', 'lt', 'lte', 'gt', 'gte'];
const CONDITION_NUMBERS = [...SWIPE_STATS, 'act', 'turn'];
const TITLE_CATEGORIES = ['combo', 'victory', 'milestone', 'relic'];
const RARITIES = ['N', 'R', 'SR', 'SSR'];
const RED_LINE = /推翻(?:大明|朝廷)|自立为帝|起义|造反|称帝|皇位|篡位|夺权|逼宫|建国|登基|妖道|鬼神下凡|天神显灵|开坛作法|呼风唤雨|血祭|碎尸|鲜血四溅|开膛破肚/u;

type Report = (path: string, code: string, message: string) => void;

function expectRecord(value: unknown, path: string, report: Report): value is Record<string, unknown> {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) return true;
  report(path, 'INVALID_SHAPE', '应为对象');
  return false;
}

function expectArray(value: unknown, path: string, report: Report): value is readonly unknown[] {
  if (Array.isArray(value)) return true;
  report(path, 'INVALID_SHAPE', '应为数组');
  return false;
}

function visitRecords<T extends object>(
  values: readonly T[], path: string, report: Report, visit: (value: T, path: string) => void,
): void {
  if (!expectArray(values, path, report)) return;
  values.forEach((value, index) => {
    const entryPath = `${path}[${index}]`;
    if (expectRecord(value, entryPath, report)) visit(value, entryPath);
  });
}

function indexIds<T extends { id: string }>(
  values: readonly T[], file: string, report: Report, seen: Map<string, string>,
): Map<string, { value: T; path: string }> {
  const index = new Map<string, { value: T; path: string }>();
  visitRecords(values, '$', report, (value, path) => {
    if (typeof value.id !== 'string' || !/^[A-Z][A-Z0-9_]{0,63}$/.test(value.id)) {
      report(`${path}.id`, 'INVALID_ID', 'ID 必须是长度不超过 64 的大写 ASCII 标识');
      return;
    }
    const previous = seen.get(value.id);
    if (previous !== undefined) report(`${path}.id`, 'DUPLICATE_ID', `重复 ID ${value.id}，首次出现于 ${previous}`);
    else seen.set(value.id, `${file}:${path}.id`);
    if (!index.has(value.id)) index.set(value.id, { value, path });
  });
  return index;
}

function checkText(value: unknown, path: string, report: Report, min = 1, max?: number): void {
  const text = typeof value === 'string' ? value.trim() : '';
  if (text === '') {
    report(path, 'EMPTY_TEXT', '文案不能为空');
    return;
  }
  if (max !== undefined) {
    let length = 0;
    for (const _ of text) length++;
    if (length < min || length > max) report(path, 'TEXT_LENGTH', `文案应为 ${min}–${max} 字，当前 ${length} 字`);
  }
  const prohibited = RED_LINE.exec(text);
  if (prohibited) report(path, 'PROHIBITED_TEXT', `文案含红线表述「${prohibited[0]}」`);
}

function checkInteger(value: unknown, path: string, report: Report, min: number, max = Number.MAX_SAFE_INTEGER): value is number {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max) return true;
  report(path, 'OUT_OF_RANGE', max === Number.MAX_SAFE_INTEGER ? `应为不小于 ${min} 的整数` : `应为 ${min}..${max} 的整数`);
  return false;
}

function checkDelta(value: unknown, path: string, report: Report): void {
  if (!expectRecord(value, path, report)) return;
  for (const [stat, amount] of Object.entries(value)) {
    if (!STAT_IDS.has(stat) || typeof amount !== 'number' || !Number.isSafeInteger(amount) || Math.abs(amount) > 22) {
      report(`${path}.${stat}`, 'INVALID_DELTA', '净变化必须使用四维键及 -22..22 的整数');
    }
  }
}

type IdLookup = { has(id: string): boolean };

function checkRef(id: unknown, path: string, report: Report, lookup: IdLookup, kind: string): id is string {
  if (typeof id === 'string' && lookup.has(id)) return true;
  report(path, 'MISSING_REFERENCE', `${kind} ${String(id)} 不存在`);
  return false;
}

function visitRefs(
  ids: unknown, path: string, report: Report, lookup: IdLookup, kind: string, visit?: (id: string, path: string) => void,
): void {
  if (!expectArray(ids, path, report)) return;
  const seen = new Set<string>();
  ids.forEach((id, index) => {
    const entry = `${path}[${index}]`;
    if (!checkRef(id, entry, report, lookup, kind)) return;
    if (seen.has(id)) report(entry, 'DUPLICATE_REFERENCE', `重复引用 ${id}`);
    else {
      seen.add(id);
      visit?.(id, entry);
    }
  });
}

const VICTORY_ID = 'D_VICTORY_1645';
const OPENING = 'N_A_LOUDSPEAKER_OPEN';
const TAGS = new Set('bandit famine epidemic night_patrol craft official rumour accounting weather flood fire market travel'.split(' '));
const BOSSES = [
  [4, 'B_1629_LOCKDOWN', 1629, 1], [9, 'B_1633_DROUGHT_LOCUSTS', 1633, 1], [13, 'B_1636_CENTRAL_FAMINE', 1636, 2],
  [18, 'B_1641_LUOYANG_DISPATCH', 1641, 2], [22, 'B_1642_YELLOW_RIVER', 1642, 3], [25, 'B_1643_CAPITAL_EPIDEMIC', 1643, 3],
  [28, 'B_1644_CAPITAL_TRANSITION', 1644, 3], [30, 'B_1645_YANGZHOU_DISPATCH', 1645, 3],
] as const;
const HIGH_FREQUENCY = new Set(`N_GATE_SCHEDULE N_CORN_TRIAL N_GLUE_BOOT N_GLUE_CASE N_FLASH_CHICKEN N_BOWL_PORRIDGE
  N_LEDGER_DUCK N_PUBLIC_NOTICE N_MILL_QUEUE N_DRY_WELL_QUOTA N_SHIFT_ROSTER N_MUTUAL_AID_LIST
  N_BOWL_DEPOSIT N_FLOOD_TALLY N_BROKEN_STAMP`.split(/\s+/));
const ARCS = {
  glue: ['N_GLUE_BOOT', 'A_GLUE_2', 'A_GLUE_3', 'A_GLUE_4'], corn: ['N_CORN_TRIAL', 'A_CORN_2', 'A_CORN_3', 'A_CORN_4'],
  flash: ['N_FLASH_CHICKEN', 'A_FLASH_2', 'A_FLASH_3'], duck: ['N_LEDGER_DUCK', 'A_DUCK_2', 'A_DUCK_3', 'A_DUCK_4'],
  bowl: ['N_BOWL_PORRIDGE', 'A_BOWL_2', 'A_BOWL_3'], notice: ['N_PUBLIC_NOTICE', 'A_NOTICE_2', 'A_NOTICE_3'],
} as const;
const RISK_SPOTS = new Map<string, readonly [CardSide, string]>([
  ['B_1642_YELLOW_RIVER', ['left', 'D_DROWNING']], ['N_FLASH_CHASE', ['right', 'D_BANDIT']],
  ['N_FLASH_DITCH', ['left', 'D_MOD_FLASHLIGHT_MISSTEP']], ['N_CAMP_EPIDEMIC', ['right', 'D_EPIDEMIC']],
  ['N_WINTER_BRIDGE', ['left', 'D_FREEZING']], ['N_INN_FIRE', ['right', 'D_FAM_END_HOUSE_FIRE']],
  ['N_SEED_OR_SUPPER', ['left', 'D_MOD_CORN_HUNGER']], ['N_CRUMBLING_WALL', ['right', 'D_CRISIS']],
  ['N_CORN_DRY_BANK', ['left', 'D_MOD_CORN_RUMOUR']], ['N_GLUE_BEAM', ['right', 'D_MOD_GLUE_BEAM']],
  ['N_FLASH_CLAIMS', ['left', 'D_MOD_FLASHLIGHT_CLAIMS']], ['N_CALC_RATION_COUNT', ['right', 'D_MOD_CALCULATOR_SHORTAGE']],
  ['N_MED_NO_DIAGNOSIS', ['left', 'D_MOD_HEALER_DELAY']], ['N_LIGHTER_OIL', ['right', 'D_MOD_OIL_DRINK']],
  ['N_BOOK_BRIDGE', ['left', 'D_NAT_BOOK_SCROLL_BRIDGE']], ['N_BOWL_PROPERTY', ['right', 'D_NAT_BOWL_PROPERTY']],
  ['N_SILO_DUST', ['left', 'D_SILO_DUST']], ['N_FERRY_OVERLOAD', ['right', 'D_FERRY_OVERLOAD']],
  ['N_SNOW_PASS', ['left', 'D_SNOW_PASS']], ['N_FOUL_WATER', ['right', 'D_FOUL_WATER']],
  ['N_MARKET_CRUSH', ['left', 'D_MARKET_CRUSH']], ['N_ROOF_SLIP', ['right', 'D_ROOF_SLIP']],
  ['N_REED_SMOKE', ['left', 'D_REED_SMOKE']], ['N_CART_RUNAWAY', ['right', 'D_CART_RUNAWAY']],
  ['N_SLEEPLESS_WATCH', ['left', 'D_SLEEPLESS_WATCH']], ['N_CLOSED_GATE', ['right', 'D_CLOSED_GATE']],
  ['N_GORGE_ROCKFALL', ['left', 'D_GORGE_ROCKFALL']], ['N_SOUR_GRAIN', ['right', 'D_SOUR_GRAIN']],
  ['A_GLUE_4', ['left', 'D_A_GLUE_PUNCHCLOCK']], ['A_CORN_4', ['right', 'D_A_CORN_CURRENCY']],
]);
const COMBO_GOLD = {
  IRON_ABACUS: ['G_IRON_ABACUS_CHECK', 'G_IRON_ABACUS_REFUND'], FIELD_DOCTOR: ['G_FIELD_DOCTOR_TRIAGE', 'G_FIELD_DOCTOR_KITCHEN'],
  MASTER_CRAFTER: ['G_MASTER_CRAFTER_LATCH', 'G_MASTER_CRAFTER_TEST'], FAMINE_SAINT: ['G_FAMINE_SAINT_PORTIONS', 'G_FAMINE_SAINT_SHIFTS'],
  STREET_STAR: ['G_STREET_STAR_PROOF', 'G_STREET_STAR_FAQ'], BROADCAST_TEAM: ['G_A_BROADCAST_TEAM'],
  DRIFT_KITCHEN: ['G_A_DRIFT_KITCHEN'], PAPER_TRAIL: ['G_A_PAPER_TRAIL'], BATTERY_DANCE: ['G_A_BATTERY_DANCE'],
} as const;
const OTHER_HISTORICAL_CARDS = `N_CORN_WATER N_CORN_RATION N_CORN_DEAL N_GLUE_CICADA N_GLUE_VASE N_FLASH_LAMP N_WELL_ROPE
  N_FERRY_GOOSE N_ALLEY_PUDDLE N_BORROWED_STOOL N_MARKET_RUMOUR N_DISPUTED_SCALE N_UMBRELLA_STALL N_CALC_ARREARS
  N_CALC_FERRY_TALLY N_CALC_SACKS N_BOWL_STALL N_BOWL_BAIL N_MED_APOTHECARY N_MED_INN N_MED_RETURN N_LIGHTER_WET_FIRE
  N_LIGHTER_CAMP N_LIGHTER_WARM_ROOM N_LIGHTER_RAIN_FERRY N_BOOK_WEIGHTS N_BOOK_APPEAL N_BOOK_VOUCHERS N_PUBLIC_ACCOUNTS N_RIVER_MOORING
  N_HOOK_FIRST_PRICE_TAG N_HOOK_SOLAR_MIRACLE`.split(/\s+/);
const OTHER_TITLES = `T_WIN_SHANBEI T_WIN_CAPITAL T_WIN_JIANGNAN T_WIN_1645 T_SURVIVE_TWENTY T_HEARD_FOUR_TIMES T_STEADY_AUTHORITY
  T_WIN_CORN T_WIN_GLUE T_WIN_FLASHLIGHT T_WIN_BOWL T_WIN_CALCULATOR T_WIN_ANTIBIOTIC T_WIN_LIGHTER T_WIN_BOOK T_A_DUCK_DAY`.split(/\s+/);
const IDENTITIES = {
  ID_SHANBEI_REFUGEE: ['R_SHANBEI', 'C_REFUGEE', 18, 'farmer', 56, 44, 55, 45],
  ID_CAPITAL_SOLDIER: ['R_CAPITAL', 'C_SOLDIER', 22, 'soldier', 54, 45, 44, 57],
  ID_JIANGNAN_GENTRY: ['R_JIANGNAN', 'C_GENTRY', 19, 'scholar', 44, 58, 47, 51],
  ID_CAPITAL_CLERK: ['R_CAPITAL', 'C_CLERK', 20, 'clerk', 55, 43, 49, 53],
  ID_JIANGNAN_MC: ['R_JIANGNAN', 'C_MARKET', 21, 'merchant', 47, 56, 54, 43],
} as const;
const RELICS = [
  ['CARD_MODERN_CORN', 0, 'art/items/corn.png'], ['CARD_MODERN_GLUE', 0, 'art/items/glue.png'],
  ['CARD_MODERN_FLASHLIGHT', 0, 'art/items/flashlight.png'], ['CARD_NATIVE_BOWL', 0, 'art/items/bowl.png'],
  ['CARD_MODERN_CALCULATOR', 0, 'art/items/calculator.png'], ['CARD_MODERN_ANTIBIOTIC', 0, 'art/items/antibiotic.png'],
  ['CARD_MODERN_LIGHTER', 0, 'art/items/lighter.png'], ['CARD_NATIVE_BOOK', 0, 'art/items/book.png'],
  ['CARD_MODERN_TAPE_MEASURE', 0, 'vector:tape_measure'], ['CARD_MODERN_RADIO', 0, 'vector:radio'],
  ['CARD_MODERN_RUBBER_STAMP', 35, 'vector:rubber_stamp'], ['CARD_MODERN_THERMOS', 45, 'vector:thermos'],
  ['CARD_MODERN_CARBON_PAPER', 55, 'vector:carbon_paper'], ['CARD_MODERN_TALLY_COUNTER', 65, 'vector:tally_counter'],
  ['CARD_MODERN_INSULATED_BAG', 75, 'vector:insulated_bag'], ['CARD_MODERN_SPARE_CELL', 90, 'vector:spare_cell'],
  ['CARD_MODERN_FOLDING_SIGN', 105, 'vector:folding_sign'], ['CARD_MODERN_EARPLUGS', 120, 'vector:earplugs'],
] as const;
const TALENTS = [
  ['TAL_A_CAP', 100, [], 'charge_cap', 1], ['TAL_A_HEADSTART', 180, ['TAL_A_CAP'], 'initial_charge', 1],
  ['TAL_A_DRAFT_REFRESH', 120, [], 'free_draft_reroll', 1], ['TAL_A_EXTRA_SLOT', 230, ['TAL_A_DRAFT_REFRESH'], 'extra_starter_pick', 1],
  ['TAL_A_GATE_CLERK', 140, ['TAL_A_DRAFT_REFRESH'], 'unlock_identity', 'ID_CAPITAL_CLERK'],
  ['TAL_A_MARKET_MC', 150, ['TAL_A_GATE_CLERK'], 'unlock_identity', 'ID_JIANGNAN_MC'],
] as const;

function equalSequence(actual: unknown, expected: readonly unknown[]): boolean {
  return Array.isArray(actual) && actual.length === expected.length && expected.every((entry, index) => actual[index] === entry);
}

function obsolete(value: object, keys: readonly string[], path: string, report: Report): void {
  for (const key of keys) if (Object.prototype.hasOwnProperty.call(value, key)) report(`${path}.${key}`, 'OBSOLETE_FIELD', '路线 A 不支持旧字段');
}

function checkTagScale(value: unknown, path: string, report: Report, polarity: 'Negative' | 'Positive'): void {
  if (!expectRecord(value, path, report)) return;
  checkRef(value.tag, `${path}.tag`, report, TAGS, '牌标签');
  checkRef(value.stat, `${path}.stat`, report, STAT_IDS, '指标');
  const field = `scale${polarity}Delta`;
  const scale = value[field];
  if (typeof scale !== 'number' || !Number.isFinite(scale) || (polarity === 'Negative' ? scale < 0 || scale > 1 : scale < 1)) {
    report(`${path}.${field}`, 'OUT_OF_RANGE', polarity === 'Negative' ? '扣点倍率须在 0..1 之间' : '加点倍率须为不小于 1 的有限数值');
  }
  obsolete(value, ['bonusDelta'], path, report);
}

const STAT_IDS = new Set<string>(SWIPE_STATS);
const MODE_IDS = new Set<string>(MEGAPHONE_MODES);
const PORTRAIT_IDS = new Set<string>(PORTRAIT_KEYS);
const EXPRESSION_IDS = new Set<string>(EXPRESSIONS);
const VICTORY_AND_EDGES = [VICTORY_ID, ...SWIPE_STATS.flatMap(stat => EDGES.map(edge => `D_${stat.toUpperCase()}_${edge.toUpperCase()}`))];
const RISK_IDS = [...RISK_SPOTS.values()].map(([, id]) => id);
const ARC_SPECS = new Map<string, { arc: string; ids: readonly string[]; index: number }>(
  Object.entries(ARCS).flatMap(([arc, ids]) => ids.map((id, index) => [id, { arc, ids, index }] as const)),
);
const COMMITMENT: Partial<Record<string, string>> = { glue: 'F_A_GLUE_SIGNED', corn: 'F_A_CORN_VOUCHER' };
const flagFor = (arc: string, beat: number) => `F_A_${arc.toUpperCase()}_${beat}`;
const FLAGS = new Set(['F_A_GLUE_SIGNED', 'F_A_CORN_VOUCHER', 'F_A_DUCK_DAY', 'F_A_DUCK_CLOSED',
  ...Object.entries(ARCS).flatMap(([arc, ids]) => ids.slice(1).map((_, index) => flagFor(arc, index + 1)))]);
const hasFlag = (condition: SwipeCondition | undefined, flag: string) => condition?.op === 'has' && condition.collection === 'flags' && condition.id === flag;

export function validateReignsContent(bundle: ReignsContentBundle): ReignsValidationResult {
  const issues: ReignsValidationIssue[] = [];
  const inFile = (file: string): Report => (path, code, message) => { issues.push({ file, path, code, message }); };
  if (!expectRecord(bundle, '$', inFile('bundle'))) return { ok: false, issues };
  const seen = new Map<string, string>();
  const identityIssue = inFile('identities.json'), relicIssue = inFile('relics.json'), comboIssue = inFile('combos.json');
  const titleIssue = inFile('titles.json'), deathIssue = inFile('deaths.json'), cardIssue = inFile('cards.json');
  const manifestIssue = inFile('manifest.json'), megaphoneIssue = inFile('megaphone.json');
  const identities = indexIds(bundle.identities, 'identities.json', identityIssue, seen);
  const relics = indexIds(bundle.relics, 'relics.json', relicIssue, seen);
  const combos = indexIds(bundle.combos, 'combos.json', comboIssue, seen);
  const titles = indexIds(bundle.titles, 'titles.json', titleIssue, seen);
  const deaths = indexIds(bundle.deaths, 'deaths.json', deathIssue, seen);
  const cards = indexIds(bundle.cards, 'cards.json', cardIssue, seen);
  const requireSet = (actual: IdLookup, ids: Iterable<string>, report: Report, label: string) => {
    for (const id of ids) checkRef(id, '$', report, actual, label);
  };
  const count = (actual: number, expected: number, report: Report, label: string) => {
    if (actual !== expected) report('$', 'INVALID_COUNT', `${label}应为 ${expected} 项，实际 ${actual} 项`);
  };
  count(cards.size, 112, cardIssue, '牌');
  count(deaths.size, 39, deathIssue, '结局');
  count(relics.size, 18, relicIssue, '奇物');
  count(combos.size, 9, comboIssue, '羁绊');
  count(identities.size, 5, identityIssue, '身份');
  const goldIds = Object.values(COMBO_GOLD).flat();
  requireSet(cards, new Set([OPENING, ...BOSSES.map(([, id]) => id), ...goldIds, ...HIGH_FREQUENCY, ...ARC_SPECS.keys(), ...RISK_SPOTS.keys(), ...OTHER_HISTORICAL_CARDS]), cardIssue, '牌');
  requireSet(deaths, [...VICTORY_AND_EDGES, ...RISK_IDS], deathIssue, '结局');
  requireSet(relics, RELICS.map(([id]) => id), relicIssue, '奇物');
  requireSet(identities, Object.keys(IDENTITIES), identityIssue, '身份');
  requireSet(titles, [...Object.keys(COMBO_GOLD).map(id => `T_COMBO_${id}`), ...OTHER_TITLES], titleIssue, '称号');
  requireSet(combos, Object.keys(COMBO_GOLD).map(id => `COMBO_${id}`), comboIssue, '羁绊');
  const scheduledBosses = new Set<string>(BOSSES.map(([, id]) => id));

  if (expectRecord(bundle.manifest, '$', manifestIssue)) {
    const { manifest } = bundle;
    if (manifest.schema_version !== 2 || manifest.content_id !== 'reigns_ming') manifestIssue('$', 'INVALID_SCHEMA_VERSION', '仅支持 reigns_ming 第 2 版内容');
    if (typeof manifest.content_version !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(manifest.content_version)) {
      manifestIssue('$.content_version', 'INVALID_VERSION', '内容版本必须可写入 v3 的 cv');
    }
    checkInteger(manifest.total_cards_target, '$.total_cards_target', manifestIssue, 30, 30);
    if (manifest.opening_card_id !== OPENING) manifestIssue('$.opening_card_id', 'INVALID_OPENING_CARD', '首幕必须为传令筒引导');
    if (!equalSequence(manifest.relic_draft_turns, [2, 6, 14])) manifestIssue('$.relic_draft_turns', 'INVALID_DRAFT_TURNS', '固定第 2、6、14 幕补给');
    if (expectArray(manifest.boss_schedule, '$.boss_schedule', manifestIssue)) {
      count(manifest.boss_schedule.length, BOSSES.length, manifestIssue, '史事档期');
      visitRecords(manifest.boss_schedule, '$.boss_schedule', manifestIssue, (entry, path) => {
        const expected = BOSSES.find(([, id]) => id === entry.card_id);
        if (!expected || !equalSequence([entry.turn, entry.card_id, entry.year, entry.act], expected)
          || expected !== BOSSES[Number(path.match(/\[(\d+)\]$/)?.[1])]) manifestIssue(path, 'INVALID_BOSS_SCHEDULE', '史事 ID、幕次、年份、章序与排列必须保留');
      });
    }
    const talents = indexIds(manifest.talents, 'manifest.json', manifestIssue, seen);
    count(talents.size, TALENTS.length, manifestIssue, '改装');
    for (const [id, cost, requires, kind, payload] of TALENTS) {
      if (!checkRef(id, '$.talents', manifestIssue, talents, '改装')) continue;
      const { value, path } = talents.get(id)!;
      checkText(value.name, `${path}.name`, manifestIssue);
      checkText(value.summary, `${path}.summary`, manifestIssue);
      if (value.cost !== cost || !equalSequence(value.requires, requires)) manifestIssue(path, 'INVALID_TALENT_PRICE_OR_PREREQUISITE', '改装价格与前置关系固定');
      if (!expectRecord(value.effect, `${path}.effect`, manifestIssue) || value.effect.kind !== kind
        || (value.effect.kind === 'unlock_identity' ? value.effect.identityId : value.effect.amount) !== payload) {
        manifestIssue(`${path}.effect`, 'INVALID_TALENT_EFFECT', '改装效果与节点不符');
      }
    }
  }

  const castes = new Set<string>();
  const regions = new Set<string>(REGIONS);
  for (const { value, path } of identities.values()) {
    for (const key of ['name', 'title', 'intro'] as const) checkText(value[key], `${path}.${key}`, identityIssue);
    castes.add(value.caste);
    const spec = Object.prototype.hasOwnProperty.call(IDENTITIES, value.id) ? IDENTITIES[value.id as keyof typeof IDENTITIES] : undefined;
    if (!spec || value.startYear !== 1628 || !equalSequence([value.region, value.caste, value.startAge, value.avatarKey], spec.slice(0, 4))) {
      identityIssue(path, 'INVALID_IDENTITY', '身份的地区、门第、起始年岁与头像固定');
    }
    if (expectRecord(value.initialStats, `${path}.initialStats`, identityIssue)) {
      for (const [index, stat] of SWIPE_STATS.entries()) {
        if (value.initialStats[stat] !== spec?.[index + 4]) identityIssue(`${path}.initialStats.${stat}`, 'INVALID_IDENTITY_STAT', '开局指标不符合身份表');
      }
    }
  }

  const checkCondition = (condition: SwipeCondition, path: string, report: Report, depth = 0): void => {
    if (!expectRecord(condition, path, report)) return;
    if (depth > 12) { report(path, 'INVALID_CONDITION', '条件嵌套过深'); return; }
    switch (condition.op) {
      case 'all': case 'any':
        if (expectArray(condition.conditions, `${path}.conditions`, report)) {
          if (!condition.conditions.length) report(path, 'INVALID_CONDITION', '组合条件不能为空');
          condition.conditions.forEach((child, index) => checkCondition(child, `${path}.conditions[${index}]`, report, depth + 1));
        }
        break;
      case 'not': checkCondition(condition.condition, `${path}.condition`, report, depth + 1); break;
      case 'has': {
        const lookup = condition.collection === 'flags' ? FLAGS : condition.collection === 'relics' ? relics : condition.collection === 'combos' ? combos : null;
        if (lookup) checkRef(condition.id, `${path}.id`, report, lookup, condition.collection);
        else report(`${path}.collection`, 'INVALID_CONDITION', '只能检查旗、奇物或羁绊');
        break;
      }
      case 'is': {
        const lookup = condition.field === 'identity' ? identities : condition.field === 'region' ? regions : condition.field === 'caste' ? castes : null;
        if (lookup) checkRef(condition.value, `${path}.value`, report, lookup, condition.field);
        else report(`${path}.field`, 'INVALID_CONDITION', '只能匹配身份、地区或门第');
        break;
      }
      case 'compare': {
        const min = condition.field === 'turn' || condition.field === 'act' ? 1 : 0;
        const max = condition.field === 'turn' ? 30 : condition.field === 'act' ? 3 : 100;
        if (!CONDITION_NUMBERS.includes(condition.field) || !COMPARATORS.includes(condition.comparator)) report(path, 'INVALID_CONDITION', '比较指标或运算符无效');
        if (checkInteger(condition.value, `${path}.value`, report, min, max) && ((condition.comparator === 'gt' && condition.value === max)
          || (condition.comparator === 'lt' && condition.value === min))) report(path, 'UNREACHABLE_CONDITION', '比较条件永不成立');
        break;
      }
      default: report(`${path}.op`, 'INVALID_CONDITION', '条件类型无效');
    }
  };

  const charged = new Set<string>();
  for (const { value, path } of relics.values()) {
    for (const key of ['name', 'shortName', 'summary'] as const) checkText(value[key], `${path}.${key}`, relicIssue);
    const spec = RELICS.find(([id]) => id === value.id);
    if (!RARITIES.includes(value.rarity)) relicIssue(`${path}.rarity`, 'INVALID_RARITY', '奇物稀有度无效');
    if (!spec || value.unlockCost !== spec[1]) relicIssue(`${path}.unlockCost`, 'INVALID_RELIC_PRICE', '默认身份池和声望价目必须保留');
    if (value.icon !== spec?.[2]) relicIssue(`${path}.icon`, 'INVALID_RELIC_ICON', '奇物图标必须与对应位图或 vector 键匹配');
    const h = value.passiveHooks;
    if (h !== undefined && expectRecord(h, `${path}.passiveHooks`, relicIssue)) {
      const at = `${path}.passiveHooks`;
      obsolete(h, ['everyNCards', 'lowStatShield'], at, relicIssue);
      if (h.guardTag !== undefined) checkTagScale(h.guardTag, `${at}.guardTag`, relicIssue, 'Negative');
      if (h.boostTag !== undefined) checkTagScale(h.boostTag, `${at}.boostTag`, relicIssue, 'Positive');
      const multiplier = h.hijackWeightMultiplier;
      if (multiplier !== undefined && (typeof multiplier !== 'number' || !Number.isFinite(multiplier) || multiplier <= 0)) {
        relicIssue(`${at}.hijackWeightMultiplier`, 'OUT_OF_RANGE', '劫持倍率须为正');
      }
      if (h.charges !== undefined && expectRecord(h.charges, `${at}.charges`, relicIssue)) {
        const p = `${at}.charges`;
        if (checkInteger(h.charges.max, `${p}.max`, relicIssue, 1, 2)
          && checkInteger(h.charges.initial, `${p}.initial`, relicIssue, 1, h.charges.max)) charged.add(value.id);
        checkText(h.charges.label, `${p}.label`, relicIssue);
      }
    }
    if (value.rules === undefined) continue;
    const ruleKinds = new Set<string>();
    visitRecords(value.rules, `${path}.rules`, relicIssue, (rule, at) => {
      if (ruleKinds.has(rule.kind)) relicIssue(at, 'DUPLICATE_RELIC_RULE', '同一奇物不得重复配置一种规则');
      ruleKinds.add(rule.kind);
      switch (rule.kind) {
        case 'precise_preview': break;
        case 'risk_scan': visitRefs(rule.tags, `${at}.tags`, relicIssue, TAGS, '标签'); break;
        case 'protect_edge':
          if (rule.stat !== 'physique' || rule.edge !== 'min' || rule.restore !== 24) relicIssue(at, 'INVALID_RELIC_PROTECTION', '护持只对应单独体魄低界，回到 24');
          if (!charged.has(value.id)) relicIssue(at, 'INVALID_CHARGED_RELIC', '护持必须有余量');
          break;
        case 'lock_stat':
          checkInteger(rule.commits, `${at}.commits`, relicIssue, 2, 2);
          if (!charged.has(value.id)) relicIssue(at, 'INVALID_CHARGED_RELIC', '锁定必须有余量');
          break;
        case 'redraw_normal':
          if (!charged.has(value.id)) relicIssue(at, 'INVALID_CHARGED_RELIC', '换牌必须有余量');
          break;
        case 'add_delta':
          if (rule.when !== undefined) checkCondition(rule.when, `${at}.when`, relicIssue);
          if (rule.tags !== undefined) visitRefs(rule.tags, `${at}.tags`, relicIssue, TAGS, '标签');
          if (rule.every !== undefined) checkInteger(rule.every, `${at}.every`, relicIssue, 1, 30);
          if (rule.mode !== undefined) checkRef(rule.mode, `${at}.mode`, relicIssue, MODE_IDS, '模式');
          checkDelta(rule.delta, `${at}.delta`, relicIssue);
          checkText(rule.toast, `${at}.toast`, relicIssue, 1, 52);
          break;
        case 'charge_progress':
          visitRefs(rule.tags, `${at}.tags`, relicIssue, TAGS, '标签');
          checkInteger(rule.amount, `${at}.amount`, relicIssue, 1, 1);
          break;
        case 'pickup_charge': checkInteger(rule.amount, `${at}.amount`, relicIssue, 1, 1); break;
        default: relicIssue(at, 'INVALID_RELIC_RULE', '奇物规则类型无效');
      }
    });
  }

  const goldenOwners = new Set<string>();
  for (const { value, path } of combos.values()) {
    checkText(value.name, `${path}.name`, comboIssue);
    checkText(value.summary, `${path}.summary`, comboIssue);
    const required = new Set<string>();
    visitRefs(value.requireRelics, `${path}.requireRelics`, comboIssue, relics, '奇物', id => { required.add(id); });
    if (value.requireAnyRelic !== undefined) visitRefs(value.requireAnyRelic, `${path}.requireAnyRelic`, comboIssue, relics, '奇物');
    if (value.minMegaphoneUses !== undefined) checkInteger(value.minMegaphoneUses, `${path}.minMegaphoneUses`, comboIssue, 1, 30);
    const others = Array.isArray(value.requireAnyRelic) && value.requireAnyRelic.length > 0;
    if (!required.size && !others) comboIssue(path, 'EMPTY_REQUIREMENT', '羁绊必须依赖奇物');
    if (required.size + Number(others && !value.requireAnyRelic!.some(id => required.has(id))) > 4) comboIssue(path, 'UNREACHABLE_COMBO', '所需奇物超过背包上限');
    const key = value.id.slice('COMBO_'.length) as keyof typeof COMBO_GOLD;
    if (!Object.prototype.hasOwnProperty.call(COMBO_GOLD, key) || !equalSequence(value.injectCardIds, COMBO_GOLD[key])) {
      comboIssue(`${path}.injectCardIds`, 'INVALID_GOLDEN_CARD', '每组金牌必须保持所属羁绊及 FIFO 顺序');
    }
    visitRefs(value.injectCardIds, `${path}.injectCardIds`, comboIssue, cards, '金卡', (id, at) => {
      if (goldenOwners.has(id) || cards.get(id)?.value.isGolden !== true) comboIssue(at, 'INVALID_GOLDEN_CARD', '被多个羁绊引用或未标为金卡');
      goldenOwners.add(id);
    });
    const title = titles.get(value.titleId)?.value;
    if (value.titleId !== `T_COMBO_${key}` || title?.category !== 'combo' || title.comboId !== value.id) {
      comboIssue(`${path}.titleId`, 'INVALID_COMBO_TITLE', '称号须反向关联本羁绊');
    }
    const effects = value.effects;
    if (!expectRecord(effects, `${path}.effects`, comboIssue)) continue;
    const at = `${path}.effects`;
    if (effects.megaphoneChargeIntervalOverride !== undefined) checkInteger(effects.megaphoneChargeIntervalOverride, `${at}.megaphoneChargeIntervalOverride`, comboIssue, 5, 5);
    if (effects.bonusRelicCharges !== undefined && expectRecord(effects.bonusRelicCharges, `${at}.bonusRelicCharges`, comboIssue)) {
      for (const [id, bonus] of Object.entries(effects.bonusRelicCharges)) {
        if (!charged.has(id) || !required.has(id)) comboIssue(`${at}.bonusRelicCharges.${id}`, 'INVALID_CHARGED_RELIC', '补余量的奇物须已装备且配置有余量');
        checkInteger(bonus, `${at}.bonusRelicCharges.${id}`, comboIssue, 1, 2);
      }
    }
    for (const [field, polarity] of [['guardTags', 'Negative'], ['boostTags', 'Positive']] as const) {
      if (effects[field] !== undefined && expectArray(effects[field], `${at}.${field}`, comboIssue)) {
        effects[field]!.forEach((hook, index) => checkTagScale(hook, `${at}.${field}[${index}]`, comboIssue, polarity));
      }
    }
  }

  for (const { value, path } of titles.values()) {
    for (const key of ['name', 'description', 'hint'] as const) checkText(value[key], `${path}.${key}`, titleIssue);
    if (!TITLE_CATEGORIES.includes(value.category)) titleIssue(`${path}.category`, 'INVALID_TITLE_CATEGORY', '称号分类无效');
    if (value.category === 'combo') {
      if (!value.comboId || combos.get(value.comboId)?.value.titleId !== value.id) titleIssue(path, 'INVALID_COMBO_TITLE', '羁绊须反向关联本称号');
    } else if (value.comboId !== undefined) titleIssue(path, 'INVALID_COMBO_TITLE', '只有羁绊称号可关联羁绊');
    if ((value.requireVictory !== undefined && typeof value.requireVictory !== 'boolean') || (value.category === 'victory' && value.requireVictory !== true)) {
      titleIssue(`${path}.requireVictory`, 'INVALID_TITLE_REQUIREMENT', '通关称号必须要求通关');
    }
    if (value.minTurns !== undefined) checkInteger(value.minTurns, `${path}.minTurns`, titleIssue, 1, 30);
    if (value.minMegaphoneUses !== undefined) checkInteger(value.minMegaphoneUses, `${path}.minMegaphoneUses`, titleIssue, 1, 30);
    if (value.condition !== undefined) checkCondition(value.condition, `${path}.condition`, titleIssue);
    if (value.category !== 'combo' && value.requireVictory !== true && value.minTurns === undefined && value.minMegaphoneUses === undefined && value.condition === undefined) {
      titleIssue(path, 'EMPTY_REQUIREMENT', '称号至少要有一个解锁条件');
    }
    if (value.id === 'T_A_DUCK_DAY') {
      const c = value.condition;
      if (value.category !== 'milestone' || value.requireVictory !== true || c?.op !== 'all' || !Array.isArray(c.conditions)
        || c.conditions.length !== 2 || !['F_A_DUCK_DAY', 'F_A_DUCK_CLOSED'].every(flag => c.conditions.some(child => hasFlag(child, flag)))) {
        titleIssue(path, 'INVALID_ARC_TITLE', '鸭班称号同时要求白班、演完和通关');
      }
    }
  }

  for (const { value, path } of deaths.values()) {
    checkText(value.name, `${path}.name`, deathIssue, 1, 16);
    checkText(value.epitaph, `${path}.epitaph`, deathIssue, 1, 48);
    if (value.id === VICTORY_ID ? value.triggerEdge !== 'victory' || value.triggerStat !== undefined
      : RISK_IDS.includes(value.id) ? value.triggerEdge !== 'card' || value.triggerStat !== undefined
      : !SWIPE_STATS.some(stat => EDGES.some(edge => value.id === `D_${stat.toUpperCase()}_${edge.toUpperCase()}` && value.triggerStat === stat && value.triggerEdge === edge))) {
      deathIssue(path, 'INVALID_DEATH_TRIGGER', '退场 ID 和触发条件不一致');
    }
  }

  const checkChoice = (choice: SwipeChoice, path: string, report: Report, expectedRisk?: string): boolean => {
    if (!expectRecord(choice, path, report)) return false;
    checkText(choice.label, `${path}.label`, report, 1, 20);
    checkText(choice.resultText, `${path}.resultText`, report, 1, 52);
    checkDelta(choice.delta, `${path}.delta`, report);
    if (choice.resultExpression !== undefined) checkRef(choice.resultExpression, `${path}.resultExpression`, report, EXPRESSION_IDS, '表情');
    if (choice.previewHint !== undefined && choice.previewHint !== 'hidden' && choice.previewHint !== 'normal') report(`${path}.previewHint`, 'INVALID_PREVIEW', '预览只可隐藏变化大小');
    obsolete(choice, ['deathId'], path, report);
    for (const flagField of ['addFlags', 'removeFlags'] as const) if (choice[flagField] !== undefined) visitRefs(choice[flagField], `${path}.${flagField}`, report, FLAGS, '进度旗');
    if (choice.injectCardIds !== undefined) visitRefs(choice.injectCardIds, `${path}.injectCardIds`, report, cards, '续牌');
    const risk = choice.risk;
    const riskPath = `${path}.risk`;
    if (risk === undefined) {
      if (expectedRisk) report(riskPath, 'MISSING_RISK', `本侧须能触发 ${expectedRisk}`);
      return true;
    }
    if (!expectRecord(risk, riskPath, report)) return true;
    const foreshadow = expectedRisk === 'D_A_GLUE_PUNCHCLOCK' || expectedRisk === 'D_A_CORN_CURRENCY';
    if (!expectedRisk || risk.deathId !== expectedRisk || deaths.get(risk.deathId)?.value.triggerEdge !== 'card') report(`${riskPath}.deathId`, 'INVALID_DEATH_TRIGGER', '卡式退场必须配置在指定的唯一一侧');
    if (risk.kind !== (foreshadow ? 'foreshadow' : 'overreach')) report(`${riskPath}.kind`, 'INVALID_RISK_TYPE', '风险类型和触发位不符');
    checkInteger(risk.chancePct, `${riskPath}.chancePct`, report, foreshadow ? 100 : 1, foreshadow ? 100 : 99);
    checkCondition(risk.when, `${riskPath}.when`, report);
    if (foreshadow && !hasFlag(risk.when, expectedRisk === 'D_A_GLUE_PUNCHCLOCK' ? 'F_A_GLUE_SIGNED' : 'F_A_CORN_VOUCHER')) {
      report(`${riskPath}.when`, 'INVALID_ARC_COMMITMENT', '确定退场只能读取本线先前的承诺');
    }
    checkText(risk.warning, `${riskPath}.warning`, report, 1, 52);
    checkText(risk.failureText, `${riskPath}.failureText`, report, 1, 52);
    checkDelta(risk.failureDelta, `${riskPath}.failureDelta`, report);
    if (typeof risk.failureText === 'string' && (risk.failureText.trim() === (typeof choice.resultText === 'string' && choice.resultText.trim())
      || risk.failureText.trim() === deaths.get(risk.deathId)?.value.epitaph?.trim())) report(`${riskPath}.failureText`, 'REUSED_RESULT', '风险结果须区别于成功结果和墓志铭');
    return true;
  };
  const checkMode = (override: MegaphoneOverride, path: string, report: Report): boolean => {
    if (!expectRecord(override, path, report)) return false;
    checkText(override.line, `${path}.line`, report, 1, 72);
    return checkChoice(override.choice, `${path}.choice`, report);
  };
  const checkDistinctModes = (list: readonly MegaphoneOverride[], path: string, report: Report) => {
    const distinctFields = [list.map(mode => mode.line), list.map(mode => mode.choice.label), list.map(mode => mode.choice.resultText),
      list.map(mode => SWIPE_STATS.map(stat => mode.choice.delta?.[stat] ?? 0).join(','))];
    if (distinctFields.some(entries => new Set(entries).size !== list.length)) report(path, 'REUSED_MEGAPHONE_MODE', '三种模式的按钮、喊词、结果和数值必须各自独立');
  };

  let actualBosses = 0, actualGold = 0, actualTails = 0;
  const ordinary: SwipeCardDef[] = [];
  const coverage = new Set<string>();
  for (const { value: card, path } of cards.values()) {
    const arc = ARC_SPECS.get(card.id);
    const tail = Boolean(arc && arc.index > 0);
    const boss = BOSSES.find(([, id]) => id === card.id);
    const opening = card.id === OPENING;
    const golden = goldenOwners.has(card.id);
    actualBosses += Number(card.isBoss === true);
    actualGold += Number(card.isGolden === true);
    actualTails += Number(card.injectionOnly === true);
    checkText(card.speakerName, `${path}.speakerName`, cardIssue);
    checkText(card.prompt, `${path}.prompt`, cardIssue, 1, 72);
    checkRef(card.portraitKey, `${path}.portraitKey`, cardIssue, PORTRAIT_IDS, '立绘');
    visitRefs(card.tags, `${path}.tags`, cardIssue, TAGS, '标签', tag => { coverage.add(tag); });
    if (Array.isArray(card.tags) && !card.tags.length) cardIssue(`${path}.tags`, 'EMPTY_TAGS', '至少有一个喊话标签');
    if ((card.isBoss === true) !== scheduledBosses.has(card.id) || (card.isGolden === true) !== golden || (card.injectionOnly === true) !== tail) {
      cardIssue(path, 'INVALID_CARD_POOL', '固定、金卡、续拍的牌池标记不符');
    }
    for (const field of ['isBoss', 'isGolden'] as const) if (card[field] !== undefined && typeof card[field] !== 'boolean') cardIssue(`${path}.${field}`, 'INVALID_SHAPE', '标记须为布尔值');
    if (card.injectionOnly !== undefined && card.injectionOnly !== true) cardIssue(`${path}.injectionOnly`, 'INVALID_SHAPE', '仅续拍填写 true');
    obsolete(card, ['megaphoneOverride'], path, cardIssue);
    if (!Number.isFinite(card.weight) || (tail ? card.weight !== 0 : card.weight <= 0)) cardIssue(`${path}.weight`, 'OUT_OF_RANGE', '续拍权重为 0，其余牌须为正');
    if (card.act !== undefined && !ACTS.includes(card.act)) cardIssue(`${path}.act`, 'INVALID_ACT', '牌的章序必须为 1、2 或 3');
    if (card.region !== undefined) checkRef(card.region, `${path}.region`, cardIssue, regions, '地区');
    if (boss && (card.act !== boss[3] || typeof card.yearLabel !== 'string' || !card.yearLabel.startsWith(`${boss[2]} · `))) {
      cardIssue(path, 'INVALID_BOSS_SCHEDULE', 'Boss 章序和年份标签必须与固定档期匹配');
    }
    if ((boss || opening || golden || tail) && (card.region !== undefined || (!boss && card.act !== undefined)
      || (!tail && card.condition !== undefined))) cardIssue(path, 'INVALID_CARD_GATE', '固定牌、金牌无资格门槛，续拍只读进度旗');
    if (card.condition !== undefined) checkCondition(card.condition, `${path}.condition`, cardIssue);
    if (card.maxPerRun !== undefined || arc || opening) checkInteger(card.maxPerRun, `${path}.maxPerRun`, cardIssue, 1, arc || opening ? 1 : 30);
    if (card.cooldownCards !== undefined) checkInteger(card.cooldownCards, `${path}.cooldownCards`, cardIssue, 0, 30);
    if (opening && (card.hijacks !== undefined || card.portraitKey !== 'soldier' || card.expression?.idle !== 'blank')) cardIssue(path, 'INVALID_OPENING_CARD', '首卡不允许介入，并使用衙役空白表情');
    if (card.expression !== undefined && expectRecord(card.expression, `${path}.expression`, cardIssue)) {
      checkRef(card.expression.idle, `${path}.expression.idle`, cardIssue, EXPRESSION_IDS, '表情');
      for (const side of ['left', 'right'] as const) if (card.expression[side] !== undefined) checkRef(card.expression[side], `${path}.expression.${side}`, cardIssue, EXPRESSION_IDS, '表情');
      if (card.expression.megaphone !== undefined && expectRecord(card.expression.megaphone, `${path}.expression.megaphone`, cardIssue)) {
        for (const [mode, expression] of Object.entries(card.expression.megaphone)) {
          checkRef(mode, `${path}.expression.megaphone`, cardIssue, MODE_IDS, '模式');
          checkRef(expression, `${path}.expression.megaphone.${mode}`, cardIssue, EXPRESSION_IDS, '表情');
        }
      }
    }
    if (arc ? !card.arc || card.arc.id !== arc.arc || card.arc.beat !== arc.index + 1 || card.arc.length !== arc.ids.length
      || (tail && !hasFlag(card.condition, flagFor(arc.arc, arc.index))) : card.arc !== undefined) cardIssue(`${path}.arc`, 'INVALID_ARC', '短剧 ID、拍序、长度和上拍旗必须对应固定链');

    const choices: Array<{ side: string; choice: SwipeChoice; at: string }> = [];
    const place = RISK_SPOTS.get(card.id);
    for (const side of ['left', 'right'] as const) {
      const at = `${path}.${side}`;
      if (checkChoice(card[side], at, cardIssue, place?.[0] === side ? place[1] : undefined)) choices.push({ side, choice: card[side], at });
    }
    if (card.hijacks !== undefined) visitRecords(card.hijacks, `${path}.hijacks`, cardIssue, (hijack, at) => {
      checkRef(hijack.relicId, `${at}.relicId`, cardIssue, relics, '奇物');
      if (hijack.requiresComboId !== undefined) checkRef(hijack.requiresComboId, `${at}.requiresComboId`, cardIssue, combos, '羁绊');
      if (hijack.side !== 'left' && hijack.side !== 'right') cardIssue(`${at}.side`, 'INVALID_HIJACK_SIDE', '介入只替换左或右');
      obsolete(hijack, ['consumeCharge'], at, cardIssue);
      checkText(hijack.hintBanner, `${at}.hintBanner`, cardIssue, 1, 52);
      if (checkChoice(hijack.overrideChoice, `${at}.overrideChoice`, cardIssue)) choices.push({ side: 'hijack', choice: hijack.overrideChoice, at: `${at}.overrideChoice` });
    });
    const overrides: MegaphoneOverride[] = [];
    if (card.megaphoneOverrides !== undefined && expectRecord(card.megaphoneOverrides, `${path}.megaphoneOverrides`, cardIssue)) {
      for (const [mode, override] of Object.entries(card.megaphoneOverrides)) {
        const at = `${path}.megaphoneOverrides.${mode}`;
        checkRef(mode, at, cardIssue, MODE_IDS, '模式');
        if (checkMode(override, at, cardIssue)) { overrides.push(override); choices.push({ side: mode, choice: override.choice, at: `${at}.choice` }); }
      }
    }
    if ((opening || boss || arc || HIGH_FREQUENCY.has(card.id) || (!golden && !tail && card.weight >= 1.15))
      && !MEGAPHONE_MODES.every(mode => Object.prototype.hasOwnProperty.call(card.megaphoneOverrides ?? {}, mode))) {
      cardIssue(`${path}.megaphoneOverrides`, 'MISSING_MEGAPHONE_MODE', '引导、Boss、短剧和高频牌必须显式配置三种喊话');
    }
    checkDistinctModes(overrides, `${path}.megaphoneOverrides`, cardIssue);
    for (const { side, choice, at } of choices) {
      const add: string[] = [], remove: string[] = [], inject: string[] = [];
      if (arc) {
        const { arc: id, index, ids } = arc;
        const commit = COMMITMENT[id];
        if (index > 0) remove.push(flagFor(id, index));
        if (index + 1 < ids.length) {
          add.push(flagFor(id, index + 1));
          inject.push(ids[index + 1]);
          if (commit && index === 0 && side === 'right') add.push(commit);
          if (id === 'duck' && index === 1 && side === 'left') add.push('F_A_DUCK_DAY');
        } else {
          if (commit) remove.push(commit);
          if (id === 'duck') add.push('F_A_DUCK_CLOSED');
        }
      }
      if (!equalSequence(choice.addFlags ?? [], add) || !equalSequence(choice.removeFlags ?? [], remove) || !equalSequence(choice.injectCardIds ?? [], inject)) {
        cardIssue(at, 'INVALID_ARC_SUCCESSOR', '成功分支只能按拍推进，末拍清除本线进度及临时承诺');
      }
      if (!opening && !boss && !golden && !tail && (side === 'left' || side === 'right')) {
        const vector = SWIPE_STATS.map(stat => choice.delta?.[stat] ?? 0);
        if (!vector.some(n => n < 0) || !vector.some(n => n > 0) || vector.filter(n => Math.abs(n) >= 20).length > 1) {
          cardIssue(`${at}.delta`, 'INVALID_ORDINARY_TRADEOFF', '普通选项须有收益和代价，最多一维绝对变化不小于 20');
        }
      }
    }
    if (!boss && !opening && !golden && !tail) ordinary.push(card);
  }
  count(actualBosses, 8, cardIssue, 'Boss');
  count(actualGold, 14, cardIssue, '金卡');
  count(actualTails, 15, cardIssue, '注入续拍');
  requireSet(coverage, TAGS, cardIssue, '被使用的标签');
  for (const act of ACTS) for (const region of REGIONS) for (const stat of SWIPE_STATS) {
    const available = ordinary.filter(card => (card.act === undefined || card.act === act) && (card.region === undefined || card.region === region)
      && card.condition === undefined);
    const values = available.flatMap(({ left, right }) => [left?.delta?.[stat] ?? 0, right?.delta?.[stat] ?? 0]);
    if (values.filter(n => n >= 10).length < 4 || values.filter(n => n <= -10).length < 4) {
      cardIssue('$', 'UNBALANCED_POOL', `${act}/${region} 的 ${stat} 缺可选的正反向大幅分支`);
    }
  }

  if (expectRecord(bundle.megaphone, '$', megaphoneIssue)) {
    const config = bundle.megaphone;
    checkText(config.name, '$.name', megaphoneIssue);
    checkInteger(config.initialCharge, '$.initialCharge', megaphoneIssue, 1, 1);
    checkInteger(config.maxCharge, '$.maxCharge', megaphoneIssue, 2, 2);
    checkInteger(config.chargeIntervalCards, '$.chargeIntervalCards', megaphoneIssue, 6, 6);
    obsolete(config, ['crisisLowThreshold', 'crisisHighThreshold', 'defaultFallback', 'fallbackTemplates'], '$', megaphoneIssue);
    if (expectRecord(config.modes, '$.modes', megaphoneIssue)) {
      for (const key of Object.keys(config.modes)) checkRef(key, '$.modes', megaphoneIssue, MODE_IDS, '模式');
      const byTag = new Map<string, MegaphoneOverride[]>();
      const collect = (tag: string, override: MegaphoneOverride, path: string) => {
        if (!checkMode(override, path, megaphoneIssue)) return;
        if (override.choice.injectCardIds !== undefined || override.choice.addFlags !== undefined || override.choice.removeFlags !== undefined) {
          megaphoneIssue(path, 'INVALID_TEMPLATE_STATE', '通用喊话模板不得改旗或入队');
        }
        const previous = byTag.get(tag) ?? [];
        previous.push(override);
        byTag.set(tag, previous);
      };
      for (const key of MEGAPHONE_MODES) {
        const mode = config.modes[key];
        const at = `$.modes.${key}`;
        if (!expectRecord(mode, at, megaphoneIssue)) continue;
        checkText(mode.name, `${at}.name`, megaphoneIssue);
        checkText(mode.description, `${at}.description`, megaphoneIssue);
        collect('defaultFallback', mode.defaultFallback, `${at}.defaultFallback`);
        if (expectRecord(mode.fallbackTemplates, `${at}.fallbackTemplates`, megaphoneIssue)) {
          const tags = new Set(Object.keys(mode.fallbackTemplates));
          for (const tag of TAGS) if (!tags.has(tag)) megaphoneIssue(`${at}.fallbackTemplates.${tag}`, 'MISSING_MEGAPHONE_TEMPLATE', '缺少该标签的专属喊话');
          for (const [tag, template] of Object.entries(mode.fallbackTemplates)) {
            checkRef(tag, `${at}.fallbackTemplates.${tag}`, megaphoneIssue, TAGS, '标签');
            collect(tag, template, `${at}.fallbackTemplates.${tag}`);
          }
        }
      }
      for (const [tag, list] of byTag) checkDistinctModes(list, `$.modes.${tag}`, megaphoneIssue);
    }
  }
  return { ok: issues.length === 0, issues };
}
