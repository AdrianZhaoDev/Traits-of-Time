import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

export const projectRoot = fileURLToPath(new URL("../", import.meta.url));
export const publicRoot = resolve(projectRoot, "public");

const portraits = [
  "manifest.json",
  "edict.png",
  "magistrate.png",
  "clerk.png",
  "merchant.png",
  "farmer.png",
  "doctor.png",
  "patrol.png",
  "soldier.png",
  "kid.png",
  "bandit.png",
  "taoist.png",
  "beggar.png",
  "craftsman.png",
  "scholar.png",
].map((name) => `portraits/${name}`);

const relics = [
  "manifest.json",
  "CARD_MODERN_CORN.png",
  "CARD_MODERN_GLUE.png",
  "CARD_MODERN_FLASHLIGHT.png",
  "CARD_NATIVE_BOWL.png",
  "CARD_MODERN_CALCULATOR.png",
  "CARD_MODERN_ANTIBIOTIC.png",
  "CARD_MODERN_LIGHTER.png",
  "CARD_NATIVE_BOOK.png",
  "CARD_MODERN_TAPE_MEASURE.png",
  "CARD_MODERN_RADIO.png",
  "CARD_MODERN_RUBBER_STAMP.png",
  "CARD_MODERN_THERMOS.png",
  "CARD_MODERN_CARBON_PAPER.png",
  "CARD_MODERN_TALLY_COUNTER.png",
  "CARD_MODERN_INSULATED_BAG.png",
  "CARD_MODERN_SPARE_CELL.png",
  "CARD_MODERN_FOLDING_SIGN.png",
  "CARD_MODERN_EARPLUGS.png",
].map((name) => `relics/${name}`);

const bg = [
  "manifest.json",
  "R_SHANBEI.png",
  "R_JIANGNAN.png",
  "R_CAPITAL.png",
  "paper_grain.png",
].map((name) => `bg/${name}`);

const ui = [
  "manifest.json",
  "megaphone.png",
  "stats.png",
  "cadpa_12.png",
  "card_back.png",
].map((name) => `ui/${name}`);

const art = [
  "branding/avatar.png",
  ...["antibiotic", "book", "bowl", "calculator", "corn", "flashlight", "glue", "lighter"].map((name) => `items/${name}.png`),
  ...portraits,
  ...relics,
  ...bg,
  ...ui,
];

const audio = [
  ...["home", "life", "ending"].map((name) => `music/${name}.mp3`),
  ...["shanbei", "capital", "jiangnan"].map((name) => `ambience/${name}.mp3`),
  ...["tap", "reveal", "choice", "gain", "achievement", "death", "item"].map((name) => `cues/${name}.mp3`),
];

const fx = [
  "data.json",
  "FX_MING_CANDLE.png",
  "FX_COLLECT_BURST.png",
  "FX_COMIC_POOF.png",
  "FX_ACHIEVE_CONFETTI.png",
  "FX_MEGAPHONE_WAVE.png",
  "FX_LIGHTER_BURN.png",
  "FX_GLUE_SEAL.png",
  "FX_COMBO_BURST.png",
  "FX_BOSS_WARNING.png",
  "FX_STAT_UP.png",
  "FX_STAT_DOWN.png",
  "FX_SWIPE_PUFF.png",
  "FX_ENV_SHANBEI.png",
  "FX_ENV_JIANGNAN.png",
  "FX_ENV_CAPITAL.png",
];

// Required source assets live in public/ and are validated before every build.
export const assetFiles = [
  ...art.map((path) => `art/${path}`),
  ...audio.map((path) => `audio/${path}`),
  ...fx.map((path) => `fx/${path}`),
].sort((a, b) => a.localeCompare(b, "en"));
