/**
 * PlayerDetector.js — Identifies which player the PikaX user controls.
 *
 * Priority:
 *  1. Explicit setting ('player1' | 'player2') -> source: 'setting', confidence: 'high'
 *  2. Game menu selection / start key:
 *     - with-computer mode:
 *       - KeyZ confirms Player 1 human, Player 2 computer
 *       - Enter confirms Player 2 human, Player 1 computer
 *     -> source: 'menu', confidence: 'high'
 *  3. Bridge metadata:
 *     - If bridge reports isComputer explicitly (e.g. player1.isComputer === false and player2.isComputer === true)
 *     -> source: 'bridge', confidence: 'high'
 *  4. Passive player-specific keyboard activity (in two-player / fallback mode):
 *     - Player 1 keys: KeyD, KeyG, KeyR, KeyV, KeyZ, KeyF
 *     - Player 2 keys: ArrowLeft, ArrowRight, ArrowUp, ArrowDown, Enter
 *     - Uses a short observation window (default 2000ms) and stable selection logic:
 *       if both input groups active or simultaneous, retains the last confidently detected side.
 *     -> source: 'input', confidence: 'medium'
 *  5. Unknown -> player: null, source: 'unknown', confidence: 'low'
 *
 * Never modifies the original game or synthesizes input events.
 * Never calls preventDefault or stopPropagation.
 */

export const PLAYER1_KEYS = Object.freeze(new Set(['KeyD', 'KeyG', 'KeyR', 'KeyV', 'KeyZ', 'KeyF']));
export const PLAYER2_KEYS = Object.freeze(new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Enter']));

export class PlayerDetector {
  #window = null;
  #adapter = null;
  #manual = 'auto'; // 'auto' | 'player1' | 'player2'
  #freshnessMs;

  // Menu tracking
  #gameMode = 'with-computer'; // default in pikavolley.js (selectedWithWho starts at 0: with computer)
  #menuPlayer = null; // 'player1' | 'player2' | null

  // Input tracking
  #inputPlayer = null; // 'player1' | 'player2' | null
  #lastInputTime = 0;
  #p1Active = false;
  #p2Active = false;

  #onKeyDown;
  #onKeyUp;

  /**
   * @param {object} [options]
   * @param {Window} [options.window] Event target for keyboard events
   * @param {import('../../adapters/PikachuVolleyball/GameAdapter.js').GameAdapter} [options.adapter]
   * @param {number} [options.freshnessMs] Observation window in ms
   */
  constructor({ window = null, adapter = null, freshnessMs = 2500 } = {}) {
    this.#window = window;
    this.#adapter = adapter;
    this.#freshnessMs = freshnessMs;

    this.#onKeyDown = (e) => this.#handleKeyDown(e);
    this.#onKeyUp = (e) => this.#handleKeyUp(e);

    if (this.#window && typeof this.#window.addEventListener === 'function') {
      this.#window.addEventListener('keydown', this.#onKeyDown);
      this.#window.addEventListener('keyup', this.#onKeyUp);
    }
  }

  setManual(setting) {
    if (setting === 'player1' || setting === 'player2' || setting === 'auto') {
      this.#manual = setting;
    }
  }

  notifyGameMode(mode) {
    this.#gameMode = mode;
    this.#menuPlayer = null;
  }

  notifyMenuStart(startKey) {
    if (this.#gameMode === 'with-computer') {
      if (startKey === 'KeyZ') {
        this.#menuPlayer = 'player1';
      } else if (startKey === 'Enter') {
        this.#menuPlayer = 'player2';
      }
    } else {
      // In two-player mode, menu start key does not define who PikaX user is
      this.#menuPlayer = null;
    }
  }

  #handleKeyDown(event) {
    if (event.repeat) {
      return;
    }
    const code = event?.code;
    if (typeof code !== 'string') {
      return;
    }

    // Passive observation of menu navigation/selection if at menu
    if (this.#gameMode === 'with-computer' || this.#gameMode === null) {
      // If menu selection key is pressed
      if (code === 'KeyZ') {
        this.#menuPlayer = 'player1';
      } else if (code === 'Enter') {
        this.#menuPlayer = 'player2';
      }
    }

    // Track mode toggle keys at menu if user navigates menu with ArrowUp/Down/KeyR/KeyV
    if (code === 'ArrowDown' || code === 'KeyV') {
      // moves to with friend or stays
    }

    // Passive player key observation
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const isP1 = PLAYER1_KEYS.has(code);
    const isP2 = PLAYER2_KEYS.has(code);

    if (isP1 && isP2) {
      return;
    }

    if (isP1) {
      this.#p1Active = true;
      // If p2 is also active simultaneously, retain previous selection
      if (!this.#p2Active) {
        this.#inputPlayer = 'player1';
      }
      this.#lastInputTime = now;
    } else if (isP2) {
      this.#p2Active = true;
      if (!this.#p1Active) {
        this.#inputPlayer = 'player2';
      }
      this.#lastInputTime = now;
    }
  }

  #handleKeyUp(event) {
    const code = event?.code;
    if (typeof code !== 'string') {
      return;
    }

    if (PLAYER1_KEYS.has(code)) {
      this.#p1Active = false;
    }
    if (PLAYER2_KEYS.has(code)) {
      this.#p2Active = false;
    }
  }

  /**
   * Evaluates bridge metadata from adapter snapshot if available.
   * @returns {'player1'|'player2'|null}
   */
  #checkBridgeMetadata() {
    if (!this.#adapter) {
      return null;
    }
    try {
      const snapshot = this.#adapter.getSnapshot();
      if (!snapshot || !snapshot.connected || !snapshot.players) {
        return null;
      }
      const p1 = snapshot.players.player1;
      const p2 = snapshot.players.player2;

      // In single-player bridge game:
      if (p1 && typeof p1.isComputer === 'boolean' && p2 && typeof p2.isComputer === 'boolean') {
        if (!p1.isComputer && p2.isComputer) {
          return 'player1';
        }
        if (p1.isComputer && !p2.isComputer) {
          return 'player2';
        }
      }
    } catch {
      // Ignore
    }
    return null;
  }

  /**
   * Returns current controlled-player detection state:
   * {
   *   player: 'player1' | 'player2' | null,
   *   source: 'setting' | 'menu' | 'bridge' | 'input' | 'unknown',
   *   confidence: 'high' | 'medium' | 'low'
   * }
   */
  getDetection() {
    // 1. Explicit setting (highest priority)
    if (this.#manual === 'player1') {
      return { player: 'player1', source: 'setting', confidence: 'high' };
    }
    if (this.#manual === 'player2') {
      return { player: 'player2', source: 'setting', confidence: 'high' };
    }

    // 2. Game menu selection
    if (this.#menuPlayer) {
      return { player: this.#menuPlayer, source: 'menu', confidence: 'high' };
    }

    // 3. Bridge metadata
    const bridgePlayer = this.#checkBridgeMetadata();
    if (bridgePlayer) {
      return { player: bridgePlayer, source: 'bridge', confidence: 'high' };
    }

    // 4. Passive input observation
    if (this.#inputPlayer) {
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (now - this.#lastInputTime <= this.#freshnessMs) {
        return { player: this.#inputPlayer, source: 'input', confidence: 'medium' };
      }
      // Input is stale; retain selection if game active or reset
      this.#inputPlayer = null;
    }

    // 5. Unknown
    return { player: null, source: 'unknown', confidence: 'low' };
  }

  destroy() {
    if (this.#window && typeof this.#window.removeEventListener === 'function') {
      this.#window.removeEventListener('keydown', this.#onKeyDown);
      this.#window.removeEventListener('keyup', this.#onKeyUp);
    }
    this.#window = null;
    this.#adapter = null;
    this.#menuPlayer = null;
    this.#inputPlayer = null;
    this.#p1Active = false;
    this.#p2Active = false;
  }
}
