/**
 * event-bus.test.js - Verifies subscription lifecycle and error isolation.
 *
 * The tests exercise on/once/off/emit/removeAllListeners directly against
 * EventBus. A throwing listener must not prevent later listeners from running.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { EventBus } from '../../src/pikax/core/EventBus.js';

test('on and emit deliver data to subscribers', () => {
  const bus = new EventBus();
  const received = [];
  bus.on('ping', (value) => received.push(value));

  assert.equal(bus.emit('ping', 42), 1);
  assert.deepEqual(received, [42]);
  assert.equal(bus.listenerCount('ping'), 1);
});

test('unsubscribe function removes exactly one listener', () => {
  const bus = new EventBus();
  const received = [];
  const first = bus.on('tick', () => received.push('first'));
  bus.on('tick', () => received.push('second'));

  assert.equal(first(), true);
  assert.equal(first(), false);
  bus.emit('tick');

  assert.deepEqual(received, ['second']);
});

test('off removes a listener and supports clearing an event', () => {
  const bus = new EventBus();
  const callback = () => {};
  bus.on('a', callback);
  bus.on('a', () => {});
  bus.on('b', () => {});

  assert.equal(bus.off('a', callback), true);
  assert.equal(bus.listenerCount('a'), 1);
  assert.equal(bus.off('a'), true);
  assert.equal(bus.listenerCount('a'), 0);
  assert.equal(bus.listenerCount('b'), 1);
});

test('once listeners run only once', () => {
  const bus = new EventBus();
  let calls = 0;
  bus.once('ready', () => {
    calls += 1;
  });

  bus.emit('ready');
  bus.emit('ready');

  assert.equal(calls, 1);
  assert.equal(bus.listenerCount('ready'), 0);
});

test('throwing listeners are isolated and logged', () => {
  const messages = [];
  const logger = { error: (...args) => messages.push(args) };
  const bus = new EventBus({ logger });
  const received = [];

  bus.on('event', () => {
    throw new Error('broken listener');
  });
  bus.on('event', () => received.push('ok'));

  assert.equal(bus.emit('event'), 1);
  assert.deepEqual(received, ['ok']);
  assert.equal(messages.length, 1);
});

test('removeAllListeners clears one or every event', () => {
  const bus = new EventBus();
  bus.on('a', () => {});
  bus.on('b', () => {});
  bus.removeAllListeners('a');

  assert.equal(bus.listenerCount('a'), 0);
  assert.equal(bus.listenerCount('b'), 1);

  bus.removeAllListeners();
  assert.equal(bus.listenerCount(), 0);
});

test('invalid subscriptions are rejected', () => {
  const bus = new EventBus();
  assert.throws(() => bus.on('', () => {}), TypeError);
  assert.throws(() => bus.on('event', null), TypeError);
});
