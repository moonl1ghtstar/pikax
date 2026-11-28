/**
 * game-adapter.test.js - Adapter boundary and observation tests.
 *
 * Fake event targets and canvas-like objects keep these tests independent of a
 * browser while still exercising attach, state validation, and teardown paths.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { EventBus } from '../../src/pikax/core/EventBus.js';
import { GameAdapter } from '../../src/pikax/adapters/PikachuVolleyball/GameAdapter.js';
import { CanvasObserver } from '../../src/pikax/adapters/PikachuVolleyball/CanvasObserver.js';
import { InputController } from '../../src/pikax/adapters/PikachuVolleyball/InputController.js';

class FakeTarget {
  listeners = new Map();

  addEventListener(type, callback) {
    const set = this.listeners.get(type) ?? new Set();
    set.add(callback);
    this.listeners.set(type, set);
  }

  removeEventListener(type, callback) {
    this.listeners.get(type)?.delete(callback);
  }

  dispatch(type, event) {
    for (const callback of [...(this.listeners.get(type) ?? [])]) {
      callback(event);
    }
  }

  count() {
    let total = 0;
    for (const set of this.listeners.values()) {
      total += set.size;
    }
    return total;
  }
}

function createCanvas() {
  return {
    getContext: () => null,
    width: 640,
    height: 480,
    clientWidth: 640,
    clientHeight: 480,
  };
}

function createLogger() {
  const messages = [];
  return {
    messages,
    logger: {
      debug: () => {},
      info: () => {},
      warn: (...args) => messages.push(['warn', ...args]),
      error: (...args) => messages.push(['error', ...args]),
    },
  };
}

test('reports unavailable state without a provider', () => {
  const { logger } = createLogger();
  const adapter = new GameAdapter({ logger, document: null });
  adapter.attach();

  const snapshot = adapter.getSnapshot();
  assert.equal(snapshot.connected, false);
  assert.equal(snapshot.stateSource, 'unavailable');
  assert.equal(snapshot.ball, null);
  assert.equal(adapter.getCapabilities().state, false);
  adapter.destroy();
});

test('accepts and broadcasts validated external state', () => {
  const { logger } = createLogger();
  const eventBus = new EventBus({ logger });
  const adapter = new GameAdapter({ logger, eventBus, document: null });
  const received = [];
  eventBus.on('adapter:state', (snapshot) => received.push(snapshot));

  adapter.attach({ physics: { gravity: 0.4, ballRadius: 8, floorY: 480 } });
  assert.equal(
    adapter.updateState({ ball: { x: 10, y: 20, vx: 1.5, vy: -2 }, timestamp: 123 }),
    true,
  );

  assert.equal(received.length, 1);
  const snapshot = adapter.getSnapshot();
  assert.equal(snapshot.connected, true);
  assert.equal(snapshot.stateSource, 'external');
  assert.deepEqual(snapshot.ball, { x: 10, y: 20, vx: 1.5, vy: -2, radius: null });
  assert.equal(snapshot.updatedAt, 123);
  assert.equal(adapter.getCapabilities().physics, true);
  assert.deepEqual(adapter.getPhysics(), {
    gravity: 0.4,
    ballRadius: 8,
    floorY: 480,
    source: 'external',
  });

  assert.equal(adapter.updateState({ ball: { x: 'bad', y: 1 } }), false);
  assert.equal(adapter.updateState(null), false);
  assert.equal(adapter.updateState({}), false);
  adapter.destroy();
});

test('a registered provider is not the same as connected state', () => {
  const { logger } = createLogger();
  let data = null;
  const adapter = new GameAdapter({ logger, document: null });
  adapter.attach({ stateProvider: () => data });

  const empty = adapter.getSnapshot();
  assert.equal(empty.connected, false);
  assert.equal(empty.stateSource, 'provider');
  assert.equal(empty.capabilities.state, true);

  data = { ball: { x: 7, y: 8 } };
  assert.equal(adapter.getSnapshot().connected, true);
  adapter.destroy();
});

test('polls a state provider and contains provider errors', () => {
  const { logger, messages } = createLogger();
  let shouldThrow = false;
  const adapter = new GameAdapter({ logger, document: null });
  adapter.attach({
    stateProvider: () => {
      if (shouldThrow) {
        throw new Error('provider failure');
      }
      return { ball: { x: 5, y: 6 }, timestamp: 10 };
    },
  });

  const snapshot = adapter.getSnapshot();
  assert.equal(snapshot.connected, true);
  assert.equal(snapshot.stateSource, 'provider');
  assert.equal(snapshot.ball.x, 5);

  shouldThrow = true;
  const afterError = adapter.getSnapshot();
  assert.equal(afterError.ball.x, 5);
  assert.equal(messages.some(([level]) => level === 'error'), true);
  adapter.destroy();
});

test('detects canvases without attaching them', () => {
  const canvas = createCanvas();
  const document = { querySelectorAll: (selector) => (selector === 'canvas' ? [canvas] : []) };
  const adapter = new GameAdapter({ document });

  assert.deepEqual(adapter.detectCanvases(), [canvas]);
  assert.equal(adapter.getCapabilities().canvas, false);
  adapter.destroy();
});

test('canvas observer reports dimensions and detaches', () => {
  const { logger } = createLogger();
  const window = new FakeTarget();
  const eventBus = new EventBus({ logger });
  const sizes = [];
  eventBus.on('adapter:canvas', (info) => sizes.push(info));
  const observer = new CanvasObserver({ window, eventBus, logger });
  const canvas = createCanvas();

  assert.equal(observer.attach(canvas), true);
  assert.equal(observer.attach(canvas), false);
  assert.deepEqual(observer.getInfo(), {
    width: 640,
    height: 480,
    clientWidth: 640,
    clientHeight: 480,
  });
  assert.equal(sizes.length, 1);

  window.dispatch('resize');
  assert.equal(sizes.length, 2);

  observer.destroy();
  assert.equal(observer.attached, false);
  assert.equal(window.count(), 0);
});

test('input controller observes keys and cleans up listeners', () => {
  const { logger } = createLogger();
  const target = new FakeTarget();
  const controller = new InputController({ logger });

  assert.equal(controller.attach(target), true);
  target.dispatch('keydown', { code: 'ArrowLeft', key: 'ArrowLeft' });
  target.dispatch('keydown', { code: 'ArrowLeft', key: 'ArrowLeft' });
  assert.equal(controller.isDown('ArrowLeft'), true);
  assert.deepEqual(controller.getPressedKeys(), ['ArrowLeft']);

  target.dispatch('keyup', { code: 'ArrowLeft', key: 'ArrowLeft' });
  assert.equal(controller.isDown('ArrowLeft'), false);

  target.dispatch('keydown', { key: 'x' });
  assert.deepEqual(controller.getPressedKeys(), ['x']);

  controller.destroy();
  assert.equal(target.count(), 0);
  assert.deepEqual(controller.getPressedKeys(), []);
});

test('normalizes player1 and player2 and preserves gameActive', () => {
  const { logger } = createLogger();
  const adapter = new GameAdapter({ logger, document: null });
  adapter.attach();

  const success = adapter.updateState({
    gameActive: true,
    timestamp: 456,
    ball: { x: 290, y: 93, vx: -10, vy: -2, width: 40, height: 40 },
    players: {
      player1: { x: 148, y: 244, width: 64, height: 64, state: 0, isComputer: true },
      player2: { x: 316, y: 244, width: 64, height: 64, state: 1, isComputer: false },
    },
  });

  assert.equal(success, true);
  const snapshot = adapter.getSnapshot();
  assert.equal(snapshot.gameActive, true);
  assert.equal(snapshot.updatedAt, 456);
  assert.deepEqual(snapshot.ball, {
    x: 290,
    y: 93,
    vx: -10,
    vy: -2,
    radius: null,
    width: 40,
    height: 40,
  });
  assert.deepEqual(snapshot.players.player1, {
    x: 148,
    y: 244,
    width: 64,
    height: 64,
    state: 0,
    isComputer: true,
  });
  assert.deepEqual(snapshot.players.player2, {
    x: 316,
    y: 244,
    width: 64,
    height: 64,
    state: 1,
    isComputer: false,
  });

  // Also preserves gameActive: false
  adapter.updateState({
    gameActive: false,
    ball: { x: 290, y: 93 },
  });
  assert.equal(adapter.getSnapshot().gameActive, false);

  adapter.destroy();
});

test('rejects invalid player data and objects', () => {
  const { logger } = createLogger();
  const adapter = new GameAdapter({ logger, document: null });
  adapter.attach();

  // Invalid player coordinates or dimensions are rejected
  adapter.updateState({
    ball: { x: 10, y: 20 },
    players: {
      player1: { x: 'bad', y: 20, width: 64, height: 64 },
      player2: { x: 30, y: 40, width: -10, height: 64 },
    },
  });

  // When both players are invalid, players is null
  assert.equal(adapter.getSnapshot().players, null);

  // If one player is valid and the other invalid, valid player is kept, invalid is null
  adapter.updateState({
    ball: { x: 10, y: 20 },
    players: {
      player1: { x: 148, y: 244, width: 64, height: 64 },
      player2: { x: 'bad', y: 244, width: 64, height: 64 },
    },
  });
  const snapshot = adapter.getSnapshot();
  assert.ok(snapshot.players.player1);
  assert.equal(snapshot.players.player2, null);

  // Non-object players container becomes null
  adapter.updateState({
    ball: { x: 10, y: 20 },
    players: 'invalid',
  });
  assert.equal(adapter.getSnapshot().players, null);

  adapter.destroy();
});

test('exposes read-only Canvas reference and handles absent bridge', () => {
  const { logger } = createLogger();
  const adapter = new GameAdapter({ logger, document: null });
  assert.equal(adapter.getCanvasElement(), null);

  const canvas = createCanvas();
  adapter.attach({ canvas });
  assert.equal(adapter.getCanvasElement(), canvas);
  assert.equal(adapter.getCapabilities().canvas, true);

  adapter.destroy();
  assert.equal(adapter.getCanvasElement(), null);
});
