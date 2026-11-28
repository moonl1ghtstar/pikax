/**
 * BallTracker.js - Read-only ball observation module.
 *
 * While enabled, the module subscribes to validated "adapter:state" events and
 * keeps a bounded history of ball positions. It never predicts, injects input,
 * or claims data when the adapter is disconnected. The history is exposed for
 * future analysis modules and for debugging in the console.
 */

import { Module } from '../../core/Module.js';

export class BallTracker extends Module {
  #samples = [];
  #unsubscribe = null;

  constructor() {
    super({
      id: 'ball-tracker',
      name: 'Ball Tracker',
      description: 'Records validated ball positions and velocity from the game adapter.',
      category: 'Visual',
    });
  }

  getSettingsSchema() {
    return {
      historySize: {
        type: 'number',
        default: 120,
        min: 10,
        max: 600,
        label: 'History size',
      },
    };
  }

  getSamples() {
    return this.#samples.map((sample) => ({ ...sample }));
  }

  getLastSample() {
    const last = this.#samples[this.#samples.length - 1];
    return last ? { ...last } : null;
  }

  getStatus() {
    return {
      sampleCount: this.#samples.length,
      lastSample: this.getLastSample(),
      connected: Boolean(this.adapter?.getSnapshot()?.connected),
    };
  }

  onEnable() {
    if (!this.eventBus) {
      throw new Error('BallTracker requires an event bus.');
    }

    this.#unsubscribe = this.eventBus.on('adapter:state', (snapshot) => {
      if (snapshot?.ball) {
        this.#record(snapshot);
      }
    });

    const current = this.adapter?.getSnapshot();
    if (current?.ball) {
      this.#record(current);
    }
  }

  onDisable() {
    this.#unsubscribe?.();
    this.#unsubscribe = null;
  }

  onDestroy() {
    this.#samples = [];
  }

  /**
   * Stores one snapshot and trims the oldest entries to the configured limit.
   */
  #record(snapshot) {
    const limit = this.settings?.get(this.id, 'historySize') ?? 120;
    this.#samples.push({
      x: snapshot.ball.x,
      y: snapshot.ball.y,
      vx: snapshot.ball.vx,
      vy: snapshot.ball.vy,
      at: Number.isFinite(snapshot.updatedAt) ? snapshot.updatedAt : Date.now(),
    });

    if (this.#samples.length > limit) {
      this.#samples.splice(0, this.#samples.length - limit);
    }
  }
}
