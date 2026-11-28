/**
 * browser.js - Shared helpers for tests that execute the real console bundle.
 *
 * The bundle is built to a temporary file, read once, and evaluated inside a
 * fresh JSDOM window. This exercises the same IIFE, CSS inlining, namespace
 * installation, and automatic initialization path users run in DevTools.
 */

import { readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import { buildBundle } from '../../scripts/build.js';

/**
 * Builds the production bundle and returns its JavaScript source.
 */
export async function buildTestBundle() {
  const outfile = path.join(
    os.tmpdir(),
    `pikax-test-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.js`,
  );

  await buildBundle({ outfile, silent: true });
  const code = await readFile(outfile, 'utf8');
  await rm(outfile, { force: true });
  return code;
}

/**
 * Creates a DOM, evaluates the bundle, and returns the installed API.
 */
export function createApp(code) {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    runScripts: 'dangerously',
    url: 'https://pikax.test/',
    pretendToBeVisual: true,
  });

  dom.window.eval(code);
  return { dom, api: dom.window.PikaX };
}

/**
 * Dispatches a keydown event on the document, matching how ClickGUI listens.
 */
export function pressKey(dom, code, key = '', init = {}) {
  const event = new dom.window.KeyboardEvent('keydown', {
    code,
    key,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  dom.window.document.dispatchEvent(event);
  return event;
}
