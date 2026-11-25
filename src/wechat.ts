import { GameController } from './controller';
import { createPlatform } from './platform';
import { GameRenderer } from './renderer';
import { createStoryPlatform } from './story-platform';

/** Called by the generated native loader after all local subpackages are ready. */
export function startWechat(launchedAt: number): void {
  const platform = createPlatform();
  const controller = new GameController(platform.storage, null, createStoryPlatform(platform, launchedAt));
  new GameRenderer(platform, controller);
}
