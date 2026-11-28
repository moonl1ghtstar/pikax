/**
 * logger.test.js - Verifies level filtering and the fixed PikaX prefix.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { Logger } from '../../src/pikax/core/Logger.js';

function createSink() {
  const entries = [];
  return {
    entries,
    sink: {
      log: (...args) => entries.push(['log', ...args]),
      info: (...args) => entries.push(['info', ...args]),
      warn: (...args) => entries.push(['warn', ...args]),
      error: (...args) => entries.push(['error', ...args]),
    },
  };
}

test('writes prefixed messages at or above the active level', () => {
  const { entries, sink } = createSink();
  const logger = new Logger({ level: 'info', sink });

  logger.debug('hidden');
  logger.info('hello');
  logger.warn('careful');
  logger.error('broken');

  assert.deepEqual(
    entries.map(([method]) => method),
    ['info', 'warn', 'error'],
  );
  assert.equal(entries[0][1], '[PikaX] [INFO]');
  assert.equal(entries[0][2], 'hello');
});

test('debug level enables debug output', () => {
  const { entries, sink } = createSink();
  const logger = new Logger({ level: 'debug', sink });

  logger.debug('details');
  assert.equal(entries[0][1], '[PikaX] [DEBUG]');
});

test('setLevel validates input', () => {
  const { sink } = createSink();
  const logger = new Logger({ sink });

  assert.equal(logger.setLevel('warn'), true);
  assert.equal(logger.level, 'warn');
  assert.equal(logger.setLevel('verbose'), false);
  assert.equal(logger.level, 'warn');
});
