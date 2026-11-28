/**
 * native-integration.test.js - Integration tests for native website connection.
 *
 * Exercises connection selection (bridge vs native canvas vs late canvas insertion),
 * MutationObserver cleanup, instrumentation restoration on destroy,
 * and EntityESP availability & overlay rendering with CanvasDrawObserver.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { Client } from '../../src/pikax/core/Client.js';
import { MemoryStorage } from '../../src/pikax/core/Settings.js';

function setupMockCanvas(dom, id = 'game-canvas') {
  const canvas = dom.window.document.createElement('canvas');
  canvas.id = id;
  canvas.width = 864;
  canvas.height = 608;

  const proto = {
    drawImage(...args) {
      this.calls = (this.calls || 0) + 1;
      this.lastArgs = args;
    },
    getTransform() {
      return { a: 2, b: 0, c: 0, d: 2, e: 0, f: 0 };
    },
  };

  const context = Object.create(proto);
  canvas.getContext = (type) => (type === '2d' ? context : null);
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 864, height: 608 });

  return { canvas, context, proto };
}

test('official website connection works without a Debug Bridge', () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true });
  const { canvas, context } = setupMockCanvas(dom, 'game-canvas');
  dom.window.document.body.append(canvas);

  const client = new Client({
    document: dom.window.document,
    window: dom.window,
    storage: new MemoryStorage(),
  });

  assert.equal(client.initialize(), true);

  const adapter = client.getAdapter();
  assert.equal(adapter.attached, true);
  assert.equal(adapter.getCanvasElement(), canvas);
  assert.equal(adapter.getCapabilities().canvas, true);
  assert.equal(adapter.getCapabilities().state, true);

  // Own-property drawImage was installed on the game canvas context
  assert.equal(Object.hasOwn(context, 'drawImage'), true);

  const entityEsp = client.getModuleManager().getModule('entity-esp');
  assert.ok(entityEsp);
  assert.equal(entityEsp.available, true);

  client.destroy();
  assert.equal(Object.hasOwn(context, 'drawImage'), false);
  dom.window.close();
});

test('existing Debug Bridge connection takes priority over native canvas', () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true });
  const { canvas: nativeCanvas } = setupMockCanvas(dom, 'game-canvas');
  dom.window.document.body.append(nativeCanvas);

  const { canvas: bridgeCanvas } = setupMockCanvas(dom, 'bridge-canvas');
  let bridgeCalled = false;

  dom.window.__PIKACHU_VOLLEYBALL_DEBUG__ = {
    version: 1,
    canvas: bridgeCanvas,
    getSnapshot: () => {
      bridgeCalled = true;
      return {
        gameActive: true,
        timestamp: 123,
        ball: { x: 200, y: 100, width: 40, height: 40 },
        players: { player2: { x: 300, y: 200, width: 64, height: 64 } },
      };
    },
  };

  const client = new Client({
    document: dom.window.document,
    window: dom.window,
    storage: new MemoryStorage(),
  });

  client.initialize();
  const adapter = client.getAdapter();
  assert.equal(adapter.getCanvasElement(), bridgeCanvas);

  const snapshot = adapter.getSnapshot();
  assert.equal(bridgeCalled, true);
  assert.equal(snapshot.connected, true);
  assert.equal(snapshot.ball.x, 200);

  client.destroy();
  dom.window.close();
});

test('late Canvas insertion is detected via MutationObserver', async () => {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    pretendToBeVisual: true,
  });

  const client = new Client({
    document: dom.window.document,
    window: dom.window,
    storage: new MemoryStorage(),
  });

  client.initialize();
  const adapter = client.getAdapter();
  assert.equal(adapter.attached, false);

  const entityEsp = client.getModuleManager().getModule('entity-esp');
  assert.equal(entityEsp.available, false);

  // Late insertion of #game-canvas
  const { canvas, context } = setupMockCanvas(dom, 'game-canvas');
  dom.window.document.querySelector('#app').append(canvas);

  // Allow MutationObserver microtask to fire
  await new Promise((resolve) => setTimeout(resolve, 30));

  assert.equal(adapter.attached, true);
  assert.equal(adapter.getCanvasElement(), canvas);
  assert.equal(entityEsp.available, true);
  assert.equal(Object.hasOwn(context, 'drawImage'), true);

  client.destroy();
  assert.equal(Object.hasOwn(context, 'drawImage'), false);
  dom.window.close();
});

test('EntityESP renders overlay on native drawImage observations and cleans up', () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true });
  const { canvas, context } = setupMockCanvas(dom, 'game-canvas');
  dom.window.document.body.append(canvas);

  const client = new Client({
    document: dom.window.document,
    window: dom.window,
    storage: new MemoryStorage(),
  });

  client.initialize();
  const entityEsp = client.getModuleManager().getModule('entity-esp');
  assert.equal(client.getModuleManager().enable('entity-esp'), true);

  const spriteSheet = { src: 'https://gorisanson.github.io/pikachu-volleyball/resources/assets/images/sprite_sheet.png' };

  // Draw ball and both players
  context.drawImage(spriteSheet, 88, 158, 40, 40, 100, 50, 40, 40);
  context.drawImage(spriteSheet, 2, 266, 64, 64, 20, 100, 64, 64);
  context.drawImage(spriteSheet, 2, 266, 64, 64, 250, 100, 64, 64);

  // Trigger one render tick manually or via RAF
  entityEsp.getRenderer().render(client.getAdapter().getSnapshot());

  const overlay = dom.window.document.querySelector('svg[data-pikax-overlay]');
  assert.ok(overlay);
  assert.equal(overlay.style.display, 'block');

  // Disable removes overlay
  client.getModuleManager().disable('entity-esp');
  assert.equal(dom.window.document.querySelectorAll('svg[data-pikax-overlay]').length, 0);

  // Re-enable does not duplicate overlays
  client.getModuleManager().enable('entity-esp');
  assert.equal(dom.window.document.querySelectorAll('svg[data-pikax-overlay]').length, 1);

  client.destroy();
  assert.equal(dom.window.document.querySelectorAll('svg[data-pikax-overlay]').length, 0);
  assert.equal(Object.hasOwn(context, 'drawImage'), false);
  dom.window.close();
});
