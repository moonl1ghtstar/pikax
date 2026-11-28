/**
 * logo.test.js - Structural checks for the approved PikaX SVG asset.
 *
 * The SVG is parsed as image/svg+xml to catch malformed markup. Tests verify the
 * horizontal viewBox, charcoal and electric purple palette, vector paths, and
 * the absence of raster images, gradients, filters, or decorative extras.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';

const LOGO_PATH = new URL('../../assets/branding/logo.svg', import.meta.url);

test('logo.svg is valid vector markup with the approved palette', async () => {
  const source = await readFile(LOGO_PATH, 'utf8');
  const window = new JSDOM().window;
  const document = new window.DOMParser().parseFromString(source, 'image/svg+xml');

  assert.equal(document.querySelector('parsererror'), null);
  const svg = document.documentElement;
  assert.equal(svg.tagName.toLowerCase(), 'svg');
  assert.equal(svg.getAttribute('viewBox'), '0 0 304 96');
  assert.ok(svg.querySelector('title'));

  assert.match(source, /#17181D/i);
  assert.match(source, /#7138DD/i);

  const paths = [...svg.querySelectorAll('path')];
  assert.equal(paths.length, 8);
  assert.equal(paths.every((path) => (path.getAttribute('d') ?? '').length > 10), true);

  for (const forbidden of ['image', 'linearGradient', 'radialGradient', 'filter', 'text']) {
    assert.equal(svg.querySelector(forbidden), null, `Unexpected <${forbidden}> element`);
  }
});
