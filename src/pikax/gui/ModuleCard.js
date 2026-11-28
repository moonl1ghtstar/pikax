/**
 * ModuleCard.js - One module row in the ClickGUI.
 *
 * The card renders the module name, description, status, and a toggle. It reads
 * state from the module on update and delegates activation to ModuleManager.
 * Unavailable modules expose a disabled toggle and their reason, so the UI never
 * implies a feature works when it does not.
 */

export class ModuleCard {
  #module;
  #moduleManager;
  #element;
  #status;
  #toggle;
  #clickHandler;
  #reasonEl = null;

  constructor({ module, moduleManager, document }) {
    this.#module = module;
    this.#moduleManager = moduleManager;

    this.#element = document.createElement('article');
    this.#element.className = 'pikax-card';
    this.#element.dataset.moduleId = module.id;

    const info = document.createElement('div');
    info.className = 'pikax-card-info';

    const titleRow = document.createElement('div');
    titleRow.className = 'pikax-card-title-row';

    const name = document.createElement('h3');
    name.className = 'pikax-card-name';
    name.textContent = module.name;

    this.#status = document.createElement('span');
    this.#status.className = 'pikax-status';
    this.#status.dataset.role = 'module-status';

    titleRow.append(name, this.#status);

    const description = document.createElement('p');
    description.className = 'pikax-card-description';
    description.textContent = module.description;

    info.append(titleRow, description);

    if (!module.available && module.unavailableReason) {
      const reason = document.createElement('p');
      reason.className = 'pikax-card-reason';
      reason.textContent = module.unavailableReason;
      info.append(reason);
      this.#reasonEl = reason;
    }

    this.#toggle = document.createElement('button');
    this.#toggle.type = 'button';
    this.#toggle.className = 'pikax-toggle';
    this.#toggle.setAttribute('role', 'switch');
    this.#toggle.setAttribute('aria-label', `Toggle ${module.name}`);
    this.#toggle.dataset.role = 'module-toggle';

    const knob = document.createElement('span');
    knob.className = 'pikax-toggle-knob';
    this.#toggle.append(knob);

    this.#clickHandler = () => {
      this.#moduleManager.toggle(module.id);
      this.update();
    };
    this.#toggle.addEventListener('click', this.#clickHandler);

    this.#element.append(info, this.#toggle);
    this.update();
  }

  get element() {
    return this.#element;
  }

  /**
   * Synchronizes the rendered state with the module.
   */
  update() {
    const { enabled, available } = this.#module;
    this.#element.dataset.state = this.#module.status;
    this.#toggle.classList.toggle('is-on', enabled);
    this.#toggle.setAttribute('aria-checked', enabled ? 'true' : 'false');
    this.#toggle.disabled = !available;

    if (this.#reasonEl) {
      this.#reasonEl.style.display = available ? 'none' : '';
      if (!available) {
        this.#reasonEl.textContent = this.#module.unavailableReason ?? '';
      }
    }

    if (!available) {
      this.#status.textContent = 'Unavailable';
      this.#status.dataset.status = 'unavailable';
      this.#status.title = this.#module.unavailableReason ?? '';
    } else {
      this.#status.textContent = enabled ? 'ON' : 'OFF';
      this.#status.dataset.status = enabled ? 'enabled' : 'disabled';
      this.#status.removeAttribute('title');
    }
  }

  destroy() {
    this.#toggle.removeEventListener('click', this.#clickHandler);
    this.#element.remove();
  }
}
