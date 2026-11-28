/**
 * bundle.test.js - End-to-end verification of the console bundle.
 *
 * Evaluating the real IIFE must install window.PikaX, auto-initialize the
 * client, create the ClickGUI, and register keyboard handling without a manual
 * initialize call. The suite also covers duplicate injection, destroy cleanup,
 * re-injection, and manual reinitialization.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTestBundle, createApp, pressKey } from '../helpers/browser.js';

let bundleCode;

test('bundle auto-initializes and installs window.PikaX', async () => {
  bundleCode = await buildTestBundle();

  assert.match(bundleCode, /PikaX v0\.2\.0/);
  assert.match(bundleCode, /window\.PikaX/);
  assert.match(bundleCode, /installBrowserApi/);

  const { dom, api } = createApp(bundleCode);
  assert.ok(api);
  assert.equal(api.__pikax, true);
  assert.equal(api.version, '0.2.0');
  assert.equal(api.isInitialized(), true);
  assert.equal(typeof api.initialize, 'function');
  assert.equal(typeof api.destroy, 'function');
  assert.equal(typeof api.gui.open, 'function');
  assert.equal(typeof api.gui.close, 'function');

  const gui = api.getClient().getGUI();
  assert.ok(gui);
  assert.equal(gui.isOpen, false);
  const host = gui.getHost();
  assert.equal(host.isConnected, true);
  assert.equal(dom.window.document.querySelectorAll('[data-pikax-gui]').length, 1);

  // Manual initialize after auto-init must be a no-op.
  assert.equal(api.initialize(), false);
  assert.equal(api.getClient().getGUI(), gui);
  assert.equal(dom.window.document.querySelectorAll('[data-pikax-gui]').length, 1);

  assert.equal(api.modules.list().length, 4);
  assert.equal(api.gui.open(), true);
  assert.equal(api.gui.isOpen(), true);
  assert.equal(api.gui.close(), true);

  assert.equal(api.destroy(), true);
  assert.equal(api.isInitialized(), false);
  assert.equal(host.isConnected, false);
  assert.equal(api.getClient().getEventBus(), null);
  assert.equal(api.gui.open(), false);

  dom.window.close();
});

test('duplicate injection keeps one instance and one GUI', async () => {
  const code = bundleCode ?? (await buildTestBundle());
  const { dom, api } = createApp(code);
  const warnings = [];
  dom.window.console.warn = (...args) => warnings.push(args);

  const originalGui = api.getClient().getGUI();
  dom.window.eval(code);

  assert.equal(dom.window.PikaX, api);
  assert.equal(warnings.length, 1);
  assert.match(String(warnings[0][0]), /already installed/);
  assert.equal(api.isInitialized(), true);
  assert.equal(api.getClient().getGUI(), originalGui);
  assert.equal(dom.window.document.querySelectorAll('[data-pikax-gui]').length, 1);

  api.destroy();
  dom.window.close();
});

test('destroy removes keyboard handling and supports reinitialization', async () => {
  const code = bundleCode ?? (await buildTestBundle());
  const { dom, api } = createApp(code);

  pressKey(dom, 'ShiftRight', 'Shift');
  assert.equal(api.gui.isOpen(), true);

  api.destroy();
  pressKey(dom, 'ShiftRight', 'Shift');
  assert.equal(api.gui.isOpen(), false);

  assert.equal(api.initialize(), true);
  pressKey(dom, 'ShiftRight', 'Shift');
  assert.equal(api.gui.isOpen(), true);

  api.destroy();
  dom.window.close();
});

test('re-injection after destroy auto-initializes the existing API', async () => {
  const code = bundleCode ?? (await buildTestBundle());
  const { dom, api } = createApp(code);

  api.destroy();
  assert.equal(api.isInitialized(), false);

  const warnings = [];
  dom.window.console.warn = (...args) => warnings.push(args);
  dom.window.eval(code);

  assert.equal(dom.window.PikaX, api);
  assert.equal(warnings.length, 1);
  assert.match(String(warnings[0][0]), /already installed/);
  assert.equal(api.isInitialized(), true);
  assert.equal(dom.window.document.querySelectorAll('[data-pikax-gui]').length, 1);

  pressKey(dom, 'ShiftRight', 'Shift');
  assert.equal(api.gui.isOpen(), true);

  api.destroy();
  dom.window.close();
});

test('evaluating bundle with debug bridge auto-connects adapter and enables EntityESP', async () => {
  const code = bundleCode ?? (await buildTestBundle());
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM('<!doctype html><html><body><canvas width="432" height="304"></canvas></body></html>', {
    runScripts: 'dangerously',
    url: 'https://pikax.test/',
    pretendToBeVisual: true,
  });

  const canvas = dom.window.document.querySelector('canvas');
  dom.window.__PIKACHU_VOLLEYBALL_DEBUG__ = {
    version: 1,
    canvas,
    getSnapshot: () => ({
      gameActive: true,
      timestamp: 1000,
      ball: { x: 290, y: 93, vx: -10, vy: -2, width: 40, height: 40 },
      players: {
        player1: { x: 148, y: 244, width: 64, height: 64, state: 0, isComputer: true },
        player2: { x: 316, y: 244, width: 64, height: 64, state: 0, isComputer: true },
      },
    }),
  };

  dom.window.eval(code);
  const api = dom.window.PikaX;
  assert.ok(api);
  assert.equal(api.isInitialized(), true);

  const adapter = api.getClient().getAdapter();
  assert.equal(adapter.attached, true);
  assert.equal(adapter.getCanvasElement(), canvas);

  const snapshot = adapter.getSnapshot();
  assert.equal(snapshot.connected, true);
  assert.equal(snapshot.gameActive, true);
  assert.equal(snapshot.ball.x, 290);
  assert.equal(snapshot.players.player2.x, 316);

  const entityEsp = api.getClient().getModuleManager().getModule('entity-esp');
  assert.ok(entityEsp);
  assert.equal(entityEsp.available, true);
  assert.equal(api.modules.enable('entity-esp'), true);
  assert.equal(entityEsp.enabled, true);

  // Overlay element created and mounted
  const overlay = dom.window.document.querySelector('svg[data-pikax-overlay]');
  assert.ok(overlay);
  assert.equal(overlay.style.display, 'block');

  assert.equal(api.modules.disable('entity-esp'), true);
  assert.equal(dom.window.document.querySelectorAll('svg[data-pikax-overlay]').length, 0);

  api.destroy();
  dom.window.close();
});
