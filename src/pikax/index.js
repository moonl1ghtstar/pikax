/**
 * index.js - Public PikaX entry point and automatic browser bootstrap.
 *
 * The build wraps this module in an IIFE. In a browser, evaluating the bundle
 * installs window.PikaX and immediately initializes the client so the ClickGUI
 * keyboard listener is active without a manual PikaX.initialize() call.
 * Re-injection reuses the existing API instead of creating a second client; if
 * that API was destroyed, re-injection safely initializes it again.
 *
 * The GUI is injected into Client through a factory so core code does not
 * depend on the DOM or the CSS loader. The public API remains unchanged:
 * initialize(), destroy(), gui.open(), gui.close(), gui.toggle().
 */

import { Client } from './core/Client.js';
import { ClickGUI } from './gui/ClickGUI.js';
import { PIKAX_VERSION } from './version.js';

/**
 * Builds an independent PikaX API around one Client instance.
 */
export function createPikaX(options = {}) {
  const client = new Client({
    ...options,
    document: options.document ?? (typeof document !== 'undefined' ? document : null),
    window: options.window ?? (typeof window !== 'undefined' ? window : null),
    guiFactory: (context) => new ClickGUI({ ...context, version: PIKAX_VERSION }),
  });

  return {
    __pikax: true,
    version: PIKAX_VERSION,

    initialize: () => client.initialize(),
    destroy: () => client.destroy(),
    isInitialized: () => client.isInitialized,
    getClient: () => client,

    gui: {
      open: () => client.getGUI()?.open() ?? false,
      close: () => client.getGUI()?.close() ?? false,
      toggle: () => client.getGUI()?.toggle() ?? false,
      isOpen: () => client.getGUI()?.isOpen ?? false,
    },

    modules: {
      list: () =>
        (client.getModuleManager()?.getModules() ?? []).map((module) => ({
          id: module.id,
          name: module.name,
          category: module.category,
          status: module.status,
          available: module.available,
        })),
      get: (id) => client.getModuleManager()?.getModule(id) ?? null,
      enable: (id) => client.getModuleManager()?.enable(id) ?? false,
      disable: (id) => client.getModuleManager()?.disable(id) ?? false,
      toggle: (id) => client.getModuleManager()?.toggle(id) ?? false,
    },
  };
}

/**
 * Starts an API and contains startup failures so the bundle never leaves the
 * page with a broken script. The API remains available for a manual retry.
 */
function autoInitialize(api) {
  try {
    return api.initialize();
  } catch (error) {
    console.error(
      '[PikaX] Automatic initialization failed. Fix the page and call PikaX.initialize() manually.',
      error,
    );
    return false;
  }
}

/**
 * Installs the singleton API in a browser. A live instance is reused without
 * creating another Client or registering another GUI listener. A previously
 * destroyed instance is initialized again when the bundle is re-injected.
 */
function installBrowserApi() {
  const existing = window.PikaX;

  if (existing && existing.__pikax === true) {
    console.warn('[PikaX] A PikaX instance is already installed; keeping the existing one.');

    if (typeof existing.isInitialized === 'function' && existing.isInitialized() === false) {
      autoInitialize(existing);
    }

    return existing;
  }

  if (typeof existing !== 'undefined') {
    console.warn('[PikaX] Replacing an unrelated window.PikaX value.');
  }

  const created = createPikaX();
  window.PikaX = created;
  autoInitialize(created);
  return created;
}

const api = typeof window !== 'undefined' ? installBrowserApi() : createPikaX();

export default api;
