import type {
  MegaphoneOverride, ReignsContentBundle, ReignsValidationIssue, ReignsValidationResult, SwipeChoice, SwipeCondition, SwipeStat,
} from './types';

const STATS: readonly SwipeStat[] = ['physique', 'silver', 'network', 'authority'];
const EDGES = ['min', 'max'] as const;
const ACTS = [1, 2, 3];
const REGIONS = ['R_SHANBEI', 'R_CAPITAL', 'R_JIANGNAN'];
const PORTRAITS: Record<string, true> = {
  edict: true, magistrate: true, clerk: true, merchant: true, farmer: true, doctor: true, patrol: true, soldier: true,
  kid: true, bandit: true, taoist: true, beggar: true, craftsman: true, scholar: true,
};
const COMPARATORS = ['eq', 'ne', 'lt', 'lte', 'gt', 'gte'];
const CONDITION_NUMBERS = [...STATS, 'act', 'turn'];
const TITLE_CATEGORIES = ['combo', 'victory', 'milestone', 'relic'];
const RARITIES = ['N', 'R', 'SR', 'SSR'];
const VICTORY_ID = 'D_VICTORY_1645';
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
    if (typeof value.id !== 'string' || value.id.trim() === '') {
      report(`${path}.id`, 'INVALID_ID', 'ID 不能为空');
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
    if (!STATS.includes(stat as SwipeStat) || !Number.isFinite(amount)) {
      report(`${path}.${stat}`, 'INVALID_DELTA', '增减量须使用四维属性之一，且为有限数值');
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

function checkTagScale(value: unknown, path: string, report: Report, tags: IdLookup, polarity: 'Negative' | 'Positive'): value is Record<string, unknown> {
  if (!expectRecord(value, path, report)) return false;
  checkRef(value.tag, `${path}.tag`, report, tags, '牌标签');
  const field = `scale${polarity}Delta`;
  const scale = value[field];
  if (typeof scale !== 'number' || !Number.isFinite(scale) || (polarity === 'Negative' ? scale < 0 || scale > 1 : scale < 1)) {
    report(`${path}.${field}`, 'OUT_OF_RANGE', polarity === 'Negative' ? '扣点倍率须在 0..1 之间' : '加点倍率须为不小于 1 的有限数值');
  }
  return true;
}

export function validateReignsContent(bundle: ReignsContentBundle): ReignsValidationResult {
  const issues: ReignsValidationIssue[] = [];
  const inFile = (file: string): Report => (path, code, message) => { issues.push({ file, path, code, message }); };
  const seen = new Map<string, string>();
  const identityIssue = inFile('identities.json');
  const relicIssue = inFile('relics.json');
  const comboIssue = inFile('combos.json');
  const titleIssue = inFile('titles.json');
  const deathIssue = inFile('deaths.json');
  const cardIssue = inFile('cards.json');
  const manifestIssue = inFile('manifest.json');
  const megaphoneIssue = inFile('megaphone.json');
  const identities = indexIds(bundle.identities, 'identities.json', identityIssue, seen);
  const relics = indexIds(bundle.relics, 'relics.json', relicIssue, seen);
  const combos = indexIds(bundle.combos, 'combos.json', comboIssue, seen);
  const titles = indexIds(bundle.titles, 'titles.json', titleIssue, seen);
  const deaths = indexIds(bundle.deaths, 'deaths.json', deathIssue, seen);
  const cards = indexIds(bundle.cards, 'cards.json', cardIssue, seen);

  const cardTags = new Set<string>();
  for (const { value, path } of cards.values()) {
    if (expectArray(value.tags, `${path}.tags`, cardIssue)) {
      value.tags.forEach((tag, index) => {
        checkText(tag, `${path}.tags[${index}]`, cardIssue);
        if (typeof tag === 'string' && tag.trim()) cardTags.add(tag);
      });
    }
  }

  const scheduledBosses = new Set<string>();
  const draftTurns = new Set<number>();
  let totalTurns = Number.MAX_SAFE_INTEGER;
  const { manifest } = bundle;
  if (expectRecord(manifest, '$', manifestIssue)) {
    if (manifest.schema_version !== 1) manifestIssue('$.schema_version', 'INVALID_SCHEMA_VERSION', '仅支持 schema_version 1');
    checkText(manifest.content_id, '$.content_id', manifestIssue);
    checkText(manifest.content_version, '$.content_version', manifestIssue);
    if (checkInteger(manifest.total_cards_target, '$.total_cards_target', manifestIssue, 10)) totalTurns = manifest.total_cards_target;
    if (expectArray(manifest.relic_draft_turns, '$.relic_draft_turns', manifestIssue)) {
      manifest.relic_draft_turns.forEach((turn, index) => {
        const path = `$.relic_draft_turns[${index}]`;
        if (!checkInteger(turn, path, manifestIssue, 2, totalTurns)) return;
        if (draftTurns.has(turn)) manifestIssue(path, 'DUPLICATE_DRAFT_TURN', `回合 ${turn} 已安排词条三选一`);
        draftTurns.add(turn);
      });
    }
    const scheduledTurns = new Set<number>();
    visitRecords(manifest.boss_schedule, '$.boss_schedule', manifestIssue, (entry, path) => {
      const validTurn = checkInteger(entry.turn, `${path}.turn`, manifestIssue, 1, totalTurns);
      if (validTurn) {
        if (scheduledTurns.has(entry.turn)) manifestIssue(`${path}.turn`, 'DUPLICATE_BOSS_TURN', `回合 ${entry.turn} 已安排时代牌`);
        scheduledTurns.add(entry.turn);
      }
      const boss = cards.get(entry.card_id)?.value;
      if (!boss) manifestIssue(`${path}.card_id`, 'MISSING_REFERENCE', `时代牌 ${entry.card_id} 不存在`);
      else if (boss.isBoss !== true || boss.isGolden === true) {
        manifestIssue(`${path}.card_id`, 'INVALID_BOSS_CARD', `牌 ${entry.card_id} 须标为 Boss 且不能是金色牌`);
      } else if (scheduledBosses.has(entry.card_id)) {
        manifestIssue(`${path}.card_id`, 'DUPLICATE_REFERENCE', `时代牌 ${entry.card_id} 已排入时间表`);
      } else if (validTurn) scheduledBosses.add(entry.card_id);
      if (!ACTS.includes(entry.act) || (boss?.act !== undefined && boss.act !== entry.act)) {
        manifestIssue(`${path}.act`, 'INVALID_BOSS_ACT', `幕数无效或与时代牌 ${entry.card_id} 不一致`);
      }
    });
  }

  const castes = new Set<string>();
  const regions = new Set<string>();
  for (const { value, path } of identities.values()) {
    checkText(value.name, `${path}.name`, identityIssue);
    checkText(value.title, `${path}.title`, identityIssue);
    checkText(value.intro, `${path}.intro`, identityIssue);
    checkText(value.caste, `${path}.caste`, identityIssue);
    castes.add(value.caste);
    if (REGIONS.includes(value.region)) regions.add(value.region);
    else identityIssue(`${path}.region`, 'INVALID_REGION', '开局地区无效');
    if (expectRecord(value.initialStats, `${path}.initialStats`, identityIssue)) {
      for (const stat of STATS) {
        const amount = value.initialStats[stat];
        if (!Number.isFinite(amount) || amount < 1 || amount > 99) {
          identityIssue(`${path}.initialStats.${stat}`, 'OUT_OF_RANGE', '开局属性须在 1..99 之间');
        }
      }
    }
  }

  const checkCondition = (condition: SwipeCondition, path: string, report: Report): void => {
    if (!expectRecord(condition, path, report)) return;
    switch (condition.op) {
      case 'all':
      case 'any':
        if (expectArray(condition.conditions, `${path}.conditions`, report)) {
          if (condition.conditions.length === 0) report(`${path}.conditions`, 'INVALID_CONDITION', '组合条件不能为空');
          condition.conditions.forEach((child, index) => checkCondition(child, `${path}.conditions[${index}]`, report));
        }
        break;
      case 'not':
        checkCondition(condition.condition, `${path}.condition`, report);
        break;
      case 'has':
        if (condition.collection === 'flags') checkText(condition.id, `${path}.id`, report);
        else if (condition.collection === 'relics') checkRef(condition.id, `${path}.id`, report, relics, '词条');
        else if (condition.collection === 'combos') checkRef(condition.id, `${path}.id`, report, combos, '羁绊');
        else report(`${path}.collection`, 'INVALID_CONDITION', '只能检查词条、标记或羁绊');
        break;
      case 'is':
        if (condition.field === 'identity') checkRef(condition.value, `${path}.value`, report, identities, '身份');
        else if (condition.field === 'caste') checkRef(condition.value, `${path}.value`, report, castes, '门第');
        else if (condition.field === 'region') checkRef(condition.value, `${path}.value`, report, regions, '地区');
        else report(`${path}.field`, 'INVALID_CONDITION', '只能匹配身份、门第或地区');
        break;
      case 'compare':
        if (!CONDITION_NUMBERS.includes(condition.field)) report(`${path}.field`, 'INVALID_CONDITION', '只能比较四维、幕数或回合');
        if (!COMPARATORS.includes(condition.comparator)) report(`${path}.comparator`, 'INVALID_CONDITION', '比较方式无效');
        if (!Number.isFinite(condition.value)) report(`${path}.value`, 'INVALID_CONDITION', '比较值须为有限数值');
        break;
      default:
        report(`${path}.op`, 'INVALID_CONDITION', '条件类型无效');
    }
  };

  const chargedRelics = new Set<string>();
  for (const { value, path } of relics.values()) {
    checkText(value.name, `${path}.name`, relicIssue);
    checkText(value.icon, `${path}.icon`, relicIssue);
    checkText(value.summary, `${path}.summary`, relicIssue);
    if (!RARITIES.includes(value.rarity)) relicIssue(`${path}.rarity`, 'INVALID_RARITY', '词条稀有度无效');
    checkInteger(value.unlockCost, `${path}.unlockCost`, relicIssue, 0);
    const hooks = value.passiveHooks;
    const hookPath = `${path}.passiveHooks`;
    if (hooks === undefined || !expectRecord(hooks, hookPath, relicIssue)) continue;
    if (hooks.everyNCards !== undefined && expectRecord(hooks.everyNCards, `${hookPath}.everyNCards`, relicIssue)) {
      const periodic = `${hookPath}.everyNCards`;
      checkInteger(hooks.everyNCards.interval, `${periodic}.interval`, relicIssue, 1);
      checkDelta(hooks.everyNCards.delta, `${periodic}.delta`, relicIssue);
      checkText(hooks.everyNCards.toast, `${periodic}.toast`, relicIssue);
    }
    if (hooks.guardTag !== undefined) checkTagScale(hooks.guardTag, `${hookPath}.guardTag`, relicIssue, cardTags, 'Negative');
    const boost = hooks.boostTag;
    const boostPath = `${hookPath}.boostTag`;
    if (boost !== undefined && checkTagScale(boost, boostPath, relicIssue, cardTags, 'Positive') && boost.bonusDelta !== undefined) {
      checkDelta(boost.bonusDelta, `${boostPath}.bonusDelta`, relicIssue);
    }
    const shield = hooks.lowStatShield;
    if (shield !== undefined && expectRecord(shield, `${hookPath}.lowStatShield`, relicIssue)) {
      const shieldPath = `${hookPath}.lowStatShield`;
      if (!STATS.includes(shield.stat as SwipeStat)) relicIssue(`${shieldPath}.stat`, 'INVALID_STAT', '护盾须指定四维属性之一');
      if (typeof shield.max !== 'number' || !Number.isFinite(shield.max) || shield.max < 0 || shield.max > 100) {
        relicIssue(`${shieldPath}.max`, 'OUT_OF_RANGE', '护盾阈值须在 0..100 之间');
      }
      visitRefs(shield.blockTags, `${shieldPath}.blockTags`, relicIssue, cardTags, '牌标签');
      checkDelta(shield.bonusDelta, `${shieldPath}.bonusDelta`, relicIssue);
    }
    const charges = hooks.charges;
    if (charges !== undefined && expectRecord(charges, `${hookPath}.charges`, relicIssue)) {
      const chargePath = `${hookPath}.charges`;
      const { max } = charges;
      const validMax = checkInteger(max, `${chargePath}.max`, relicIssue, 1);
      const validInitial = checkInteger(charges.initial, `${chargePath}.initial`, relicIssue, 0, validMax ? max : undefined);
      if (validMax && validInitial) chargedRelics.add(value.id);
      checkText(charges.label, `${chargePath}.label`, relicIssue);
    }
    const multiplier = hooks.hijackWeightMultiplier;
    if (multiplier !== undefined && (typeof multiplier !== 'number' || !Number.isFinite(multiplier) || multiplier <= 0)) {
      relicIssue(`${hookPath}.hijackWeightMultiplier`, 'OUT_OF_RANGE', '劫持权重倍率须大于 0');
    }
  }

  const goldenOwners = new Map<string, string>();
  for (const { value, path } of combos.values()) {
    checkText(value.name, `${path}.name`, comboIssue);
    checkText(value.summary, `${path}.summary`, comboIssue);
    const required = new Set<string>();
    visitRefs(value.requireRelics, `${path}.requireRelics`, comboIssue, relics, '词条', id => { required.add(id); });
    const anyRelics = value.requireAnyRelic;
    if (anyRelics !== undefined) {
      visitRefs(anyRelics, `${path}.requireAnyRelic`, comboIssue, relics, '词条');
      if (Array.isArray(anyRelics) && anyRelics.length === 0) {
        comboIssue(`${path}.requireAnyRelic`, 'EMPTY_REQUIREMENT', '任选词条列表不能为空');
      }
    }
    if (value.minMegaphoneUses !== undefined) checkInteger(value.minMegaphoneUses, `${path}.minMegaphoneUses`, comboIssue, 0, totalTurns);
    if (required.size === 0 && !anyRelics?.length && !(value.minMegaphoneUses && value.minMegaphoneUses > 0)) {
      comboIssue(path, 'EMPTY_REQUIREMENT', '羁绊至少需要词条或大喇叭使用次数');
    }
    const needsExtraRelic = Array.isArray(anyRelics) && anyRelics.length > 0 && !anyRelics.some(id => required.has(id));
    if (required.size + Number(needsExtraRelic) > draftTurns.size + 1) {
      comboIssue(`${path}.requireRelics`, 'UNREACHABLE_COMBO', '需要的词条数超过单局能取得的数量');
    }
    visitRefs(value.injectCardIds, `${path}.injectCardIds`, comboIssue, cards, '金色牌', (id, refPath) => {
      const card = cards.get(id)?.value;
      const owner = goldenOwners.get(id);
      if (card?.isGolden !== true || card.isBoss === true) {
        comboIssue(refPath, 'INVALID_GOLDEN_CARD', `牌 ${id} 须标为金色牌且不能是 Boss`);
      } else if (owner !== undefined) {
        comboIssue(refPath, 'DUPLICATE_GOLDEN_CARD', `金色牌 ${id} 已由羁绊 ${owner} 注入`);
      } else goldenOwners.set(id, value.id);
    });
    if (Array.isArray(value.injectCardIds) && value.injectCardIds.length === 0) {
      comboIssue(`${path}.injectCardIds`, 'EMPTY_GOLDEN_CARDS', '羁绊必须注入金色牌');
    }
    const title = titles.get(value.titleId)?.value;
    if (!title) comboIssue(`${path}.titleId`, 'MISSING_REFERENCE', `称号 ${value.titleId} 不存在`);
    else if (title.category !== 'combo' || title.comboId !== value.id) {
      comboIssue(`${path}.titleId`, 'INVALID_COMBO_TITLE', '羁绊称号须反向关联本羁绊');
    }
    const effects = value.effects;
    const effectsPath = `${path}.effects`;
    if (effects === undefined || !expectRecord(effects, effectsPath, comboIssue)) continue;
    if (effects.megaphoneChargeIntervalOverride !== undefined) {
      checkInteger(effects.megaphoneChargeIntervalOverride, `${effectsPath}.megaphoneChargeIntervalOverride`, comboIssue, 1);
    }
    if (effects.bonusRelicCharges !== undefined && expectRecord(effects.bonusRelicCharges, `${effectsPath}.bonusRelicCharges`, comboIssue)) {
      for (const [id, bonus] of Object.entries(effects.bonusRelicCharges)) {
        const bonusPath = `${effectsPath}.bonusRelicCharges[${JSON.stringify(id)}]`;
        if (checkRef(id, bonusPath, comboIssue, relics, '词条') && !chargedRelics.has(id)) {
          comboIssue(bonusPath, 'INVALID_CHARGED_RELIC', `词条 ${id} 没有有效的余量配置`);
        }
        checkInteger(bonus, bonusPath, comboIssue, 1);
      }
    }
    for (const [field, polarity] of [['guardTags', 'Negative'], ['boostTags', 'Positive']] as const) {
      const hooks = effects[field];
      const hookPath = `${effectsPath}.${field}`;
      if (hooks !== undefined && expectArray(hooks, hookPath, comboIssue)) {
        hooks.forEach((hook, index) => checkTagScale(hook, `${hookPath}[${index}]`, comboIssue, cardTags, polarity));
      }
    }
  }

  for (const { value, path } of titles.values()) {
    checkText(value.name, `${path}.name`, titleIssue);
    checkText(value.description, `${path}.description`, titleIssue);
    checkText(value.hint, `${path}.hint`, titleIssue);
    if (!TITLE_CATEGORIES.includes(value.category)) titleIssue(`${path}.category`, 'INVALID_TITLE_CATEGORY', '称号分类无效');
    if (value.category === 'combo') {
      if (checkRef(value.comboId, `${path}.comboId`, titleIssue, combos, '羁绊') && combos.get(value.comboId)?.value.titleId !== value.id) {
        titleIssue(`${path}.comboId`, 'INVALID_COMBO_TITLE', '羁绊须反向关联本称号');
      }
    } else if (value.comboId !== undefined) titleIssue(`${path}.comboId`, 'INVALID_COMBO_TITLE', '只有羁绊称号可以关联羁绊');
    if (value.requireVictory !== undefined && typeof value.requireVictory !== 'boolean') {
      titleIssue(`${path}.requireVictory`, 'INVALID_SHAPE', '通关要求应为布尔值');
    }
    if (value.category === 'victory' && value.requireVictory !== true) {
      titleIssue(`${path}.requireVictory`, 'INVALID_TITLE_REQUIREMENT', '通关称号必须要求通关');
    }
    if (value.minTurns !== undefined) checkInteger(value.minTurns, `${path}.minTurns`, titleIssue, 1, totalTurns);
    if (value.minMegaphoneUses !== undefined) checkInteger(value.minMegaphoneUses, `${path}.minMegaphoneUses`, titleIssue, 1, totalTurns);
    if (value.condition !== undefined) checkCondition(value.condition, `${path}.condition`, titleIssue);
    else if (value.category !== 'combo' && value.requireVictory !== true && value.minTurns === undefined && value.minMegaphoneUses === undefined) {
      titleIssue(path, 'EMPTY_REQUIREMENT', '称号须有至少一项解锁条件');
    }
  }

  const cardDeathRefs = new Set<string>();
  const checkChoice = (choice: SwipeChoice, path: string, report: Report, countCardDeath: boolean): void => {
    if (!expectRecord(choice, path, report)) return;
    checkText(choice.label, `${path}.label`, report, 4, 10);
    checkText(choice.resultText, `${path}.resultText`, report, 1, 25);
    checkDelta(choice.delta, `${path}.delta`, report);
    if (choice.deathId !== undefined && checkRef(choice.deathId, `${path}.deathId`, report, deaths, '死因')) {
      if (deaths.get(choice.deathId)?.value.triggerEdge !== 'card') {
        report(`${path}.deathId`, 'INVALID_DEATH_TRIGGER', '选项只能显式触发 card 死因');
      } else if (countCardDeath) cardDeathRefs.add(choice.deathId);
    }
    if (choice.injectCardIds !== undefined) {
      visitRefs(choice.injectCardIds, `${path}.injectCardIds`, report, cards, '插入牌', (id, refPath) => {
        const target = cards.get(id)?.value;
        if (target?.isGolden === true) report(refPath, 'INVALID_GOLDEN_CARD', `金色牌 ${id} 只能由所属羁绊注入`);
        else if (target?.isBoss === true) report(refPath, 'INVALID_BOSS_CARD', `时代牌 ${id} 只能由时间表发出`);
      });
    }
  };
  const checkMegaphoneChoice = (override: MegaphoneOverride, path: string, report: Report, countCardDeath = false): void => {
    if (!expectRecord(override, path, report)) return;
    checkText(override.line, `${path}.line`, report);
    checkChoice(override.choice, `${path}.choice`, report, countCardDeath);
  };

  for (const { value, path } of cards.values()) {
    checkText(value.speakerName, `${path}.speakerName`, cardIssue);
    if (typeof value.portraitKey !== 'string' || !Object.prototype.hasOwnProperty.call(PORTRAITS, value.portraitKey)) {
      cardIssue(`${path}.portraitKey`, 'INVALID_PORTRAIT_KEY', '立绘键不在可用名单中');
    }
    if (value.yearLabel !== undefined) checkText(value.yearLabel, `${path}.yearLabel`, cardIssue);
    checkText(value.prompt, `${path}.prompt`, cardIssue, 1, 35);
    const validAct = value.act === undefined || ACTS.includes(value.act);
    const validRegion = value.region === undefined || regions.has(value.region);
    const validWeight = Number.isFinite(value.weight) && value.weight > 0;
    if (!validAct) cardIssue(`${path}.act`, 'INVALID_ACT', '牌幕数无效');
    if (!validRegion) cardIssue(`${path}.region`, 'INVALID_REGION', '牌地区无效');
    if (!validWeight) cardIssue(`${path}.weight`, 'OUT_OF_RANGE', '牌权重须大于 0');
    if (value.condition !== undefined) checkCondition(value.condition, `${path}.condition`, cardIssue);
    const validMax = value.maxPerRun === undefined || checkInteger(value.maxPerRun, `${path}.maxPerRun`, cardIssue, 1);
    if (value.cooldownCards !== undefined) checkInteger(value.cooldownCards, `${path}.cooldownCards`, cardIssue, 0);
    for (const field of ['isBoss', 'isGolden'] as const) {
      if (value[field] !== undefined && typeof value[field] !== 'boolean') {
        cardIssue(`${path}.${field}`, 'INVALID_SHAPE', '牌标记应为布尔值');
      }
    }
    const scheduled = scheduledBosses.has(value.id);
    const injected = goldenOwners.has(value.id);
    if (value.isBoss === true && !scheduled) cardIssue(`${path}.isBoss`, 'UNSCHEDULED_BOSS', '时代牌未排入时间表');
    if (value.isGolden === true && !injected) cardIssue(`${path}.isGolden`, 'ORPHAN_GOLDEN_CARD', '金色牌未被羁绊注入');
    const reachable = validWeight && validMax && validAct && validRegion
      && (value.isBoss !== true || scheduled) && (value.isGolden !== true || injected);
    checkChoice(value.left, `${path}.left`, cardIssue, reachable);
    checkChoice(value.right, `${path}.right`, cardIssue, reachable);
    if (value.hijacks !== undefined) {
      visitRecords(value.hijacks, `${path}.hijacks`, cardIssue, (hijack, hijackPath) => {
        const hasRelic = checkRef(hijack.relicId, `${hijackPath}.relicId`, cardIssue, relics, '词条');
        const hasCombo = hijack.requiresComboId === undefined
          || checkRef(hijack.requiresComboId, `${hijackPath}.requiresComboId`, cardIssue, combos, '羁绊');
        const validSide = hijack.side === 'left' || hijack.side === 'right';
        if (!validSide) cardIssue(`${hijackPath}.side`, 'INVALID_HIJACK_SIDE', '劫持方向须为 left 或 right');
        let validCharge = true;
        if (hijack.consumeCharge !== undefined && typeof hijack.consumeCharge !== 'boolean') {
          cardIssue(`${hijackPath}.consumeCharge`, 'INVALID_SHAPE', '消耗余量的标记应为布尔值');
          validCharge = false;
        } else if (hijack.consumeCharge === true && hasRelic && !chargedRelics.has(hijack.relicId)) {
          cardIssue(`${hijackPath}.consumeCharge`, 'INVALID_CHARGE_CONSUMPTION', `词条 ${hijack.relicId} 没有有效的余量配置`);
          validCharge = false;
        }
        checkText(hijack.hintBanner, `${hijackPath}.hintBanner`, cardIssue);
        checkChoice(hijack.overrideChoice, `${hijackPath}.overrideChoice`, cardIssue, reachable && hasRelic && hasCombo && validSide && validCharge);
      });
    }
    if (value.megaphoneOverride !== undefined) {
      checkMegaphoneChoice(value.megaphoneOverride, `${path}.megaphoneOverride`, cardIssue, reachable);
    }
  }

  const endpointDeaths = new Set<string>();
  for (const { value, path } of deaths.values()) {
    checkText(value.name, `${path}.name`, deathIssue);
    checkText(value.epitaph, `${path}.epitaph`, deathIssue);
    if (value.triggerEdge === 'min' || value.triggerEdge === 'max') {
      if (value.triggerStat !== undefined && STATS.includes(value.triggerStat)) {
        const key = `${value.triggerStat}:${value.triggerEdge}`;
        if (endpointDeaths.has(key)) deathIssue(`${path}.triggerEdge`, 'DUPLICATE_DEATH_FALLBACK', `端点 ${key} 已有死因`);
        endpointDeaths.add(key);
      } else deathIssue(`${path}.triggerStat`, 'INVALID_DEATH_TRIGGER', '端点死因须指定有效属性');
    } else if (value.triggerEdge === 'card') {
      if (!cardDeathRefs.has(value.id)) deathIssue(`${path}.id`, 'ORPHAN_DEATH', `死因 ${value.id} 未被可用牌的选项引用`);
    } else if (value.triggerEdge !== 'victory' || value.id !== VICTORY_ID) {
      deathIssue(`${path}.triggerEdge`, 'INVALID_DEATH_TRIGGER', '死因须为四维端点、牌面死因或唯一通关记录');
    }
  }
  for (const stat of STATS) {
    for (const edge of EDGES) {
      if (!endpointDeaths.has(`${stat}:${edge}`)) deathIssue('$', 'MISSING_DEATH_FALLBACK', `缺少 ${stat} 的 ${edge} 端点死因`);
    }
  }
  const victory = deaths.get(VICTORY_ID);
  if (!victory) deathIssue('$', 'MISSING_REFERENCE', `通关结局 ${VICTORY_ID} 不存在`);
  else if (victory.value.triggerEdge !== 'victory') {
    deathIssue(`${victory.path}.triggerEdge`, 'INVALID_DEATH_TRIGGER', `通关结局 ${VICTORY_ID} 须标为 victory`);
  }

  const { megaphone } = bundle;
  if (expectRecord(megaphone, '$', megaphoneIssue)) {
    checkText(megaphone.name, '$.name', megaphoneIssue);
    checkMegaphoneChoice(megaphone.defaultFallback, '$.defaultFallback', megaphoneIssue);
    if (expectRecord(megaphone.fallbackTemplates, '$.fallbackTemplates', megaphoneIssue)) {
      for (const [tag, override] of Object.entries(megaphone.fallbackTemplates)) {
        checkMegaphoneChoice(override, `$.fallbackTemplates[${JSON.stringify(tag)}]`, megaphoneIssue);
      }
    }
  }
  return { ok: issues.length === 0, issues };
}
