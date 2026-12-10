import assert from 'node:assert/strict';
import test from 'node:test';
import { getReignsMingContent } from '../src/reigns/loader.ts';
import { validateReignsContent } from '../src/reigns/validator.ts';
import { MEGAPHONE_MODES } from '../src/reigns/types.ts';

const { bundle } = getReignsMingContent();

function assertIssues(content, expected) {
  const result = validateReignsContent(content);
  assert.equal(result.ok, false);
  for (const [file, path, code] of expected) {
    assert.ok(result.issues.some(issue => issue.file === file && issue.path === path && issue.code === code),
      `Expected ${file}:${path} ${code}, got ${JSON.stringify(result.issues)}`);
  }
}

test('生产 schema v2 的牌、档期、短剧、结局和构筑目录全部通过校验', () => {
  assert.deepEqual(validateReignsContent(bundle), { ok: true, issues: [] });
  assert.equal(bundle.manifest.schema_version, 2);
  assert.equal(bundle.cards.length, 112);
  assert.deepEqual(bundle.manifest.boss_schedule.map(({ turn, year }) => [turn, year]),
    [[4, 1629], [9, 1633], [13, 1636], [18, 1641], [22, 1642], [25, 1643], [28, 1644], [30, 1645]]);
  assert.equal(bundle.cards.filter(card => card.isGolden).length, 14);
  assert.equal(bundle.cards.filter(card => card.arc?.beat === 1).length, 6);
  assert.equal(bundle.cards.filter(card => card.injectionOnly).length, 15);
  assert.equal(bundle.deaths.length, 39);
  assert.equal(bundle.deaths.filter(death => death.triggerEdge === 'card').length, 30);
  assert.equal(bundle.relics.length, 18);
  assert.equal(bundle.relics.filter(relic => relic.unlockCost === 0).length, 10);
  assert.equal(bundle.combos.length, 9);
  assert.equal(bundle.manifest.talents.length, 6);
  assert.equal(bundle.identities.length, 5);
  for (const mode of MEGAPHONE_MODES) assert.equal(Object.keys(bundle.megaphone.modes[mode].fallbackTemplates).length, 13);
});

test('拒绝旧 schema、改变 Boss 档期和删除目录条目', () => {
  const changed = structuredClone(bundle);
  changed.manifest.schema_version = 1;
  changed.manifest.boss_schedule[0].turn++;
  changed.manifest.boss_schedule.pop();
  changed.manifest.talents.pop();
  changed.cards.pop();
  changed.deaths.pop();
  changed.relics.pop();
  changed.combos.pop();
  changed.identities.pop();
  assertIssues(changed, [
    ['manifest.json', '$', 'INVALID_SCHEMA_VERSION'], ['manifest.json', '$.boss_schedule[0]', 'INVALID_BOSS_SCHEDULE'],
    ...['manifest', 'cards', 'deaths', 'relics', 'combos', 'identities'].map(name => [`${name}.json`, '$', 'INVALID_COUNT']),
  ]);
});

test('rejects duplicate IDs', () => {
  const changed = structuredClone(bundle);
  changed.cards.push(structuredClone(changed.cards[0]));
  assertIssues(changed, [['cards.json', `$[${changed.cards.length - 1}].id`, 'DUPLICATE_ID']]);
});

test('卡式退场只接受指定 ID，旧直接 deathId 不再生效', () => {
  const changed = structuredClone(bundle);
  const index = changed.cards.findIndex(card => card.left.risk);
  changed.cards[index].left.risk.deathId = 'D_DOES_NOT_EXIST';
  changed.cards[0].left.deathId = 'D_DROWNING';
  assertIssues(changed, [
    ['cards.json', `$[${index}].left.risk.deathId`, 'INVALID_DEATH_TRIGGER'],
    ['cards.json', '$[0].left.deathId', 'OBSOLETE_FIELD'],
  ]);
});

test('requires both endpoint deaths for each of the four stats', () => {
  for (const stat of ['physique', 'silver', 'network', 'authority']) {
    for (const edge of ['min', 'max']) {
      const changed = structuredClone(bundle);
      changed.deaths = changed.deaths.filter(death => death.triggerStat !== stat || death.triggerEdge !== edge);
      assertIssues(changed, [['deaths.json', '$', 'MISSING_REFERENCE']]);
    }
  }
});

test('rejects a schedule reference to a missing Boss card', () => {
  const changed = structuredClone(bundle);
  changed.manifest.boss_schedule[0].card_id = 'B_DOES_NOT_EXIST';
  assertIssues(changed, [['manifest.json', '$.boss_schedule[0]', 'INVALID_BOSS_SCHEDULE']]);
  const missing = structuredClone(bundle);
  missing.cards = missing.cards.filter(card => card.id !== missing.manifest.boss_schedule[0].card_id);
  assertIssues(missing, [['cards.json', '$', 'MISSING_REFERENCE']]);
});

test('检查劫持、逐牌模式和模板中悬空的引用；模板不得改旗或入队', () => {
  const changed = structuredClone(bundle);
  const index = changed.cards.findIndex(card => card.hijacks?.length);
  const [hijack] = changed.cards[index].hijacks;
  hijack.relicId = 'CARD_DOES_NOT_EXIST';
  hijack.overrideChoice.injectCardIds = ['N_DOES_NOT_EXIST'];
  changed.cards[0].megaphoneOverrides.clearance.choice.addFlags = ['F_UNKNOWN'];
  changed.megaphone.modes.clearance.fallbackTemplates.bandit.choice.injectCardIds = ['N_DOES_NOT_EXIST'];
  assertIssues(changed, [
    ['cards.json', `$[${index}].hijacks[0].relicId`, 'MISSING_REFERENCE'],
    ['cards.json', `$[${index}].hijacks[0].overrideChoice.injectCardIds[0]`, 'MISSING_REFERENCE'],
    ['cards.json', '$[0].megaphoneOverrides.clearance.choice.addFlags[0]', 'MISSING_REFERENCE'],
    ['megaphone.json', '$.modes.clearance.fallbackTemplates.bandit.choice.injectCardIds[0]', 'MISSING_REFERENCE'],
    ['megaphone.json', '$.modes.clearance.fallbackTemplates.bandit', 'INVALID_TEMPLATE_STATE'],
  ]);
});

test('rejects invalid opening stats, card weight and run length', () => {
  const changed = structuredClone(bundle);
  changed.identities[0].initialStats.physique = 0;
  changed.identities[0].initialStats.silver = 100;
  changed.cards[0].weight = 0;
  changed.manifest.total_cards_target = 9;
  assertIssues(changed, [
    ['identities.json', '$[0].initialStats.physique', 'INVALID_IDENTITY_STAT'],
    ['identities.json', '$[0].initialStats.silver', 'INVALID_IDENTITY_STAT'],
    ['cards.json', '$[0].weight', 'OUT_OF_RANGE'],
    ['manifest.json', '$.total_cards_target', 'OUT_OF_RANGE'],
  ]);
});

test('去首尾空白，按 Unicode 码点限制印章 16、墓志铭 48、结果 52', () => {
  const changed = structuredClone(bundle);
  for (const [record, field, cap] of [[changed.deaths[0], 'name', 16], [changed.deaths[0], 'epitaph', 48], [changed.cards[0].left, 'resultText', 52]]) {
    record[field] = `　${'𠮷'.repeat(cap)} `;
  }
  assert.deepEqual(validateReignsContent(changed), { ok: true, issues: [] });
  for (const [record, field] of [[changed.deaths[0], 'name'], [changed.deaths[0], 'epitaph'], [changed.cards[0].left, 'resultText']]) {
    record[field] += '𠮷';
  }
  changed.cards[0].right.resultText = '　 ';
  changed.cards[0].prompt = '字'.repeat(73);
  changed.cards[0].left.label = '字'.repeat(21);
  changed.cards[0].megaphoneOverrides.clearance.line = '自立为帝';
  assertIssues(changed, [
    ['deaths.json', '$[0].name', 'TEXT_LENGTH'], ['deaths.json', '$[0].epitaph', 'TEXT_LENGTH'],
    ['cards.json', '$[0].left.resultText', 'TEXT_LENGTH'], ['cards.json', '$[0].right.resultText', 'EMPTY_TEXT'],
    ['cards.json', '$[0].prompt', 'TEXT_LENGTH'], ['cards.json', '$[0].left.label', 'TEXT_LENGTH'],
    ['cards.json', '$[0].megaphoneOverrides.clearance.line', 'PROHIBITED_TEXT'],
  ]);
});

test('requires valid combo and title lists', () => {
  const changed = structuredClone(bundle);
  changed.combos = null;
  delete changed.titles;
  assertIssues(changed, [
    ['combos.json', '$', 'INVALID_SHAPE'],
    ['titles.json', '$', 'INVALID_SHAPE'],
  ]);
});

test('checks combo references to required relics, optional relics, injected cards and titles', () => {
  const changed = structuredClone(bundle);
  const pair = changed.combos.findIndex(combo => combo.requireRelics.length > 0);
  const either = changed.combos.findIndex(combo => combo.requireAnyRelic?.length > 0);
  changed.combos[pair].requireRelics[0] = 'R_MISSING';
  changed.combos[either].requireAnyRelic[0] = 'R_MISSING';
  changed.combos[pair].injectCardIds[0] = 'G_MISSING';
  changed.combos[pair].titleId = 'T_MISSING';
  assertIssues(changed, [
    ['combos.json', `$[${pair}].requireRelics[0]`, 'MISSING_REFERENCE'],
    ['combos.json', `$[${either}].requireAnyRelic[0]`, 'MISSING_REFERENCE'],
    ['combos.json', `$[${pair}].injectCardIds[0]`, 'MISSING_REFERENCE'],
    ['combos.json', `$[${pair}].titleId`, 'INVALID_COMBO_TITLE'],
  ]);
});

test('拒绝超过四槽才能凑齐的羁绊', () => {
  const changed = structuredClone(bundle);
  changed.combos[0].requireRelics = changed.relics.slice(0, 5).map(relic => relic.id);
  assertIssues(changed, [['combos.json', '$[0]', 'UNREACHABLE_COMBO']]);
});

test('rejects a regular card in a combo and flags the displaced golden card', () => {
  const changed = structuredClone(bundle);
  const golden = changed.cards.findIndex(card => card.id === changed.combos[0].injectCardIds[0]);
  const regular = changed.cards.find(card => !card.isBoss && !card.isGolden);
  changed.combos[0].injectCardIds[0] = regular.id;
  assertIssues(changed, [
    ['combos.json', '$[0].injectCardIds[0]', 'INVALID_GOLDEN_CARD'],
    ['cards.json', `$[${golden}]`, 'INVALID_CARD_POOL'],
  ]);
});

test('keeps golden injection exclusive to the owning combo', () => {
  const changed = structuredClone(bundle);
  const goldenId = changed.combos[0].injectCardIds[0];
  const index = changed.combos[1].injectCardIds.length;
  changed.combos[1].injectCardIds.push(goldenId);
  changed.cards[0].left.injectCardIds = [goldenId];
  changed.manifest.boss_schedule.push({ turn: 7, year: 1631, act: 1, card_id: goldenId });
  assertIssues(changed, [
    ['combos.json', `$[1].injectCardIds[${index}]`, 'INVALID_GOLDEN_CARD'],
    ['cards.json', '$[0].left', 'INVALID_ARC_SUCCESSOR'],
    ['manifest.json', `$.boss_schedule[${changed.manifest.boss_schedule.length - 1}]`, 'INVALID_BOSS_SCHEDULE'],
  ]);
});

test('requires a boolean isGolden marker', () => {
  const changed = structuredClone(bundle);
  const index = changed.cards.findIndex(card => card.isGolden);
  changed.cards[index].isGolden = 'true';
  assertIssues(changed, [['cards.json', `$[${index}].isGolden`, 'INVALID_SHAPE']]);
});

test('requires reciprocal links between combos and their titles', () => {
  const changed = structuredClone(bundle);
  const index = changed.titles.findIndex(title => title.id === changed.combos[0].titleId);
  changed.titles[index].comboId = changed.combos[1].id;
  assertIssues(changed, [
    ['combos.json', '$[0].titleId', 'INVALID_COMBO_TITLE'],
    ['titles.json', `$[${index}]`, 'INVALID_COMBO_TITLE'],
  ]);
});

test('validates title categories, achievable turn thresholds and nested conditions', () => {
  const changed = structuredClone(bundle);
  const index = changed.titles.findIndex(title => title.category === 'victory');
  const title = changed.titles[index];
  title.requireVictory = false;
  title.minTurns = changed.manifest.total_cards_target + 1;
  title.condition = { op: 'all', conditions: [
    { op: 'is', field: 'identity', value: 'ID_MISSING' },
    { op: 'has', collection: 'relics', id: 'R_MISSING' },
    { op: 'has', collection: 'combos', id: 'C_MISSING' },
    { op: 'compare', field: 'authority', comparator: 'around', value: 50 },
  ] };
  const milestone = changed.titles.findIndex(entry => entry.category === 'milestone');
  changed.titles[milestone].category = 'legendary';
  assertIssues(changed, [
    ['titles.json', `$[${index}].requireVictory`, 'INVALID_TITLE_REQUIREMENT'],
    ['titles.json', `$[${index}].minTurns`, 'OUT_OF_RANGE'],
    ['titles.json', `$[${index}].condition.conditions[0].value`, 'MISSING_REFERENCE'],
    ['titles.json', `$[${index}].condition.conditions[1].id`, 'MISSING_REFERENCE'],
    ['titles.json', `$[${index}].condition.conditions[2].id`, 'MISSING_REFERENCE'],
    ['titles.json', `$[${index}].condition.conditions[3]`, 'INVALID_CONDITION'],
    ['titles.json', `$[${milestone}].category`, 'INVALID_TITLE_CATEGORY'],
  ]);
});

test('拒绝非法词条倍率、余量和默认奇物定价', () => {
  const changed = structuredClone(bundle);
  const guarded = changed.relics.findIndex(relic => relic.passiveHooks?.guardTag);
  const charged = changed.relics.findIndex(relic => relic.passiveHooks?.charges);
  changed.relics[guarded].passiveHooks.guardTag.tag = 'unknown_tag';
  changed.relics[guarded].passiveHooks.guardTag.scaleNegativeDelta = 1.5;
  changed.relics[charged].passiveHooks.charges.initial = changed.relics[charged].passiveHooks.charges.max + 1;
  changed.relics[charged].unlockCost = 1;
  assertIssues(changed, [
    ['relics.json', `$[${guarded}].passiveHooks.guardTag.tag`, 'MISSING_REFERENCE'],
    ['relics.json', `$[${guarded}].passiveHooks.guardTag.scaleNegativeDelta`, 'OUT_OF_RANGE'],
    ['relics.json', `$[${charged}].passiveHooks.charges.initial`, 'OUT_OF_RANGE'],
    ['relics.json', `$[${charged}].unlockCost`, 'INVALID_RELIC_PRICE'],
  ]);
});

test('checks combo effects against the supported scales, intervals and charged relics', () => {
  const changed = structuredClone(bundle);
  const index = changed.combos.findIndex(combo => combo.effects?.guardTags);
  const effects = changed.combos[index].effects;
  const uncharged = changed.relics.find(relic => !relic.passiveHooks?.charges).id;
  effects.guardTags[0].scaleNegativeDelta = 1.1;
  effects.megaphoneChargeIntervalOverride = 0;
  effects.bonusRelicCharges = { [uncharged]: 1 };
  assertIssues(changed, [
    ['combos.json', `$[${index}].effects.guardTags[0].scaleNegativeDelta`, 'OUT_OF_RANGE'],
    ['combos.json', `$[${index}].effects.megaphoneChargeIntervalOverride`, 'OUT_OF_RANGE'],
    ['combos.json', `$[${index}].effects.bonusRelicCharges.${uncharged}`, 'INVALID_CHARGED_RELIC'],
  ]);
});

test('劫持只许左右分支、已知羁绊且不得沿用旧耗量字段', () => {
  const changed = structuredClone(bundle);
  const index = changed.cards.findIndex(card => card.hijacks?.length);
  Object.assign(changed.cards[index].hijacks[0], { consumeCharge: true, side: 'pitch', requiresComboId: 'COMBO_MISSING' });
  assertIssues(changed, [
    ['cards.json', `$[${index}].hijacks[0].consumeCharge`, 'OBSOLETE_FIELD'],
    ['cards.json', `$[${index}].hijacks[0].requiresComboId`, 'MISSING_REFERENCE'],
    ['cards.json', `$[${index}].hijacks[0].side`, 'INVALID_HIJACK_SIDE'],
  ]);
});

test('概率、前置和失败净值的边界；只允许指定的一侧，不能复制到另一侧或喊话', () => {
  const changed = structuredClone(bundle);
  const index = changed.cards.findIndex(card => card.id === 'N_CRUMBLING_WALL');
  const card = changed.cards[index];
  card.left.risk = structuredClone(card.right.risk);
  card.left.risk.deathId = 'D_VICTORY_1645';
  card.right.risk.chancePct = 100;
  card.right.risk.when = { op: 'compare', field: 'authority', comparator: 'gt', value: 100 };
  card.right.risk.failureDelta.authority = 23;
  card.right.risk.failureText = card.right.resultText;
  changed.megaphone.modes.pitch.defaultFallback.choice.risk = structuredClone(card.right.risk);
  assertIssues(changed, [
    ['cards.json', `$[${index}].left.risk.deathId`, 'INVALID_DEATH_TRIGGER'],
    ['cards.json', `$[${index}].right.risk.chancePct`, 'OUT_OF_RANGE'],
    ['cards.json', `$[${index}].right.risk.when`, 'UNREACHABLE_CONDITION'],
    ['cards.json', `$[${index}].right.risk.failureDelta.authority`, 'INVALID_DELTA'],
    ['cards.json', `$[${index}].right.risk.failureText`, 'REUSED_RESULT'],
    ['megaphone.json', '$.modes.pitch.defaultFallback.choice.risk.deathId', 'INVALID_DEATH_TRIGGER'],
  ]);
  delete card.right.risk;
  assertIssues(changed, [['cards.json', `$[${index}].right.risk`, 'MISSING_RISK']]);
});

test('六链不许跳拍、回环、丢前置旗或改写确定退场的承诺', () => {
  for (const root of bundle.cards.filter(card => card.arc?.beat === 1)) {
    const changed = structuredClone(bundle);
    const index = changed.cards.findIndex(card => card.arc?.id === root.arc.id && card.arc.beat === 2);
    const tail = changed.cards[index];
    tail.megaphoneOverrides.dance.choice.injectCardIds = [root.id];
    delete tail.condition;
    assertIssues(changed, [
      ['cards.json', `$[${index}].arc`, 'INVALID_ARC'],
      ['cards.json', `$[${index}].megaphoneOverrides.dance.choice`, 'INVALID_ARC_SUCCESSOR'],
    ]);
  }
  const changed = structuredClone(bundle);
  const index = changed.cards.findIndex(card => card.id === 'A_GLUE_4');
  const risk = changed.cards[index].left.risk;
  risk.kind = 'overreach';
  risk.chancePct = 99;
  risk.when.id = 'F_A_CORN_VOUCHER';
  assertIssues(changed, [
    ['cards.json', `$[${index}].left.risk.kind`, 'INVALID_RISK_TYPE'],
    ['cards.json', `$[${index}].left.risk.chancePct`, 'OUT_OF_RANGE'],
    ['cards.json', `$[${index}].left.risk.when`, 'INVALID_ARC_COMMITMENT'],
  ]);
});

test('逐牌三模式缺失、同模板三模式重复、13 标签缺口均拒绝', () => {
  const changed = structuredClone(bundle);
  delete changed.cards[0].megaphoneOverrides.pitch;
  changed.cards[0].megaphoneOverrides.dance = structuredClone(changed.cards[0].megaphoneOverrides.clearance);
  delete changed.megaphone.modes.dance.fallbackTemplates.flood;
  const talent = changed.manifest.talents.findIndex(entry => entry.id === 'TAL_A_HEADSTART');
  changed.manifest.talents[talent].requires = [];
  changed.manifest.talents[talent].cost = 1;
  assertIssues(changed, [
    ['cards.json', '$[0].megaphoneOverrides', 'MISSING_MEGAPHONE_MODE'],
    ['cards.json', '$[0].megaphoneOverrides', 'REUSED_MEGAPHONE_MODE'],
    ['megaphone.json', '$.modes.dance.fallbackTemplates.flood', 'MISSING_MEGAPHONE_TEMPLATE'],
    ['manifest.json', `$[${talent}]`, 'INVALID_TALENT_PRICE_OR_PREREQUISITE'],
  ]);
});

test('rejects unknown and inherited-looking portrait keys', () => {
  const changed = structuredClone(bundle);
  changed.cards[0].portraitKey = 'protagonist';
  changed.cards[1].portraitKey = 'constructor';
  changed.cards[2].portraitKey = '__proto__';
  assertIssues(changed, [
    ['cards.json', '$[0].portraitKey', 'MISSING_REFERENCE'],
    ['cards.json', '$[1].portraitKey', 'MISSING_REFERENCE'],
    ['cards.json', '$[2].portraitKey', 'MISSING_REFERENCE'],
  ]);
});
