/**
 * EventBus.js - Internal publish/subscribe channel for PikaX.
 *
 * Listeners are stored per event in insertion order. Subscriptions return an
 * unsubscribe function, and once() listeners remove themselves before they are
 * invoked. Emitting isolates listener failures: one faulty module cannot stop
 * other listeners or the client. destroy() is handled by Client through
 * removeAllListeners().
 */

export class EventBus {
  #listeners = new Map();
  #logger;

  /**
   * @param {object} [options]
   * @param {import('./Logger.js').Logger} [options.logger]
   */
  constructor({ logger = null } = {}) {
    this.#logger = logger;
  }

  /**
   * Subscribes a callback and returns an idempotent unsubscribe function.
   */
  on(event, callback) {
    return this.#subscribe(event, callback, false);
  }

  /**
   * Subscribes a callback that is removed after its first invocation.
   */
  once(event, callback) {
    return this.#subscribe(event, callback, true);
  }

  /**
   * Removes one callback, or every callback for the event when omitted.
   */
  off(event, callback) {
    if (typeof event !== 'string' || event.length === 0) {
      throw new TypeError('EventBus.off requires a non-empty event name.');
    }

    const records = this.#listeners.get(event);
    if (!records) {
      return false;
    }

    if (typeof callback === 'undefined') {
      this.#listeners.delete(event);
      return true;
    }

    if (typeof callback !== 'function') {
      throw new TypeError('EventBus.off requires a function callback.');
    }

    for (const record of records) {
      if (record.callback === callback || record.original === callback) {
        records.delete(record);
        if (records.size === 0) {
          this.#listeners.delete(event);
        }
        return true;
      }
    }

    return false;
  }

  /**
   * Invokes every listener for the event and returns the number of listeners
   * that completed without throwing.
   */
  emit(event, data) {
    if (typeof event !== 'string' || event.length === 0) {
      throw new TypeError('EventBus.emit requires a non-empty event name.');
    }

    const records = this.#listeners.get(event);
    if (!records || records.size === 0) {
      return 0;
    }

    let delivered = 0;
    for (const record of [...records]) {
      if (record.once) {
        records.delete(record);
        if (records.size === 0) {
          this.#listeners.delete(event);
        }
      }

      try {
        record.callback(data);
        delivered += 1;
      } catch (error) {
        this.#logger?.error(`Listener for "${event}" failed.`, error);
      }
    }

    return delivered;
  }

  /**
   * Removes listeners for one event, or all events when called without an
   * argument. Used during client shutdown to prevent memory leaks.
   */
  removeAllListeners(event) {
    if (typeof event === 'undefined') {
      this.#listeners.clear();
      return;
    }

    this.#listeners.delete(event);
  }

  /**
   * Returns the number of listeners for one event or for the whole bus.
   */
  listenerCount(event) {
    if (typeof event === 'undefined') {
      let total = 0;
      for (const records of this.#listeners.values()) {
        total += records.size;
      }
      return total;
    }

    return this.#listeners.get(event)?.size ?? 0;
  }

  #subscribe(event, callback, once) {
    if (typeof event !== 'string' || event.length === 0) {
      throw new TypeError('EventBus subscription requires a non-empty event name.');
    }
    if (typeof callback !== 'function') {
      throw new TypeError('EventBus subscription requires a function callback.');
    }

    const record = { callback, original: callback, once };
    const records = this.#listeners.get(event);

    if (records) {
      records.add(record);
    } else {
      this.#listeners.set(event, new Set([record]));
    }

    let active = true;
    return () => {
      if (!active) {
        return false;
      }
      active = false;
      return this.off(event, callback);
    };
  }
}
