/**
 * module-manager.test.js - Registry, toggle, and failure-isolation tests.
 *
 * Dummy modules record lifecycle calls. The suite checks duplicate registration,
 * unknown ids, unavailable modules, rollback after enable errors, and teardown.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { Module } from '../../src/pikax/core/Module.js';
import { ModuleManager } from '../../src/pikax/core/ModuleManager.js';
import { EventBus } from '../../src/pikax/core/EventBus.js';
import { Settings } from '../../src/pikax/core/Settings.js';
import { MemoryStorage } from '../../src/pikax/core/Settings.js';

class DummyModule extends Module {
  constructor(id, options = {}) {
    super({ id, name: id, category: 'Visual', ...options });
    this.events = [];
    this.failEnable = Boolean(options.failEnable);
  }

  onEnable() {
    this.events.push('enable');
    if (this.failEnable) {
      throw new Error('enable failed');
    }
  }

  onDisable() {
    this.events.push('disable');
  }

  onDestroy() {
    this.events.push('destroy');
  }
}

function createManager() {
  const messages = [];
  const logger = {
    debug: () => {},
    info: () => {},
    warn: (...args) => messages.push(['warn', ...args]),
    error: (...args) => messages.push(['error', ...args]),
  };
  const settings = new Settings({ storage: new MemoryStorage(), logger });
  const eventBus = new EventBus({ logger });
  const manager = new ModuleManager({ eventBus, settings, logger });
  return { manager, settings, eventBus, messages };
}

test('registers modules and exposes them by id', () => {
  const { manager } = createManager();
  const module = new DummyModule('alpha');

  assert.equal(manager.register(module), true);
  assert.equal(manager.getModule('alpha'), module);
  assert.deepEqual(manager.getModules(), [module]);
  assert.equal(module.enabled, false);
});

test('rejects duplicate ids without replacing the original', () => {
  const { manager } = createManager();
  const first = new DummyModule('alpha');
  const second = new DummyModule('alpha');

  assert.equal(manager.register(first), true);
  assert.equal(manager.register(second), false);
  assert.equal(manager.getModule('alpha'), first);
  assert.equal(manager.getModules().length, 1);
});

test('enables, disables, and toggles a module', () => {
  const { manager, eventBus } = createManager();
  const module = new DummyModule('alpha');
  const events = [];
  eventBus.on('module:enabled', () => events.push('enabled'));
  eventBus.on('module:disabled', () => events.push('disabled'));
  manager.register(module);

  assert.equal(manager.enable('alpha'), true);
  assert.equal(module.enabled, true);
  assert.equal(module.status, 'enabled');

  assert.equal(manager.enable('alpha'), false);
  assert.equal(manager.toggle('alpha'), true);
  assert.equal(module.enabled, false);
  assert.equal(manager.toggle('alpha'), true);
  assert.equal(module.enabled, true);

  assert.equal(manager.disable('alpha'), true);
  assert.equal(module.enabled, false);
  assert.deepEqual(events, ['enabled', 'disabled', 'enabled', 'disabled']);
});

test('unknown module ids return false instead of throwing', () => {
  const { manager } = createManager();

  assert.equal(manager.enable('missing'), false);
  assert.equal(manager.disable('missing'), false);
  assert.equal(manager.toggle('missing'), false);
  assert.equal(manager.unregister('missing'), false);
  assert.equal(manager.getModule('missing'), null);
});

test('unavailable modules cannot be enabled', () => {
  const { manager } = createManager();
  const module = new DummyModule('disabled-feature', {
    available: false,
    unavailableReason: 'Not implemented.',
  });
  manager.register(module);

  assert.equal(manager.enable('disabled-feature'), false);
  assert.equal(module.enabled, false);
  assert.equal(module.status, 'unavailable');
});

test('enable errors roll back and do not affect other modules', () => {
  const { manager } = createManager();
  const broken = new DummyModule('broken', { failEnable: true });
  const healthy = new DummyModule('healthy');
  manager.register(broken);
  manager.register(healthy);

  assert.equal(manager.enable('broken'), false);
  assert.equal(broken.enabled, false);
  assert.equal(manager.enable('healthy'), true);
  assert.equal(healthy.enabled, true);
});

test('unregister disables, destroys, and removes settings', () => {
  const { manager, settings } = createManager();
  const module = new DummyModule('alpha');
  manager.register(module);
  manager.enable('alpha');

  assert.equal(settings.getModuleIds().includes('alpha'), true);
  assert.equal(manager.unregister('alpha'), true);
  assert.equal(manager.getModule('alpha'), null);
  assert.equal(settings.getModuleIds().includes('alpha'), false);
  assert.deepEqual(module.events, ['enable', 'disable', 'destroy']);
});

test('destroy tears down every registered module', () => {
  const { manager } = createManager();
  const first = new DummyModule('first');
  const second = new DummyModule('second');
  manager.register(first);
  manager.register(second);
  manager.enable('first');

  manager.destroy();

  assert.equal(manager.getModules().length, 0);
  assert.deepEqual(first.events, ['enable', 'disable', 'destroy']);
  assert.deepEqual(second.events, ['destroy']);
});
