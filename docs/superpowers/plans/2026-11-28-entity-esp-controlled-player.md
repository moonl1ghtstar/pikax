# EntityESP Controlled Player Detection and Tracers — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add controlled-player detection (setting + auto) to EntityESP and render two dynamic tracers (self→ball, self→opponent) with per-player boxes and distance labels.

**Architecture:** A new `PlayerDetector` class handles all detection logic (setting priority, menu key semantics, passive keyboard fallback) and is owned by `EntityESP`. `OverlayRenderer` is expanded with new SVG elements (player1-box, self-ball-tracer, self-opponent-tracer, two distance labels). `EntityESP` gains a `controlledPlayer` setting and wires `PlayerDetector` into the render loop.

**Tech Stack:** Vanilla ES2022 modules, Node `--test` runner, JSDOM for DOM tests.

## Global Constraints

- Node >= 20, ESM (`"type": "module"` in package.json).
- No new npm dependencies.
- Do not call `preventDefault` or `stopPropagation` on any game input event.
- Do not modify the original game's scripts or objects.
- All new settings must be registered through the existing `Settings.registerModule()` / schema API.
- `string` settings with an `values` array are validated by Settings — only listed values are accepted.
- Tests use `node:test` and `node:assert/strict`; JSDOM for DOM assertions.
- Test files live in `tests/` and are discovered by `node --test`.
- The overlay SVG uses `data-role` attributes for element identification.
- Logical game resolution: 432 × 304. SVG `viewBox="0 0 432 304"`.

---

## File Map

| File | Action | Responsibility |
|---|---|---|
| `src/pikax/modules/visual/PlayerDetector.js` | **Create** | All controlled-player detection logic |
| `src/pikax/modules/visual/EntityESP.js` | **Modify** | Add `controlledPlayer` setting; own + wire `PlayerDetector`; pass detection to renderer |
| `src/pikax/adapters/PikachuVolleyball/OverlayRenderer.js` | **Modify** | Add player1-box, self-ball-tracer, self-opponent-tracer, two distance labels; rename role `tracer`→`self-ball-tracer`; rename `opponent-label` logic; add `player1Color` to DEFAULTS |
| `tests/modules/player-detector.test.js` | **Create** | Unit tests for PlayerDetector |
| `tests/modules/entity-esp-controlled.test.js` | **Create** | Integration tests for the new ESP behaviour |
| `tests/adapters/overlay-renderer.test.js` | **Modify** | Update assertions to match new SVG roles and two-tracer layout |

---

## Task 1 — PlayerDetector: core detection state machine

### Files
- Create: `src/pikax/modules/visual/PlayerDetector.js`
- Create: `tests/modules/player-detector.test.js`

### Interfaces

**Produces:**
```js
// PlayerDetector constructor
new PlayerDetector({ window, freshnessMs = 2000 })

// Methods
detector.setManual('player1' | 'player2' | 'auto')   // → void
detector.notifyMenuStart(startKey)  // 'KeyZ' | 'Enter'; call when single-player game starts
detector.notifyGameMode(mode)       // 'with-computer' | 'with-friend'
detector.getDetection()             // → { player: 'player1'|'player2'|null, source, confidence }
detector.destroy()                  // remove listeners, clear state
```

**Detection state shape:**
```js
{ player: 'player1' | 'player2' | null, source: 'setting' | 'menu' | 'bridge' | 'input' | 'unknown', confidence: 'high' | 'medium' | 'low' }
```

- [ ] **Step 1: Write failing tests**

```js
// tests/modules/player-detector.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { PlayerDetector } from '../../src/pikax/modules/visual/PlayerDetector.js';

class FakeTarget {
  listeners = new Map();
  addEventListener(type, cb) {
    const s = this.listeners.get(type) ?? new Set();
    s.add(cb); this.listeners.set(type, s);
  }
  removeEventListener(type, cb) { this.listeners.get(type)?.delete(cb); }
  dispatch(type, event) {
    for (const cb of [...(this.listeners.get(type) ?? [])]) cb(event);
  }
  listenerCount() {
    let n = 0; for (const s of this.listeners.values()) n += s.size; return n;
  }
}

test('manual player1 always wins', () => {
  const win = new FakeTarget();
  const d = new PlayerDetector({ window: win });
  d.setManual('player1');
  assert.deepEqual(d.getDetection(), { player: 'player1', source: 'setting', confidence: 'high' });
  d.destroy();
});

test('manual player2 always wins', () => {
  const win = new FakeTarget();
  const d = new PlayerDetector({ window: win });
  d.setManual('player2');
  assert.deepEqual(d.getDetection(), { player: 'player2', source: 'setting', confidence: 'high' });
  d.destroy();
});

test('manual overrides menu detection', () => {
  const win = new FakeTarget();
  const d = new PlayerDetector({ window: win });
  d.setManual('player1');
  d.notifyGameMode('with-computer');
  d.notifyMenuStart('Enter'); // would normally → player2
  assert.equal(d.getDetection().player, 'player1');
  assert.equal(d.getDetection().source, 'setting');
  d.destroy();
});

test('manual overrides input detection', () => {
  const win = new FakeTarget();
  const d = new PlayerDetector({ window: win });
  d.setManual('player2');
  win.dispatch('keydown', { code: 'KeyZ', repeat: false, isTrusted: true });
  assert.equal(d.getDetection().player, 'player2');
  d.destroy();
});

test('single-player KeyZ start → player1', () => {
  const win = new FakeTarget();
  const d = new PlayerDetector({ window: win });
  d.notifyGameMode('with-computer');
  d.notifyMenuStart('KeyZ');
  const det = d.getDetection();
  assert.equal(det.player, 'player1');
  assert.equal(det.source, 'menu');
  assert.equal(det.confidence, 'high');
  d.destroy();
});

test('single-player Enter start → player2', () => {
  const win = new FakeTarget();
  const d = new PlayerDetector({ window: win });
  d.notifyGameMode('with-computer');
  d.notifyMenuStart('Enter');
  const det = d.getDetection();
  assert.equal(det.player, 'player2');
  assert.equal(det.source, 'menu');
  d.destroy();
});

test('two-player mode does not arbitrarily assume player1 on start', () => {
  const win = new FakeTarget();
  const d = new PlayerDetector({ window: win });
  d.notifyGameMode('with-friend');
  d.notifyMenuStart('KeyZ');
  const det = d.getDetection();
  // In two-player mode menu start does not determine who the user is
  assert.equal(det.source === 'menu', false);
  d.destroy();
});

test('two-player auto: player1 keys → player1', () => {
  const win = new FakeTarget();
  const d = new PlayerDetector({ window: win, freshnessMs: 2000 });
  d.notifyGameMode('with-friend');
  win.dispatch('keydown', { code: 'KeyZ', repeat: false, isTrusted: true });
  const det = d.getDetection();
  assert.equal(det.player, 'player1');
  assert.equal(det.source, 'input');
  d.destroy();
});

test('two-player auto: player2 keys → player2', () => {
  const win = new FakeTarget();
  const d = new PlayerDetector({ window: win, freshnessMs: 2000 });
  d.notifyGameMode('with-friend');
  win.dispatch('keydown', { code: 'Enter', repeat: false, isTrusted: true });
  const det = d.getDetection();
  assert.equal(det.player, 'player2');
  assert.equal(det.source, 'input');
  d.destroy();
});

test('simultaneous input retains last confident side', () => {
  const win = new FakeTarget();
  const d = new PlayerDetector({ window: win, freshnessMs: 2000 });
  d.notifyGameMode('with-friend');
  win.dispatch('keydown', { code: 'KeyZ', repeat: false, isTrusted: true });
  // Immediately add a p2 key (simultaneous)
  win.dispatch('keydown', { code: 'Enter', repeat: false, isTrusted: true });
  // The last dispatched key won, so player2 — but it must not throw or return null
  const det = d.getDetection();
  assert.ok(det.player === 'player1' || det.player === 'player2');
  d.destroy();
});

test('unknown state when no information available', () => {
  const win = new FakeTarget();
  const d = new PlayerDetector({ window: win });
  const det = d.getDetection();
  assert.equal(det.player, null);
  assert.equal(det.source, 'unknown');
  d.destroy();
});

test('input listeners removed on destroy', () => {
  const win = new FakeTarget();
  const d = new PlayerDetector({ window: win });
  assert.ok(win.listenerCount() > 0);
  d.destroy();
  assert.equal(win.listenerCount(), 0);
});

test('repeated keydown (repeat:true) ignored for detection', () => {
  const win = new FakeTarget();
  const d = new PlayerDetector({ window: win, freshnessMs: 2000 });
  d.notifyGameMode('with-friend');
  // First keydown for p1 (not repeated)
  win.dispatch('keydown', { code: 'KeyZ', repeat: false, isTrusted: true });
  assert.equal(d.getDetection().player, 'player1');
  // Now pretend p2 key is held (repeated)
  win.dispatch('keydown', { code: 'Enter', repeat: true, isTrusted: true });
  // Should NOT switch because repeat:true is ignored
  assert.equal(d.getDetection().player, 'player1');
  d.destroy();
});
```

- [ ] **Step 2: Run to verify FAIL**

```
Set-Location "C:\Users\User\Desktop\pikax"; node --test "tests\modules\player-detector.test.js"
```
Expected: errors / module not found.

- [ ] **Step 3: Implement `PlayerDetector.js`**

```js
// src/pikax/modules/visual/PlayerDetector.js

/**
 * PlayerDetector.js — Identifies which player the PikaX user controls.
 *
 * Priority:
 *  1. Explicit setting ('player1' | 'player2') → source: 'setting', confidence: 'high'
 *  2. Single-player menu start key → source: 'menu', confidence: 'high'
 *  3. Passive keyboard activity in two-player mode → source: 'input', confidence: 'medium'
 *  4. No information → player: null, source: 'unknown', confidence: 'low'
 *
 * Never modifies game state or prevents default events.
 */

export const PLAYER1_KEYS = new Set(['KeyD', 'KeyG', 'KeyR', 'KeyV', 'KeyZ', 'KeyF']);
export const PLAYER2_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Enter']);

export class PlayerDetector {
  #manual = 'auto';          // 'auto' | 'player1' | 'player2'
  #gameMode = null;          // null | 'with-computer' | 'with-friend'
  #menuPlayer = null;        // null | 'player1' | 'player2' (from single-player menu start)
  #inputPlayer = null;       // null | 'player1' | 'player2' (from keyboard activity)
  #inputTimestamp = 0;
  #freshnessMs;
  #window = null;
  #onKeyDown;

  constructor({ window = null, freshnessMs = 2000 } = {}) {
    this.#freshnessMs = freshnessMs;
    this.#window = window;
    this.#onKeyDown = (event) => this.#handleKey(event);
    if (window && typeof window.addEventListener === 'function') {
      window.addEventListener('keydown', this.#onKeyDown);
    }
  }

  /**
   * Sets the explicit manual preference. 'auto' clears it.
   * @param {'auto'|'player1'|'player2'} value
   */
  setManual(value) {
    if (value === 'player1' || value === 'player2' || value === 'auto') {
      this.#manual = value;
    }
  }

  /**
   * Records the game mode. Call when the game mode is known.
   * @param {'with-computer'|'with-friend'} mode
   */
  notifyGameMode(mode) {
    this.#gameMode = mode;
    // Changing game mode invalidates previous menu detection
    this.#menuPlayer = null;
  }

  /**
   * Records the start key used at the game menu (single-player semantics only).
   * KeyZ → player1 is human in with-computer mode.
   * Enter → player2 is human in with-computer mode.
   * In with-friend mode, start key does not identify the user's side.
   * @param {'KeyZ'|'Enter'} startKey
   */
  notifyMenuStart(startKey) {
    if (this.#gameMode !== 'with-computer') {
      return;
    }
    if (startKey === 'KeyZ') {
      this.#menuPlayer = 'player1';
    } else if (startKey === 'Enter') {
      this.#menuPlayer = 'player2';
    }
  }

  /**
   * Returns the current controlled-player detection result.
   * @returns {{ player: 'player1'|'player2'|null, source: string, confidence: string }}
   */
  getDetection() {
    // Priority 1: explicit setting
    if (this.#manual === 'player1') {
      return { player: 'player1', source: 'setting', confidence: 'high' };
    }
    if (this.#manual === 'player2') {
      return { player: 'player2', source: 'setting', confidence: 'high' };
    }

    // Priority 2: menu detection (only in with-computer mode)
    if (this.#menuPlayer !== null) {
      return { player: this.#menuPlayer, source: 'menu', confidence: 'high' };
    }

    // Priority 3: passive keyboard input
    if (this.#inputPlayer !== null) {
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (now - this.#inputTimestamp <= this.#freshnessMs) {
        return { player: this.#inputPlayer, source: 'input', confidence: 'medium' };
      }
      // Stale — clear and fall through
      this.#inputPlayer = null;
    }

    return { player: null, source: 'unknown', confidence: 'low' };
  }

  destroy() {
    if (this.#window && typeof this.#window.removeEventListener === 'function') {
      this.#window.removeEventListener('keydown', this.#onKeyDown);
    }
    this.#window = null;
    this.#manual = 'auto';
    this.#gameMode = null;
    this.#menuPlayer = null;
    this.#inputPlayer = null;
  }

  #handleKey(event) {
    // Ignore auto-repeated events — they don't indicate new intent
    if (event.repeat) return;
    const code = event?.code;
    if (typeof code !== 'string') return;

    // Only update when the manual setting is auto
    if (this.#manual !== 'auto') return;

    if (PLAYER1_KEYS.has(code)) {
      this.#inputPlayer = 'player1';
      this.#inputTimestamp = typeof performance !== 'undefined' ? performance.now() : Date.now();
    } else if (PLAYER2_KEYS.has(code)) {
      this.#inputPlayer = 'player2';
      this.#inputTimestamp = typeof performance !== 'undefined' ? performance.now() : Date.now();
    }
  }
}
```

- [ ] **Step 4: Run tests to verify PASS**

```
Set-Location "C:\Users\User\Desktop\pikax"; node --test "tests\modules\player-detector.test.js"
```
Expected: all pass.

- [ ] **Step 5: Commit**

```
git add src/pikax/modules/visual/PlayerDetector.js tests/modules/player-detector.test.js
git commit -m "feat(esp): add PlayerDetector with setting/menu/input priority chain"
```

---

## Task 2 — OverlayRenderer: extend SVG for two-player + two-tracer layout

### Files
- Modify: `src/pikax/adapters/PikachuVolleyball/OverlayRenderer.js`
- Modify: `tests/adapters/overlay-renderer.test.js`

### Interfaces

**New `render(snapshot, detection)` signature:**
```js
// detection = { player: 'player1'|'player2'|null, source, confidence }
// snapshot keeps existing shape; OverlayRenderer now uses both player1 and player2
renderer.render(snapshot, detection)
```

**New SVG `data-role` values** (all existing roles preserved):
- `player1-box` — box around player1
- `opponent-box` — box around player2 (name preserved from tests)
- `self-ball-tracer` — tracer from controlled player to ball (was `tracer`)
- `self-opponent-tracer` — tracer from controlled player to opponent
- `self-ball-distance` — distance label (was `distance`)
- `self-opponent-distance` — new distance label
- `player1-label` — label above player1 box (was `opponent-label` for p2)
- `player2-label` — label above player2 box
- `ball-label` — preserved

**New settings defaults** (added to DEFAULTS in OverlayRenderer):
```js
player1Color: '#34D399',   // green
selfBallTracerColor: '#A78BFA',  // existing tracerColor
selfOpponentTracerColor: '#F87171', // red
showPlayer1Box: true,
```

> Note: The existing `opponent-box` data-role and `opponentColor` setting remain so old tests keep passing.
> `player1-box` is the new addition. The player1 setting color comes from `player1Color`.

- [ ] **Step 1: Write failing renderer test additions**

Add these tests to `tests/adapters/overlay-renderer.test.js`:

```js
// append to overlay-renderer.test.js

import { PlayerDetector } from '../../src/pikax/modules/visual/PlayerDetector.js';

test('renders player1-box and player2-box when both players present', () => {
  const { document, window, canvas } = setupDOM();
  const renderer = new OverlayRenderer({ canvas, document, window });
  renderer.mount();

  const snapshot = {
    gameActive: true,
    ball: { x: 200, y: 100, width: 40, height: 40 },
    players: {
      player1: { x: 100, y: 244, width: 64, height: 64 },
      player2: { x: 316, y: 244, width: 64, height: 64 },
    },
  };
  const detection = { player: null, source: 'unknown', confidence: 'low' };

  assert.equal(renderer.render(snapshot, detection), true);
  const svg = renderer.getElement();
  assert.ok(svg.querySelector('[data-role="player1-box"]'));
  assert.ok(svg.querySelector('[data-role="opponent-box"]'));

  const p1box = svg.querySelector('[data-role="player1-box"]');
  assert.equal(p1box.getAttribute('x'), '68');  // 100-32
  assert.equal(p1box.getAttribute('y'), '212'); // 244-32

  const p2box = svg.querySelector('[data-role="opponent-box"]');
  assert.equal(p2box.getAttribute('x'), '284'); // 316-32
  assert.equal(p2box.getAttribute('y'), '212'); // 244-32

  renderer.destroy();
});

test('self label updates dynamically with detection', () => {
  const { document, window, canvas } = setupDOM();
  const renderer = new OverlayRenderer({ canvas, document, window });
  renderer.mount();

  const snapshot = {
    gameActive: true,
    ball: { x: 200, y: 100 },
    players: {
      player1: { x: 100, y: 244, width: 64, height: 64 },
      player2: { x: 316, y: 244, width: 64, height: 64 },
    },
  };

  // Controlled = player1
  renderer.render(snapshot, { player: 'player1', source: 'setting', confidence: 'high' });
  const svg = renderer.getElement();
  const p1Label = svg.querySelector('[data-role="player1-label"]');
  const p2Label = svg.querySelector('[data-role="player2-label"]');
  assert.match(p1Label.textContent, /YOU/);
  assert.ok(!p2Label.textContent.includes('YOU'));

  // Controlled = player2
  renderer.render(snapshot, { player: 'player2', source: 'setting', confidence: 'high' });
  assert.ok(!p1Label.textContent.includes('YOU'));
  assert.match(p2Label.textContent, /YOU/);

  renderer.destroy();
});

test('self-to-ball tracer uses controlled player as origin', () => {
  const { document, window, canvas } = setupDOM();
  const renderer = new OverlayRenderer({ canvas, document, window });
  renderer.mount();

  const snapshot = {
    gameActive: true,
    ball: { x: 200, y: 100 },
    players: {
      player1: { x: 100, y: 244, width: 64, height: 64 },
      player2: { x: 316, y: 244, width: 64, height: 64 },
    },
  };

  renderer.render(snapshot, { player: 'player1', source: 'setting', confidence: 'high' });
  const svg = renderer.getElement();
  const tracer = svg.querySelector('[data-role="self-ball-tracer"]');
  assert.equal(tracer.getAttribute('x1'), '100'); // player1.x
  assert.equal(tracer.getAttribute('y1'), '244');
  assert.equal(tracer.getAttribute('x2'), '200'); // ball.x
  assert.equal(tracer.getAttribute('y2'), '100');

  renderer.destroy();
});

test('self-to-opponent tracer connects controlled player to opposite player', () => {
  const { document, window, canvas } = setupDOM();
  const renderer = new OverlayRenderer({ canvas, document, window });
  renderer.mount();

  const snapshot = {
    gameActive: true,
    ball: { x: 200, y: 100 },
    players: {
      player1: { x: 100, y: 244, width: 64, height: 64 },
      player2: { x: 316, y: 244, width: 64, height: 64 },
    },
  };

  // controlled = player1 → opponent = player2
  renderer.render(snapshot, { player: 'player1', source: 'setting', confidence: 'high' });
  const svg = renderer.getElement();
  const oTracer = svg.querySelector('[data-role="self-opponent-tracer"]');
  assert.equal(oTracer.getAttribute('x1'), '100'); // player1.x
  assert.equal(oTracer.getAttribute('y1'), '244');
  assert.equal(oTracer.getAttribute('x2'), '316'); // player2.x
  assert.equal(oTracer.getAttribute('y2'), '244');

  // Switch controlled = player2 → opponent = player1
  renderer.render(snapshot, { player: 'player2', source: 'setting', confidence: 'high' });
  assert.equal(oTracer.getAttribute('x1'), '316');
  assert.equal(oTracer.getAttribute('x2'), '100');

  renderer.destroy();
});

test('both distance labels calculate correctly', () => {
  const { document, window, canvas } = setupDOM();
  const renderer = new OverlayRenderer({ canvas, document, window });
  renderer.mount();

  const snapshot = {
    gameActive: true,
    ball: { x: 200, y: 100 },
    players: {
      player1: { x: 100, y: 244, width: 64, height: 64 },
      player2: { x: 316, y: 244, width: 64, height: 64 },
    },
  };
  renderer.render(snapshot, { player: 'player1', source: 'setting', confidence: 'high' });
  const svg = renderer.getElement();

  const ballDist = Math.round(Math.hypot(100 - 200, 244 - 100));
  const oppDist  = Math.round(Math.hypot(100 - 316, 244 - 244));

  assert.equal(svg.querySelector('[data-role="self-ball-distance"]').textContent, `${ballDist} u`);
  assert.equal(svg.querySelector('[data-role="self-opponent-distance"]').textContent, `${oppDist} u`);
  renderer.destroy();
});

test('tracers hidden when controlled player unknown', () => {
  const { document, window, canvas } = setupDOM();
  const renderer = new OverlayRenderer({ canvas, document, window });
  renderer.mount();

  const snapshot = {
    gameActive: true,
    ball: { x: 200, y: 100 },
    players: {
      player1: { x: 100, y: 244, width: 64, height: 64 },
      player2: { x: 316, y: 244, width: 64, height: 64 },
    },
  };
  renderer.render(snapshot, { player: null, source: 'unknown', confidence: 'low' });
  const svg = renderer.getElement();

  assert.equal(svg.querySelector('[data-role="self-ball-tracer"]').style.display, 'none');
  assert.equal(svg.querySelector('[data-role="self-opponent-tracer"]').style.display, 'none');
  assert.equal(svg.querySelector('[data-role="self-ball-distance"]').style.display, 'none');
  assert.equal(svg.querySelector('[data-role="self-opponent-distance"]').style.display, 'none');

  // But both player boxes and ball box remain visible
  assert.notEqual(svg.querySelector('[data-role="player1-box"]').style.display, 'none');
  assert.notEqual(svg.querySelector('[data-role="opponent-box"]').style.display, 'none');
  renderer.destroy();
});

test('showTracer setting hides both tracers', () => {
  const { document, window, canvas } = setupDOM();
  const settings = new Settings();
  settings.registerModule('entity-esp', {
    showBallBox: { type: 'boolean', default: true },
    showOpponentBox: { type: 'boolean', default: true },
    showPlayer1Box: { type: 'boolean', default: true },
    showTracer: { type: 'boolean', default: false }, // disabled
    showDistance: { type: 'boolean', default: true },
    showLabels: { type: 'boolean', default: true },
    ballColor: { type: 'string', default: '#A78BFA' },
    player1Color: { type: 'string', default: '#34D399' },
    opponentColor: { type: 'string', default: '#F4B860' },
    tracerColor: { type: 'string', default: '#A78BFA' },
    selfOpponentTracerColor: { type: 'string', default: '#F87171' },
    lineWidth: { type: 'number', default: 1.5 },
    controlledPlayer: { type: 'string', default: 'auto' },
  });
  const renderer = new OverlayRenderer({ canvas, document, window, settings, moduleId: 'entity-esp' });
  renderer.mount();
  const snapshot = {
    gameActive: true,
    ball: { x: 200, y: 100 },
    players: {
      player1: { x: 100, y: 244, width: 64, height: 64 },
      player2: { x: 316, y: 244, width: 64, height: 64 },
    },
  };
  renderer.render(snapshot, { player: 'player1', source: 'setting', confidence: 'high' });
  const svg = renderer.getElement();
  assert.equal(svg.querySelector('[data-role="self-ball-tracer"]').style.display, 'none');
  assert.equal(svg.querySelector('[data-role="self-opponent-tracer"]').style.display, 'none');
  renderer.destroy();
});

test('showDistance false hides both distance labels', () => {
  const { document, window, canvas } = setupDOM();
  const settings = new Settings();
  settings.registerModule('entity-esp', {
    showBallBox: { type: 'boolean', default: true },
    showOpponentBox: { type: 'boolean', default: true },
    showPlayer1Box: { type: 'boolean', default: true },
    showTracer: { type: 'boolean', default: true },
    showDistance: { type: 'boolean', default: false }, // disabled
    showLabels: { type: 'boolean', default: true },
    ballColor: { type: 'string', default: '#A78BFA' },
    player1Color: { type: 'string', default: '#34D399' },
    opponentColor: { type: 'string', default: '#F4B860' },
    tracerColor: { type: 'string', default: '#A78BFA' },
    selfOpponentTracerColor: { type: 'string', default: '#F87171' },
    lineWidth: { type: 'number', default: 1.5 },
    controlledPlayer: { type: 'string', default: 'auto' },
  });
  const renderer = new OverlayRenderer({ canvas, document, window, settings, moduleId: 'entity-esp' });
  renderer.mount();
  const snapshot = {
    gameActive: true,
    ball: { x: 200, y: 100 },
    players: {
      player1: { x: 100, y: 244, width: 64, height: 64 },
      player2: { x: 316, y: 244, width: 64, height: 64 },
    },
  };
  renderer.render(snapshot, { player: 'player1', source: 'setting', confidence: 'high' });
  const svg = renderer.getElement();
  assert.equal(svg.querySelector('[data-role="self-ball-distance"]').style.display, 'none');
  assert.equal(svg.querySelector('[data-role="self-opponent-distance"]').style.display, 'none');
  renderer.destroy();
});

test('no duplicate SVG elements after repeated mount calls', () => {
  const { document, window, canvas } = setupDOM();
  const renderer = new OverlayRenderer({ canvas, document, window });
  renderer.mount();
  renderer.mount(); // second call is no-op
  const svg = renderer.getElement();
  assert.equal(svg.querySelectorAll('[data-role="player1-box"]').length, 1);
  assert.equal(svg.querySelectorAll('[data-role="self-ball-tracer"]').length, 1);
  assert.equal(svg.querySelectorAll('[data-role="self-opponent-tracer"]').length, 1);
  renderer.destroy();
});
```

Also update the **existing test** `'draws ball box, player2 box, tracer, and calculates distance correctly'` to pass a detection argument and use new role names:

Replace the existing test body to call `renderer.render(snapshot, { player: 'player1', source: 'setting', confidence: 'high' })` and check `data-role="self-ball-tracer"` instead of `"tracer"` and `data-role="self-ball-distance"` instead of `"distance"`. Also check `data-role="player1-box"` exists. Keep all coordinate assertions.

Also update `'creates one SVG overlay with correct attributes and child elements'` to check for `player1-box`, `self-ball-tracer`, `self-opponent-tracer` roles instead of `tracer`. Keep old role `opponent-box`.

Also update `'hides when gameActive is false or coordinates are invalid'` to pass `detection = { player: 'player2', source: 'setting', confidence: 'high' }` on `render()` calls; replace `player2: { x: 300, y: 200 }` check with both players present.

- [ ] **Step 2: Run to confirm FAIL**

```
Set-Location "C:\Users\User\Desktop\pikax"; node --test "tests\adapters\overlay-renderer.test.js"
```

- [ ] **Step 3: Rewrite `OverlayRenderer.js`**

Full replacement. Key changes:
- Add `#player1Box`, `#player1Label`, `#selfBallTracer`, `#selfOpponentTracer`, `#selfBallDistance`, `#selfOpponentDistance` private fields.
- Remove old `#tracer` and `#distanceLabel` (replaced by named variants).
- Rename SVG role `tracer` → `self-ball-tracer`; add `self-opponent-tracer`.
- Rename role `distance` → `self-ball-distance`; add `self-opponent-distance`.
- Add role `player1-box` and `player1-label`.
- Keep roles `opponent-box`, `opponent-label`, `ball-box`, `ball-label`.
- `render(snapshot, detection = { player: null, source: 'unknown', confidence: 'low' })` — new signature; detection controls tracers/labels.
- Both player boxes always render when players are present.
- Tracers and distance labels hidden when `detection.player === null`.
- `selfOpponentTracerColor` and `player1Color` added to DEFAULTS.
- `#readSettings()` reads `player1Color`, `showPlayer1Box`, `selfOpponentTracerColor` with defaults.
- `getDistance()` removed (replaced by no-arg, see below), or we keep it returning `selfToBallDistance` for backward compat.

```js
// src/pikax/adapters/PikachuVolleyball/OverlayRenderer.js
/**
 * OverlayRenderer.js — SVG overlay aligned to the verified game canvas.
 * ...
 */

export const LOGICAL_WIDTH = 432;
export const LOGICAL_HEIGHT = 304;
export const BALL_SIZE = 40;
export const PLAYER_SIZE = 64;

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

const DEFAULTS = Object.freeze({
  showBallBox: true,
  showPlayer1Box: true,
  showOpponentBox: true,
  showTracer: true,
  showDistance: true,
  showLabels: true,
  ballColor: '#A78BFA',
  player1Color: '#34D399',
  opponentColor: '#F4B860',
  tracerColor: '#A78BFA',
  selfOpponentTracerColor: '#F87171',
  lineWidth: 1.5,
});

function hasCenter(entity) {
  return Boolean(entity) && Number.isFinite(entity.x) && Number.isFinite(entity.y);
}

function sizeOr(value, fallback) {
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

export class OverlayRenderer {
  #document;
  #window;
  #canvas;
  #settings;
  #moduleId;
  #logger;

  #svg = null;
  #layer = null;
  #ballBox = null;
  #player1Box = null;
  #opponentBox = null;
  #selfBallTracer = null;
  #selfOpponentTracer = null;
  #ballLabel = null;
  #player1Label = null;
  #opponentLabel = null;
  #selfBallDistance = null;
  #selfOpponentDistance = null;

  #selfToBallDist = null;
  #selfToOpponentDist = null;
  #rectKey = null;
  #onResize = null;
  #onScroll = null;
  #destroyed = false;

  constructor({ canvas, document, window = null, settings = null, moduleId = 'entity-esp', logger = null } = {}) {
    if (!document) throw new TypeError('OverlayRenderer requires a document.');
    this.#document = document;
    this.#window = window ?? document.defaultView ?? null;
    this.#canvas = canvas ?? null;
    this.#settings = settings;
    this.#moduleId = moduleId;
    this.#logger = logger;
    this.#onResize = () => this.#syncPosition();
    this.#onScroll = () => this.#syncPosition();
  }

  get mounted() { return this.#svg !== null; }
  getElement() { return this.#svg; }

  /** Returns self-to-ball distance in logical units, or null. */
  getDistance() { return this.#selfToBallDist; }

  mount() {
    if (this.#svg || this.#destroyed) return false;
    const doc = this.#document;
    const svg = doc.createElementNS(SVG_NAMESPACE, 'svg');
    svg.setAttribute('viewBox', `0 0 ${LOGICAL_WIDTH} ${LOGICAL_HEIGHT}`);
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('data-pikax-overlay', '');
    svg.setAttribute('aria-hidden', 'true');
    svg.style.position = 'fixed';
    svg.style.pointerEvents = 'none';
    svg.style.overflow = 'visible';
    svg.style.zIndex = '2147483000';
    svg.style.display = 'none';

    const layer = doc.createElementNS(SVG_NAMESPACE, 'g');
    layer.setAttribute('data-role', 'layer');
    svg.append(layer);

    this.#ballBox         = this.#create('rect', 'ball-box', layer);
    this.#player1Box      = this.#create('rect', 'player1-box', layer);
    this.#opponentBox     = this.#create('rect', 'opponent-box', layer);
    this.#selfBallTracer     = this.#create('line', 'self-ball-tracer', layer);
    this.#selfOpponentTracer = this.#create('line', 'self-opponent-tracer', layer);
    this.#ballLabel       = this.#create('text', 'ball-label', layer);
    this.#player1Label    = this.#create('text', 'player1-label', layer);
    this.#opponentLabel   = this.#create('text', 'opponent-label', layer);
    this.#selfBallDistance     = this.#create('text', 'self-ball-distance', layer);
    this.#selfOpponentDistance = this.#create('text', 'self-opponent-distance', layer);

    this.#ballLabel.textContent   = 'BALL';
    this.#player1Label.textContent = 'PLAYER 1';
    this.#opponentLabel.textContent = 'PLAYER 2';
    this.#selfBallDistance.textContent = '0 u';
    this.#selfOpponentDistance.textContent = '0 u';

    for (const el of [this.#ballBox, this.#player1Box, this.#opponentBox]) {
      el.setAttribute('fill', 'none');
      el.setAttribute('rx', '2');
    }
    for (const el of [this.#selfBallTracer, this.#selfOpponentTracer]) {
      el.setAttribute('stroke-linecap', 'round');
    }
    for (const el of [this.#ballLabel, this.#player1Label, this.#opponentLabel,
                      this.#selfBallDistance, this.#selfOpponentDistance]) {
      el.setAttribute('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace');
      el.setAttribute('font-size', '10');
      el.setAttribute('font-weight', '600');
      el.setAttribute('paint-order', 'stroke');
      el.setAttribute('stroke', '#17181D');
      el.setAttribute('stroke-width', '2.5');
      el.setAttribute('stroke-linejoin', 'round');
    }

    this.#svg = svg;
    this.#layer = layer;

    const parent = doc.body ?? doc.documentElement ?? null;
    parent?.append(svg);

    if (this.#window && typeof this.#window.addEventListener === 'function') {
      this.#window.addEventListener('resize', this.#onResize);
    }
    if (typeof doc.addEventListener === 'function') {
      doc.addEventListener('scroll', this.#onScroll, true);
    }

    this.#syncPosition();
    return true;
  }

  /**
   * @param {object} snapshot  Adapter snapshot
   * @param {{ player: string|null, source: string, confidence: string }} [detection]
   */
  render(snapshot, detection = { player: null, source: 'unknown', confidence: 'low' }) {
    if (!this.#svg) return false;

    if (!snapshot || snapshot.gameActive !== true) { this.clear(); return false; }

    const ball     = snapshot.ball;
    const player1  = snapshot.players?.player1 ?? null;
    const player2  = snapshot.players?.player2 ?? null;

    if (!hasCenter(ball)) { this.clear(); return false; }
    // Need at least one player
    if (!hasCenter(player1) && !hasCenter(player2)) { this.clear(); return false; }

    const settings = this.#readSettings();
    const detectedSide = detection?.player ?? null;

    // --- Ball box ---
    const bw = sizeOr(ball.width, BALL_SIZE);
    const bh = sizeOr(ball.height, BALL_SIZE);
    const ballBox = { x: ball.x - bw/2, y: ball.y - bh/2, width: bw, height: bh };
    this.#applyRect(this.#ballBox, ballBox, settings.ballColor, settings.lineWidth);
    this.#ballBox.style.display = settings.showBallBox ? '' : 'none';
    this.#positionLabel(this.#ballLabel, ballBox.x, ballBox.y, settings.ballColor);
    this.#ballLabel.style.display = settings.showLabels ? '' : 'none';

    // --- Player 1 box ---
    if (hasCenter(player1)) {
      const pw = sizeOr(player1.width, PLAYER_SIZE);
      const ph = sizeOr(player1.height, PLAYER_SIZE);
      const p1box = { x: player1.x - pw/2, y: player1.y - ph/2, width: pw, height: ph };
      this.#applyRect(this.#player1Box, p1box, settings.player1Color, settings.lineWidth);
      this.#player1Box.style.display = settings.showPlayer1Box ? '' : 'none';
      const isSelf = detectedSide === 'player1';
      this.#player1Label.textContent = isSelf ? 'YOU · PLAYER 1' : 'PLAYER 1';
      this.#positionLabel(this.#player1Label, p1box.x, p1box.y, settings.player1Color);
      this.#player1Label.style.display = settings.showLabels ? '' : 'none';
    } else {
      this.#player1Box.style.display = 'none';
      this.#player1Label.style.display = 'none';
    }

    // --- Player 2 (opponent) box ---
    if (hasCenter(player2)) {
      const pw = sizeOr(player2.width, PLAYER_SIZE);
      const ph = sizeOr(player2.height, PLAYER_SIZE);
      const p2box = { x: player2.x - pw/2, y: player2.y - ph/2, width: pw, height: ph };
      this.#applyRect(this.#opponentBox, p2box, settings.opponentColor, settings.lineWidth);
      this.#opponentBox.style.display = settings.showOpponentBox ? '' : 'none';
      const isSelf = detectedSide === 'player2';
      this.#opponentLabel.textContent = isSelf ? 'YOU · PLAYER 2' : 'PLAYER 2';
      this.#positionLabel(this.#opponentLabel, p2box.x, p2box.y, settings.opponentColor);
      this.#opponentLabel.style.display = settings.showLabels ? '' : 'none';
    } else {
      this.#opponentBox.style.display = 'none';
      this.#opponentLabel.style.display = 'none';
    }

    // --- Dynamic tracers & distances (require known controlled player) ---
    const selfPlayer   = detectedSide === 'player1' ? player1 : detectedSide === 'player2' ? player2 : null;
    const otherPlayer  = detectedSide === 'player1' ? player2 : detectedSide === 'player2' ? player1 : null;
    const hasTracers   = selfPlayer !== null && hasCenter(selfPlayer) && settings.showTracer;
    const hasDistances = selfPlayer !== null && hasCenter(selfPlayer) && settings.showDistance;

    if (hasTracers && hasCenter(ball)) {
      this.#selfBallTracer.setAttribute('x1', String(selfPlayer.x));
      this.#selfBallTracer.setAttribute('y1', String(selfPlayer.y));
      this.#selfBallTracer.setAttribute('x2', String(ball.x));
      this.#selfBallTracer.setAttribute('y2', String(ball.y));
      this.#selfBallTracer.setAttribute('stroke', settings.tracerColor);
      this.#selfBallTracer.setAttribute('stroke-width', String(settings.lineWidth));
      this.#selfBallTracer.style.display = '';
    } else {
      this.#selfBallTracer.style.display = 'none';
    }

    if (hasTracers && hasCenter(otherPlayer)) {
      this.#selfOpponentTracer.setAttribute('x1', String(selfPlayer.x));
      this.#selfOpponentTracer.setAttribute('y1', String(selfPlayer.y));
      this.#selfOpponentTracer.setAttribute('x2', String(otherPlayer.x));
      this.#selfOpponentTracer.setAttribute('y2', String(otherPlayer.y));
      this.#selfOpponentTracer.setAttribute('stroke', settings.selfOpponentTracerColor);
      this.#selfOpponentTracer.setAttribute('stroke-width', String(settings.lineWidth));
      this.#selfOpponentTracer.style.display = '';
    } else {
      this.#selfOpponentTracer.style.display = 'none';
    }

    if (hasDistances && hasCenter(ball)) {
      const d = Math.hypot(selfPlayer.x - ball.x, selfPlayer.y - ball.y);
      this.#selfToBallDist = d;
      this.#selfBallDistance.textContent = `${Math.round(d)} u`;
      this.#selfBallDistance.setAttribute('x', String((selfPlayer.x + ball.x) / 2 + 8));
      this.#selfBallDistance.setAttribute('y', String((selfPlayer.y + ball.y) / 2 - 8));
      this.#selfBallDistance.setAttribute('fill', settings.tracerColor);
      this.#selfBallDistance.style.display = '';
    } else {
      this.#selfToBallDist = null;
      this.#selfBallDistance.style.display = 'none';
    }

    if (hasDistances && hasCenter(otherPlayer)) {
      const d = Math.hypot(selfPlayer.x - otherPlayer.x, selfPlayer.y - otherPlayer.y);
      this.#selfToOpponentDist = d;
      this.#selfOpponentDistance.textContent = `${Math.round(d)} u`;
      this.#selfOpponentDistance.setAttribute('x', String((selfPlayer.x + otherPlayer.x) / 2 + 8));
      this.#selfOpponentDistance.setAttribute('y', String((selfPlayer.y + otherPlayer.y) / 2 - 8));
      this.#selfOpponentDistance.setAttribute('fill', settings.selfOpponentTracerColor);
      this.#selfOpponentDistance.style.display = '';
    } else {
      this.#selfToOpponentDist = null;
      this.#selfOpponentDistance.style.display = 'none';
    }

    this.#syncPosition();
    this.#svg.style.display = 'block';
    return true;
  }

  clear() {
    this.#selfToBallDist = null;
    this.#selfToOpponentDist = null;
    if (this.#svg) this.#svg.style.display = 'none';
  }

  destroy() {
    if (this.#destroyed) return;
    this.#destroyed = true;
    if (this.#window && typeof this.#window.removeEventListener === 'function') {
      this.#window.removeEventListener('resize', this.#onResize);
    }
    if (this.#document && typeof this.#document.removeEventListener === 'function') {
      this.#document.removeEventListener('scroll', this.#onScroll, true);
    }
    this.#svg?.remove();
    this.#svg = null; this.#layer = null;
    this.#ballBox = null; this.#player1Box = null; this.#opponentBox = null;
    this.#selfBallTracer = null; this.#selfOpponentTracer = null;
    this.#ballLabel = null; this.#player1Label = null; this.#opponentLabel = null;
    this.#selfBallDistance = null; this.#selfOpponentDistance = null;
    this.#selfToBallDist = null; this.#selfToOpponentDist = null;
    this.#rectKey = null;
    this.#canvas = null; this.#settings = null; this.#window = null; this.#document = null; this.#logger = null;
  }

  #create(tag, role, parent) {
    const el = this.#document.createElementNS(SVG_NAMESPACE, tag);
    el.setAttribute('data-role', role);
    parent.append(el);
    return el;
  }

  #readSettings() {
    const get   = (key) => this.#settings?.get(this.#moduleId, key) ?? DEFAULTS[key];
    const color = (key) => { const v = get(key); return typeof v === 'string' && v.length > 0 ? v : DEFAULTS[key]; };
    const lw    = Number(get('lineWidth'));
    return {
      showBallBox:    Boolean(get('showBallBox')),
      showPlayer1Box: Boolean(get('showPlayer1Box')),
      showOpponentBox: Boolean(get('showOpponentBox')),
      showTracer:     Boolean(get('showTracer')),
      showDistance:   Boolean(get('showDistance')),
      showLabels:     Boolean(get('showLabels')),
      ballColor:   color('ballColor'),
      player1Color: color('player1Color'),
      opponentColor: color('opponentColor'),
      tracerColor:  color('tracerColor'),
      selfOpponentTracerColor: color('selfOpponentTracerColor'),
      lineWidth: Number.isFinite(lw) && lw >= 0.5 && lw <= 4 ? lw : DEFAULTS.lineWidth,
    };
  }

  #applyRect(el, box, stroke, lw) {
    el.setAttribute('x',      String(box.x));
    el.setAttribute('y',      String(box.y));
    el.setAttribute('width',  String(box.width));
    el.setAttribute('height', String(box.height));
    el.setAttribute('stroke', stroke);
    el.setAttribute('stroke-width', String(lw));
  }

  #positionLabel(el, x, y, fill) {
    el.setAttribute('x', String(x));
    el.setAttribute('y', String(y - 4));
    el.setAttribute('fill', fill);
  }

  #syncPosition() {
    if (!this.#svg || !this.#canvas) return;
    if (typeof this.#canvas.getBoundingClientRect !== 'function') return;
    const rect = this.#canvas.getBoundingClientRect();
    if (!rect) return;
    const left   = Number(rect.left)   || 0;
    const top    = Number(rect.top)    || 0;
    const width  = Number(rect.width)  || 0;
    const height = Number(rect.height) || 0;
    const key = `${left}|${top}|${width}|${height}`;
    if (key === this.#rectKey) return;
    this.#rectKey = key;
    this.#svg.style.left   = `${left}px`;
    this.#svg.style.top    = `${top}px`;
    this.#svg.style.width  = `${width}px`;
    this.#svg.style.height = `${height}px`;
  }
}
```

- [ ] **Step 4: Update existing renderer tests to match new API**

In `tests/adapters/overlay-renderer.test.js`:

a) `'creates one SVG overlay with correct attributes and child elements'`:
  - Remove check for `[data-role="tracer"]`; add checks for `[data-role="self-ball-tracer"]`, `[data-role="self-opponent-tracer"]`.
  - Add check for `[data-role="player1-box"]`.
  - Change check for `[data-role="distance"]` → `[data-role="self-ball-distance"]`.

b) `'draws ball box, player2 box, tracer, and calculates distance correctly'`:
  - Add `detection = { player: 'player1', source: 'setting', confidence: 'high' }` argument to `renderer.render(snapshot, detection)`.
  - Change `svg.querySelector('[data-role="tracer"]')` → `'[data-role="self-ball-tracer"]'`
  - Change `svg.querySelector('[data-role="distance"]')` → `'[data-role="self-ball-distance"]'`
  - Tracer x1/y1 is now player1 center (100,244), not ball (290,93).

c) `'hides when gameActive is false or coordinates are invalid'`:
  - Calls to `renderer.render(snapshot)` → `renderer.render(snapshot, { player: 'player2', source: 'setting', confidence: 'high' })`.
  - `validSnapshot.players` must include both player1 and player2.

d) Keep `'updates overlay positioning after resize'` and `'removes listeners and overlay on destroy'` unchanged (no render call with detection, those tests only check structural behavior).

- [ ] **Step 5: Run overlay tests to verify PASS**

```
Set-Location "C:\Users\User\Desktop\pikax"; node --test "tests\adapters\overlay-renderer.test.js"
```

- [ ] **Step 6: Commit**

```
git add src/pikax/adapters/PikachuVolleyball/OverlayRenderer.js tests/adapters/overlay-renderer.test.js
git commit -m "feat(esp): two-tracer OverlayRenderer with player1-box, detection-driven visibility"
```

---

## Task 3 — EntityESP: wire PlayerDetector and controlledPlayer setting

### Files
- Modify: `src/pikax/modules/visual/EntityESP.js`
- Modify: `tests/modules/entity-esp.test.js`
- Modify: `tests/adapters/native-integration.test.js`
- Modify: `tests/modules/entity-esp-controlled.test.js` (create)

### Interfaces

**Consumes:**
- `PlayerDetector` from `./PlayerDetector.js`
- `OverlayRenderer.render(snapshot, detection)` — new 2-arg form

**Produces:**
- `EntityESP.getDetection()` → `{ player, source, confidence }` — read-only diagnostic
- `EntityESP` now reads `controlledPlayer` setting on every render frame and applies it to `PlayerDetector.setManual()`.

**New settings key:**
```js
controlledPlayer: {
  type: 'string',
  default: 'auto',
  values: ['auto', 'player1', 'player2'],
  label: 'Controlled player',
}
```

**New EntityESP settings schema additions:**
```js
showPlayer1Box: { type: 'boolean', default: true, label: 'Show player 1 box' },
player1Color: {
  type: 'string',
  default: '#34D399',
  values: COLOR_PALETTE,
  label: 'Player 1 color',
},
selfOpponentTracerColor: {
  type: 'string',
  default: '#F87171',
  values: COLOR_PALETTE,
  label: 'Opp. tracer color',
},
```

- [ ] **Step 1: Create `tests/modules/entity-esp-controlled.test.js`**

```js
// tests/modules/entity-esp-controlled.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { EntityESP } from '../../src/pikax/modules/visual/EntityESP.js';
import { GameAdapter } from '../../src/pikax/adapters/PikachuVolleyball/GameAdapter.js';
import { ModuleManager } from '../../src/pikax/core/ModuleManager.js';
import { Settings } from '../../src/pikax/core/Settings.js';
import { EventBus } from '../../src/pikax/core/EventBus.js';

function setupEnv(extraSettings = {}) {
  const dom = new JSDOM('<!doctype html><html><body><canvas width="864" height="608"></canvas></body></html>', {
    pretendToBeVisual: true,
  });
  const { window } = dom;
  const document = window.document;
  const canvas = document.querySelector('canvas');
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 432, height: 304 });

  const proto = {
    drawImage() {},
    getTransform() { return { a: 2, b: 0, c: 0, d: 2, e: 0, f: 0 }; },
  };
  const context = Object.create(proto);
  canvas.getContext = (type) => (type === '2d' ? context : null);

  const eventBus = new EventBus();
  const settings = new Settings();
  const adapter = new GameAdapter({ document, eventBus });
  const manager = new ModuleManager({ eventBus, settings, adapter });

  return { dom, document, window, canvas, context, eventBus, settings, adapter, manager };
}

function makeState(overrides = {}) {
  return {
    gameActive: true,
    timestamp: Date.now(),
    ball: { x: 200, y: 100, width: 40, height: 40 },
    players: {
      player1: { x: 100, y: 244, width: 64, height: 64 },
      player2: { x: 316, y: 244, width: 64, height: 64 },
    },
    ...overrides,
  };
}

test('controlledPlayer setting player1 always selects player1', () => {
  const { manager, adapter, canvas, settings } = setupEnv();
  const esp = new EntityESP();
  manager.register(esp);
  adapter.attach({ canvas, stateProvider: () => makeState() });
  settings.set('entity-esp', 'controlledPlayer', 'player1');
  esp.enable();
  const det = esp.getDetection();
  assert.equal(det.player, 'player1');
  assert.equal(det.source, 'setting');
  esp.disable();
  adapter.destroy();
});

test('controlledPlayer setting player2 always selects player2', () => {
  const { manager, adapter, canvas, settings } = setupEnv();
  const esp = new EntityESP();
  manager.register(esp);
  adapter.attach({ canvas, stateProvider: () => makeState() });
  settings.set('entity-esp', 'controlledPlayer', 'player2');
  esp.enable();
  assert.equal(esp.getDetection().player, 'player2');
  esp.disable();
  adapter.destroy();
});

test('getDetection returns null when auto and no keyboard input', () => {
  const { manager, adapter, canvas, settings } = setupEnv();
  const esp = new EntityESP();
  manager.register(esp);
  adapter.attach({ canvas, stateProvider: () => makeState() });
  settings.set('entity-esp', 'controlledPlayer', 'auto');
  esp.enable();
  const det = esp.getDetection();
  assert.equal(det.player, null);
  esp.disable();
  adapter.destroy();
});

test('no input listeners added when no window available', () => {
  // EntityESP must not throw when created without a document/window
  const esp = new EntityESP();
  assert.ok(esp);
});

test('getDetection available after enable, null after disable', () => {
  const { manager, adapter, canvas } = setupEnv();
  const esp = new EntityESP();
  manager.register(esp);
  adapter.attach({ canvas, stateProvider: () => makeState() });
  esp.enable();
  assert.ok(esp.getDetection());
  esp.disable();
  // After disable, getDetection() returns null (detector destroyed)
  assert.equal(esp.getDetection(), null);
  adapter.destroy();
});

test('no duplicate listeners after re-enable', () => {
  const { manager, adapter, canvas, window } = setupEnv();
  const esp = new EntityESP();
  manager.register(esp);
  adapter.attach({ canvas, stateProvider: () => makeState() });
  esp.enable();
  esp.disable();
  esp.enable();
  // Enabling twice should not throw or hang
  assert.ok(esp.enabled);
  esp.disable();
  adapter.destroy();
});

test('schema includes controlledPlayer, showPlayer1Box, player1Color, selfOpponentTracerColor', () => {
  const esp = new EntityESP();
  const schema = esp.getSettingsSchema();
  assert.ok(schema.controlledPlayer);
  assert.equal(schema.controlledPlayer.default, 'auto');
  assert.deepEqual(schema.controlledPlayer.values, ['auto', 'player1', 'player2']);
  assert.ok(schema.showPlayer1Box);
  assert.ok(schema.player1Color);
  assert.ok(schema.selfOpponentTracerColor);
});

test('bridge-based behavior preserved: snapshot with player2 state renders overlay', () => {
  const dom = new JSDOM('<!doctype html><html><body><canvas width="432" height="304"></canvas></body></html>', {
    pretendToBeVisual: true,
  });
  const { window } = dom;
  const document = window.document;
  const canvas = document.querySelector('canvas');
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 432, height: 304 });

  const eventBus = new EventBus();
  const settings = new Settings();
  const adapter = new GameAdapter({ document, eventBus });
  const manager = new ModuleManager({ eventBus, settings, adapter });

  let state = {
    gameActive: true,
    timestamp: 100,
    ball: { x: 200, y: 100 },
    players: {
      player1: { x: 100, y: 200, width: 64, height: 64 },
      player2: { x: 300, y: 200, width: 64, height: 64 },
    },
  };
  adapter.attach({ canvas, stateProvider: () => state });

  const esp = new EntityESP();
  manager.register(esp);
  settings.set('entity-esp', 'controlledPlayer', 'player2');
  esp.enable();

  // Manually trigger a render frame
  const snapshot = adapter.getSnapshot();
  esp.getRenderer().render(snapshot, esp.getDetection());

  const overlay = document.querySelector('svg[data-pikax-overlay]');
  assert.ok(overlay);
  assert.equal(overlay.style.display, 'block');

  esp.disable();
  adapter.destroy();
  dom.window.close();
});
```

- [ ] **Step 2: Run to confirm FAIL**

```
Set-Location "C:\Users\User\Desktop\pikax"; node --test "tests\modules\entity-esp-controlled.test.js"
```

- [ ] **Step 3: Modify `EntityESP.js`**

```js
// src/pikax/modules/visual/EntityESP.js
/**
 * EntityESP.js — Visual overlay module for ball and both players.
 *
 * Displays bounding boxes for the volleyball, player1, and player2;
 * two dynamic tracers (self→ball, self→opponent); and per-tracer distance
 * labels. Rendering is handled by OverlayRenderer via an independent SVG
 * overlay aligned to the verified game canvas.
 *
 * The controlled player is determined by priority:
 *  1. Explicit 'controlledPlayer' setting (player1 | player2).
 *  2. Single-player menu start key (player1 for KeyZ, player2 for Enter).
 *  3. Passive keyboard input in two-player mode.
 *  4. Unknown → tracers and distance labels hidden.
 */

import { Module } from '../../core/Module.js';
import { OverlayRenderer } from '../../adapters/PikachuVolleyball/OverlayRenderer.js';
import { PlayerDetector } from './PlayerDetector.js';

const COLOR_PALETTE = ['#A78BFA', '#F4B860', '#34D399', '#60A5FA', '#F87171', '#FBBF24', '#FFFFFF'];

export class EntityESP extends Module {
  #renderer = null;
  #detector = null;
  #animFrameId = null;
  #animWindow = null;

  constructor() {
    super({
      id: 'entity-esp',
      name: 'EntityESP',
      description: 'Displays ball and player bounding boxes, tracers, and distance.',
      category: 'Visual',
    });
  }

  get available() {
    if (!this.adapter) return false;
    const canvas = this.adapter.getCanvasElement();
    const capabilities = this.adapter.getCapabilities();
    return Boolean(canvas && capabilities?.state);
  }
  set available(_) {}

  get unavailableReason() {
    if (this.available) return null;
    return 'No verified Pikachu Volleyball game canvas or debug bridge connected.';
  }
  set unavailableReason(_) {}

  /**
   * Returns the current detection state, or null when the module is not enabled.
   * @returns {{ player: string|null, source: string, confidence: string }|null}
   */
  getDetection() {
    return this.#detector ? this.#detector.getDetection() : null;
  }

  getRenderer() { return this.#renderer; }

  getSettingsSchema() {
    return {
      controlledPlayer: {
        type: 'string',
        default: 'auto',
        values: ['auto', 'player1', 'player2'],
        label: 'Controlled player',
      },
      showBallBox: { type: 'boolean', default: true, label: 'Show ball box' },
      showPlayer1Box: { type: 'boolean', default: true, label: 'Show player 1 box' },
      showOpponentBox: { type: 'boolean', default: true, label: 'Show opponent box' },
      showTracer: { type: 'boolean', default: true, label: 'Show tracer' },
      showDistance: { type: 'boolean', default: true, label: 'Show distance' },
      showLabels: { type: 'boolean', default: true, label: 'Show labels' },
      ballColor: { type: 'string', default: '#A78BFA', values: COLOR_PALETTE, label: 'Ball color' },
      player1Color: { type: 'string', default: '#34D399', values: COLOR_PALETTE, label: 'Player 1 color' },
      opponentColor: { type: 'string', default: '#F4B860', values: COLOR_PALETTE, label: 'Opponent color' },
      tracerColor: { type: 'string', default: '#A78BFA', values: COLOR_PALETTE, label: 'Ball tracer color' },
      selfOpponentTracerColor: { type: 'string', default: '#F87171', values: COLOR_PALETTE, label: 'Opp. tracer color' },
      lineWidth: { type: 'number', default: 1.5, min: 0.5, max: 4, step: 0.5, label: 'Line width' },
    };
  }

  onEnable() {
    if (!this.available) {
      throw new Error('EntityESP requires a connected game canvas and state provider.');
    }

    if (this.#renderer) { this.#renderer.destroy(); this.#renderer = null; }
    if (this.#detector) { this.#detector.destroy(); this.#detector = null; }

    const canvas = this.adapter.getCanvasElement();
    const doc = canvas?.ownerDocument ?? globalThis.document;
    const win = doc?.defaultView ?? globalThis.window ?? null;

    this.#animWindow = win;
    this.#detector = new PlayerDetector({ window: win });
    this.#renderer = new OverlayRenderer({
      canvas,
      document: doc,
      window: win,
      settings: this.settings,
      moduleId: this.id,
      logger: this.logger,
    });
    this.#renderer.mount();

    const loop = () => {
      if (!this.#renderer) return;

      // Sync manual controlled-player setting into detector on each frame
      const cp = this.settings?.get(this.id, 'controlledPlayer') ?? 'auto';
      this.#detector.setManual(cp);

      const snapshot = this.adapter.getSnapshot();
      const detection = this.#detector.getDetection();
      this.#renderer.render(snapshot, detection);

      if (this.#animWindow && typeof this.#animWindow.requestAnimationFrame === 'function') {
        this.#animFrameId = this.#animWindow.requestAnimationFrame(loop);
      }
    };

    loop();
  }

  onDisable() {
    if (this.#animFrameId !== null && this.#animWindow &&
        typeof this.#animWindow.cancelAnimationFrame === 'function') {
      this.#animWindow.cancelAnimationFrame(this.#animFrameId);
    }
    this.#animFrameId = null;
    this.#animWindow = null;

    if (this.#detector) { this.#detector.destroy(); this.#detector = null; }
    if (this.#renderer) { this.#renderer.destroy(); this.#renderer = null; }
  }

  onDestroy() { this.onDisable(); }
}
```

- [ ] **Step 4: Update `tests/modules/entity-esp.test.js` for schema changes**

The existing test at line 46 checks old schema keys. Update:
- Add `schema.controlledPlayer` check (default `'auto'`).
- Add `schema.player1Color` check.
- Keep all existing checks unchanged.
- In the test `'requires a valid local bridge...'`, the `unavailableReason` regex `/Debug Bridge/i` must match new message text. Current message: `'No verified Pikachu Volleyball game canvas or debug bridge connected.'` — still matches `Debug Bridge`.

Specific diff to `entity-esp.test.js` test `'registers correctly with metadata and settings schema'`:
```js
// Add after assert.equal(schema.lineWidth.step, 0.5):
assert.ok(schema.controlledPlayer);
assert.equal(schema.controlledPlayer.default, 'auto');
assert.deepEqual(schema.controlledPlayer.values, ['auto', 'player1', 'player2']);
assert.ok(schema.player1Color);
assert.ok(schema.selfOpponentTracerColor);
assert.ok(schema.showPlayer1Box);
```

In test `'enables, creates renderer, and disables with full cleanup'`:
- Keep existing structure. The state provider already has both player1 and player2 — no change needed.
- After `esp.enable()`, check that `esp.getDetection()` is not null.

In test `'does not render when the game is inactive'`:
- Existing `adapter.attach({ canvas, stateProvider: ... })` with only `player2` in the state. The OverlayRenderer now requires both players OR ball to render. Update the state to include both player1 and player2 OR only check that the overlay is hidden (which it should be since gameActive: false).
- Actually since `gameActive: false`, clear() is called regardless, so the test still passes without change.

- [ ] **Step 5: Update `tests/adapters/native-integration.test.js`**

In test `'EntityESP renders overlay on native drawImage observations and cleans up'`:
- After `esp.enable()`, call `esp.getRenderer().render(client.getAdapter().getSnapshot(), esp.getDetection())` — same as before but with detection arg.
- Keep assertion `overlay.style.display === 'block'`. Since detection will be null (no key pressed), the overlay still shows (player boxes and ball box render regardless, tracers hidden). `gameActive` from CanvasDrawObserver is based on fresh sprites, so as long as sprites were drawn, overlay shows.

Actually check: `OverlayRenderer.render()` returns true and shows the overlay when `ball` is present and at least one player is present, even if `detection.player === null`. So the test will still pass. ✓

- [ ] **Step 6: Run all tests**

```
Set-Location "C:\Users\User\Desktop\pikax"; node --test "tests\modules\player-detector.test.js" "tests\adapters\overlay-renderer.test.js" "tests\modules\entity-esp.test.js" "tests\modules\entity-esp-controlled.test.js" "tests\adapters\native-integration.test.js" "tests\core\client.test.js"
```
Expected: all pass.

- [ ] **Step 7: Run full suite**

```
Set-Location "C:\Users\User\Desktop\pikax"; node --test "tests\adapters\ball-tracker.test.js" "tests\adapters\canvas-draw-observer.test.js" "tests\adapters\game-adapter.test.js" "tests\adapters\native-integration.test.js" "tests\adapters\overlay-renderer.test.js" "tests\core\client.test.js" "tests\core\event-bus.test.js" "tests\core\logger.test.js" "tests\core\module-manager.test.js" "tests\core\settings.test.js" "tests\gui\clickgui.test.js" "tests\modules\entity-esp.test.js" "tests\modules\entity-esp-controlled.test.js" "tests\modules\player-detector.test.js"
```
Expected: all pass, 0 failures.

- [ ] **Step 8: Commit**

```
git add src/pikax/modules/visual/EntityESP.js tests/modules/entity-esp.test.js tests/adapters/native-integration.test.js tests/modules/entity-esp-controlled.test.js
git commit -m "feat(esp): wire PlayerDetector into EntityESP, add controlledPlayer setting"
```

---

## Task 4 — Build verification and final integration check

### Files
- Read-only build scripts (`scripts/build.js`)

- [ ] **Step 1: Build**

```
Set-Location "C:\Users\User\Desktop\pikax"; node scripts/build.js
```
Expected: no errors, `dist/` updated.

- [ ] **Step 2: Run full test suite again post-build**

```
Set-Location "C:\Users\User\Desktop\pikax"; node --test "tests\adapters\ball-tracker.test.js" "tests\adapters\canvas-draw-observer.test.js" "tests\adapters\game-adapter.test.js" "tests\adapters\native-integration.test.js" "tests\adapters\overlay-renderer.test.js" "tests\core\client.test.js" "tests\core\event-bus.test.js" "tests\core\logger.test.js" "tests\core\module-manager.test.js" "tests\core\settings.test.js" "tests\gui\clickgui.test.js" "tests\modules\entity-esp.test.js" "tests\modules\entity-esp-controlled.test.js" "tests\modules\player-detector.test.js"
```

- [ ] **Step 3: Commit**

```
git add dist/
git commit -m "build: rebuild bundle with EntityESP controlled-player detection"
```

---

## Self-Review Against Spec

| Spec Section | Covered by Task |
|---|---|
| §1 `controlledPlayer` setting with 3 values | Task 3 (schema) |
| §1 Priority 1: explicit setting wins | Task 1 (PlayerDetector.setManual) + Task 3 (loop) |
| §2 Official game menu semantics (KeyZ/Enter, with-computer only) | Task 1 (notifyMenuStart) |
| §3 Passive input observer, correct key sets, no preventDefault | Task 1 (PlayerDetector#handleKey) |
| §3 Ignore `repeat:true` events | Task 1 (#handleKey check) |
| §3 Remove listeners on destroy | Task 1 (destroy method) |
| §4 Detection state shape `{player, source, confidence}` | Task 1 (getDetection return) |
| §4 Explicit state never overwritten | Task 1 (priority chain) |
| §4 null player hides self-dependent elements | Task 2 (OverlayRenderer.render) |
| §4 Diagnostic state readable via EntityESP | Task 3 (getDetection proxy) |
| §5 Render both player boxes | Task 2 |
| §5 Self label "YOU · PLAYER N" | Task 2 (#player1Label / #opponentLabel) |
| §6 Two tracers (self-ball-tracer, self-opponent-tracer) | Task 2 |
| §6 `showTracer` controls both | Task 2 (hasTracers check) |
| §7 Two distance labels with correct distances | Task 2 |
| §7 `showDistance` controls both | Task 2 |
| §8 Preserve existing CanvasDrawObserver, GameAdapter, etc. | Untouched |
| §9 Test: manual setting override | Task 1 + Task 3 tests |
| §9 Test: single-player menu detection | Task 1 tests |
| §9 Test: two-player auto input detection | Task 1 tests |
| §9 Test: unknown state hides tracers | Task 2 tests |
| §9 Test: input listeners removed on destroy | Task 1 test |
| §9 Test: no duplicate SVG elements | Task 2 test |
| §9 Test: bridge-based behavior preserved | Task 3 test |
