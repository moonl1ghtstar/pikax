/**
 * clickgui.test.js - Browser-level tests for the real ClickGUI bundle.
 *
 * Each test boots a fresh JSDOM, relies on bundle auto-initialization, and
 * interacts with the shadow root. Covered behavior: creation/removal, Right
 * Shift, Left Shift rejection, key repeat, ESC, category switching, module
 * toggles, unavailable modules, settings controls, dragging, and duplicate
 * listener prevention.
 */

import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { buildTestBundle, createApp, pressKey } from '../helpers/browser.js';

let bundleCode;

before(async () => {
  bundleCode = await buildTestBundle();
});

function boot() {
  const { dom, api } = createApp(bundleCode);
  assert.equal(api.isInitialized(), true);
  const host = api.getClient().getGUI().getHost();
  const shadow = host.shadowRoot;
  return { dom, api, host, shadow };
}

function teardown({ dom, api }) {
  api.destroy();
  dom.window.close();
}

test('creates one overlay and removes it on destroy', () => {
  const context = boot();
  const { api, host, shadow, dom } = context;

  assert.equal(host.isConnected, true);
  assert.equal(shadow.querySelectorAll('.pikax-window').length, 1);
  assert.equal(shadow.querySelectorAll('.pikax-category').length, 4);
  assert.equal(api.gui.isOpen(), false);

  api.destroy();
  assert.equal(host.isConnected, false);
  assert.equal(api.getClient().getGUI(), null);
  dom.window.close();
});

test('Right Shift toggles the GUI and ESC closes it', () => {
  const context = boot();
  const { api, dom } = context;

  pressKey(dom, 'ShiftRight', 'Shift');
  assert.equal(api.gui.isOpen(), true);

  pressKey(dom, 'ShiftRight', 'Shift');
  assert.equal(api.gui.isOpen(), false);

  pressKey(dom, 'ShiftRight', 'Shift');
  assert.equal(api.gui.isOpen(), true);

  pressKey(dom, 'Escape', 'Escape');
  assert.equal(api.gui.isOpen(), false);

  // ESC while already closed is a no-op.
  pressKey(dom, 'Escape', 'Escape');
  assert.equal(api.gui.isOpen(), false);

  teardown(context);
});

test('Left Shift and repeated Right Shift keydown do not toggle', () => {
  const context = boot();
  const { api, dom } = context;

  pressKey(dom, 'ShiftLeft', 'Shift', { location: 1 });
  assert.equal(api.gui.isOpen(), false);

  pressKey(dom, 'ShiftRight', 'Shift', { location: 2 });
  assert.equal(api.gui.isOpen(), true);

  pressKey(dom, 'ShiftRight', 'Shift', { location: 2, repeat: true });
  assert.equal(api.gui.isOpen(), true);

  pressKey(dom, 'ShiftRight', 'Shift', { location: 2 });
  assert.equal(api.gui.isOpen(), false);

  teardown(context);
});

test('switches categories and displays module state', () => {
  const context = boot();
  const { api, shadow } = context;
  api.gui.open();

  const visualButton = shadow.querySelector('[data-category="visual"]');
  visualButton.click();

  assert.equal(api.getClient().getGUI().activeCategory, 'visual');
  assert.equal(shadow.querySelector('[data-role="content-title"]').textContent, 'Visual');
  assert.equal(visualButton.getAttribute('aria-pressed'), 'true');

  const card = shadow.querySelector('[data-module-id="ball-tracker"]');
  assert.ok(card);
  assert.equal(card.querySelector('[data-role="module-status"]').textContent, 'OFF');
  assert.equal(card.dataset.state, 'disabled');

  card.querySelector('[data-role="module-toggle"]').click();

  assert.equal(api.getClient().getModuleManager().getModule('ball-tracker').enabled, true);
  const updated = shadow.querySelector('[data-module-id="ball-tracker"]');
  assert.equal(updated.dataset.state, 'enabled');
  assert.equal(updated.querySelector('[data-role="module-status"]').textContent, 'ON');

  updated.querySelector('[data-role="module-toggle"]').click();
  assert.equal(api.getClient().getModuleManager().getModule('ball-tracker').enabled, false);

  teardown(context);
});

test('unavailable modules show a disabled toggle and reason', () => {
  const context = boot();
  const { api, shadow } = context;
  api.gui.open();

  const card = shadow.querySelector('[data-module-id="auto-block"]');
  assert.ok(card);
  assert.equal(card.dataset.state, 'unavailable');
  assert.equal(card.querySelector('[data-role="module-status"]').textContent, 'Unavailable');
  assert.equal(card.querySelector('[data-role="module-toggle"]').disabled, true);
  assert.match(card.textContent, /Automatic input is disabled/);

  teardown(context);
});

test('settings controls write validated values and reset', () => {
  const context = boot();
  const { api, shadow, dom } = context;
  api.gui.open();
  shadow.querySelector('[data-category="settings"]').click();

  const settings = api.getClient().getSettings();
  const input = shadow.querySelector('[data-setting="ball-tracker.historySize"]');
  assert.ok(input);
  assert.equal(input.value, '120');

  input.value = '50';
  input.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  assert.equal(settings.get('ball-tracker', 'historySize'), 50);

  input.value = '9999';
  input.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  assert.equal(settings.get('ball-tracker', 'historySize'), 50);
  assert.equal(input.value, '50');

  shadow.querySelector('[data-role="reset-settings"]').click();
  assert.equal(settings.get('ball-tracker', 'historySize'), 120);
  assert.equal(
    shadow.querySelector('[data-setting="ball-tracker.historySize"]').value,
    '120',
  );

  teardown(context);
});

test('header dragging moves the window exactly once per mouse event', () => {
  const context = boot();
  const { api, shadow, dom } = context;
  api.gui.open();

  const header = shadow.querySelector('.pikax-header');
  const windowEl = shadow.querySelector('.pikax-window');
  const startLeft = Number.parseFloat(windowEl.style.left);
  const startTop = Number.parseFloat(windowEl.style.top);

  header.dispatchEvent(
    new dom.window.MouseEvent('mousedown', {
      bubbles: true,
      button: 0,
      clientX: 200,
      clientY: 120,
    }),
  );
  dom.window.document.dispatchEvent(
    new dom.window.MouseEvent('mousemove', { bubbles: true, clientX: 250, clientY: 150 }),
  );
  dom.window.document.dispatchEvent(new dom.window.MouseEvent('mouseup', { bubbles: true }));

  assert.equal(Number.parseFloat(windowEl.style.left), startLeft + 50);
  assert.equal(Number.parseFloat(windowEl.style.top), startTop + 30);

  teardown(context);
});

test('repeated open calls do not duplicate DOM or event listeners', () => {
  const context = boot();
  const { api, shadow, host, dom } = context;
  const bus = api.getClient().getEventBus();

  api.gui.open();
  assert.equal(api.gui.open(), false);
  api.gui.close();
  api.gui.open();
  api.gui.close();
  api.gui.open();

  assert.equal(host.shadowRoot.querySelectorAll('.pikax-window').length, 1);
  assert.equal(bus.listenerCount('module:enabled'), 1);
  assert.equal(bus.listenerCount('gui:opened'), 0);

  // A single drag still moves by exactly the mouse delta after reopen cycles.
  const header = shadow.querySelector('.pikax-header');
  const windowEl = shadow.querySelector('.pikax-window');
  const startLeft = Number.parseFloat(windowEl.style.left);
  header.dispatchEvent(
    new dom.window.MouseEvent('mousedown', {
      bubbles: true,
      button: 0,
      clientX: 100,
      clientY: 100,
    }),
  );
  dom.window.document.dispatchEvent(
    new dom.window.MouseEvent('mousemove', { bubbles: true, clientX: 130, clientY: 100 }),
  );
  dom.window.document.dispatchEvent(new dom.window.MouseEvent('mouseup', { bubbles: true }));
  assert.equal(Number.parseFloat(windowEl.style.left), startLeft + 30);

  teardown(context);
});

test('destroy removes keyboard handling', () => {
  const context = boot();
  const { api, dom } = context;

  pressKey(dom, 'ShiftRight', 'Shift');
  assert.equal(api.gui.isOpen(), true);

  api.destroy();
  pressKey(dom, 'ShiftRight', 'Shift');
  assert.equal(api.gui.isOpen(), false);
  dom.window.close();
});


