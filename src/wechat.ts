import { createPlatform } from './platform';
import { SwipeController } from './reigns/controller';
import { getReignsMingContent } from './reigns/loader';
import { SwipeRenderer } from './reigns/renderer';
import { createReignsSocialPlatform } from './reigns/social';
import { SwipeStore } from './reigns/store';

/** Called by the generated native loader after all local subpackages are ready. */
export function startWechat(launchedAt: number): void {
  const platform = createPlatform();
  const { bundle } = getReignsMingContent();
  const store = new SwipeStore(platform.storage, bundle);
  const social = createReignsSocialPlatform(platform, launchedAt);
  const controller = new SwipeController(bundle, store, null, social);
  new SwipeRenderer(platform, controller);
}
