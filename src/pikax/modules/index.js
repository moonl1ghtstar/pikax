/**
 * modules/index.js - Default module registry.
 *
 * The Client calls createDefaultModules() during initialization. Keeping the
 * list here makes module composition explicit and avoids coupling the core to
 * concrete feature modules. Every module starts disabled because Module's
 * enabled flag defaults to false.
 */

import { AutoBlock } from './assist/AutoBlock.js';
import { BallTracker } from './visual/BallTracker.js';
import { LandingPredictor } from './visual/LandingPredictor.js';
import { EntityESP } from './visual/EntityESP.js';

/**
 * Returns fresh module instances for one client lifecycle.
 */
export function createDefaultModules() {
  return [new AutoBlock(), new BallTracker(), new LandingPredictor(), new EntityESP()];
}
