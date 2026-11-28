/**
 * Module.js - Base class shared by every PikaX module.
 *
 * A module owns an id, display metadata, category, availability flag, and an
 * optional settings schema. Enable and disable transitions are guarded and
 * wrapped so a failing module is isolated. Subclasses override onEnable,
 * onDisable, and onDestroy for feature-specific behavior.
 */

export const MODULE_CATEGORIES = Object.freeze(['Combat', 'Player', 'Visual', 'Settings']);

export class Module {
  #enabled = false;

  constructor({
    id,
    name,
    description = '',
    category = 'Settings',
    available = true,
    unavailableReason = null,
  } = {}) {
    if (typeof id !== 'string' || id.length === 0) {
      throw new TypeError('Module requires a non-empty id.');
    }
    if (typeof name !== 'string' || name.length === 0) {
      throw new TypeError(`Module "${id}" requires a non-empty name.`);
    }
    if (!MODULE_CATEGORIES.includes(category)) {
      throw new TypeError(`Module "${id}" has unknown category "${category}".`);
    }

    this.id = id;
    this.name = name;
    this.description = description;
    this.category = category;
    this.available = Boolean(available);
    this.unavailableReason = this.available ? null : unavailableReason ?? 'Not implemented.';

    // Injected by ModuleManager.register().
    this.logger = null;
    this.eventBus = null;
    this.settings = null;
    this.adapter = null;
    this.client = null;
  }

  get enabled() {
    return this.#enabled;
  }

  /**
   * UI-facing status used by the ClickGUI and tests.
   */
  get status() {
    if (!this.available) {
      return 'unavailable';
    }
    return this.#enabled ? 'enabled' : 'disabled';
  }

  /**
   * Returns the module's settings schema. Subclasses override this.
   */
  getSettingsSchema() {
    return {};
  }

  /**
   * Receives shared services from the ModuleManager.
   */
  bind(context = {}) {
    this.logger = context.logger ?? null;
    this.eventBus = context.eventBus ?? null;
    this.settings = context.settings ?? null;
    this.adapter = context.adapter ?? null;
    this.client = context.client ?? null;
  }

  /**
   * Activates the module. Unavailable modules refuse activation, and errors in
   * onEnable roll the module back to a disabled state.
   */
  enable() {
    if (!this.available) {
      this.logger?.warn(`Module "${this.id}" is unavailable: ${this.unavailableReason}`);
      return false;
    }
    if (this.#enabled) {
      return false;
    }

    try {
      this.onEnable();
      this.#enabled = true;
      this.eventBus?.emit('module:enabled', this);
      return true;
    } catch (error) {
      this.logger?.error(`Module "${this.id}" failed to enable.`, error);
      try {
        this.onDisable();
      } catch (cleanupError) {
        this.logger?.error(`Module "${this.id}" failed to roll back.`, cleanupError);
      }
      this.eventBus?.emit('module:error', { module: this, phase: 'enable', error });
      return false;
    }
  }

  /**
   * Deactivates the module. Cleanup failures are logged but do not leave the
   * module marked as enabled.
   */
  disable() {
    if (!this.#enabled) {
      return false;
    }

    try {
      this.onDisable();
    } catch (error) {
      this.logger?.error(`Module "${this.id}" failed to disable cleanly.`, error);
      this.eventBus?.emit('module:error', { module: this, phase: 'disable', error });
    }

    this.#enabled = false;
    this.eventBus?.emit('module:disabled', this);
    return true;
  }

  toggle() {
    return this.#enabled ? this.disable() : this.enable();
  }

  /**
   * Final teardown invoked by ModuleManager.unregister() or shutdown.
   */
  destroy() {
    if (this.#enabled) {
      this.disable();
    }

    try {
      this.onDestroy();
    } catch (error) {
      this.logger?.error(`Module "${this.id}" failed during destroy.`, error);
    }

    this.#enabled = false;
  }

  onEnable() {}

  onDisable() {}

  onDestroy() {}
}
