/**
 * Logger.js - Leveled logging for every PikaX subsystem.
 *
 * All messages are prefixed with "[PikaX]" and a level tag. A logger can be
 * injected anywhere a dependency is accepted, which keeps tests quiet and lets
 * the console bundle use the browser console directly. The log level is
 * mutable at runtime through setLevel().
 */

const LEVELS = Object.freeze({
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
});

const DEFAULT_LEVEL = 'info';

/**
 * Returns true when the given value is a supported level name.
 */
function isLevel(value) {
  return Object.prototype.hasOwnProperty.call(LEVELS, value);
}

export class Logger {
  #level;
  #sink;

  /**
   * @param {object} [options]
   * @param {'debug'|'info'|'warn'|'error'} [options.level]
   * @param {Console} [options.sink] Console-like object receiving log calls.
   */
  constructor({ level = DEFAULT_LEVEL, sink = console } = {}) {
    this.#level = isLevel(level) ? level : DEFAULT_LEVEL;
    this.#sink = sink;
  }

  get level() {
    return this.#level;
  }

  /**
   * Changes the minimum level that will be written to the sink.
   */
  setLevel(level) {
    if (!isLevel(level)) {
      this.warn(`Unknown log level "${level}"; keeping "${this.#level}".`);
      return false;
    }
    this.#level = level;
    return true;
  }

  debug(...args) {
    this.#write('debug', args);
  }

  info(...args) {
    this.#write('info', args);
  }

  warn(...args) {
    this.#write('warn', args);
  }

  error(...args) {
    this.#write('error', args);
  }

  /**
   * Writes one formatted message when the level passes the threshold.
   * Sink failures are contained so logging can never break client logic.
   */
  #write(level, args) {
    if (LEVELS[level] < LEVELS[this.#level]) {
      return;
    }

    const method = level === 'debug' ? 'log' : level;
    const prefix = `[PikaX] [${level.toUpperCase()}]`;

    try {
      if (this.#sink && typeof this.#sink[method] === 'function') {
        this.#sink[method](prefix, ...args);
      }
    } catch {
      // A broken console sink must not interrupt gameplay or module logic.
    }
  }
}
