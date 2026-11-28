import test from 'node:test';
import assert from 'node:assert/strict';
import { PlayerDetector, PLAYER1_KEYS, PLAYER2_KEYS } from '../../src/pikax/modules/visual/PlayerDetector.js';

class FakeTarget {
  listeners = new Map();

  addEventListener(type, cb) {
    const set = this.listeners.get(type) ?? new Set();
    set.add(cb);
    this.listeners.set(type, set);
  }

  removeEventListener(type, cb) {
    this.listeners.get(type)?.delete(cb);
  }

  dispatch(type, event) {
    for (const cb of [...(this.listeners.get(type) ?? [])]) {
      cb(event);
    }
  }

  count() {
    let sum = 0;
    for (const s of this.listeners.values()) {
      sum += s.size;
    }
    return sum;
  }
}

test('Manual Setting: player1 setting always selects player1', () => {
  const win = new FakeTarget();
  const detector = new PlayerDetector({ window: win });
  detector.setManual('player1');
  const result = detector.getDetection();
  assert.equal(result.player, 'player1');
  assert.equal(result.source, 'setting');
  assert.equal(result.confidence, 'high');
  detector.destroy();
});

test('Manual Setting: player2 setting always selects player2', () => {
  const win = new FakeTarget();
  const detector = new PlayerDetector({ window: win });
  detector.setManual('player2');
  const result = detector.getDetection();
  assert.equal(result.player, 'player2');
  assert.equal(result.source, 'setting');
  assert.equal(result.confidence, 'high');
  detector.destroy();
});

test('Manual Setting: manual setting overrides menu detection', () => {
  const win = new FakeTarget();
  const detector = new PlayerDetector({ window: win });
  detector.setManual('player1');
  detector.notifyGameMode('with-computer');
  detector.notifyMenuStart('Enter'); // Enter in with-computer normally means player2
  const result = detector.getDetection();
  assert.equal(result.player, 'player1');
  assert.equal(result.source, 'setting');
  detector.destroy();
});

test('Manual Setting: manual setting overrides input detection', () => {
  const win = new FakeTarget();
  const detector = new PlayerDetector({ window: win });
  detector.setManual('player1');
  // Dispatch player2 key
  win.dispatch('keydown', { code: 'Enter' });
  const result = detector.getDetection();
  assert.equal(result.player, 'player1');
  assert.equal(result.source, 'setting');
  detector.destroy();
});

test('Automatic Detection: single-player game started with KeyZ selects player1', () => {
  const win = new FakeTarget();
  const detector = new PlayerDetector({ window: win });
  detector.notifyGameMode('with-computer');
  detector.notifyMenuStart('KeyZ');
  const result = detector.getDetection();
  assert.equal(result.player, 'player1');
  assert.equal(result.source, 'menu');
  assert.equal(result.confidence, 'high');
  detector.destroy();
});

test('Automatic Detection: single-player game started with Enter selects player2', () => {
  const win = new FakeTarget();
  const detector = new PlayerDetector({ window: win });
  detector.notifyGameMode('with-computer');
  detector.notifyMenuStart('Enter');
  const result = detector.getDetection();
  assert.equal(result.player, 'player2');
  assert.equal(result.source, 'menu');
  assert.equal(result.confidence, 'high');
  detector.destroy();
});

test('Automatic Detection: two-player mode does not arbitrarily assume player1', () => {
  const win = new FakeTarget();
  const detector = new PlayerDetector({ window: win });
  detector.notifyGameMode('with-friend');
  detector.notifyMenuStart('KeyZ');
  const result = detector.getDetection();
  // In two player mode, menu start key should not select player
  assert.equal(result.player, null);
  assert.equal(result.source, 'unknown');
  detector.destroy();
});

test('Automatic Detection: two-player mode with Auto uses player-specific keyboard activity', () => {
  const win = new FakeTarget();
  const detector = new PlayerDetector({ window: win });
  detector.notifyGameMode('with-friend');

  // Player 1 presses KeyD
  win.dispatch('keydown', { code: 'KeyD' });
  let result = detector.getDetection();
  assert.equal(result.player, 'player1');
  assert.equal(result.source, 'input');
  assert.equal(result.confidence, 'medium');

  win.dispatch('keyup', { code: 'KeyD' });

  // Player 2 presses ArrowUp
  win.dispatch('keydown', { code: 'ArrowUp' });
  result = detector.getDetection();
  assert.equal(result.player, 'player2');
  assert.equal(result.source, 'input');
  detector.destroy();
});

test('Automatic Detection: simultaneous input retains the previous confident selection', () => {
  const win = new FakeTarget();
  const detector = new PlayerDetector({ window: win });
  detector.notifyGameMode('with-friend');

  // Player 1 key down
  win.dispatch('keydown', { code: 'KeyR' });
  assert.equal(detector.getDetection().player, 'player1');

  // Player 2 key down while Player 1 is still active
  win.dispatch('keydown', { code: 'ArrowDown' });
  // Should retain previous confident selection (player1)
  assert.equal(detector.getDetection().player, 'player1');

  // When Player 1 releases key, player 2 remains active
  win.dispatch('keyup', { code: 'KeyR' });
  // Now if player 2 presses again
  win.dispatch('keydown', { code: 'ArrowLeft' });
  assert.equal(detector.getDetection().player, 'player2');

  detector.destroy();
});

test('Automatic Detection: unknown state when no information is available', () => {
  const win = new FakeTarget();
  const detector = new PlayerDetector({ window: win });
  const result = detector.getDetection();
  assert.equal(result.player, null);
  assert.equal(result.source, 'unknown');
  assert.equal(result.confidence, 'low');
  detector.destroy();
});

test('Automatic Detection: detection does not flicker under normal input sequences', () => {
  const win = new FakeTarget();
  const detector = new PlayerDetector({ window: win, freshnessMs: 1000 });
  detector.notifyGameMode('with-friend');

  // Repeated keydown events with repeat:true should be ignored
  win.dispatch('keydown', { code: 'KeyZ', repeat: false });
  assert.equal(detector.getDetection().player, 'player1');

  win.dispatch('keydown', { code: 'KeyZ', repeat: true });
  win.dispatch('keydown', { code: 'KeyZ', repeat: true });
  assert.equal(detector.getDetection().player, 'player1');

  detector.destroy();
});

test('Bridge metadata detection if available', () => {
  const fakeAdapter = {
    getSnapshot: () => ({
      connected: true,
      players: {
        player1: { x: 100, y: 200, isComputer: false },
        player2: { x: 300, y: 200, isComputer: true },
      },
    }),
  };
  const detector = new PlayerDetector({ adapter: fakeAdapter });
  // Clear menuPlayer default
  detector.notifyGameMode('with-friend');
  const result = detector.getDetection();
  assert.equal(result.player, 'player1');
  assert.equal(result.source, 'bridge');
  assert.equal(result.confidence, 'high');
  detector.destroy();
});

test('Cleanup: input listeners are removed on destroy', () => {
  const win = new FakeTarget();
  const detector = new PlayerDetector({ window: win });
  assert.equal(win.count(), 2); // keydown, keyup
  detector.destroy();
  assert.equal(win.count(), 0);
});
