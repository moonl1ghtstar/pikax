/**
 * entity-esp.test.js - Unit and lifecycle tests for EntityESP module.
 *
 * Covers registration, bridge requirement, enable/disable lifecycle,
 * DOM cleanup, re-enabling without duplicates, and inactive game rendering.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { EntityESP } from '../../src/pikax/modules/visual/EntityESP.js';
import { GameAdapter } from '../../src/pikax/adapters/PikachuVolleyball/GameAdapter.js';
import { ModuleManager } from '../../src/pikax/core/ModuleManager.js';
import { Settings } from '../../src/pikax/core/Settings.js';
import { EventBus } from '../../src/pikax/core/EventBus.js';

function setupEnvironment() {
  const dom = new JSDOM('<!doctype html><html><body><canvas width="432" height="304"></canvas></body></html>', {
    pretendToBeVisual: true,
  });
  const { window } = dom;
  const document = window.document;
  const canvas = document.querySelector('canvas');
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 432, height: 304 });

  const eventBus = new EventBus();
  const settings = new Settings();
  const adapter = new GameAdapter({ document, eventBus });
  const manager = new ModuleManager({ eventBus, settings, adapter });

  return { dom, document, window, canvas, eventBus, settings, adapter, manager };
}

test('registers correctly with metadata and settings schema', () => {
  const { manager, settings } = setupEnvironment();
  const esp = new EntityESP();

  assert.equal(esp.id, 'entity-esp');
  assert.equal(esp.name, 'EntityESP');
  assert.equal(esp.category, 'Visual');
  assert.match(esp.description, /bounding boxes/i);

  assert.equal(manager.register(esp), true);
  const schema = settings.getSchema('entity-esp');
  assert.ok(schema);
  assert.equal(schema.showBallBox.default, true);
  assert.equal(schema.showOpponentBox.default, true);
  assert.equal(schema.showTracer.default, true);
  assert.equal(schema.showDistance.default, true);
  assert.equal(schema.showLabels.default, true);
  assert.equal(schema.ballColor.default, '#A78BFA');
  assert.equal(schema.opponentColor.default, '#F4B860');
  assert.equal(schema.tracerColor.default, '#34D399');
  assert.equal(schema.lineWidth.default, 1.5);
  assert.equal(schema.lineWidth.min, 0.5);
  assert.equal(schema.lineWidth.max, 4);

  manager.destroy();
});

test('requires a valid local bridge to become available and refuses activation when absent', () => {
  const { manager, adapter } = setupEnvironment();
  const esp = new EntityESP();
  manager.register(esp);

  // Without bridge or canvas/state, available is false
  assert.equal(esp.available, false);
  assert.equal(esp.status, 'unavailable');
  assert.match(esp.unavailableReason, /Debug Bridge/i);

  // Attempting to enable fails
  assert.equal(esp.enable(), false);
  assert.equal(esp.enabled, false);

  manager.destroy();
  adapter.destroy();
});

test('enables, creates renderer, and disables with full cleanup', () => {
  const { manager, adapter, canvas, document } = setupEnvironment();
  const esp = new EntityESP();
  manager.register(esp);

  let state = {
    gameActive: true,
    timestamp: 100,
    ball: { x: 200, y: 100 },
    players: {
      player1: { x: 100, y: 200, width: 64, height: 64 },
      player2: { x: 300, y: 200, width: 64, height: 64 },
    },
  };

  adapter.attach({
    canvas,
    stateProvider: () => state,
  });

  assert.equal(esp.available, true);
  assert.equal(esp.status, 'disabled');

  assert.equal(esp.enable(), true);
  assert.equal(esp.enabled, true);
  assert.equal(esp.status, 'enabled');

  const renderer = esp.getRenderer();
  assert.ok(renderer);
  assert.equal(renderer.mounted, true);

  const overlay = document.querySelector('svg[data-pikax-overlay]');
  assert.ok(overlay);
  assert.equal(overlay.style.display, 'block');

  // Disable cleans up overlay and renderer
  assert.equal(esp.disable(), true);
  assert.equal(esp.enabled, false);
  assert.equal(esp.getRenderer(), null);
  assert.equal(document.querySelectorAll('svg[data-pikax-overlay]').length, 0);

  manager.destroy();
  adapter.destroy();
});

test('re-enables without duplicating DOM elements', () => {
  const { manager, adapter, canvas, document } = setupEnvironment();
  const esp = new EntityESP();
  manager.register(esp);

  adapter.attach({
    canvas,
    stateProvider: () => ({
      gameActive: true,
      ball: { x: 200, y: 100 },
      players: { player2: { x: 300, y: 200, width: 64, height: 64 } },
    }),
  });

  // Enable -> Disable -> Enable
  esp.enable();
  assert.equal(document.querySelectorAll('svg[data-pikax-overlay]').length, 1);

  esp.disable();
  assert.equal(document.querySelectorAll('svg[data-pikax-overlay]').length, 0);

  esp.enable();
  assert.equal(document.querySelectorAll('svg[data-pikax-overlay]').length, 1);

  esp.destroy();
  assert.equal(document.querySelectorAll('svg[data-pikax-overlay]').length, 0);
  adapter.destroy();
});

test('does not render when the game is inactive', () => {
  const { manager, adapter, canvas, document } = setupEnvironment();
  const esp = new EntityESP();
  manager.register(esp);

  let active = false;
  adapter.attach({
    canvas,
    stateProvider: () => ({
      gameActive: active,
      ball: { x: 200, y: 100 },
      players: { player2: { x: 300, y: 200, width: 64, height: 64 } },
    }),
  });

  esp.enable();
  const overlay = document.querySelector('svg[data-pikax-overlay]');
  assert.ok(overlay);
  // With gameActive = false, overlay should be hidden (display: none)
  assert.equal(overlay.style.display, 'none');

  esp.disable();
  adapter.destroy();
});
