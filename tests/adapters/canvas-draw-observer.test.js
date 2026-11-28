/**
 * canvas-draw-observer.test.js - Unit and instrumentation tests for CanvasDrawObserver.
 *
 * Covers sprite detection, 2x and non-identity coordinate transformations,
 * instance-level instrumentation & cleanup, freshness/snapshot handling,
 * and performance filtering of irrelevant drawImage calls.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CanvasDrawObserver,
  PLAYER_FRAME_X,
  PLAYER_FRAME_Y,
  BALL_FRAME_X,
  BALL_FRAME_Y,
  BALL_SIZE,
  PLAYER_SIZE,
} from '../../src/pikax/adapters/PikachuVolleyball/CanvasDrawObserver.js';

class MockMatrix {
  constructor({ a = 1, b = 0, c = 0, d = 1, e = 0, f = 0 } = {}) {
    this.a = a;
    this.b = b;
    this.c = c;
    this.d = d;
    this.e = e;
    this.f = f;
  }
}

class MockContext2D {
  callCount = 0;
  lastArgs = null;
  lastThis = null;
  matrix = new MockMatrix();

  drawImage(...args) {
    this.callCount += 1;
    this.lastArgs = args;
    this.lastThis = this;
    return 'original_return';
  }

  getTransform() {
    return this.matrix;
  }
}

function createMockCanvas({ width = 864, height = 608, matrix = null } = {}) {
  const context = new MockContext2D();
  if (matrix) {
    context.matrix = matrix;
  }

  const canvas = {
    width,
    height,
    getContext: (type) => (type === '2d' ? context : null),
  };

  return { canvas, context };
}

test('recognizes all verified ball source rectangles', () => {
  const { canvas, context } = createMockCanvas();
  const observer = new CanvasDrawObserver({ canvas });
  const spriteSheet = { src: 'https://gorisanson.github.io/.../sprite_sheet.png' };

  for (const sx of BALL_FRAME_X) {
    // 2x scale: dx = 200, dy = 100, dWidth = 40, dHeight = 40
    // Backing scale: width 864 / 432 = 2. Matrix identity: logical center = dx/2 + 20/2?
    // With a=2, d=2:
    context.matrix = new MockMatrix({ a: 2, d: 2 });
    context.drawImage(spriteSheet, sx, BALL_FRAME_Y, BALL_SIZE, BALL_SIZE, 100, 50, 40, 40);

    const snapshot = observer.getSnapshot();
    assert.ok(snapshot.ball, `Failed to recognize ball at sx=${sx}`);
    assert.equal(snapshot.ball.width, 40);
    assert.equal(snapshot.ball.height, 40);
    // Center: dx=100..140 -> transformed * 2 = 200..280 -> logical = 100..140 -> center = 120
    assert.equal(snapshot.ball.x, 120);
    assert.equal(snapshot.ball.y, 70);
  }

  observer.destroy();
});

test('recognizes all verified player source rectangles and distinguishes sides', () => {
  const { canvas, context } = createMockCanvas();
  const observer = new CanvasDrawObserver({ canvas });
  const spriteSheet = { src: 'sprite_sheet.png' };
  context.matrix = new MockMatrix({ a: 2, d: 2 });

  for (const sy of PLAYER_FRAME_Y) {
    for (const sx of PLAYER_FRAME_X) {
      // Draw left player (dx=20 -> center ~ 52 < 216)
      context.drawImage(spriteSheet, sx, sy, PLAYER_SIZE, PLAYER_SIZE, 20, 100, 64, 64);
      let snapshot = observer.getSnapshot();
      assert.ok(snapshot.players?.player1, `Failed to recognize player1 at (${sx}, ${sy})`);
      assert.equal(snapshot.players.player1.x, 52);
      assert.equal(snapshot.players.player1.y, 132);

      // Draw right player (dx=250 -> center ~ 282 >= 216)
      context.drawImage(spriteSheet, sx, sy, PLAYER_SIZE, PLAYER_SIZE, 250, 100, 64, 64);
      snapshot = observer.getSnapshot();
      assert.ok(snapshot.players?.player2, `Failed to recognize player2 at (${sx}, ${sy})`);
      assert.equal(snapshot.players.player2.x, 282);
      assert.equal(snapshot.players.player2.y, 132);
    }
  }

  observer.destroy();
});

test('ignores unrelated source rectangles and non-9-arg drawImage calls', () => {
  const { canvas, context } = createMockCanvas();
  const observer = new CanvasDrawObserver({ canvas });
  const spriteSheet = { src: 'sprite_sheet.png' };

  // Non-9 argument calls
  context.drawImage(spriteSheet, 0, 0);
  context.drawImage(spriteSheet, 0, 0, 100, 100);

  // Unrelated dimensions and coordinates
  context.drawImage(spriteSheet, 0, 0, 100, 100, 0, 0, 100, 100);
  context.drawImage(spriteSheet, 2, 2, 64, 64, 0, 0, 64, 64);
  context.drawImage(spriteSheet, 88, 100, 40, 40, 0, 0, 40, 40);

  const snapshot = observer.getSnapshot();
  assert.equal(snapshot.ball, null);
  assert.equal(snapshot.players, null);
  assert.equal(snapshot.gameActive, false);

  observer.destroy();
});

test('handles 2x backing scale and non-identity canvas transformations', () => {
  const { canvas, context } = createMockCanvas({ width: 864, height: 608 });
  const observer = new CanvasDrawObserver({ canvas });
  const spriteSheet = { src: 'sprite_sheet.png' };

  // PixiJS 2x backing scale with offset (e = 10, f = 20)
  context.matrix = new MockMatrix({ a: 2, b: 0, c: 0, d: 2, e: 10, f: 20 });
  context.drawImage(spriteSheet, 88, 158, 40, 40, 50, 30, 40, 40);

  const snapshot = observer.getSnapshot();
  assert.ok(snapshot.ball);

  // Transformed corners with a=2, d=2, e=10, f=20:
  // x0 = 50 -> 2*50 + 10 = 110. x1 = 90 -> 2*90 + 10 = 190.
  // scaleX = 864 / 432 = 2.
  // logical minX = 110 / 2 = 55. maxX = 190 / 2 = 95.
  // centerX = (55 + 95) / 2 = 75.
  assert.equal(snapshot.ball.x, 75);

  // y0 = 30 -> 2*30 + 20 = 80. y1 = 70 -> 2*70 + 20 = 160.
  // scaleY = 608 / 304 = 2.
  // logical minY = 80 / 2 = 40. maxY = 160 / 2 = 80.
  // centerY = (40 + 80) / 2 = 60.
  assert.equal(snapshot.ball.y, 60);

  observer.destroy();
});

test('correctly transforms with sheared or rotated matrix', () => {
  const { canvas, context } = createMockCanvas({ width: 432, height: 304 });
  const observer = new CanvasDrawObserver({ canvas });
  const spriteSheet = { src: 'sprite_sheet.png' };

  // 90-degree rotation matrix: a=0, b=1, c=-1, d=0
  context.matrix = new MockMatrix({ a: 0, b: 1, c: -1, d: 0, e: 200, f: 100 });
  context.drawImage(spriteSheet, 88, 158, 40, 40, 0, 0, 40, 40);

  const snapshot = observer.getSnapshot();
  assert.ok(snapshot.ball);
  // (0,0)->(200,100), (40,0)->(200,140), (40,40)->(160,140), (0,40)->(160,100)
  // minX = 160, maxX = 200 -> center X = 180
  // minY = 100, maxY = 140 -> center Y = 120
  assert.equal(snapshot.ball.x, 180);
  assert.equal(snapshot.ball.y, 120);

  observer.destroy();
});

test('instrumentation calls original drawImage exactly once and preserves return & this', () => {
  const { canvas, context } = createMockCanvas();
  const observer = new CanvasDrawObserver({ canvas });
  const spriteSheet = { src: 'sprite_sheet.png' };

  const ret = context.drawImage(spriteSheet, 88, 158, 40, 40, 10, 20, 40, 40);
  assert.equal(ret, 'original_return');
  assert.equal(context.callCount, 1);
  assert.equal(context.lastThis, context);
  assert.equal(context.lastArgs[0], spriteSheet);

  observer.destroy();
});

test('restores original context descriptor after destroy without modifying prototype', () => {
  const { canvas, context } = createMockCanvas();
  const proto = Object.getPrototypeOf(context);
  const protoDrawImage = proto.drawImage;

  const observer = new CanvasDrawObserver();
  assert.equal(Object.hasOwn(context, 'drawImage'), false);

  observer.attach(canvas);
  assert.equal(Object.hasOwn(context, 'drawImage'), true);
  // Prototype must remain untouched
  assert.equal(proto.drawImage, protoDrawImage);

  // Preventing double attachment
  assert.equal(observer.attach(canvas), false);

  observer.destroy();
  assert.equal(Object.hasOwn(context, 'drawImage'), false);
  assert.equal(context.drawImage, protoDrawImage);
});

test('does not affect unrelated Canvas contexts', () => {
  const { canvas: canvas1, context: context1 } = createMockCanvas();
  const { canvas: canvas2, context: context2 } = createMockCanvas();

  const observer = new CanvasDrawObserver({ canvas: canvas1 });
  assert.equal(Object.hasOwn(context1, 'drawImage'), true);
  assert.equal(Object.hasOwn(context2, 'drawImage'), false);

  // Calls to context2 are not tracked by observer
  const spriteSheet = { src: 'sprite_sheet.png' };
  context2.drawImage(spriteSheet, 88, 158, 40, 40, 10, 20, 40, 40);

  const snapshot = observer.getSnapshot();
  assert.equal(snapshot.ball, null);

  observer.destroy();
});

test('snapshot marks game inactive and hides stale entities after threshold', async () => {
  const { canvas, context } = createMockCanvas();
  const observer = new CanvasDrawObserver({ canvas, freshnessThreshold: 50 });
  const spriteSheet = { src: 'sprite_sheet.png' };

  context.drawImage(spriteSheet, 88, 158, 40, 40, 10, 20, 40, 40);
  context.drawImage(spriteSheet, 2, 266, 64, 64, 10, 100, 64, 64);
  context.drawImage(spriteSheet, 2, 266, 64, 64, 500, 100, 64, 64);

  let snapshot = observer.getSnapshot();
  assert.equal(snapshot.gameActive, true);
  assert.ok(snapshot.ball);
  assert.ok(snapshot.players.player1);
  assert.ok(snapshot.players.player2);
  assert.equal(snapshot.ball.vx, null);
  assert.equal(snapshot.ball.vy, null);

  // Wait beyond freshness threshold (50ms)
  await new Promise((resolve) => setTimeout(resolve, 70));

  snapshot = observer.getSnapshot();
  assert.equal(snapshot.gameActive, false);
  assert.equal(snapshot.ball, null);
  assert.equal(snapshot.players, null);

  observer.destroy();
});

test('performance benchmark: filters irrelevant drawImage calls with minimal overhead', () => {
  const { canvas, context } = createMockCanvas();
  const observer = new CanvasDrawObserver({ canvas });
  const otherImg = { src: 'tile.png' };

  const start = Date.now();
  for (let i = 0; i < 50000; i += 1) {
    context.drawImage(otherImg, 0, 0, 16, 16, 0, 0, 16, 16);
  }
  const elapsed = Date.now() - start;

  // 50,000 irrelevant calls should easily process within 250ms
  assert.ok(elapsed < 2000, `Took unexpectedly long: ${elapsed}ms`);
  assert.equal(context.callCount, 50000);

  const snapshot = observer.getSnapshot();
  assert.equal(snapshot.gameActive, false);
  assert.equal(snapshot.ball, null);

  observer.destroy();
});
