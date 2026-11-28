/**
 * CanvasDrawObserver.js - drawImage observer for Pikachu Volleyball.
 *
 * Primary strategy: install an own-property wrapper on the specific canvas 2D context
 * instance. This works when the game looks up `ctx.drawImage` on every call (the standard
 * case for the official Pikachu Volleyball website).
 *
 * Fallback strategy: when a renderer caches the drawImage method reference at startup
 * before our wrapper is installed, the own-property hook is bypassed. The fallback can be
 * engaged after-the-fact via enableProtoFallback(), which installs a scoped prototype-level
 * interceptor that only processes calls where `this === context`. All other contexts are
 * passed through with one identity check overhead. The prototype is fully restored on
 * destroy(). The fallback is never installed proactively; callers must opt in explicitly
 * when they have evidence that the own-property wrapper is not being reached.
 */

export const LOGICAL_WIDTH = 432;
export const LOGICAL_HEIGHT = 304;

export const PLAYER_FRAME_X = Object.freeze([2, 68, 134, 200, 266, 332, 398]);
export const PLAYER_FRAME_Y = Object.freeze([266, 332, 398, 464]);
export const BALL_FRAME_X = Object.freeze([88, 130, 172, 214, 256, 298]);
export const BALL_FRAME_Y = 158;

export const BALL_SIZE = 40;
export const PLAYER_SIZE = 64;

export const DEFAULT_FRESHNESS_MS = 250;

const PLAYER_X_SET = new Set(PLAYER_FRAME_X);
const PLAYER_Y_SET = new Set(PLAYER_FRAME_Y);
const BALL_X_SET = new Set(BALL_FRAME_X);

/**
 * Returns true if the source coordinates match a verified ball sprite frame.
 */
function isBallSprite(sx, sy, sWidth, sHeight) {
  return (
    sWidth === BALL_SIZE &&
    sHeight === BALL_SIZE &&
    sy === BALL_FRAME_Y &&
    BALL_X_SET.has(sx)
  );
}

/**
 * Returns true if the source coordinates match a verified player sprite frame.
 */
function isPlayerSprite(sx, sy, sWidth, sHeight) {
  return (
    sWidth === PLAYER_SIZE &&
    sHeight === PLAYER_SIZE &&
    PLAYER_Y_SET.has(sy) &&
    PLAYER_X_SET.has(sx)
  );
}

export class CanvasDrawObserver {
  #canvas = null;
  #context = null;
  #freshnessThreshold;
  #logger;
  #attached = false;

  #hadOwnProperty = false;
  #originalDescriptor = null;
  #originalDrawImage = null;

  // Prototype-level fallback fields (used only when own-property is bypassed by cached refs)
  #protoFallbackActive = false;
  #originalProtoDrawImage = null;

  #spriteSheet = null;

  #ball = null;
  #ballTimestamp = 0;

  #player1 = null;
  #player1Timestamp = 0;

  #player2 = null;
  #player2Timestamp = 0;

  /**
   * @param {object} [options]
   * @param {HTMLCanvasElement} [options.canvas]
   * @param {number} [options.freshnessThreshold] Freshness window in ms (default 250).
   * @param {object} [options.logger]
   */
  constructor({ canvas = null, freshnessThreshold = DEFAULT_FRESHNESS_MS, logger = null } = {}) {
    this.#freshnessThreshold = freshnessThreshold;
    this.#logger = logger;

    if (canvas) {
      this.attach(canvas);
    }
  }

  get attached() {
    return this.#attached;
  }

  getCanvasElement() {
    return this.#canvas;
  }

  getFreshnessThreshold() {
    return this.#freshnessThreshold;
  }

  setFreshnessThreshold(ms) {
    if (Number.isFinite(ms) && ms > 0) {
      this.#freshnessThreshold = ms;
    }
  }

  /**
   * Attaches instrumentation to the canvas 2D context by installing an own-property
   * wrapper on the specific context instance. The wrapper intercepts `ctx.drawImage(...)`
   * calls to observe sprite draws without modifying the prototype or any other context.
   *
   * If instance-level interception is not supported (own property not reflected), throws
   * rather than silently falling back to global prototype patching. Call enableProtoFallback()
   * afterwards only when there is evidence that a renderer has cached the drawImage
   * reference before this method was called.
   */
  attach(canvas) {
    if (this.#attached) {
      this.#logger?.warn('CanvasDrawObserver is already attached.');
      return false;
    }

    if (!canvas || typeof canvas.getContext !== 'function') {
      throw new TypeError('CanvasDrawObserver requires a canvas element.');
    }

    const context = canvas.getContext('2d');
    if (!context || typeof context.drawImage !== 'function') {
      throw new Error('Canvas 2D context is not available.');
    }

    const hadOwnProperty = Object.prototype.hasOwnProperty.call(context, 'drawImage');
    const originalDescriptor = hadOwnProperty
      ? Object.getOwnPropertyDescriptor(context, 'drawImage')
      : null;
    const originalDrawImage = context.drawImage;

    this.#canvas = canvas;
    this.#context = context;
    this.#hadOwnProperty = hadOwnProperty;
    this.#originalDescriptor = originalDescriptor;
    this.#originalDrawImage = originalDrawImage;

    const self = this;
    const wrapper = function drawImage(...args) {
      const result = originalDrawImage.apply(this, args);
      self.#handleDrawImage(this, args);
      return result;
    };

    try {
      Object.defineProperty(context, 'drawImage', {
        value: wrapper,
        writable: true,
        configurable: true,
        enumerable: originalDescriptor?.enumerable ?? true,
      });

      if (context.drawImage !== wrapper) {
        throw new Error('Instance-level interception failed: own property was not applied.');
      }
    } catch (err) {
      this.#cleanupFields();
      throw new Error(`Failed to install own-property drawImage wrapper on context: ${err.message}`);
    }

    this.#attached = true;
    return true;
  }

  /**
   * Optionally engages a scoped prototype-level fallback interceptor for renderers that
   * cache the drawImage method reference before our own-property wrapper is installed.
   *
   * Call this only when there is evidence that the own-property wrapper is not being
   * reached (e.g. a renderer that cached `ctx.drawImage` before attach()). Only calls
   * where `this` is exactly our tracked context instance are processed — no other context
   * is ever affected. The prototype modification is fully reversed by detach().
   *
   * Returns true if the fallback was newly installed, false if already active or if
   * the observer is not attached.
   */
  enableProtoFallback() {
    if (!this.#attached || !this.#context) {
      return false;
    }
    if (this.#protoFallbackActive) {
      return false;
    }
    this.#installProtoFallback(this.#context, this.#originalDrawImage);
    return this.#protoFallbackActive;
  }

  /**
   * Installs a scoped prototype-level interceptor as a fallback for renderers that
   * cache the drawImage method reference before our own-property wrapper is installed.
   * Only calls where `this` is exactly our tracked context are processed.
   */
  #installProtoFallback(context, originalDrawImage) {
    const proto = Object.getPrototypeOf(context);
    if (!proto || typeof proto.drawImage !== 'function') {
      return;
    }

    // Don't double-patch if already patched by another instance (not expected in normal use)
    if (Object.prototype.hasOwnProperty.call(proto, '__pikaxObserver')) {
      return;
    }

    const self = this;
    const protoOriginal = proto.drawImage;

    function protoWrapper(...args) {
      // Only intercept calls from our specific context instance.
      // All other contexts are passed through without any overhead beyond this check.
      if (this === context) {
        const result = originalDrawImage.apply(this, args);
        self.#handleDrawImage(this, args);
        return result;
      }
      return protoOriginal.apply(this, args);
    }

    // Mark so we can find and remove it later
    Object.defineProperty(proto, '__pikaxObserver', {
      value: true,
      configurable: true,
      enumerable: false,
      writable: false,
    });

    Object.defineProperty(proto, 'drawImage', {
      value: protoWrapper,
      writable: true,
      configurable: true,
      enumerable: false,
    });

    this.#protoFallbackActive = true;
    this.#originalProtoDrawImage = protoOriginal;
  }

  /**
   * High-performance drawImage interception handler.
   */
  #handleDrawImage(context, args) {
    // 9-argument form: drawImage(image, sx, sy, sWidth, sHeight, dx, dy, dWidth, dHeight)
    if (args.length < 9) {
      return;
    }

    const image = args[0];
    const sx = args[1];
    const sy = args[2];
    const sWidth = args[3];
    const sHeight = args[4];

    // Fast-path: reject calls where image is known not to be the sprite sheet
    if (this.#spriteSheet !== null && image !== this.#spriteSheet) {
      return;
    }

    // Fast-path: numeric comparison on sprite dimensions
    if (
      (sWidth !== BALL_SIZE || sHeight !== BALL_SIZE) &&
      (sWidth !== PLAYER_SIZE || sHeight !== PLAYER_SIZE)
    ) {
      return;
    }

    const isBall = isBallSprite(sx, sy, sWidth, sHeight);
    const isPlayer = !isBall && isPlayerSprite(sx, sy, sWidth, sHeight);

    if (!isBall && !isPlayer) {
      return;
    }

    // Cache recognized sprite sheet reference
    if (this.#spriteSheet === null) {
      this.#spriteSheet = image;
    }

    const dx = args[5];
    const dy = args[6];
    const dWidth = args[7];
    const dHeight = args[8];

    // Apply canvas transformation matrix
    const matrix =
      typeof context.getTransform === 'function'
        ? context.getTransform()
        : { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };

    const x0 = dx;
    const y0 = dy;
    const x1 = dx + dWidth;
    const y1 = dy + dHeight;

    const p1x = matrix.a * x0 + matrix.c * y0 + matrix.e;
    const p1y = matrix.b * x0 + matrix.d * y0 + matrix.f;
    const p2x = matrix.a * x1 + matrix.c * y0 + matrix.e;
    const p2y = matrix.b * x1 + matrix.d * y0 + matrix.f;
    const p3x = matrix.a * x1 + matrix.c * y1 + matrix.e;
    const p3y = matrix.b * x1 + matrix.d * y1 + matrix.f;
    const p4x = matrix.a * x0 + matrix.c * y1 + matrix.e;
    const p4y = matrix.b * x0 + matrix.d * y1 + matrix.f;

    const minBackingX = Math.min(p1x, p2x, p3x, p4x);
    const maxBackingX = Math.max(p1x, p2x, p3x, p4x);
    const minBackingY = Math.min(p1y, p2y, p3y, p4y);
    const maxBackingY = Math.max(p1y, p2y, p3y, p4y);

    const scaleX = (this.#canvas.width || 864) / LOGICAL_WIDTH;
    const scaleY = (this.#canvas.height || 608) / LOGICAL_HEIGHT;

    const minLogicalX = minBackingX / scaleX;
    const maxLogicalX = maxBackingX / scaleX;
    const minLogicalY = minBackingY / scaleY;
    const maxLogicalY = maxBackingY / scaleY;

    const centerX = (minLogicalX + maxLogicalX) / 2;
    const centerY = (minLogicalY + maxLogicalY) / 2;
    const width = maxLogicalX - minLogicalX;
    const height = maxLogicalY - minLogicalY;

    const now =
      typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now()
        : Date.now();

    if (isBall) {
      this.#ball = {
        x: centerX,
        y: centerY,
        width: Math.round(width) || BALL_SIZE,
        height: Math.round(height) || BALL_SIZE,
        vx: null,
        vy: null,
      };
      this.#ballTimestamp = now;
    } else {
      const player = {
        x: centerX,
        y: centerY,
        width: Math.round(width) || PLAYER_SIZE,
        height: Math.round(height) || PLAYER_SIZE,
      };

      // Determine side: center X < 216 is player1 (left), center X >= 216 is player2 (right)
      if (centerX < LOGICAL_WIDTH / 2) {
        this.#player1 = player;
        this.#player1Timestamp = now;
      } else {
        this.#player2 = player;
        this.#player2Timestamp = now;
      }
    }
  }

  /**
   * Returns a normalized game state snapshot compatible with GameAdapter.
   */
  getSnapshot() {
    const now =
      typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now()
        : Date.now();

    const ballFresh =
      this.#ball !== null && now - this.#ballTimestamp <= this.#freshnessThreshold;
    const p1Fresh =
      this.#player1 !== null && now - this.#player1Timestamp <= this.#freshnessThreshold;
    const p2Fresh =
      this.#player2 !== null && now - this.#player2Timestamp <= this.#freshnessThreshold;

    const gameActive = ballFresh && p1Fresh && p2Fresh;

    return {
      gameActive,
      timestamp: now,
      ball: ballFresh ? { ...this.#ball } : null,
      players:
        p1Fresh || p2Fresh
          ? {
              player1: p1Fresh ? { ...this.#player1 } : null,
              player2: p2Fresh ? { ...this.#player2 } : null,
            }
          : null,
    };
  }

  /**
   * Restores original drawImage on the context instance and cleans up.
   */
  detach() {
    if (!this.#attached) {
      return false;
    }

    if (this.#context) {
      if (this.#hadOwnProperty && this.#originalDescriptor) {
        Object.defineProperty(this.#context, 'drawImage', this.#originalDescriptor);
      } else {
        delete this.#context.drawImage;
      }
    }

    // Remove prototype fallback if installed
    if (this.#protoFallbackActive && this.#context) {
      const proto = Object.getPrototypeOf(this.#context);
      if (proto && Object.prototype.hasOwnProperty.call(proto, '__pikaxObserver')) {
        // Restore original prototype drawImage
        Object.defineProperty(proto, 'drawImage', {
          value: this.#originalProtoDrawImage,
          writable: true,
          configurable: true,
          enumerable: false,
        });
        delete proto.__pikaxObserver;
      }
    }

    this.#cleanupFields();
    this.#attached = false;
    return true;
  }

  destroy() {
    this.detach();
  }

  #cleanupFields() {
    this.#canvas = null;
    this.#context = null;
    this.#hadOwnProperty = false;
    this.#originalDescriptor = null;
    this.#originalDrawImage = null;
    this.#protoFallbackActive = false;
    this.#originalProtoDrawImage = null;
    this.#spriteSheet = null;
    this.#ball = null;
    this.#ballTimestamp = 0;
    this.#player1 = null;
    this.#player1Timestamp = 0;
    this.#player2 = null;
    this.#player2Timestamp = 0;
  }
}
