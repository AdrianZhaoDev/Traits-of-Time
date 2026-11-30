import type {
  MegaphoneOverride, ReignsContentBundle, ReignsValidationIssue, ReignsValidationResult, SwipeChoice, SwipeStat,
} from './types';

const STATS: readonly SwipeStat[] = ['physique', 'silver', 'network', 'authority'];
const EDGES = ['min', 'max'] as const;
const VICTORY_ID = 'D_VICTORY_1645';
const RED_LINE = /推翻(?:大明|朝廷)|自立为帝|起义|造反|称帝|皇位|篡位|夺权|逼宫|建国|登基|鬼神下凡|天神显灵|开坛作法|呼风唤雨|血祭|碎尸|鲜血四溅|开膛破肚/u;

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

export function validateReignsContent(bundle: ReignsContentBundle): ReignsValidationResult {
  const issues: ReignsValidationIssue[] = [];
  const inFile = (file: string): Report => (path, code, message) => { issues.push({ file, path, code, message }); };
  const seen = new Map<string, string>();
  const identityIssue = inFile('identities.json');
  const relicIssue = inFile('relics.json');
  const deathIssue = inFile('deaths.json');
  const cardIssue = inFile('cards.json');
  const identities = indexIds(bundle.identities, 'identities.json', identityIssue, seen);
  const relics = indexIds(bundle.relics, 'relics.json', relicIssue, seen);
  const deaths = indexIds(bundle.deaths, 'deaths.json', deathIssue, seen);
  const cards = indexIds(bundle.cards, 'cards.json', cardIssue, seen);

  const checkChoice = (choice: SwipeChoice, path: string, report: Report): void => {
    if (!expectRecord(choice, path, report)) return;
    checkText(choice.label, `${path}.label`, report, 4, 10);
    checkText(choice.resultText, `${path}.resultText`, report, 1, 25);
    if (expectRecord(choice.delta, `${path}.delta`, report)) {
      for (const [stat, amount] of Object.entries(choice.delta)) {
        if (!STATS.includes(stat as SwipeStat) || !Number.isFinite(amount)) {
          report(`${path}.delta.${stat}`, 'INVALID_DELTA', '增减量须使用四维属性之一，且为有限数值');
        }
      }
    }
    if (choice.deathId !== undefined && !deaths.has(choice.deathId)) {
      report(`${path}.deathId`, 'MISSING_REFERENCE', `死因 ${choice.deathId} 不存在`);
    }
    const ids = choice.injectCardIds;
    if (ids !== undefined && expectArray(ids, `${path}.injectCardIds`, report)) {
      ids.forEach((id, index) => {
        if (!cards.has(id)) report(`${path}.injectCardIds[${index}]`, 'MISSING_REFERENCE', `插入牌 ${id} 不存在`);
      });
    }
  };
  const checkMegaphoneChoice = (override: MegaphoneOverride, path: string, report: Report): void => {
    if (!expectRecord(override, path, report)) return;
    checkText(override.line, `${path}.line`, report);
    checkChoice(override.choice, `${path}.choice`, report);
  };

  for (const { value, path } of identities.values()) {
    checkText(value.name, `${path}.name`, identityIssue);
    checkText(value.title, `${path}.title`, identityIssue);
    checkText(value.intro, `${path}.intro`, identityIssue);
    if (expectRecord(value.initialStats, `${path}.initialStats`, identityIssue)) {
      for (const stat of STATS) {
        const amount = value.initialStats[stat];
        if (!Number.isFinite(amount) || amount < 1 || amount > 99) {
          identityIssue(`${path}.initialStats.${stat}`, 'OUT_OF_RANGE', '开局属性须在 1..99 之间');
        }
      }
    }
  }
  for (const { value, path } of relics.values()) {
    checkText(value.name, `${path}.name`, relicIssue);
    checkText(value.summary, `${path}.summary`, relicIssue);
    const periodicHook = value.passiveHooks?.everyNCards;
    if (periodicHook !== undefined) checkText(periodicHook?.toast, `${path}.passiveHooks.everyNCards.toast`, relicIssue);
  }

  const endpointDeaths = new Set<string>();
  for (const { value, path } of deaths.values()) {
    checkText(value.name, `${path}.name`, deathIssue);
    checkText(value.epitaph, `${path}.epitaph`, deathIssue);
    if (value.triggerEdge === 'min' || value.triggerEdge === 'max') {
      if (value.triggerStat !== undefined && STATS.includes(value.triggerStat)) {
        endpointDeaths.add(`${value.triggerStat}:${value.triggerEdge}`);
      } else {
        deathIssue(`${path}.triggerStat`, 'INVALID_DEATH_TRIGGER', '端点死因须指定有效属性');
      }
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

  for (const { value, path } of cards.values()) {
    checkText(value.speakerName, `${path}.speakerName`, cardIssue);
    checkText(value.portraitKey, `${path}.portraitKey`, cardIssue);
    if (value.yearLabel !== undefined) checkText(value.yearLabel, `${path}.yearLabel`, cardIssue);
    checkText(value.prompt, `${path}.prompt`, cardIssue, 1, 35);
    if (!Number.isFinite(value.weight) || value.weight <= 0) cardIssue(`${path}.weight`, 'OUT_OF_RANGE', '牌权重须大于 0');
    checkChoice(value.left, `${path}.left`, cardIssue);
    checkChoice(value.right, `${path}.right`, cardIssue);
    if (value.hijacks !== undefined) {
      visitRecords(value.hijacks, `${path}.hijacks`, cardIssue, (hijack, hijackPath) => {
        if (!relics.has(hijack.relicId)) cardIssue(`${hijackPath}.relicId`, 'MISSING_REFERENCE', `词条 ${hijack.relicId} 不存在`);
        checkText(hijack.hintBanner, `${hijackPath}.hintBanner`, cardIssue);
        checkChoice(hijack.overrideChoice, `${hijackPath}.overrideChoice`, cardIssue);
      });
    }
    if (value.megaphoneOverride !== undefined) checkMegaphoneChoice(value.megaphoneOverride, `${path}.megaphoneOverride`, cardIssue);
  }

  const manifestIssue = inFile('manifest.json');
  const { manifest } = bundle;
  if (expectRecord(manifest, '$', manifestIssue)) {
    if (manifest.schema_version !== 1) manifestIssue('$.schema_version', 'INVALID_SCHEMA_VERSION', '仅支持 schema_version 1');
    checkText(manifest.content_id, '$.content_id', manifestIssue);
    checkText(manifest.content_version, '$.content_version', manifestIssue);
    if (!Number.isSafeInteger(manifest.total_cards_target) || manifest.total_cards_target < 10) {
      manifestIssue('$.total_cards_target', 'OUT_OF_RANGE', '目标回合须为不小于 10 的整数');
    }
    const scheduledTurns = new Set<number>();
    visitRecords(manifest.boss_schedule, '$.boss_schedule', manifestIssue, (entry, path) => {
      if (!Number.isSafeInteger(entry.turn) || entry.turn < 1 || entry.turn > manifest.total_cards_target) {
        manifestIssue(`${path}.turn`, 'OUT_OF_RANGE', '时代节点须在单局回合范围内');
      } else if (scheduledTurns.has(entry.turn)) {
        manifestIssue(`${path}.turn`, 'DUPLICATE_BOSS_TURN', `回合 ${entry.turn} 已安排时代牌`);
      } else scheduledTurns.add(entry.turn);
      const boss = cards.get(entry.card_id)?.value;
      if (!boss) manifestIssue(`${path}.card_id`, 'MISSING_REFERENCE', `时代牌 ${entry.card_id} 不存在`);
      else if (boss.isBoss !== true) manifestIssue(`${path}.card_id`, 'INVALID_BOSS_CARD', `牌 ${entry.card_id} 未标为 isBoss`);
      else if (boss.act !== undefined && boss.act !== entry.act) {
        manifestIssue(`${path}.act`, 'INVALID_BOSS_ACT', `幕数与时代牌 ${entry.card_id} 不一致`);
      }
    });
  }

  const megaphoneIssue = inFile('megaphone.json');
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
