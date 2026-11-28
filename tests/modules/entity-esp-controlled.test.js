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

test('controlledPlayer setting schema and defaults', () => {
  const { manager, settings } = setupEnvironment();
  const esp = new EntityESP();
  manager.register(esp);

  const schema = settings.getSchema('entity-esp');
  assert.ok(schema.controlledPlayer);
  assert.equal(schema.controlledPlayer.default, 'auto');
  assert.deepEqual(schema.controlledPlayer.values, ['auto', 'player1', 'player2']);
  assert.ok(schema.showPlayer1Box);
  assert.ok(schema.player1Color);
  assert.ok(schema.selfOpponentTracerColor);

  manager.destroy();
});

test('Manual setting: player1 always selects player1 and overrides input/menu', () => {
  const { manager, adapter, canvas, window, settings } = setupEnvironment();
  const esp = new EntityESP();
  manager.register(esp);

  adapter.attach({
    canvas,
    stateProvider: () => ({
      gameActive: true,
      ball: { x: 200, y: 100 },
      players: {
        player1: { x: 100, y: 244, width: 64, height: 64 },
        player2: { x: 300, y: 244, width: 64, height: 64 },
      },
    }),
  });

  settings.set('entity-esp', 'controlledPlayer', 'player1');
  esp.enable();

  // Trigger input for player2
  window.dispatchEvent(new window.KeyboardEvent('keydown', { code: 'Enter' }));

  const diag = esp.getDetectionState();
  assert.equal(diag.player, 'player1');
  assert.equal(diag.source, 'setting');
  assert.equal(diag.confidence, 'high');

  esp.disable();
  adapter.destroy();
});

test('Manual setting: player2 always selects player2 and overrides input/menu', () => {
  const { manager, adapter, canvas, window, settings } = setupEnvironment();
  const esp = new EntityESP();
  manager.register(esp);

  adapter.attach({
    canvas,
    stateProvider: () => ({
      gameActive: true,
      ball: { x: 200, y: 100 },
      players: {
        player1: { x: 100, y: 244, width: 64, height: 64 },
        player2: { x: 300, y: 244, width: 64, height: 64 },
      },
    }),
  });

  settings.set('entity-esp', 'controlledPlayer', 'player2');
  esp.enable();

  // Trigger input for player1
  window.dispatchEvent(new window.KeyboardEvent('keydown', { code: 'KeyZ' }));

  const diag = esp.getDetectionState();
  assert.equal(diag.player, 'player2');
  assert.equal(diag.source, 'setting');
  assert.equal(diag.confidence, 'high');

  esp.disable();
  adapter.destroy();
});

test('Rendering: player1 and player2 boxes are both rendered, self label follows detected player', () => {
  const { manager, adapter, canvas, document, settings } = setupEnvironment();
  const esp = new EntityESP();
  manager.register(esp);

  adapter.attach({
    canvas,
    stateProvider: () => ({
      gameActive: true,
      ball: { x: 200, y: 100 },
      players: {
        player1: { x: 100, y: 244, width: 64, height: 64 },
        player2: { x: 300, y: 244, width: 64, height: 64 },
      },
    }),
  });

  settings.set('entity-esp', 'controlledPlayer', 'player1');
  esp.enable();

  // Force render
  const snapshot = adapter.getSnapshot();
  esp.getRenderer().render(snapshot, esp.getDetectionState());

  const svg = document.querySelector('svg[data-pikax-overlay]');
  assert.ok(svg);
  const p1Box = svg.querySelector('[data-role="player1-box"]');
  const p2Box = svg.querySelector('[data-role="opponent-box"]');
  assert.ok(p1Box);
  assert.ok(p2Box);
  assert.notEqual(p1Box.style.display, 'none');
  assert.notEqual(p2Box.style.display, 'none');

  const p1Label = svg.querySelector('[data-role="player1-label"]');
  const p2Label = svg.querySelector('[data-role="opponent-label"]');
  assert.equal(p1Label.textContent, 'YOU · PLAYER 1');
  assert.equal(p2Label.textContent, 'PLAYER 2');

  // Change setting to player2 while match is running
  settings.set('entity-esp', 'controlledPlayer', 'player2');
  esp.getPlayerDetector().setManual('player2');
  esp.getRenderer().render(snapshot, esp.getDetectionState());

  assert.equal(p1Label.textContent, 'PLAYER 1');
  assert.equal(p2Label.textContent, 'YOU · PLAYER 2');

  esp.disable();
  adapter.destroy();
});

test('Rendering: tracers and distances connect properly and hide when unknown', () => {
  const { manager, adapter, canvas, document, settings } = setupEnvironment();
  const esp = new EntityESP();
  manager.register(esp);

  adapter.attach({
    canvas,
    stateProvider: () => ({
      gameActive: true,
      ball: { x: 200, y: 100 },
      players: {
        player1: { x: 100, y: 244, width: 64, height: 64 },
        player2: { x: 300, y: 244, width: 64, height: 64 },
      },
    }),
  });

  // When controlledPlayer is auto and no input detected -> unknown
  settings.set('entity-esp', 'controlledPlayer', 'auto');
  esp.enable();

  const snapshot = adapter.getSnapshot();
  esp.getRenderer().render(snapshot, { player: null, source: 'unknown', confidence: 'low' });

  const svg = document.querySelector('svg[data-pikax-overlay]');
  const ballTracer = svg.querySelector('[data-role="self-ball-tracer"]');
  const oppTracer = svg.querySelector('[data-role="self-opponent-tracer"]');
  const ballDist = svg.querySelector('[data-role="self-ball-distance"]');
  const oppDist = svg.querySelector('[data-role="self-opponent-distance"]');

  assert.equal(ballTracer.style.display, 'none');
  assert.equal(oppTracer.style.display, 'none');
  assert.equal(ballDist.style.display, 'none');
  assert.equal(oppDist.style.display, 'none');

  // With player1 controlled
  esp.getRenderer().render(snapshot, { player: 'player1', source: 'setting', confidence: 'high' });
  assert.equal(ballTracer.style.display, '');
  assert.equal(oppTracer.style.display, '');
  assert.equal(ballDist.style.display, '');
  assert.equal(oppDist.style.display, '');

  // Controlled (100, 244) -> Ball (200, 100)
  assert.equal(ballTracer.getAttribute('x1'), '100');
  assert.equal(ballTracer.getAttribute('y1'), '244');
  assert.equal(ballTracer.getAttribute('x2'), '200');
  assert.equal(ballTracer.getAttribute('y2'), '100');

  // Controlled (100, 244) -> Opponent player2 (300, 244)
  assert.equal(oppTracer.getAttribute('x1'), '100');
  assert.equal(oppTracer.getAttribute('y1'), '244');
  assert.equal(oppTracer.getAttribute('x2'), '300');
  assert.equal(oppTracer.getAttribute('y2'), '244');

  const expectedBallDist = Math.round(Math.hypot(100 - 200, 244 - 100));
  const expectedOppDist = Math.round(Math.hypot(100 - 300, 244 - 244));
  assert.equal(ballDist.textContent, `${expectedBallDist} u`);
  assert.equal(oppDist.textContent, `${expectedOppDist} u`);

  esp.disable();
  adapter.destroy();
});

test('Cleanup: input listeners and SVG elements cleaned up on disable/destroy', () => {
  const { manager, adapter, canvas, document } = setupEnvironment();
  const esp = new EntityESP();
  manager.register(esp);

  adapter.attach({
    canvas,
    stateProvider: () => ({
      gameActive: true,
      ball: { x: 200, y: 100 },
      players: { player1: { x: 100, y: 200 }, player2: { x: 300, y: 200 } },
    }),
  });

  esp.enable();
  assert.equal(document.querySelectorAll('svg[data-pikax-overlay]').length, 1);
  assert.ok(esp.getPlayerDetector());

  esp.disable();
  assert.equal(document.querySelectorAll('svg[data-pikax-overlay]').length, 0);
  assert.equal(esp.getPlayerDetector(), null);

  // Re-enable does not duplicate
  esp.enable();
  assert.equal(document.querySelectorAll('svg[data-pikax-overlay]').length, 1);
  assert.ok(esp.getPlayerDetector());

  esp.destroy();
  assert.equal(document.querySelectorAll('svg[data-pikax-overlay]').length, 0);
  assert.equal(esp.getPlayerDetector(), null);

  adapter.destroy();
});
