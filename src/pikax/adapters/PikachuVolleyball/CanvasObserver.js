/**
 * CanvasObserver.js - Read-only observation of a canvas element.
 *
 * The observer never patches the canvas API, reads pixels, or draws anything.
 * It only stores a reference and reports dimensions, optionally notifying
 * listeners on window resize. Without a verified canvas from the host game it
 * stays unattached.
 */

export class CanvasObserver {
  #canvas = null;
  #window;
  #eventBus;
  #logger;
  #onResize;

  constructor({ window = globalThis.window ?? null, eventBus = null, logger = null } = {}) {
    this.#window = window;
    this.#eventBus = eventBus;
    this.#logger = logger;
    this.#onResize = () => this.#emitInfo();
  }

  get attached() {
    return this.#canvas !== null;
  }

  /**
   * Returns the observed canvas element without exposing or mutating it.
   * Overlay code uses this to align itself with the verified game canvas.
   */
  getCanvasElement() {
    return this.#canvas;
  }

  /**
   * Binds an existing canvas element. The caller is responsible for proving
   * that the element belongs to the game; this method does not search or guess.
   */
  attach(canvas) {
    if (this.#canvas) {
      this.#logger?.warn('CanvasObserver is already attached.');
      return false;
    }
    if (!canvas || typeof canvas.getContext !== 'function') {
      this.#logger?.warn('CanvasObserver.attach requires a canvas element.');
      return false;
    }

    this.#canvas = canvas;
    if (this.#window && typeof this.#window.addEventListener === 'function') {
      this.#window.addEventListener('resize', this.#onResize);
    }
    this.#emitInfo();
    return true;
  }

  /**
   * Returns a snapshot of the observed dimensions. Values come from the
   * element itself; no game state is inferred from them.
   */
  getInfo() {
    if (!this.#canvas) {
      return null;
    }

    return {
      width: Number(this.#canvas.width) || 0,
      height: Number(this.#canvas.height) || 0,
      clientWidth: Number(this.#canvas.clientWidth) || 0,
      clientHeight: Number(this.#canvas.clientHeight) || 0,
    };
  }

  detach() {
    if (!this.#canvas) {
      return false;
    }

    if (this.#window && typeof this.#window.removeEventListener === 'function') {
      this.#window.removeEventListener('resize', this.#onResize);
    }
    this.#canvas = null;
    return true;
  }

  destroy() {
    this.detach();
    this.#window = null;
    this.#eventBus = null;
    this.#logger = null;
  }

  #emitInfo() {
    const info = this.getInfo();
    if (info) {
      this.#eventBus?.emit('adapter:canvas', info);
    }
  }
}
