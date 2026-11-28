/**
 * ClickGUI.js - Shadow-DOM control panel for PikaX.
 *
 * The GUI is an independent overlay appended to document.body. It never wraps
 * or clears the game canvas. A single keydown listener toggles the panel with
 * Right Shift, ESC closes it, the header can be dragged, and the sidebar
 * switches categories. Opening multiple times does not rebuild the DOM or add
 * duplicate listeners; destroy() removes every listener and the host element.
 *
 * Module cards and settings controls are rebuilt on category changes. Adapter
 * status is shown honestly as unavailable until a verified state provider is
 * attached.
 */

import guiStyles from './styles.css';
import { CATEGORIES, Category } from './Category.js';
import { ModuleCard } from './ModuleCard.js';

const WINDOW_WIDTH = 760;
const WINDOW_HEIGHT = 560;
const VIEWPORT_MARGIN = 8;

const LOGO_SVG = `
<svg class="pikax-logo" viewBox="0 0 120 96" aria-hidden="true" focusable="false">
  <path fill-rule="evenodd" d="M8 22H52C66 22 74 30 74 42C74 54 66 62 52 62H26V80H8V22ZM26 36V50H52C56 50 58 47 58 42C58 37 56 36 52 36H26Z" fill="#FFFFFF"></path>
  <path d="M86 22H98L120 80H108Z" fill="#FFFFFF"></path>
  <path d="M108 22H120L98 80H86Z" fill="#7138DD"></path>
</svg>`;

const WINDOW_TEMPLATE = `
  <div class="pikax-root">
    <div class="pikax-backdrop" data-role="backdrop"></div>
    <section class="pikax-window" role="dialog" aria-modal="true" aria-label="PikaX Control Panel">
      <header class="pikax-header" data-role="drag-handle">
        <div class="pikax-brand">
          ${LOGO_SVG}
          <span class="pikax-brand-name">PikaX</span>
          <span class="pikax-version" data-role="version"></span>
        </div>
        <div class="pikax-header-meta">
          <span class="pikax-active-count" data-role="active-count">0 active</span>
          <button type="button" class="pikax-close" data-role="close" aria-label="Close PikaX">&times;</button>
        </div>
      </header>
      <div class="pikax-body">
        <nav class="pikax-sidebar" data-role="sidebar" aria-label="Module categories"></nav>
        <section class="pikax-content">
          <div class="pikax-content-header">
            <h2 class="pikax-content-title" data-role="content-title"></h2>
            <p class="pikax-content-description" data-role="content-description"></p>
          </div>
          <div class="pikax-list" data-role="list"></div>
        </section>
      </div>
      <footer class="pikax-footer">
        <span class="pikax-adapter" data-role="adapter-status">Adapter: unavailable</span>
        <span class="pikax-footer-hint">Right Shift toggle - ESC close</span>
      </footer>
    </section>
  </div>`;

/**
 * Clamps a coordinate into an inclusive range.
 */
function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

export class ClickGUI {
  #document;
  #window;
  #moduleManager;
  #settings;
  #eventBus;
  #logger;
  #adapter;
  #version;

  #host = null;
  #shadow = null;
  #windowEl = null;
  #headerEl = null;
  #listEl = null;
  #activeCountEl = null;
  #adapterStatusEl = null;
  #titleEl = null;
  #descriptionEl = null;

  #categories = new Map();
  #cards = [];
  #activeCategory = 'combat';
  #open = false;
  #destroyed = false;
  #position = null;
  #drag = null;
  #removeDragListeners = null;
  #unsubscribers = [];
  #domListeners = [];
  #keyHandler = null;
  #resizeHandler = null;

  constructor({ document, window, moduleManager, settings, eventBus, logger, adapter, version }) {
    if (!document) {
      throw new TypeError('ClickGUI requires a document.');
    }

    this.#document = document;
    this.#window = window ?? document.defaultView ?? null;
    this.#moduleManager = moduleManager;
    this.#settings = settings;
    this.#eventBus = eventBus;
    this.#logger = logger;
    this.#adapter = adapter;
    this.#version = version ?? '0.1.0';

    this.#build();
    this.#bindEvents();
    this.setCategory(this.#activeCategory);
  }

  get isOpen() {
    return this.#open;
  }

  get activeCategory() {
    return this.#activeCategory;
  }

  getHost() {
    return this.#host;
  }

  /**
   * Shows the panel. Repeated calls are no-ops.
   */
  open() {
    if (this.#destroyed || this.#open) {
      return false;
    }

    this.#open = true;
    this.#host.dataset.pikaxOpen = 'true';
    this.#host.style.display = 'flex';
    this.#applyPosition();
    this.#refresh();
    this.#eventBus?.emit('gui:opened');
    return true;
  }

  /**
   * Hides the panel. Repeated calls are no-ops.
   */
  close() {
    if (this.#destroyed || !this.#open) {
      return false;
    }

    this.#open = false;
    this.#host.dataset.pikaxOpen = 'false';
    this.#host.style.display = 'none';
    this.#endDrag();
    this.#eventBus?.emit('gui:closed');
    return true;
  }

  toggle() {
    return this.#open ? this.close() : this.open();
  }

  /**
   * Switches the visible category and rebuilds its content.
   */
  setCategory(id) {
    const definition = CATEGORIES.find((category) => category.id === id);
    if (!definition) {
      this.#logger?.warn(`Unknown GUI category "${id}".`);
      return false;
    }

    this.#activeCategory = id;
    for (const [categoryId, category] of this.#categories) {
      category.setActive(categoryId === id);
    }

    this.#titleEl.textContent = definition.label;
    this.#descriptionEl.textContent = definition.description;
    this.#renderCategory();
    return true;
  }

  /**
   * Removes the overlay, every listener, and every subscription.
   */
  destroy() {
    if (this.#destroyed) {
      return;
    }
    this.#destroyed = true;
    this.#open = false;

    this.#endDrag();

    if (this.#keyHandler && typeof this.#document.removeEventListener === 'function') {
      this.#document.removeEventListener('keydown', this.#keyHandler);
    }
    if (this.#resizeHandler && typeof this.#window?.removeEventListener === 'function') {
      this.#window.removeEventListener('resize', this.#resizeHandler);
    }

    for (const unsubscribe of this.#unsubscribers) {
      unsubscribe();
    }
    this.#unsubscribers = [];

    for (const { target, type, handler } of this.#domListeners) {
      target.removeEventListener(type, handler);
    }
    this.#domListeners = [];

    for (const card of this.#cards) {
      card.destroy();
    }
    this.#cards = [];

    for (const category of this.#categories.values()) {
      category.destroy();
    }
    this.#categories.clear();

    this.#host?.remove();
    this.#host = null;
    this.#shadow = null;
    this.#windowEl = null;
    this.#headerEl = null;
    this.#listEl = null;
    this.#eventBus = null;
  }

  /**
   * Builds the overlay once. All subsequent open/close calls reuse it.
   */
  #build() {
    this.#host = this.#document.createElement('div');
    this.#host.className = 'pikax-gui-host';
    this.#host.dataset.pikaxGui = '';
    this.#host.style.display = 'none';
    this.#host.dataset.pikaxOpen = 'false';

    this.#shadow = this.#host.attachShadow({ mode: 'open' });
    const style = this.#document.createElement('style');
    style.textContent = guiStyles;
    this.#shadow.append(style);

    const root = this.#document.createElement('div');
    root.className = 'pikax-root';
    root.innerHTML = WINDOW_TEMPLATE;
    this.#shadow.append(root);

    const parent = this.#document.body ?? this.#document.documentElement;
    parent.append(this.#host);

    const query = (role) => this.#shadow.querySelector(`[data-role="${role}"]`);
    this.#windowEl = this.#shadow.querySelector('.pikax-window');
    this.#headerEl = query('drag-handle');
    this.#listEl = query('list');
    this.#activeCountEl = query('active-count');
    this.#adapterStatusEl = query('adapter-status');
    this.#titleEl = query('content-title');
    this.#descriptionEl = query('content-description');

    query('version').textContent = `v${this.#version}`;

    for (const definition of CATEGORIES) {
      const category = new Category({
        ...definition,
        document: this.#document,
        onSelect: (id) => this.setCategory(id),
      });
      this.#categories.set(definition.id, category);
      query('sidebar').append(category.element);
    }

    this.#listen(query('close'), 'click', () => this.close());
    this.#listen(query('backdrop'), 'click', () => this.close());
    this.#listen(this.#headerEl, 'mousedown', (event) => this.#startDrag(event));
  }

  /**
   * Registers a DOM listener and remembers it for destroy().
   */
  #listen(target, type, handler) {
    target.addEventListener(type, handler);
    this.#domListeners.push({ target, type, handler });
  }

  /**
   * Installs exactly one keyboard listener and one set of bus subscriptions.
   */
  #bindEvents() {
    this.#keyHandler = (event) => this.#handleKeyDown(event);
    this.#document.addEventListener('keydown', this.#keyHandler);

    this.#resizeHandler = () => {
      if (this.#open) {
        this.#applyPosition();
      }
    };
    if (typeof this.#window?.addEventListener === 'function') {
      this.#window.addEventListener('resize', this.#resizeHandler);
    }

    if (this.#eventBus) {
      for (const event of [
        'module:registered',
        'module:unregistered',
        'module:enabled',
        'module:disabled',
      ]) {
        this.#unsubscribers.push(this.#eventBus.on(event, () => this.#refresh()));
      }

      // Adapter updates must not rebuild the active panel; frequent state
      // events would otherwise steal focus from settings inputs.
      for (const event of ['adapter:attached', 'adapter:detached']) {
        this.#unsubscribers.push(
          this.#eventBus.on(event, () => {
            this.#refreshStatus();
            this.#refreshCards();
          }),
        );
      }
      this.#unsubscribers.push(this.#eventBus.on('adapter:state', () => this.#refreshStatus()));
    }
  }

  /**
   * Handles Right Shift toggling and ESC closing. Editable fields keep normal
   * Shift behavior; the GUI never calls preventDefault.
   */
  #handleKeyDown(event) {
    if (event.repeat) {
      return;
    }

    const editable = this.#isEditableTarget(event.target);

    if (event.code === 'ShiftRight') {
      if (!editable) {
        this.toggle();
      }
      return;
    }

    if (event.code === 'Escape' || event.key === 'Escape') {
      if (this.#open) {
        this.close();
      }
    }
  }

  #isEditableTarget(target) {
    if (!target || typeof target.closest !== 'function') {
      return false;
    }
    return Boolean(target.closest('input, textarea, select, [contenteditable="true"]'));
  }

  #applyPosition() {
    const viewportWidth = Number(this.#window?.innerWidth) || 1024;
    const viewportHeight = Number(this.#window?.innerHeight) || 768;
    const width = Math.min(WINDOW_WIDTH, Math.max(320, viewportWidth - VIEWPORT_MARGIN * 2));
    const height = Math.min(WINDOW_HEIGHT, Math.max(240, viewportHeight - VIEWPORT_MARGIN * 2));

    const fallbackLeft = (viewportWidth - width) / 2;
    const fallbackTop = (viewportHeight - height) / 2;
    const left = clamp(
      this.#position?.left ?? fallbackLeft,
      VIEWPORT_MARGIN,
      Math.max(VIEWPORT_MARGIN, viewportWidth - width - VIEWPORT_MARGIN),
    );
    const top = clamp(
      this.#position?.top ?? fallbackTop,
      VIEWPORT_MARGIN,
      Math.max(VIEWPORT_MARGIN, viewportHeight - height - VIEWPORT_MARGIN),
    );

    this.#position = { left, top };
    this.#windowEl.style.left = `${Math.round(left)}px`;
    this.#windowEl.style.top = `${Math.round(top)}px`;
  }

  #startDrag(event) {
    if (event.button !== 0 || !this.#windowEl || this.#drag) {
      return;
    }
    if (typeof event.target.closest === 'function' && event.target.closest('button, input, select, a')) {
      return;
    }

    this.#applyPosition();
    this.#drag = {
      startX: event.clientX,
      startY: event.clientY,
      left: this.#position.left,
      top: this.#position.top,
    };
    this.#headerEl.classList.add('is-dragging');

    const move = (moveEvent) => {
      if (!this.#drag) {
        return;
      }
      const viewportWidth = Number(this.#window?.innerWidth) || 1024;
      const viewportHeight = Number(this.#window?.innerHeight) || 768;
      const width = Math.min(WINDOW_WIDTH, Math.max(320, viewportWidth - VIEWPORT_MARGIN * 2));
      const height = Math.min(WINDOW_HEIGHT, Math.max(240, viewportHeight - VIEWPORT_MARGIN * 2));

      const left = clamp(
        this.#drag.left + (moveEvent.clientX - this.#drag.startX),
        VIEWPORT_MARGIN,
        Math.max(VIEWPORT_MARGIN, viewportWidth - width - VIEWPORT_MARGIN),
      );
      const top = clamp(
        this.#drag.top + (moveEvent.clientY - this.#drag.startY),
        VIEWPORT_MARGIN,
        Math.max(VIEWPORT_MARGIN, viewportHeight - height - VIEWPORT_MARGIN),
      );

      this.#position = { left, top };
      this.#windowEl.style.left = `${Math.round(left)}px`;
      this.#windowEl.style.top = `${Math.round(top)}px`;
    };

    const up = () => this.#endDrag();

    this.#document.addEventListener('mousemove', move);
    this.#document.addEventListener('mouseup', up);
    this.#removeDragListeners = () => {
      this.#document.removeEventListener('mousemove', move);
      this.#document.removeEventListener('mouseup', up);
    };
  }

  #endDrag() {
    this.#removeDragListeners?.();
    this.#removeDragListeners = null;
    this.#drag = null;
    this.#headerEl?.classList.remove('is-dragging');
  }

  /**
   * Updates counts and adapter state, then re-renders the active category when
   * the panel is open.
   */
  #refresh() {
    this.#refreshStatus();
    if (this.#open) {
      this.#renderCategory();
    }
  }

  /**
   * Updates the header count and adapter footer without rebuilding content.
   */
  #refreshStatus() {
    const modules = this.#moduleManager?.getModules() ?? [];
    const enabled = modules.filter((module) => module.enabled).length;
    this.#activeCountEl.textContent = `${enabled} active`;

    const snapshot = this.#adapter?.getSnapshot?.() ?? null;
    const connected = Boolean(snapshot?.connected);
    this.#adapterStatusEl.textContent = connected ? 'Adapter: connected' : 'Adapter: unavailable';
    this.#adapterStatusEl.dataset.connected = connected ? 'true' : 'false';
  }

  #refreshCards() {
    for (const card of this.#cards) {
      card.update();
    }
  }

  #clearCards() {
    for (const card of this.#cards) {
      card.destroy();
    }
    this.#cards = [];
    this.#listEl.replaceChildren();
  }

  #renderCategory() {
    if (!this.#listEl) {
      return;
    }

    this.#clearCards();

    if (this.#activeCategory === 'settings') {
      this.#renderSettings();
      return;
    }

    const category = CATEGORIES.find((entry) => entry.id === this.#activeCategory);
    const modules = (this.#moduleManager?.getModules() ?? []).filter(
      (module) => module.category === category.label,
    );

    if (modules.length === 0) {
      const empty = this.#document.createElement('div');
      empty.className = 'pikax-empty';
      empty.textContent = 'No modules in this category yet.';
      this.#listEl.append(empty);
      return;
    }

    for (const module of modules) {
      const card = new ModuleCard({
        module,
        moduleManager: this.#moduleManager,
        document: this.#document,
      });
      this.#cards.push(card);
      this.#listEl.append(card.element);
    }
  }

  /**
   * Renders settings controls for every module that declares a schema.
   */
  #renderSettings() {
    const moduleIds = (this.#settings?.getModuleIds() ?? []).filter((id) => {
      const schema = this.#settings.getSchema(id);
      return schema && Object.keys(schema).length > 0;
    });

    if (moduleIds.length === 0) {
      const empty = this.#document.createElement('div');
      empty.className = 'pikax-empty';
      empty.textContent = 'No configurable settings are registered.';
      this.#listEl.append(empty);
      return;
    }

    const toolbar = this.#document.createElement('div');
    toolbar.className = 'pikax-settings-toolbar';
    const resetAll = this.#document.createElement('button');
    resetAll.type = 'button';
    resetAll.className = 'pikax-secondary';
    resetAll.dataset.role = 'reset-settings';
    resetAll.textContent = 'Reset all settings';
    resetAll.addEventListener('click', () => {
      this.#settings.resetAll();
      this.#clearCards();
      this.#renderSettings();
    });
    toolbar.append(resetAll);
    this.#listEl.append(toolbar);

    for (const moduleId of moduleIds) {
      const schema = this.#settings.getSchema(moduleId);
      const module = this.#moduleManager?.getModule(moduleId);

      const group = this.#document.createElement('section');
      group.className = 'pikax-settings-group';
      group.dataset.settingsModule = moduleId;

      const heading = this.#document.createElement('h3');
      heading.className = 'pikax-settings-group-title';
      heading.textContent = module?.name ?? moduleId;
      group.append(heading);

      for (const [key, definition] of Object.entries(schema)) {
        group.append(this.#createSettingRow(moduleId, key, definition));
      }

      this.#listEl.append(group);
    }
  }

  /**
   * Creates one labeled control bound to Settings.set(). Invalid values are
   * rejected by Settings and the control reverts to the stored value.
   */
  #createSettingRow(moduleId, key, definition) {
    const row = this.#document.createElement('div');
    row.className = 'pikax-setting-row';

    const label = this.#document.createElement('label');
    label.className = 'pikax-setting-label';
    label.textContent = definition.label ?? key;

    let control;
    const current = this.#settings.get(moduleId, key);

    if (definition.type === 'boolean') {
      control = this.#document.createElement('input');
      control.type = 'checkbox';
      control.className = 'pikax-setting-checkbox';
      control.checked = Boolean(current);
      control.addEventListener('change', () => {
        if (!this.#settings.set(moduleId, key, control.checked)) {
          control.checked = Boolean(this.#settings.get(moduleId, key));
        }
      });
    } else if (definition.type === 'number') {
      control = this.#document.createElement('input');
      control.type = 'number';
      control.className = 'pikax-setting-control';
      control.value = String(current);
      if (Number.isFinite(definition.min)) {
        control.min = String(definition.min);
      }
      if (Number.isFinite(definition.max)) {
        control.max = String(definition.max);
      }
      control.step = String(definition.step ?? 1);
      control.addEventListener('change', () => {
        const parsed = control.value.trim() === '' ? Number.NaN : Number(control.value);
        if (!this.#settings.set(moduleId, key, parsed)) {
          control.value = String(this.#settings.get(moduleId, key));
        }
      });
    } else if (Array.isArray(definition.values)) {
      control = this.#document.createElement('select');
      control.className = 'pikax-setting-control';
      for (const value of definition.values) {
        const option = this.#document.createElement('option');
        option.value = value;
        if (moduleId === 'entity-esp' && key === 'controlledPlayer') {
          if (value === 'auto') {
            option.textContent = 'Auto Detect';
          } else if (value === 'player1') {
            option.textContent = 'Player 1 (Left)';
          } else if (value === 'player2') {
            option.textContent = 'Player 2 (Right)';
          } else {
            option.textContent = value;
          }
        } else {
          option.textContent = value;
        }
        control.append(option);
      }
      control.value = String(current);
      control.addEventListener('change', () => {
        if (!this.#settings.set(moduleId, key, control.value)) {
          control.value = String(this.#settings.get(moduleId, key));
        }
      });
    } else {
      control = this.#document.createElement('input');
      control.type = 'text';
      control.className = 'pikax-setting-control';
      control.value = String(current);
      if (Number.isFinite(definition.maxLength)) {
        control.maxLength = definition.maxLength;
      }
      control.addEventListener('change', () => {
        if (!this.#settings.set(moduleId, key, control.value)) {
          control.value = String(this.#settings.get(moduleId, key));
        }
      });
    }

    control.dataset.setting = `${moduleId}.${key}`;
    const controlId = `pikax-setting-${moduleId}-${key}`.replace(/[^a-zA-Z0-9_-]/g, '-');
    control.id = controlId;
    label.htmlFor = controlId;

    row.append(label, control);
    return row;
  }
}
