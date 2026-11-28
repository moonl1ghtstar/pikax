/**
 * ball-tracker.test.js - Read-only module integration with the adapter.
 *
 * The module is registered through ModuleManager, fed validated adapter state,
 * and checked for bounded history and subscription cleanup on disable.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { EventBus } from '../../src/pikax/core/EventBus.js';
import { Settings, MemoryStorage } from '../../src/pikax/core/Settings.js';
import { ModuleManager } from '../../src/pikax/core/ModuleManager.js';
import { GameAdapter } from '../../src/pikax/adapters/PikachuVolleyball/GameAdapter.js';
import { BallTracker } from '../../src/pikax/modules/visual/BallTracker.js';
import { AutoBlock } from '../../src/pikax/modules/assist/AutoBlock.js';
import { LandingPredictor } from '../../src/pikax/modules/visual/LandingPredictor.js';

function createHarness() {
  const logger = {
    debug: () => {},
    info: () => {},
    warn: () => {},
    error: () => {},
  };
  const eventBus = new EventBus({ logger });
  const settings = new Settings({ storage: new MemoryStorage(), logger });
  const adapter = new GameAdapter({ logger, eventBus, document: null });
  const manager = new ModuleManager({ eventBus, settings, logger, adapter });
  const tracker = new BallTracker();
  manager.register(tracker);
  manager.register(new AutoBlock());
  manager.register(new LandingPredictor());
  return { eventBus, settings, adapter, manager, tracker };
}

test('records adapter state only while enabled', () => {
  const { eventBus, adapter, manager, tracker } = createHarness();

  assert.equal(tracker.getSamples().length, 0);
  assert.equal(manager.enable('ball-tracker'), true);
  adapter.updateState({ ball: { x: 3, y: 4, vx: 1, vy: -1 }, timestamp: 50 });

  const samples = tracker.getSamples();
  assert.equal(samples.length, 1);
  assert.deepEqual(samples[0], { x: 3, y: 4, vx: 1, vy: -1, at: 50 });
  assert.equal(tracker.getStatus().connected, true);

  assert.equal(manager.disable('ball-tracker'), true);
  adapter.updateState({ ball: { x: 9, y: 9 } });
  assert.equal(tracker.getSamples().length, 1);
  assert.equal(eventBus.listenerCount('adapter:state'), 0);

  manager.destroy();
  adapter.destroy();
});

test('history is trimmed to the configured size', () => {
  const { settings, adapter, manager, tracker } = createHarness();
  manager.enable('ball-tracker');
  assert.equal(settings.set('ball-tracker', 'historySize', 10), true);

  for (let index = 0; index < 15; index += 1) {
    adapter.updateState({ ball: { x: index, y: index } });
  }

  const samples = tracker.getSamples();
  assert.equal(samples.length, 10);
  assert.equal(samples[0].x, 5);
  assert.equal(samples[9].x, 14);

  manager.destroy();
  adapter.destroy();
});

test('unavailable modules stay off', () => {
  const { manager } = createHarness();
  assert.equal(manager.enable('auto-block'), false);
  assert.equal(manager.enable('landing-predictor'), false);
  assert.equal(manager.getModule('auto-block').status, 'unavailable');
  assert.equal(manager.getModule('landing-predictor').status, 'unavailable');
});
