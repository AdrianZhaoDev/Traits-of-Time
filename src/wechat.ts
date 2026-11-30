import { createPlatform } from './platform';
import { SwipeController } from './reigns/controller';
import { getReignsMingContent } from './reigns/loader';
import { SwipeRenderer } from './reigns/renderer';
import { SwipeStore } from './reigns/store';

/** Called by the generated native loader after all local subpackages are ready. */
export function startWechat(launchedAt: number): void {
  void launchedAt;
  const platform = createPlatform();
  const { bundle } = getReignsMingContent();
  const defaultUnlocked = bundle.relics.filter((relic) => relic.unlockCost === 0).map((relic) => relic.id);
  const store = new SwipeStore(platform.storage, bundle.manifest.content_version, defaultUnlocked, false);
  const controller = new SwipeController(bundle, store, null);
  new SwipeRenderer(platform, controller);
}
