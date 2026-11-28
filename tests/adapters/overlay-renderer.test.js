/**
 * overlay-renderer.test.js - Unit tests for OverlayRenderer.
 *
 * Exercises SVG creation, geometry, tracer line, distance calculation,
 * gameActive gating, invalid coordinates handling, resize alignment, and cleanup.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import {
  OverlayRenderer,
  LOGICAL_WIDTH,
  LOGICAL_HEIGHT,
} from '../../src/pikax/adapters/PikachuVolleyball/OverlayRenderer.js';
import { Settings } from '../../src/pikax/core/Settings.js';

function setupDOM() {
  const dom = new JSDOM('<!doctype html><html><body><canvas width="864" height="608"></canvas></body></html>', {
    pretendToBeVisual: true,
  });
  const { window } = dom;
  const document = window.document;
  const canvas = document.querySelector('canvas');

  let rect = { left: 100, top: 50, width: 864, height: 608 };
  canvas.getBoundingClientRect = () => rect;

  const setRect = (newRect) => {
    rect = { ...rect, ...newRect };
  };

  return { dom, document, window, canvas, setRect };
}

test('creates one SVG overlay with correct attributes and child elements', () => {
  const { document, window, canvas } = setupDOM();
  const renderer = new OverlayRenderer({ canvas, document, window });

  assert.equal(renderer.mounted, false);
  assert.equal(renderer.mount(), true);
  assert.equal(renderer.mounted, true);
  // Repeated mount is no-op
  assert.equal(renderer.mount(), false);

  const svg = renderer.getElement();
  assert.ok(svg);
  assert.equal(svg.getAttribute('viewBox'), `${0} ${0} ${LOGICAL_WIDTH} ${LOGICAL_HEIGHT}`);
  assert.equal(svg.style.position, 'fixed');
  assert.equal(svg.style.pointerEvents, 'none');
  assert.equal(svg.hasAttribute('data-pikax-overlay'), true);

  // Check child roles
  assert.ok(svg.querySelector('[data-role="ball-box"]'));
  assert.ok(svg.querySelector('[data-role="player1-box"]'));
  assert.ok(svg.querySelector('[data-role="opponent-box"]'));
  assert.ok(svg.querySelector('[data-role="self-ball-tracer"]'));
  assert.ok(svg.querySelector('[data-role="self-opponent-tracer"]'));
  assert.ok(svg.querySelector('[data-role="ball-label"]'));
  assert.ok(svg.querySelector('[data-role="player1-label"]'));
  assert.ok(svg.querySelector('[data-role="opponent-label"]'));
  assert.ok(svg.querySelector('[data-role="self-ball-distance"]'));
  assert.ok(svg.querySelector('[data-role="self-opponent-distance"]'));

  renderer.destroy();
  assert.equal(document.querySelectorAll('svg[data-pikax-overlay]').length, 0);
});

test('draws ball box, player2 box, tracer, and calculates distance correctly', () => {
  const { document, window, canvas } = setupDOM();
  const settings = new Settings();
  settings.registerModule('entity-esp', {
    showBallBox: { type: 'boolean', default: true },
    showPlayer1Box: { type: 'boolean', default: true },
    showOpponentBox: { type: 'boolean', default: true },
    showTracer: { type: 'boolean', default: true },
    showDistance: { type: 'boolean', default: true },
    showLabels: { type: 'boolean', default: true },
    ballColor: { type: 'string', default: '#A78BFA' },
    player1Color: { type: 'string', default: '#34D399' },
    opponentColor: { type: 'string', default: '#F4B860' },
    tracerColor: { type: 'string', default: '#34D399' },
    selfOpponentTracerColor: { type: 'string', default: '#F87171' },
    lineWidth: { type: 'number', default: 2.0 },
  });

  const renderer = new OverlayRenderer({
    canvas,
    document,
    window,
    settings,
    moduleId: 'entity-esp',
  });
  renderer.mount();

  const snapshot = {
    gameActive: true,
    timestamp: 1234,
    ball: { x: 290, y: 93, width: 40, height: 40 },
    players: {
      player1: { x: 148, y: 244, width: 64, height: 64 },
      player2: { x: 316, y: 244, width: 64, height: 64 },
    },
  };

  const rendered = renderer.render(snapshot, { player: 'player1', source: 'setting', confidence: 'high' });
  assert.equal(rendered, true);

  const svg = renderer.getElement();
  assert.equal(svg.style.display, 'block');

  const ballBox = svg.querySelector('[data-role="ball-box"]');
  assert.equal(ballBox.getAttribute('x'), '270'); // 290 - 20
  assert.equal(ballBox.getAttribute('y'), '73'); // 93 - 20
  assert.equal(ballBox.getAttribute('width'), '40');
  assert.equal(ballBox.getAttribute('height'), '40');
  assert.equal(ballBox.getAttribute('stroke'), '#A78BFA');
  assert.equal(ballBox.getAttribute('stroke-width'), '2');

  const p1Box = svg.querySelector('[data-role="player1-box"]');
  assert.equal(p1Box.getAttribute('x'), '116'); // 148 - 32
  assert.equal(p1Box.getAttribute('y'), '212'); // 244 - 32
  assert.equal(p1Box.getAttribute('width'), '64');
  assert.equal(p1Box.getAttribute('height'), '64');

  const oppBox = svg.querySelector('[data-role="opponent-box"]');
  assert.equal(oppBox.getAttribute('x'), '284'); // 316 - 32
  assert.equal(oppBox.getAttribute('y'), '212'); // 244 - 32
  assert.equal(oppBox.getAttribute('width'), '64');
  assert.equal(oppBox.getAttribute('height'), '64');
  assert.equal(oppBox.getAttribute('stroke'), '#F4B860');

  const tracer = svg.querySelector('[data-role="self-ball-tracer"]');
  assert.equal(tracer.getAttribute('x1'), '148');
  assert.equal(tracer.getAttribute('y1'), '244');
  assert.equal(tracer.getAttribute('x2'), '290');
  assert.equal(tracer.getAttribute('y2'), '93');
  assert.equal(tracer.getAttribute('stroke'), '#34D399');

  const expectedDistance = Math.hypot(148 - 290, 244 - 93);
  assert.equal(renderer.getDistance(), expectedDistance);

  const distanceLabel = svg.querySelector('[data-role="self-ball-distance"]');
  assert.equal(distanceLabel.textContent, `${Math.round(expectedDistance)} u`);

  renderer.destroy();
});

test('hides when gameActive is false or coordinates are invalid', () => {
  const { document, window, canvas } = setupDOM();
  const renderer = new OverlayRenderer({ canvas, document, window });
  renderer.mount();

  const validSnapshot = {
    gameActive: true,
    ball: { x: 200, y: 100 },
    players: {
      player1: { x: 100, y: 244 },
      player2: { x: 300, y: 200 },
    },
  };
  const detection = { player: 'player1', source: 'setting', confidence: 'high' };

  assert.equal(renderer.render(validSnapshot, detection), true);
  assert.equal(renderer.getElement().style.display, 'block');

  // gameActive: false
  assert.equal(renderer.render({ ...validSnapshot, gameActive: false }, detection), false);
  assert.equal(renderer.getElement().style.display, 'none');
  assert.equal(renderer.getDistance(), null);

  // Restore
  assert.equal(renderer.render(validSnapshot, detection), true);
  assert.equal(renderer.getElement().style.display, 'block');

  // Null players & null ball
  assert.equal(renderer.render({ ...validSnapshot, ball: null, players: null }, detection), false);
  assert.equal(renderer.getElement().style.display, 'none');

  renderer.destroy();
});

test('updates overlay positioning after resize', () => {
  const { document, window, canvas, setRect } = setupDOM();
  const renderer = new OverlayRenderer({ canvas, document, window });
  renderer.mount();

  const svg = renderer.getElement();
  assert.equal(svg.style.left, '100px');
  assert.equal(svg.style.top, '50px');
  assert.equal(svg.style.width, '864px');
  assert.equal(svg.style.height, '608px');

  // Change canvas rect and trigger resize event
  setRect({ left: 200, top: 120, width: 432, height: 304 });
  window.dispatchEvent(new window.Event('resize'));

  assert.equal(svg.style.left, '200px');
  assert.equal(svg.style.top, '120px');
  assert.equal(svg.style.width, '432px');
  assert.equal(svg.style.height, '304px');

  renderer.destroy();
});

test('removes listeners and overlay on destroy', () => {
  const { document, window, canvas, setRect } = setupDOM();
  const renderer = new OverlayRenderer({ canvas, document, window });
  renderer.mount();

  const svg = renderer.getElement();
  assert.equal(document.contains(svg), true);

  renderer.destroy();
  assert.equal(document.contains(svg), false);
  assert.equal(renderer.getElement(), null);

  // Subsequent resize should not throw or affect destroyed instance
  setRect({ left: 999 });
  assert.doesNotThrow(() => {
    window.dispatchEvent(new window.Event('resize'));
  });

  // Repeated destroy is idempotent
  assert.doesNotThrow(() => {
    renderer.destroy();
  });
});
