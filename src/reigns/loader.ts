import manifest from '../../assets/resources/data/reigns_ming/manifest.json';
import identities from '../../assets/resources/data/reigns_ming/identities.json';
import relics from '../../assets/resources/data/reigns_ming/relics.json';
import combos from '../../assets/resources/data/reigns_ming/combos.json';
import titles from '../../assets/resources/data/reigns_ming/titles.json';
import deaths from '../../assets/resources/data/reigns_ming/deaths.json';
import megaphone from '../../assets/resources/data/reigns_ming/megaphone.json';
import cards from '../../assets/resources/data/reigns_ming/cards.json';
import type { ReignsContentBundle } from './types';

// 内容变更时升级 manifest.content_version，区分不同版本的存档。
export const REIGNS_CONTENT_FINGERPRINT = `${manifest.content_id}@${manifest.content_version}`;

const bundle: ReignsContentBundle = {
  manifest: manifest as ReignsContentBundle['manifest'],
  identities: identities as ReignsContentBundle['identities'],
  relics: relics as ReignsContentBundle['relics'],
  combos: combos as ReignsContentBundle['combos'],
  titles: titles as ReignsContentBundle['titles'],
  deaths: deaths as ReignsContentBundle['deaths'],
  megaphone: megaphone as ReignsContentBundle['megaphone'],
  cards: cards as ReignsContentBundle['cards'],
};
const content = { bundle, fingerprint: REIGNS_CONTENT_FINGERPRINT };

export function getReignsMingContent(): { bundle: ReignsContentBundle; fingerprint: string } {
  return content;
}
