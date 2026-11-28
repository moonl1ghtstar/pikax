/**
 * LandingPredictor.js - Placeholder module for verified landing prediction.
 *
 * Accurate prediction requires the original game's physics constants and
 * coordinate conventions. The repository does not contain verified game source,
 * so this module is registered as unavailable instead of showing guessed
 * values. It can be implemented once a validated physics model is supplied to
 * GameAdapter and covered by tests.
 */

import { Module } from '../../core/Module.js';

export class LandingPredictor extends Module {
  constructor() {
    super({
      id: 'landing-predictor',
      name: 'Landing Predictor',
      description: 'Calculates the expected landing point once a verified physics model is available.',
      category: 'Visual',
      available: false,
      unavailableReason: 'No verified Pikachu Volleyball physics model is available.',
    });
  }
}
