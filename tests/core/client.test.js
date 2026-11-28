/**
 * client.test.js - Lifecycle tests for the core Client.
 *
 * The client runs without a document so these tests stay independent of the
 * GUI bundle. A stub GUI factory verifies that GUI creation and teardown are
 * wired correctly and that failed initialization rolls resources back.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '../../src/pikax/core/Client.js';
import { MemoryStorage } from '../../src/pikax/core/Settings.js';

function createLogger() {
  const entries = [];
  const sink = {
    log: (...args) => entries.push(['debug', ...args]),
    info: (...args) => entries.push(['info', ...args]),
    warn: (...args) => entries.push(['warn', ...args]),
    error: (...args) => entries.push(['error', ...args]),
  };
  return { entries, loggerOptions: { sink, level: 'debug' } };
}

test('initializes once and exposes core services', () => {
  const { loggerOptions } = createLogger();
  const client = new Client({
    ...loggerOptions,
    storage: new MemoryStorage(),
  });

  assert.equal(client.isInitialized, false);
  assert.equal(client.getAdapter(), null);

  assert.equal(client.initialize(), true);
  assert.equal(client.isInitialized, true);
  assert.equal(client.initialize(), false);

  const manager = client.getModuleManager();
  assert.ok(manager);
  assert.equal(manager.getModules().length, 4);
  assert.equal(manager.getModules().every((module) => module.enabled === false), true);

  assert.ok(client.getSettings());
  assert.ok(client.getAdapter());
  assert.equal(client.getGUI(), null);

  const adapter = client.getAdapter();
  assert.equal(adapter.attached, false);

  const snapshot = adapter.getSnapshot();
  assert.equal(snapshot.connected, false);
  assert.equal(snapshot.stateSource, 'unavailable');
  assert.deepEqual(snapshot.capabilities, {
    canvas: false,
    input: false,
    state: false,
    physics: false,
  });

  // Integrations can attach after initialization; the client does not lock the
  // adapter into an empty, permanently attached state.
  assert.equal(
    adapter.attach({ stateProvider: () => ({ ball: { x: 1, y: 2 }, timestamp: 5 }) }),
    true,
  );
  const connected = adapter.getSnapshot();
  assert.equal(connected.connected, true);
  assert.equal(connected.ball.x, 1);
});

test('destroy releases services and allows reinitialization', () => {
  const { loggerOptions } = createLogger();
  const client = new Client({
    ...loggerOptions,
    storage: new MemoryStorage(),
  });
  client.initialize();
  const bus = client.getEventBus();
  let destroyed = false;
  bus.on('client:destroyed', () => {
    destroyed = true;
  });

  assert.equal(client.destroy(), true);
  assert.equal(client.destroy(), false);
  assert.equal(destroyed, true);
  assert.equal(bus.listenerCount(), 0);
  assert.equal(client.getModuleManager(), null);
  assert.equal(client.getSettings(), null);
  assert.equal(client.getAdapter(), null);
  assert.equal(client.isInitialized, false);

  assert.equal(client.initialize(), true);
  assert.equal(client.getModuleManager().getModules().length, 4);
  assert.equal(client.destroy(), true);
});

test('persists module settings across client lifecycles', () => {
  const { loggerOptions } = createLogger();
  const storage = new MemoryStorage();
  const first = new Client({ ...loggerOptions, storage });
  first.initialize();
  assert.equal(first.getSettings().set('ball-tracker', 'historySize', 42), true);
  first.destroy();

  const second = new Client({ ...loggerOptions, storage });
  second.initialize();
  assert.equal(second.getSettings().get('ball-tracker', 'historySize'), 42);
  second.destroy();
});

test('creates and destroys an injected GUI', () => {
  const { loggerOptions } = createLogger();
  let created = 0;
  let destroyed = 0;
  const client = new Client({
    ...loggerOptions,
    storage: new MemoryStorage(),
    document: {},
    guiFactory: (context) => {
      created += 1;
      assert.ok(context.moduleManager);
      assert.ok(context.settings);
      return {
        destroy: () => {
          destroyed += 1;
        },
      };
    },
  });

  client.initialize();
  assert.equal(created, 1);
  assert.ok(client.getGUI());
  client.destroy();
  assert.equal(destroyed, 1);
  assert.equal(client.getGUI(), null);
});

test('failed initialization rolls back partial state', () => {
  const { loggerOptions } = createLogger();
  const client = new Client({
    ...loggerOptions,
    storage: new MemoryStorage(),
    document: {},
    guiFactory: () => {
      throw new Error('GUI construction failed');
    },
  });

  assert.throws(() => client.initialize(), /GUI construction failed/);
  assert.equal(client.isInitialized, false);
  assert.equal(client.getModuleManager(), null);
  assert.equal(client.getAdapter(), null);
  assert.equal(client.getGUI(), null);
});
