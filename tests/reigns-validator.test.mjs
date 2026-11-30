import assert from 'node:assert/strict';
import test from 'node:test';
import { getReignsMingContent } from '../src/reigns/loader.ts';
import { validateReignsContent } from '../src/reigns/validator.ts';

const { bundle } = getReignsMingContent();

function assertIssues(content, expected) {
  const result = validateReignsContent(content);
  assert.equal(result.ok, false);
  for (const [file, path, code] of expected) {
    assert.ok(result.issues.some(issue => issue.file === file && issue.path === path && issue.code === code),
      `Expected ${file}:${path} ${code}, got ${JSON.stringify(result.issues)}`);
  }
}

test('accepts the production reigns_ming content bundle with zero issues', () => {
  assert.deepEqual(validateReignsContent(bundle), { ok: true, issues: [] });
});

test('rejects duplicate IDs', () => {
  const changed = structuredClone(bundle);
  changed.cards.push(structuredClone(changed.cards[0]));
  assertIssues(changed, [['cards.json', `$[${changed.cards.length - 1}].id`, 'DUPLICATE_ID']]);
});

test('rejects a dangling deathId on a swipe choice', () => {
  const changed = structuredClone(bundle);
  changed.cards[0].left.deathId = 'D_DOES_NOT_EXIST';
  assertIssues(changed, [['cards.json', '$[0].left.deathId', 'MISSING_REFERENCE']]);
});

test('requires both endpoint deaths for each of the four stats', () => {
  for (const stat of ['physique', 'silver', 'network', 'authority']) {
    for (const edge of ['min', 'max']) {
      const changed = structuredClone(bundle);
      changed.deaths = changed.deaths.filter(death => death.triggerStat !== stat || death.triggerEdge !== edge);
      assertIssues(changed, [['deaths.json', '$', 'MISSING_DEATH_FALLBACK']]);
    }
  }
});

test('rejects a schedule reference to a missing Boss card', () => {
  const changed = structuredClone(bundle);
  changed.manifest.boss_schedule[0].card_id = 'B_DOES_NOT_EXIST';
  assertIssues(changed, [['manifest.json', '$.boss_schedule[0].card_id', 'MISSING_REFERENCE']]);
});

test('checks references in relic hijacks, card overrides and tag fallbacks', () => {
  const changed = structuredClone(bundle);
  const index = changed.cards.findIndex(card => card.hijacks?.length > 0);
  const [hijack] = changed.cards[index].hijacks;
  hijack.relicId = 'CARD_DOES_NOT_EXIST';
  hijack.overrideChoice.injectCardIds = ['N_DOES_NOT_EXIST'];
  changed.cards[0].megaphoneOverride.choice.deathId = 'D_DOES_NOT_EXIST';
  changed.megaphone.fallbackTemplates.bandit.choice.injectCardIds = ['N_DOES_NOT_EXIST'];
  assertIssues(changed, [
    ['cards.json', `$[${index}].hijacks[0].relicId`, 'MISSING_REFERENCE'],
    ['cards.json', `$[${index}].hijacks[0].overrideChoice.injectCardIds[0]`, 'MISSING_REFERENCE'],
    ['cards.json', '$[0].megaphoneOverride.choice.deathId', 'MISSING_REFERENCE'],
    ['megaphone.json', '$.fallbackTemplates["bandit"].choice.injectCardIds[0]', 'MISSING_REFERENCE'],
  ]);
});

test('rejects invalid opening stats, card weight and run length', () => {
  const changed = structuredClone(bundle);
  changed.identities[0].initialStats.physique = 0;
  changed.identities[0].initialStats.silver = 100;
  changed.cards[0].weight = 0;
  changed.manifest.total_cards_target = 9;
  assertIssues(changed, [
    ['identities.json', '$[0].initialStats.physique', 'OUT_OF_RANGE'],
    ['identities.json', '$[0].initialStats.silver', 'OUT_OF_RANGE'],
    ['cards.json', '$[0].weight', 'OUT_OF_RANGE'],
    ['manifest.json', '$.total_cards_target', 'OUT_OF_RANGE'],
  ]);
});

test('rejects overlong, blank and prohibited copy, including override dialogue', () => {
  const changed = structuredClone(bundle);
  const card = changed.cards[0];
  card.prompt = '字'.repeat(36);
  card.left.label = '字'.repeat(3);
  card.right.label = '字'.repeat(11);
  card.left.resultText = '字'.repeat(26);
  card.right.resultText = '　 ';
  card.megaphoneOverride.line = '自立为帝';
  assertIssues(changed, [
    ['cards.json', '$[0].prompt', 'TEXT_LENGTH'],
    ['cards.json', '$[0].left.label', 'TEXT_LENGTH'],
    ['cards.json', '$[0].right.label', 'TEXT_LENGTH'],
    ['cards.json', '$[0].left.resultText', 'TEXT_LENGTH'],
    ['cards.json', '$[0].right.resultText', 'EMPTY_TEXT'],
    ['cards.json', '$[0].megaphoneOverride.line', 'PROHIBITED_TEXT'],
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
    ['combos.json', `$[${pair}].titleId`, 'MISSING_REFERENCE'],
  ]);
});

test('rejects a combo that needs more relics than the run can draft', () => {
  const changed = structuredClone(bundle);
  changed.combos[0].requireRelics = changed.relics.slice(0, 4).map(relic => relic.id);
  assertIssues(changed, [['combos.json', '$[0].requireRelics', 'UNREACHABLE_COMBO']]);
});

test('rejects a regular card in a combo and flags the displaced golden card', () => {
  const changed = structuredClone(bundle);
  const golden = changed.cards.findIndex(card => card.id === changed.combos[0].injectCardIds[0]);
  const regular = changed.cards.find(card => !card.isBoss && !card.isGolden);
  changed.combos[0].injectCardIds[0] = regular.id;
  assertIssues(changed, [
    ['combos.json', '$[0].injectCardIds[0]', 'INVALID_GOLDEN_CARD'],
    ['cards.json', `$[${golden}].isGolden`, 'ORPHAN_GOLDEN_CARD'],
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
    ['combos.json', `$[1].injectCardIds[${index}]`, 'DUPLICATE_GOLDEN_CARD'],
    ['cards.json', '$[0].left.injectCardIds[0]', 'INVALID_GOLDEN_CARD'],
    ['manifest.json', `$.boss_schedule[${changed.manifest.boss_schedule.length - 1}].card_id`, 'INVALID_BOSS_CARD'],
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
    ['titles.json', `$[${index}].comboId`, 'INVALID_COMBO_TITLE'],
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
    ['titles.json', `$[${index}].condition.conditions[3].comparator`, 'INVALID_CONDITION'],
    ['titles.json', `$[${milestone}].category`, 'INVALID_TITLE_CATEGORY'],
  ]);
});

test('rejects invalid boost factors and charge bounds in relic hooks', () => {
  const changed = structuredClone(bundle);
  const boost = changed.relics.findIndex(relic => relic.passiveHooks?.boostTag);
  const charged = changed.relics.findIndex(relic => relic.passiveHooks?.charges);
  changed.relics[boost].passiveHooks.boostTag.tag = 'unknown_tag';
  changed.relics[boost].passiveHooks.boostTag.scalePositiveDelta = 0.5;
  changed.relics[charged].passiveHooks.charges.initial = changed.relics[charged].passiveHooks.charges.max + 1;
  assertIssues(changed, [
    ['relics.json', `$[${boost}].passiveHooks.boostTag.tag`, 'MISSING_REFERENCE'],
    ['relics.json', `$[${boost}].passiveHooks.boostTag.scalePositiveDelta`, 'OUT_OF_RANGE'],
    ['relics.json', `$[${charged}].passiveHooks.charges.initial`, 'OUT_OF_RANGE'],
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
    ['combos.json', `$[${index}].effects.bonusRelicCharges["${uncharged}"]`, 'INVALID_CHARGED_RELIC'],
  ]);
});

test('hijacks may only consume a configured charge and require an existing combo', () => {
  const changed = structuredClone(bundle);
  const index = changed.cards.findIndex(card => card.hijacks?.[0]?.requiresComboId);
  const hijack = changed.cards[index].hijacks[0];
  hijack.consumeCharge = true;
  hijack.requiresComboId = 'COMBO_MISSING';
  const charged = changed.cards.findIndex(card => card.hijacks?.[0]?.consumeCharge === true && card !== changed.cards[index]);
  changed.cards[charged].hijacks[0].consumeCharge = 'true';
  assertIssues(changed, [
    ['cards.json', `$[${index}].hijacks[0].consumeCharge`, 'INVALID_CHARGE_CONSUMPTION'],
    ['cards.json', `$[${index}].hijacks[0].requiresComboId`, 'MISSING_REFERENCE'],
    ['cards.json', `$[${charged}].hijacks[0].consumeCharge`, 'INVALID_SHAPE'],
  ]);
});

test('rejects a card death referenced only by a global fallback or a disabled card', () => {
  const changed = structuredClone(bundle);
  const card = changed.cards.findIndex(entry => entry.id === 'N_CRUMBLING_WALL');
  const death = changed.deaths.findIndex(entry => entry.id === changed.cards[card].right.deathId);
  changed.megaphone.defaultFallback.choice.deathId = changed.deaths[death].id;
  changed.cards[card].maxPerRun = 0;
  assertIssues(changed, [
    ['cards.json', `$[${card}].maxPerRun`, 'OUT_OF_RANGE'],
    ['deaths.json', `$[${death}].id`, 'ORPHAN_DEATH'],
  ]);
});

test('counts explicit deaths from either a per-card megaphone or an eligible relic hijack', () => {
  for (const override of [card => card.megaphoneOverride.choice, card => card.hijacks[0].overrideChoice]) {
    const changed = structuredClone(bundle);
    const card = changed.cards.find(entry => entry.id === 'N_CAMP_EPIDEMIC');
    override(card).deathId = card.right.deathId;
    delete card.right.deathId;
    assert.deepEqual(validateReignsContent(changed), { ok: true, issues: [] });
  }
});

test('rejects victory as an explicit death outcome', () => {
  const changed = structuredClone(bundle);
  changed.cards[0].left.deathId = 'D_VICTORY_1645';
  assertIssues(changed, [['cards.json', '$[0].left.deathId', 'INVALID_DEATH_TRIGGER']]);
});

test('rejects unknown and inherited-looking portrait keys', () => {
  const changed = structuredClone(bundle);
  changed.cards[0].portraitKey = 'protagonist';
  changed.cards[1].portraitKey = 'constructor';
  changed.cards[2].portraitKey = '__proto__';
  assertIssues(changed, [
    ['cards.json', '$[0].portraitKey', 'INVALID_PORTRAIT_KEY'],
    ['cards.json', '$[1].portraitKey', 'INVALID_PORTRAIT_KEY'],
    ['cards.json', '$[2].portraitKey', 'INVALID_PORTRAIT_KEY'],
  ]);
});
