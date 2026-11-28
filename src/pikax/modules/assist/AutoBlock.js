/**
 * AutoBlock.js - Registered experiment module with no automatic input.
 *
 * The module exists so the category and registry structure are complete, but it
 * is marked unavailable. Automatic defense requires both verified game state
 * and a sanctioned local-only input path; neither exists in this repository.
 * No synthetic keyboard events or anti-cheat bypasses are implemented.
 */

import { Module } from '../../core/Module.js';

export class AutoBlock extends Module {
  constructor() {
    super({
      id: 'auto-block',
      name: 'AutoBlock',
      description: 'Experimental defensive analysis. Automatic input is not implemented.',
      category: 'Combat',
      available: false,
      unavailableReason:
        'Automatic input is disabled: no verified local-only input path or physics model.',
    });
  }
}
