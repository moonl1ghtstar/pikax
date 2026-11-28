/**
 * Settings.js - Typed, module-scoped configuration with persistence.
 *
 * Every module registers a schema of boolean, number, or string options. Values
 * are validated against the schema on write and on load. Persistence uses the
 * dedicated localStorage key "pikax.settings.v1"; when localStorage is missing
 * or throws, an in-memory store keeps the session working. Corrupt or outdated
 * stored data is ignored and defaults are restored instead of crashing.
 */

export const SETTINGS_STORAGE_KEY = 'pikax.settings.v1';
export const SETTINGS_VERSION = 1;

const SUPPORTED_TYPES = new Set(['boolean', 'number', 'string']);

/**
 * Minimal localStorage-compatible store used in Node and when browser storage
 * is unavailable.
 */
export class MemoryStorage {
  #data = new Map();

  getItem(key) {
    return this.#data.has(key) ? this.#data.get(key) : null;
  }

  setItem(key, value) {
    this.#data.set(key, String(value));
  }

  removeItem(key) {
    this.#data.delete(key);
  }
}

/**
 * Resolves browser localStorage without assuming it is accessible. Access can
 * throw in private browsing modes or sandboxed iframes.
 */
function resolveStorage() {
  try {
    if (typeof globalThis.localStorage !== 'undefined') {
      return globalThis.localStorage;
    }
  } catch {
    // Access to localStorage itself can throw; fall through to memory storage.
  }

  return new MemoryStorage();
}

/**
 * Builds a normalized schema definition and rejects unsupported shapes.
 */
function normalizeDefinition(key, definition) {
  if (!definition || typeof definition !== 'object') {
    throw new TypeError(`Setting "${key}" must be an object.`);
  }

  const type = definition.type ?? typeof definition.default;
  if (!SUPPORTED_TYPES.has(type)) {
    throw new TypeError(`Setting "${key}" has unsupported type "${type}".`);
  }

  let defaultValue;
  if (type === 'boolean') {
    defaultValue = Boolean(definition.default ?? false);
  } else if (type === 'number') {
    defaultValue = Number.isFinite(definition.default) ? definition.default : 0;
  } else {
    defaultValue = typeof definition.default === 'string' ? definition.default : '';
  }

  return {
    ...definition,
    type,
    default: defaultValue,
    label: typeof definition.label === 'string' ? definition.label : key,
  };
}

/**
 * Validates a candidate value. Returns an error string or null when valid.
 */
function validateValue(definition, value) {
  if (definition.type === 'boolean' && typeof value !== 'boolean') {
    return 'Expected a boolean.';
  }

  if (definition.type === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return 'Expected a finite number.';
    }
    if (typeof definition.min === 'number' && value < definition.min) {
      return `Value must be at least ${definition.min}.`;
    }
    if (typeof definition.max === 'number' && value > definition.max) {
      return `Value must be at most ${definition.max}.`;
    }
  }

  if (definition.type === 'string') {
    if (typeof value !== 'string') {
      return 'Expected a string.';
    }
    if (Array.isArray(definition.values) && !definition.values.includes(value)) {
      return `Value must be one of: ${definition.values.join(', ')}.`;
    }
    if (typeof definition.maxLength === 'number' && value.length > definition.maxLength) {
      return `Value must be at most ${definition.maxLength} characters.`;
    }
  }

  if (typeof definition.validate === 'function' && definition.validate(value) !== true) {
    return 'Value rejected by custom validator.';
  }

  return null;
}

export class Settings {
  #schemas = new Map();
  #values = new Map();
  #storage;
  #logger;

  /**
   * @param {object} [options]
   * @param {Storage} [options.storage] localStorage-compatible storage.
   * @param {import('./Logger.js').Logger} [options.logger]
   */
  constructor({ storage = resolveStorage(), logger = null } = {}) {
    this.#storage = storage;
    this.#logger = logger;
  }

  /**
   * Registers or replaces the schema for one module. Existing valid values are
   * preserved; missing or now-invalid values fall back to defaults.
   */
  registerModule(moduleId, schema = {}) {
    if (typeof moduleId !== 'string' || moduleId.length === 0) {
      throw new TypeError('Settings.registerModule requires a non-empty module id.');
    }
    if (!schema || typeof schema !== 'object') {
      throw new TypeError(`Settings schema for "${moduleId}" must be an object.`);
    }

    const definitions = new Map();
    for (const [key, rawDefinition] of Object.entries(schema)) {
      try {
        definitions.set(key, normalizeDefinition(key, rawDefinition));
      } catch (error) {
        this.#logger?.warn(`Skipping invalid setting "${moduleId}.${key}".`, error);
      }
    }

    this.#schemas.set(moduleId, definitions);

    const previous = this.#values.get(moduleId) ?? new Map();
    const next = new Map();
    for (const [key, definition] of definitions) {
      const candidate = previous.get(key);
      next.set(key, validateValue(definition, candidate) === null ? candidate : definition.default);
    }
    this.#values.set(moduleId, next);

    return true;
  }

  /**
   * Removes a module schema and its stored values.
   */
  unregisterModule(moduleId) {
    const existed = this.#schemas.delete(moduleId);
    this.#values.delete(moduleId);
    if (existed) {
      this.save();
    }
    return existed;
  }

  /**
   * Returns the current value, or the schema default when unset.
   */
  get(moduleId, key) {
    const definition = this.#schemas.get(moduleId)?.get(key);
    if (!definition) {
      return undefined;
    }
    return this.#values.get(moduleId)?.get(key) ?? definition.default;
  }

  /**
   * Validates and stores a value, persisting immediately on success.
   */
  set(moduleId, key, value) {
    const definition = this.#schemas.get(moduleId)?.get(key);
    if (!definition) {
      this.#logger?.warn(`Unknown setting "${moduleId}.${key}".`);
      return false;
    }

    const error = validateValue(definition, value);
    if (error) {
      this.#logger?.warn(`Rejected setting "${moduleId}.${key}": ${error}`);
      return false;
    }

    this.#values.get(moduleId).set(key, value);
    this.save();
    return true;
  }

  /**
   * Returns a plain snapshot of one module's settings.
   */
  getAll(moduleId) {
    const definitions = this.#schemas.get(moduleId);
    if (!definitions) {
      return {};
    }

    const result = {};
    for (const key of definitions.keys()) {
      result[key] = this.get(moduleId, key);
    }
    return result;
  }

  /**
   * Returns a read-only view of a module schema for GUI rendering.
   */
  getSchema(moduleId) {
    const definitions = this.#schemas.get(moduleId);
    if (!definitions) {
      return null;
    }

    const result = {};
    for (const [key, definition] of definitions) {
      result[key] = { ...definition };
    }
    return result;
  }

  getModuleIds() {
    return [...this.#schemas.keys()];
  }

  /**
   * Restores one module to schema defaults.
   */
  resetModule(moduleId) {
    const definitions = this.#schemas.get(moduleId);
    if (!definitions) {
      return false;
    }

    const values = new Map();
    for (const [key, definition] of definitions) {
      values.set(key, definition.default);
    }
    this.#values.set(moduleId, values);
    this.save();
    return true;
  }

  /**
   * Restores every registered module to schema defaults.
   */
  resetAll() {
    for (const [moduleId, definitions] of this.#schemas) {
      const values = new Map();
      for (const [key, definition] of definitions) {
        values.set(key, definition.default);
      }
      this.#values.set(moduleId, values);
    }
    this.save();
    return true;
  }

  /**
   * Serializes the current values into the persisted shape.
   */
  toJSON() {
    const modules = {};
    for (const [moduleId, definitions] of this.#schemas) {
      modules[moduleId] = {};
      for (const key of definitions.keys()) {
        modules[moduleId][key] = this.get(moduleId, key);
      }
    }

    return {
      version: SETTINGS_VERSION,
      modules,
    };
  }

  /**
   * Persists the current values. Storage failures are logged, not thrown.
   */
  save() {
    try {
      this.#storage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(this.toJSON()));
      return true;
    } catch (error) {
      this.#logger?.warn('Could not persist settings.', error);
      return false;
    }
  }

  /**
   * Loads persisted values for already-registered schemas. Invalid entries are
   * skipped and replaced by defaults.
   */
  load() {
    let raw;
    try {
      raw = this.#storage.getItem(SETTINGS_STORAGE_KEY);
    } catch (error) {
      this.#logger?.warn('Could not read persisted settings.', error);
      return false;
    }

    if (raw === null || typeof raw === 'undefined' || raw === '') {
      return false;
    }

    let parsed;
    try {
      parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch (error) {
      this.#logger?.warn('Ignoring corrupt PikaX settings data.', error);
      return false;
    }

    return this.fromJSON(parsed);
  }

  /**
   * Applies a settings object (already parsed) after validation. Unknown
   * modules and keys are ignored so older or newer data cannot break startup.
   */
  fromJSON(input) {
    if (!input || typeof input !== 'object' || input.version !== SETTINGS_VERSION) {
      this.#logger?.warn('Ignoring settings data with an unsupported shape.');
      return false;
    }

    const modules = input.modules;
    if (!modules || typeof modules !== 'object') {
      this.#logger?.warn('Ignoring settings data without a modules object.');
      return false;
    }

    let applied = 0;
    for (const [moduleId, definitions] of this.#schemas) {
      const stored = modules[moduleId];
      if (!stored || typeof stored !== 'object') {
        continue;
      }

      for (const [key, definition] of definitions) {
        if (!Object.prototype.hasOwnProperty.call(stored, key)) {
          continue;
        }
        if (validateValue(definition, stored[key]) === null) {
          this.#values.get(moduleId).set(key, stored[key]);
          applied += 1;
        }
      }
    }

    return applied > 0;
  }
}
