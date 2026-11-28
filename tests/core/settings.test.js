/**
 * settings.test.js - Schema validation, persistence, and recovery tests.
 *
 * MemoryStorage stands in for localStorage. Tests cover typed defaults,
 * rejection of invalid writes, JSON round trips, corrupt stored data, and
 * resetting values without losing the schema.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MemoryStorage,
  SETTINGS_STORAGE_KEY,
  Settings,
} from '../../src/pikax/core/Settings.js';

function createSettings(storage = new MemoryStorage()) {
  const messages = [];
  const logger = {
    warn: (...args) => messages.push(['warn', ...args]),
    error: (...args) => messages.push(['error', ...args]),
  };
  const settings = new Settings({ storage, logger });
  settings.registerModule('demo', {
    enabled: { type: 'boolean', default: true },
    speed: { type: 'number', default: 5, min: 1, max: 10 },
    mode: { type: 'string', default: 'safe', values: ['safe', 'fast'] },
  });
  return { settings, storage, messages };
}

test('returns defaults for registered settings', () => {
  const { settings } = createSettings();

  assert.equal(settings.get('demo', 'enabled'), true);
  assert.equal(settings.get('demo', 'speed'), 5);
  assert.equal(settings.get('demo', 'mode'), 'safe');
  assert.equal(settings.get('demo', 'missing'), undefined);
  assert.deepEqual(settings.getAll('demo'), { enabled: true, speed: 5, mode: 'safe' });
});

test('accepts valid values and rejects invalid ones', () => {
  const { settings } = createSettings();

  assert.equal(settings.set('demo', 'enabled', false), true);
  assert.equal(settings.get('demo', 'enabled'), false);

  assert.equal(settings.set('demo', 'speed', 10), true);
  assert.equal(settings.set('demo', 'speed', 11), false);
  assert.equal(settings.set('demo', 'speed', 'fast'), false);
  assert.equal(settings.get('demo', 'speed'), 10);

  assert.equal(settings.set('demo', 'mode', 'fast'), true);
  assert.equal(settings.set('demo', 'mode', 'unknown'), false);
  assert.equal(settings.get('demo', 'mode'), 'fast');

  assert.equal(settings.set('demo', 'missing', 1), false);
});

test('persists values and reloads them in a new instance', () => {
  const storage = new MemoryStorage();
  const first = createSettings(storage).settings;
  first.set('demo', 'enabled', false);
  first.set('demo', 'speed', 7);
  first.set('demo', 'mode', 'fast');

  const second = createSettings(storage).settings;
  assert.equal(second.load(), true);
  assert.deepEqual(second.getAll('demo'), { enabled: false, speed: 7, mode: 'fast' });
});

test('recovers defaults from corrupt JSON', () => {
  const storage = new MemoryStorage();
  storage.setItem(SETTINGS_STORAGE_KEY, '{not valid json');
  const { settings, messages } = createSettings(storage);

  assert.equal(settings.load(), false);
  assert.deepEqual(settings.getAll('demo'), { enabled: true, speed: 5, mode: 'safe' });
  assert.equal(messages.some(([level]) => level === 'warn'), true);
});

test('ignores unsupported versions and unknown modules', () => {
  const storage = new MemoryStorage();
  storage.setItem(
    SETTINGS_STORAGE_KEY,
    JSON.stringify({
      version: 99,
      modules: { demo: { speed: 2 } },
    }),
  );
  const { settings } = createSettings(storage);

  assert.equal(settings.load(), false);
  assert.equal(settings.get('demo', 'speed'), 5);

  assert.equal(
    settings.fromJSON({
      version: 1,
      modules: {
        demo: { speed: 2, mode: 'invalid' },
        unknown: { anything: true },
      },
    }),
    true,
  );
  assert.equal(settings.get('demo', 'speed'), 2);
  assert.equal(settings.get('demo', 'mode'), 'safe');
});

test('reset restores defaults and keeps schemas', () => {
  const { settings } = createSettings();
  settings.set('demo', 'speed', 2);
  settings.set('demo', 'enabled', false);

  assert.equal(settings.resetModule('demo'), true);
  assert.deepEqual(settings.getAll('demo'), { enabled: true, speed: 5, mode: 'safe' });
  assert.equal(settings.resetModule('missing'), false);

  settings.set('demo', 'speed', 2);
  assert.equal(settings.resetAll(), true);
  assert.equal(settings.get('demo', 'speed'), 5);
});

test('unregister removes schema and stored values', () => {
  const { settings } = createSettings();
  settings.set('demo', 'speed', 8);

  assert.equal(settings.unregisterModule('demo'), true);
  assert.equal(settings.get('demo', 'speed'), undefined);
  assert.deepEqual(settings.toJSON().modules, {});
});
