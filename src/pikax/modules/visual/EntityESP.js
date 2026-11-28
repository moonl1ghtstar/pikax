/**
 * EntityESP.js - Visual overlay module for ball and players.
 *
 * Displays bounding boxes for the volleyball, player 1, and player 2,
 * tracers from the controlled player to the ball and opponent, and distances.
 * Rendering is handled by OverlayRenderer via an independent SVG overlay
 * aligned to the verified game canvas.
 *
 * The module activates only when the Pikachu Volleyball game canvas and state
 * are available.
 */

import { Module } from '../../core/Module.js';
import { OverlayRenderer } from '../../adapters/PikachuVolleyball/OverlayRenderer.js';
import { PlayerDetector } from './PlayerDetector.js';

const COLOR_PALETTE = ['#A78BFA', '#F4B860', '#34D399', '#60A5FA', '#F87171', '#FBBF24', '#FFFFFF'];

export class EntityESP extends Module {
  #renderer = null;
  #playerDetector = null;
  #animFrameId = null;
  #animWindow = null;

  constructor() {
    super({
      id: 'entity-esp',
      name: 'EntityESP',
      description: 'Displays ball and player bounding boxes, tracers, and distance.',
      category: 'Visual',
    });
  }

  get available() {
    if (!this.adapter) {
      return false;
    }
    const canvas = this.adapter.getCanvasElement();
    const capabilities = this.adapter.getCapabilities();
    return Boolean(canvas && capabilities?.state);
  }

  set available(_) {}

  get unavailableReason() {
    if (this.available) {
      return null;
    }
    return 'No verified Pikachu Volleyball game canvas or debug bridge connected.';
  }

  set unavailableReason(_) {}

  getSettingsSchema() {
    return {
      controlledPlayer: {
        type: 'string',
        default: 'auto',
        values: ['auto', 'player1', 'player2'],
        label: 'Controlled player',
      },
      showBallBox: {
        type: 'boolean',
        default: true,
        label: 'Show ball box',
      },
      showPlayer1Box: {
        type: 'boolean',
        default: true,
        label: 'Show player 1 box',
      },
      showOpponentBox: {
        type: 'boolean',
        default: true,
        label: 'Show opponent box',
      },
      showTracer: {
        type: 'boolean',
        default: true,
        label: 'Show tracer',
      },
      showDistance: {
        type: 'boolean',
        default: true,
        label: 'Show distance',
      },
      showLabels: {
        type: 'boolean',
        default: true,
        label: 'Show labels',
      },
      ballColor: {
        type: 'string',
        default: '#A78BFA',
        values: COLOR_PALETTE,
        label: 'Ball color',
      },
      player1Color: {
        type: 'string',
        default: '#34D399',
        values: COLOR_PALETTE,
        label: 'Player 1 color',
      },
      opponentColor: {
        type: 'string',
        default: '#F4B860',
        values: COLOR_PALETTE,
        label: 'Opponent color',
      },
      tracerColor: {
        type: 'string',
        default: '#34D399',
        values: COLOR_PALETTE,
        label: 'Tracer color',
      },
      selfOpponentTracerColor: {
        type: 'string',
        default: '#F87171',
        values: COLOR_PALETTE,
        label: 'Opp. tracer color',
      },
      lineWidth: {
        type: 'number',
        default: 1.5,
        min: 0.5,
        max: 4,
        step: 0.5,
        label: 'Line width',
      },
    };
  }

  getRenderer() {
    return this.#renderer;
  }

  getPlayerDetector() {
    return this.#playerDetector;
  }

  /**
   * Read-only diagnostic state exposing selected player and detection source.
   */
  getDetectionState() {
    if (this.#playerDetector && this.settings) {
      const manual = this.settings.get(this.id, 'controlledPlayer') ?? 'auto';
      this.#playerDetector.setManual(manual);
    }
    return (
      this.#playerDetector?.getDetection() ?? {
        player: null,
        source: 'unknown',
        confidence: 'low',
      }
    );
  }

  onEnable() {
    if (!this.available) {
      throw new Error('EntityESP requires a connected game bridge with canvas and state.');
    }

    if (this.#renderer) {
      this.#renderer.destroy();
      this.#renderer = null;
    }
    if (this.#playerDetector) {
      this.#playerDetector.destroy();
      this.#playerDetector = null;
    }

    const canvas = this.adapter.getCanvasElement();
    const doc = canvas?.ownerDocument ?? globalThis.document;
    const win = doc?.defaultView ?? globalThis.window ?? null;

    this.#animWindow = win;
    this.#playerDetector = new PlayerDetector({
      window: win,
      adapter: this.adapter,
    });

    this.#renderer = new OverlayRenderer({
      canvas,
      document: doc,
      window: win,
      settings: this.settings,
      moduleId: this.id,
      logger: this.logger,
    });

    this.#renderer.mount();

    const loop = () => {
      if (!this.#renderer) {
        return;
      }

      // Sync manual setting
      const manual = this.settings?.get(this.id, 'controlledPlayer') ?? 'auto';
      this.#playerDetector?.setManual(manual);

      const snapshot = this.adapter.getSnapshot();
      const detection = this.#playerDetector?.getDetection();

      this.#renderer.render(snapshot, detection);

      if (this.#animWindow && typeof this.#animWindow.requestAnimationFrame === 'function') {
        this.#animFrameId = this.#animWindow.requestAnimationFrame(loop);
      }
    };

    loop();
  }

  onDisable() {
    if (this.#animFrameId !== null && this.#animWindow && typeof this.#animWindow.cancelAnimationFrame === 'function') {
      this.#animWindow.cancelAnimationFrame(this.#animFrameId);
    }
    this.#animFrameId = null;
    this.#animWindow = null;

    if (this.#playerDetector) {
      this.#playerDetector.destroy();
      this.#playerDetector = null;
    }

    if (this.#renderer) {
      this.#renderer.destroy();
      this.#renderer = null;
    }
  }

  onDestroy() {
    this.onDisable();
  }
}
