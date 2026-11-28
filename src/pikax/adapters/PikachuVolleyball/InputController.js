/**
 * InputController.js - Passive keyboard observation for PikaX.
 *
 * The controller only listens to keydown and keyup on an explicitly provided
 * target and exposes the pressed-key set. It never synthesizes or replays
 * input, and it does not preventDefault or alter game controls. Automatic
 * input is intentionally out of scope.
 */

export class InputController {
  #target = null;
  #eventBus;
  #logger;
  #pressed = new Set();
  #onKeyDown;
  #onKeyUp;

  constructor({ eventBus = null, logger = null } = {}) {
    this.#eventBus = eventBus;
    this.#logger = logger;
    this.#onKeyDown = (event) => this.#handle(event, true);
    this.#onKeyUp = (event) => this.#handle(event, false);
  }

  get attached() {
    return this.#target !== null;
  }

  /**
   * Binds observation to a keyboard event target such as window or document.
   */
  attach(target) {
    if (this.#target) {
      this.#logger?.warn('InputController is already attached.');
      return false;
    }
    if (!target || typeof target.addEventListener !== 'function') {
      this.#logger?.warn('InputController.attach requires an event target.');
      return false;
    }

    this.#target = target;
    target.addEventListener('keydown', this.#onKeyDown);
    target.addEventListener('keyup', this.#onKeyUp);
    return true;
  }

  isDown(code) {
    return this.#pressed.has(code);
  }

  getPressedKeys() {
    return [...this.#pressed];
  }

  detach() {
    if (!this.#target) {
      return false;
    }

    this.#target.removeEventListener('keydown', this.#onKeyDown);
    this.#target.removeEventListener('keyup', this.#onKeyUp);
    this.#pressed.clear();
    this.#target = null;
    return true;
  }

  destroy() {
    this.detach();
    this.#eventBus = null;
    this.#logger = null;
  }

  /**
   * Records a key transition and forwards a passive event to the bus.
   */
  #handle(event, down) {
    const code = event?.code || event?.key;
    if (typeof code !== 'string' || code.length === 0) {
      return;
    }

    if (down) {
      this.#pressed.add(code);
    } else {
      this.#pressed.delete(code);
    }

    this.#eventBus?.emit('adapter:input', {
      type: down ? 'keydown' : 'keyup',
      code,
      repeat: Boolean(event.repeat),
      trusted: Boolean(event.isTrusted),
    });
  }
}
