/**
 * GameAdapter.js - Boundary between PikaX and an unverified host game.
 *
 * The adapter accepts only data that an external integration explicitly
 * provides: a canvas reference, an input target, a physics model, and a state
 * provider. It never reads undeclared globals, patches rendering, or guesses
 * sprite coordinates. When no provider is attached the snapshot reports
 * connected: false so modules and the GUI show an honest unavailable state.
 *
 * updateState() validates ball and player data and broadcasts "adapter:state"
 * for read-only modules. getSnapshot() can also poll a state provider. The
 * adapter keeps the verified canvas reference available for overlays but never
 * draws on it or mutates game state.
 */

import { CanvasObserver } from './CanvasObserver.js';
import { CanvasDrawObserver } from './CanvasDrawObserver.js';
import { InputController } from './InputController.js';

/**
 * Validates and normalizes a ball observation. x and y are mandatory finite
 * numbers; velocity and radius are optional and become null when absent.
 * Sprite width/height are added only when the provider supplies both, which
 * keeps older ball-only integrations byte-compatible with their old snapshots.
 */
function normalizeBall(rawBall) {
  if (!rawBall || typeof rawBall !== 'object') {
    return null;
  }

  if (!Number.isFinite(rawBall.x) || !Number.isFinite(rawBall.y)) {
    return null;
  }

  const ball = {
    x: rawBall.x,
    y: rawBall.y,
    vx: Number.isFinite(rawBall.vx) ? rawBall.vx : null,
    vy: Number.isFinite(rawBall.vy) ? rawBall.vy : null,
    radius: Number.isFinite(rawBall.radius) ? rawBall.radius : null,
  };

  if (typeof rawBall.width !== 'undefined' || typeof rawBall.height !== 'undefined') {
    if (!isPositiveSize(rawBall.width) || !isPositiveSize(rawBall.height)) {
      return null;
    }
    ball.width = rawBall.width;
    ball.height = rawBall.height;
  }

  return ball;
}

/**
 * Returns true for a finite number greater than zero.
 */
function isPositiveSize(value) {
  return Number.isFinite(value) && value > 0;
}

/**
 * Validates one player observation. Coordinates are sprite centers and width
 * and height are required so overlay geometry is never guessed. Optional
 * metadata becomes null when absent or of the wrong type.
 */
function normalizePlayer(rawPlayer) {
  if (!rawPlayer || typeof rawPlayer !== 'object') {
    return null;
  }

  if (!Number.isFinite(rawPlayer.x) || !Number.isFinite(rawPlayer.y)) {
    return null;
  }

  if (!isPositiveSize(rawPlayer.width) || !isPositiveSize(rawPlayer.height)) {
    return null;
  }

  return {
    x: rawPlayer.x,
    y: rawPlayer.y,
    width: rawPlayer.width,
    height: rawPlayer.height,
    state: Number.isFinite(rawPlayer.state) ? rawPlayer.state : null,
    isComputer: typeof rawPlayer.isComputer === 'boolean' ? rawPlayer.isComputer : null,
  };
}

/**
 * Normalizes the players container. Invalid individual entries are dropped;
 * when neither player is usable the container itself becomes null.
 */
function normalizePlayers(rawPlayers) {
  if (!rawPlayers || typeof rawPlayers !== 'object') {
    return null;
  }

  const player1 = normalizePlayer(rawPlayers.player1);
  const player2 = normalizePlayer(rawPlayers.player2);

  if (!player1 && !player2) {
    return null;
  }

  return { player1, player2 };
}

/**
 * Keeps an explicit boolean and defaults to true when a legacy provider omits
 * the field, because a delivered ball state has always meant live game data.
 */
function normalizeGameActive(value) {
  return typeof value === 'boolean' ? value : true;
}

/**
 * Validates a physics model supplied by an integration. The adapter does not
 * provide a default model because the original game's constants are unknown.
 */
function normalizePhysics(rawPhysics) {
  if (!rawPhysics || typeof rawPhysics !== 'object') {
    return null;
  }

  if (!Number.isFinite(rawPhysics.gravity)) {
    return null;
  }

  return {
    gravity: rawPhysics.gravity,
    ballRadius: Number.isFinite(rawPhysics.ballRadius) ? rawPhysics.ballRadius : null,
    floorY: Number.isFinite(rawPhysics.floorY) ? rawPhysics.floorY : null,
    source: typeof rawPhysics.source === 'string' ? rawPhysics.source : 'external',
  };
}

export class GameAdapter {
  #logger;
  #eventBus;
  #document;
  #canvasObserver;
  #inputController;
  #drawObserver = null;
  #stateProvider = null;
  #physics = null;
  #attached = false;
  #state = null;
  #gameActive = false;
  #lastUpdatedAt = null;

  /**
   * @param {object} [options]
   * @param {Document} [options.document] Used only for read-only canvas scans.
   */
  constructor({ logger = null, eventBus = null, document = globalThis.document ?? null } = {}) {
    this.#logger = logger;
    this.#eventBus = eventBus;
    this.#document = document;
    this.#canvasObserver = new CanvasObserver({ window: document?.defaultView ?? null, eventBus, logger });
    this.#inputController = new InputController({ eventBus, logger });
  }

  get attached() {
    return this.#attached;
  }

  /**
   * Attaches explicit integration points. Every option is optional; missing
   * capabilities remain unavailable rather than being simulated.
   */
  attach({ canvas = null, inputTarget = null, physics = null, stateProvider = null, drawObserver = false } = {}) {
    if (this.#attached) {
      this.#logger?.warn('GameAdapter is already attached.');
      return false;
    }

    if (canvas) {
      this.#canvasObserver.attach(canvas);
      if (drawObserver) {
        try {
          this.#drawObserver = new CanvasDrawObserver({ canvas, logger: this.#logger });
          this.#stateProvider = () => this.#drawObserver.getSnapshot();
        } catch (error) {
          this.#logger?.error('Failed to attach CanvasDrawObserver.', error);
        }
      }
    }
    if (inputTarget) {
      this.#inputController.attach(inputTarget);
    }
    if (physics) {
      const normalized = normalizePhysics(physics);
      if (normalized) {
        this.#physics = normalized;
      } else {
        this.#logger?.warn('Ignoring invalid physics model; gravity must be finite.');
      }
    }
    if (stateProvider) {
      if (typeof stateProvider === 'function') {
        this.#stateProvider = stateProvider;
      } else {
        this.#logger?.warn('Ignoring state provider that is not a function.');
      }
    }

    this.#attached = true;
    this.#eventBus?.emit('adapter:attached', this.getCapabilities());
    return true;
  }

  /**
   * Attaches native game canvas and instruments drawImage via CanvasDrawObserver.
   */
  attachNative(canvas) {
    return this.attach({ canvas, drawObserver: true });
  }

  /**
   * Scans the document for canvas elements without binding to them. Integrators
   * can use the result to choose the correct game canvas explicitly.
   */
  detectCanvases() {
    if (!this.#document || typeof this.#document.querySelectorAll !== 'function') {
      return [];
    }
    return [...this.#document.querySelectorAll('canvas')];
  }

  /**
   * Accepts an external state update, validates it, caches it, and broadcasts
   * it. Returns false when the payload is unusable.
   */
  updateState(rawState) {
    if (!rawState || typeof rawState !== 'object') {
      this.#logger?.warn('Ignoring empty adapter state.');
      return false;
    }

    const ball = normalizeBall(rawState.ball);
    if (!ball) {
      this.#logger?.warn('Ignoring adapter state without a valid ball position.');
      return false;
    }

    this.#state = { ball, players: normalizePlayers(rawState.players) };
    this.#gameActive = normalizeGameActive(rawState.gameActive);
    this.#lastUpdatedAt = Number.isFinite(rawState.timestamp) ? rawState.timestamp : Date.now();
    this.#eventBus?.emit('adapter:state', this.getSnapshot());
    return true;
  }

  /**
   * Returns the current normalized snapshot. If a provider exists it is polled
   * here; provider failures are logged and the last known state is kept.
   */
  getSnapshot() {
    if (this.#stateProvider) {
      try {
        const provided = this.#stateProvider();
        if (provided) {
          const ball = normalizeBall(provided.ball);
          if (ball) {
            this.#state = { ball, players: normalizePlayers(provided.players) };
            this.#gameActive = normalizeGameActive(provided.gameActive);
            this.#lastUpdatedAt = Number.isFinite(provided.timestamp)
              ? provided.timestamp
              : Date.now();
          } else {
            this.#state = null;
            this.#gameActive = false;
            this.#lastUpdatedAt = Number.isFinite(provided.timestamp)
              ? provided.timestamp
              : Date.now();
          }
        }
      } catch (error) {
        this.#logger?.error('State provider failed.', error);
      }
    }

    const capabilities = this.getCapabilities();
    return {
      // "connected" means a validated ball state exists. Merely registering a
      // provider is a capability, not proof that usable game data arrived.
      connected: this.#state !== null,
      stateSource: this.#stateProvider
        ? 'provider'
        : this.#state
          ? 'external'
          : 'unavailable',
      ball: this.#state ? { ...this.#state.ball } : null,
      players: this.#copyPlayers(),
      gameActive: this.#state !== null ? this.#gameActive : false,
      updatedAt: this.#lastUpdatedAt,
      capabilities,
    };
  }

  /**
   * Returns a defensive copy of normalized player data, or null when the
   * provider has not supplied any usable player observation.
   */
  #copyPlayers() {
    const players = this.#state?.players;
    if (!players) {
      return null;
    }

    return {
      player1: players.player1 ? { ...players.player1 } : null,
      player2: players.player2 ? { ...players.player2 } : null,
    };
  }

  /**
   * Reports which integration surfaces are actually available.
   */
  getCapabilities() {
    return {
      canvas: this.#canvasObserver.attached,
      input: this.#inputController.attached,
      state: Boolean(this.#stateProvider || this.#state || this.#drawObserver),
      physics: this.#physics !== null,
    };
  }

  getPhysics() {
    return this.#physics ? { ...this.#physics } : null;
  }

  getCanvasInfo() {
    return this.#canvasObserver.getInfo();
  }

  /**
   * Exposes the attached canvas for read-only overlay alignment. The adapter
   * never draws on or reconfigures this element.
   */
  getCanvasElement() {
    return this.#canvasObserver.getCanvasElement();
  }

  isKeyDown(code) {
    return this.#inputController.isDown(code);
  }

  getPressedKeys() {
    return this.#inputController.getPressedKeys();
  }

  destroy() {
    const wasAttached = this.#attached;
    if (this.#drawObserver) {
      this.#drawObserver.destroy();
      this.#drawObserver = null;
    }
    this.#canvasObserver.destroy();
    this.#inputController.destroy();
    this.#stateProvider = null;
    this.#physics = null;
    this.#state = null;
    this.#gameActive = false;
    this.#lastUpdatedAt = null;
    this.#attached = false;
    if (wasAttached) {
      this.#eventBus?.emit('adapter:detached');
    }
    this.#eventBus = null;
    this.#logger = null;
    this.#document = null;
  }
}
