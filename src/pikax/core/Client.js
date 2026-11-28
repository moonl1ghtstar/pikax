/**
 * Client.js - PikaX lifecycle owner.
 *
 * initialize() builds the logger, settings, event bus, module manager, game
 * adapter, default modules, and (when a document and factory are available) the
 * ClickGUI. It is idempotent and rolls back partial construction on failure.
 * destroy() tears down the GUI, modules, adapter, settings, and listeners so a
 * later initialize() starts from a clean state.
 *
 * The Client deliberately does not import the GUI implementation. The public
 * entry point injects a GUI factory, which keeps core tests free of DOM and CSS
 * concerns and keeps game-independent core code portable.
 */

import { Logger } from './Logger.js';
import { EventBus } from './EventBus.js';
import { Settings } from './Settings.js';
import { ModuleManager } from './ModuleManager.js';
import { GameAdapter } from '../adapters/PikachuVolleyball/GameAdapter.js';
import { createDefaultModules } from '../modules/index.js';

export class Client {
  #options;
  #initialized = false;
  #logger = null;
  #eventBus = null;
  #settings = null;
  #moduleManager = null;
  #adapter = null;
  #gui = null;
  #mutationObserver = null;

  /**
   * @param {object} [options]
   * @param {Document} [options.document] Browser document; enables GUI creation.
   * @param {Window} [options.window] Browser window passed to the GUI factory.
   * @param {Function} [options.guiFactory] Receives GUI context and returns a GUI.
   * @param {import('./Logger.js').Logger} [options.logger] Pre-built logger.
   * @param {'debug'|'info'|'warn'|'error'} [options.logLevel]
   * @param {Storage} [options.storage] Settings storage override.
   */
  constructor(options = {}) {
    this.#options = options;
  }

  get isInitialized() {
    return this.#initialized;
  }

  getLogger() {
    return this.#logger;
  }

  getEventBus() {
    return this.#eventBus;
  }

  getSettings() {
    return this.#settings;
  }

  getModuleManager() {
    return this.#moduleManager;
  }

  getAdapter() {
    return this.#adapter;
  }

  getGUI() {
    return this.#gui;
  }

  /**
   * Starts the client. Returns false when already initialized.
   */
  initialize() {
    if (this.#initialized) {
      this.#logger?.warn('Client is already initialized.');
      return false;
    }

    const document = this.#options.document ?? null;
    const window = this.#options.window ?? document?.defaultView ?? null;

    this.#initialized = true;

    try {
      this.#logger =
        this.#options.logger ??
        new Logger({ level: this.#options.logLevel ?? 'info' });
      this.#eventBus = new EventBus({ logger: this.#logger });
      this.#settings = new Settings({ storage: this.#options.storage, logger: this.#logger });

      this.#adapter = new GameAdapter({
        logger: this.#logger,
        eventBus: this.#eventBus,
        document,
      });

      if (!this.#connectBridge(window)) {
        this.#connectNativeGame(document);
      }

      this.#moduleManager = new ModuleManager({
        eventBus: this.#eventBus,
        settings: this.#settings,
        logger: this.#logger,
        adapter: this.#adapter,
        client: this,
      });

      for (const module of createDefaultModules()) {
        this.#moduleManager.register(module);
      }

      // Load after schemas are registered; Settings can only apply persisted
      // values to known module keys.
      this.#settings.load();

      if (document && typeof this.#options.guiFactory === 'function') {
        this.#gui = this.#options.guiFactory({
          document,
          window,
          moduleManager: this.#moduleManager,
          settings: this.#settings,
          eventBus: this.#eventBus,
          logger: this.#logger,
          adapter: this.#adapter,
        });
      }

      this.#eventBus.emit('client:initialized', {
        moduleCount: this.#moduleManager.getModules().length,
      });
      this.#logger.info(`Initialized with ${this.#moduleManager.getModules().length} modules.`);
      return true;
    } catch (error) {
      this.#logger?.error('Initialization failed; rolling back.', error);
      this.#shutdown({ emit: false, save: false });
      this.#initialized = false;
      throw error;
    }
  }

  /**
   * Stops the client and releases every resource. Returns false when the client
   * was not running.
   */
  destroy() {
    if (!this.#initialized) {
      return false;
    }

    this.#shutdown({ emit: true, save: true });
    this.#initialized = false;
    return true;
  }

  /**
   * Connects the local Pikachu Volleyball Debug Bridge if exposed on window.
   */
  #connectBridge(window) {
    if (!window || typeof window !== 'object') {
      return false;
    }

    const bridge = window.__PIKACHU_VOLLEYBALL_DEBUG__;
    if (!bridge || typeof bridge !== 'object') {
      return false;
    }

    if (bridge.version !== 1) {
      this.#logger?.warn(`Ignoring debug bridge with unsupported version: ${bridge.version}`);
      return false;
    }

    const canvas = bridge.canvas;
    if (!canvas || typeof canvas.getContext !== 'function') {
      this.#logger?.warn('Ignoring debug bridge without a valid canvas element.');
      return false;
    }

    if (typeof bridge.getSnapshot !== 'function') {
      this.#logger?.warn('Ignoring debug bridge without a getSnapshot function.');
      return false;
    }

    const attached = this.#adapter.attach({
      canvas,
      stateProvider: () => bridge.getSnapshot(),
    });

    if (attached) {
      this.#logger?.info('Attached Pikachu Volleyball Debug Bridge v1.');
    }
    return attached;
  }

  /**
   * Connects the official website game canvas (#game-canvas) if present,
   * or schedules a MutationObserver to detect it on late insertion.
   */
  #connectNativeGame(document) {
    if (!document || typeof document.querySelector !== 'function') {
      return false;
    }

    const canvas = document.querySelector('#game-canvas');
    if (canvas && typeof canvas.getContext === 'function') {
      return this.#attachNativeCanvas(canvas);
    }

    this.#watchForGameCanvas(document);
    return false;
  }

  #attachNativeCanvas(canvas) {
    if (this.#adapter?.attached) {
      return false;
    }

    const attached = this.#adapter.attachNative(canvas);
    if (attached) {
      this.#logger?.info('Attached native Pikachu Volleyball game canvas (#game-canvas).');
      if (this.#mutationObserver) {
        this.#mutationObserver.disconnect();
        this.#mutationObserver = null;
      }
    }
    return attached;
  }

  #watchForGameCanvas(document) {
    if (this.#mutationObserver) {
      return;
    }

    const win = document.defaultView ?? globalThis.window ?? globalThis;
    const MutationObserverClass = win.MutationObserver ?? globalThis.MutationObserver ?? null;
    if (typeof MutationObserverClass !== 'function') {
      return;
    }

    const target = document.body ?? document.documentElement ?? document;
    if (!target) {
      return;
    }

    this.#mutationObserver = new MutationObserverClass(() => {
      const canvas = document.querySelector('#game-canvas');
      if (canvas && typeof canvas.getContext === 'function') {
        this.#attachNativeCanvas(canvas);
      }
    });

    try {
      this.#mutationObserver.observe(target, { childList: true, subtree: true });
    } catch (error) {
      this.#logger?.warn('Could not start MutationObserver for #game-canvas.', error);
      this.#mutationObserver.disconnect();
      this.#mutationObserver = null;
    }
  }

  /**
   * Shared teardown path for normal shutdown and failed initialization.
   * Each step is isolated so one failing component cannot leak the others.
   */
  #shutdown({ emit, save }) {
    if (this.#mutationObserver) {
      this.#mutationObserver.disconnect();
      this.#mutationObserver = null;
    }

    if (this.#gui) {
      try {
        this.#gui.destroy();
      } catch (error) {
        this.#logger?.error('GUI teardown failed.', error);
      }
    }

    if (this.#moduleManager) {
      this.#moduleManager.destroy();
    }

    if (this.#adapter) {
      this.#adapter.destroy();
    }

    if (save && this.#settings) {
      this.#settings.save();
    }

    if (emit && this.#eventBus) {
      this.#eventBus.emit('client:destroyed');
    }

    this.#eventBus?.removeAllListeners();

    this.#gui = null;
    this.#moduleManager = null;
    this.#adapter = null;
    this.#settings = null;
    this.#eventBus = null;
    this.#logger = null;
  }
}
