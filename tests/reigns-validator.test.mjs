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
