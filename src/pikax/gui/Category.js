/**
 * Category.js - Sidebar category definition and button factory.
 *
 * Categories are static metadata for the four PikaX panels. Each Category owns
 * one button element and an active state; ClickGUI supplies the selection
 * callback. Keeping this in a small class makes category switching testable and
 * keeps DOM creation out of ClickGUI.
 */

export const CATEGORIES = Object.freeze([
  {
    id: 'combat',
    label: 'Combat',
    description: 'Combat-oriented experiments. Unavailable modules stay visible but disabled.',
  },
  {
    id: 'player',
    label: 'Player',
    description: 'Player movement and local training modules.',
  },
  {
    id: 'visual',
    label: 'Visual',
    description: 'Read-only analysis and rendering helpers.',
  },
  {
    id: 'settings',
    label: 'Settings',
    description: 'Validated per-module configuration stored under the pikax.settings.v1 key.',
  },
]);

export class Category {
  #id;
  #element;
  #onSelect;
  #clickHandler;

  /**
   * @param {object} options
   * @param {string} options.id
   * @param {string} options.label
   * @param {Function} options.onSelect Called with the category id.
   * @param {Document} options.document
   */
  constructor({ id, label, onSelect, document }) {
    this.#id = id;
    this.#onSelect = onSelect;

    this.#element = document.createElement('button');
    this.#element.type = 'button';
    this.#element.className = 'pikax-category';
    this.#element.dataset.category = id;
    this.#element.textContent = label;
    this.#element.setAttribute('aria-pressed', 'false');

    this.#clickHandler = () => this.#onSelect(this.#id);
    this.#element.addEventListener('click', this.#clickHandler);
  }

  get id() {
    return this.#id;
  }

  get element() {
    return this.#element;
  }

  setActive(active) {
    this.#element.classList.toggle('is-active', active);
    this.#element.setAttribute('aria-pressed', active ? 'true' : 'false');
  }

  destroy() {
    this.#element.removeEventListener('click', this.#clickHandler);
    this.#element.remove();
  }
}
