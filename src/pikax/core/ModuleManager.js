/**
 * ModuleManager.js - Registry and lifecycle owner for PikaX modules.
 *
 * Modules are registered once by id, receive shared services through bind(),
 * and are enabled or disabled independently. Registration, activation, and
 * teardown failures are isolated and logged so one broken module cannot stop
 * the rest of the client. Unknown ids are handled explicitly rather than
 * throwing into callers such as the GUI.
 */

export class ModuleManager {
  #modules = new Map();
  #eventBus;
  #settings;
  #logger;
  #adapter;
  #client;

  constructor({ eventBus = null, settings = null, logger = null, adapter = null, client = null } = {}) {
    this.#eventBus = eventBus;
    this.#settings = settings;
    this.#logger = logger;
    this.#adapter = adapter;
    this.#client = client;
  }

  /**
   * Updates the adapter reference for current and future modules.
   */
  setAdapter(adapter) {
    this.#adapter = adapter;
    for (const module of this.#modules.values()) {
      module.adapter = adapter;
    }
  }

  /**
   * Registers a module, wiring its settings schema and shared services.
   * Returns false for invalid or duplicate modules instead of throwing.
   */
  register(module) {
    if (!module || typeof module.id !== 'string' || module.id.length === 0) {
      this.#logger?.warn('Rejected a module without a valid id.');
      return false;
    }
    if (this.#modules.has(module.id)) {
      this.#logger?.warn(`Module "${module.id}" is already registered.`);
      return false;
    }

    try {
      if (this.#settings && typeof module.getSettingsSchema === 'function') {
        this.#settings.registerModule(module.id, module.getSettingsSchema());
      }

      module.bind({
        eventBus: this.#eventBus,
        settings: this.#settings,
        logger: this.#logger,
        adapter: this.#adapter,
        client: this.#client,
      });

      this.#modules.set(module.id, module);
      this.#logger?.debug(`Registered module "${module.id}".`);
      this.#eventBus?.emit('module:registered', module);
      return true;
    } catch (error) {
      this.#logger?.error(`Could not register module "${module.id}".`, error);
      this.#settings?.unregisterModule(module.id);
      return false;
    }
  }

  /**
   * Disables, destroys, and removes a module. Returns false when unknown.
   */
  unregister(id) {
    const module = this.#modules.get(id);
    if (!module) {
      this.#logger?.warn(`Cannot unregister unknown module "${id}".`);
      return false;
    }

    try {
      module.destroy();
    } catch (error) {
      this.#logger?.error(`Module "${id}" threw during unregister.`, error);
    }

    this.#modules.delete(id);
    this.#settings?.unregisterModule(id);
    this.#eventBus?.emit('module:unregistered', module);
    return true;
  }

  getModule(id) {
    return this.#modules.get(id) ?? null;
  }

  getModules() {
    return [...this.#modules.values()];
  }

  /**
   * Enables a module by id. Returns false for unknown or unavailable modules.
   */
  enable(id) {
    const module = this.#modules.get(id);
    if (!module) {
      this.#logger?.warn(`Cannot enable unknown module "${id}".`);
      return false;
    }

    try {
      return module.enable();
    } catch (error) {
      this.#logger?.error(`Unexpected failure enabling module "${id}".`, error);
      return false;
    }
  }

  disable(id) {
    const module = this.#modules.get(id);
    if (!module) {
      this.#logger?.warn(`Cannot disable unknown module "${id}".`);
      return false;
    }

    try {
      return module.disable();
    } catch (error) {
      this.#logger?.error(`Unexpected failure disabling module "${id}".`, error);
      return false;
    }
  }

  toggle(id) {
    const module = this.#modules.get(id);
    if (!module) {
      this.#logger?.warn(`Cannot toggle unknown module "${id}".`);
      return false;
    }

    try {
      return module.toggle();
    } catch (error) {
      this.#logger?.error(`Unexpected failure toggling module "${id}".`, error);
      return false;
    }
  }

  toggle(id) {
    const module = this.#modules.get(id);
    if (!module) {
      this.#logger?.warn(`Cannot toggle unknown module "${id}".`);
      return false;
    }

    try {
      return module.toggle();
    } catch (error) {
      this.#logger?.error(`Unexpected failure toggling module "${id}".`, error);
      return false;
    }
  }

  /**
   * Disables and destroys every module. Used during client shutdown.
   */
  destroy() {
    for (const module of [...this.#modules.values()]) {
      try {
        module.destroy();
      } catch (error) {
        this.#logger?.error(`Module "${module.id}" threw during shutdown.`, error);
      }
    }

    this.#modules.clear();
    this.#eventBus?.emit('modules:destroyed');
  }
}
