import { readFile } from 'node:fs/promises';
import { validateReignsContent } from '../src/reigns/validator.ts';

try {
  const directory = new URL('../assets/resources/data/reigns_ming/', import.meta.url);
  const keys = ['manifest', 'identities', 'relics', 'combos', 'titles', 'deaths', 'megaphone', 'cards'];
  const bundle = Object.fromEntries(await Promise.all(keys.map(async key => {
    const filename = `${key}.json`;
    const text = await readFile(new URL(filename, directory), 'utf8');
    try {
      return [key, JSON.parse(text)];
    } catch (error) {
      throw new Error(`${filename}: ${error.message}`, { cause: error });
    }
  })));
  const { ok, issues } = validateReignsContent(bundle);
  for (const issue of issues) console.error(JSON.stringify(issue));
  const counts = ok ? {
    cards: bundle.cards.length,
    goldenCards: bundle.cards.filter(card => card.isGolden === true).length,
    bosses: bundle.manifest.boss_schedule.length,
    arcs: new Set(bundle.cards.flatMap(card => card.arc ? [card.arc.id] : [])).size,
    injectionOnlyCards: bundle.cards.filter(card => card.injectionOnly === true).length,
    deaths: bundle.deaths.length,
    realDeaths: bundle.deaths.filter(death => death.triggerEdge !== 'victory').length,
    relics: bundle.relics.length,
    defaultRelics: bundle.relics.filter(relic => relic.unlockCost === 0).length,
    talents: bundle.manifest.talents.length,
    combos: bundle.combos.length,
    titles: bundle.titles.length,
    identities: bundle.identities.length,
    hijacks: bundle.cards.reduce((count, card) => count + (card.hijacks?.length ?? 0), 0),
    megaphoneModes: Object.keys(bundle.megaphone.modes).length,
    megaphoneOverrides: bundle.cards.filter(card => card.megaphoneOverrides !== undefined).length,
    megaphoneTemplates: Object.values(bundle.megaphone.modes).reduce((count, mode) => count + Object.keys(mode.fallbackTemplates).length, 0),
  } : undefined;
  console.log(JSON.stringify({ ok, issues: issues.length, counts }));
  if (!ok) process.exitCode = 1;
} catch (error) {
  console.error(error.stack ?? error);
  process.exitCode = 1;
}
