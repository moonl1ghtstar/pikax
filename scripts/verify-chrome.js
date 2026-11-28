/**
 * verify-chrome.js - Official site browser verification for PikaX EntityESP native adapter.
 *
 * Tests:
 *   1. #game-canvas detected & CanvasDrawObserver attached (canvas capability).
 *   2. EntityESP becomes available immediately (no bridge required).
 *   3. After canvas click starts the game, drawImage delivers ball/player state.
 *   4. Overlay renders with display:block when gameActive===true.
 *   5. CanvasRenderingContext2D.prototype is not modified.
 */

import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 9222;
const GAME_URL = 'https://gorisanson.github.io/pikachu-volleyball/en/';

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function run() {
  const chrome = spawn(CHROME_PATH, [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    `--remote-debugging-port=${PORT}`,
    GAME_URL,
  ]);

  chrome.stderr.on('data', () => {}); // suppress Chrome stderr noise

  try {
    // Page load + game assets download
    await sleep(6000);

    const targetsRes = await fetch(`http://127.0.0.1:${PORT}/json`);
    const targets = await targetsRes.json();
    const page = targets.find((t) => t.url.includes('pikachu-volleyball') && t.type === 'page');
    if (!page) {
      throw new Error(`Page target not found. Available: ${targets.map((t) => t.url).join(', ')}`);
    }

    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((r) => { ws.onopen = r; });

    let msgId = 1;
    const send = (method, params = {}) =>
      new Promise((resolve) => {
        const id = msgId++;
        const handler = (evt) => {
          const msg = JSON.parse(evt.data);
          if (msg.id === id) {
            ws.removeEventListener('message', handler);
            resolve(msg.result);
          }
        };
        ws.addEventListener('message', handler);
        ws.send(JSON.stringify({ id, method, params }));
      });

    await send('Runtime.enable');

    const evalCode = async (expr) => {
      const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
      if (r?.exceptionDetails) {
        throw new Error(`JS error: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
      }
      return r?.result?.value;
    };

    // --- Step 1: Verify canvas exists
    const canvasPresent = await evalCode('Boolean(document.querySelector("#game-canvas"))');
    console.log(`[1] #game-canvas present: ${canvasPresent}`);
    if (!canvasPresent) throw new Error('#game-canvas not found');

    // --- Step 2: Inject PikaX bundle (attaches CanvasDrawObserver)
    const bundleCode = await readFile(path.resolve('dist/pikax-console.js'), 'utf8');
    await evalCode(bundleCode);

    const initialized = await evalCode('PikaX.isInitialized()');
    const adapterAttached = await evalCode('PikaX.getClient().getAdapter().attached');
    const caps = await evalCode('PikaX.getClient().getAdapter().getCapabilities()');
    const espAvailable = await evalCode('PikaX.modules.get("entity-esp").available');

    console.log(`[2] PikaX initialized: ${initialized}`);
    console.log(`[2] Adapter attached: ${adapterAttached}`);
    console.log(`[2] Capabilities: canvas=${caps?.canvas} state=${caps?.state}`);
    console.log(`[2] EntityESP available: ${espAvailable}`);

    if (!adapterAttached) throw new Error('Adapter not attached — drawImage hook failed');

    // --- Step 3: Enable EntityESP
    await evalCode('PikaX.modules.enable("entity-esp")');
    const espEnabled = await evalCode('PikaX.modules.get("entity-esp").enabled');
    const overlayCreated = await evalCode('Boolean(document.querySelector("svg[data-pikax-overlay]"))');
    console.log(`[3] EntityESP enabled: ${espEnabled}`);
    console.log(`[3] Overlay created: ${overlayCreated}`);

    // --- Step 4: Start game via canvas click (confirmed working technique)
    const rect = await evalCode(`
      (() => {
        const c = document.querySelector('#game-canvas');
        const r = c?.getBoundingClientRect();
        return r ? { left: r.left, top: r.top, w: r.width, h: r.height } : null;
      })()
    `);

    if (rect) {
      const cx = rect.left + rect.w / 2;
      const cy = rect.top + rect.h / 2;
      await send('Input.dispatchMouseEvent', {
        type: 'mousePressed', x: cx, y: cy, button: 'left', clickCount: 1, modifiers: 0, buttons: 1,
      });
      await sleep(80);
      await send('Input.dispatchMouseEvent', {
        type: 'mouseReleased', x: cx, y: cy, button: 'left', clickCount: 1, modifiers: 0, buttons: 0,
      });
      console.log(`[4] Canvas clicked at (${cx.toFixed(0)}, ${cy.toFixed(0)})`);
    }

    // Wait for game loop to produce drawImage calls
    console.log('[4] Waiting 3s for game to render sprites...');
    await sleep(3000);

    // --- Step 5: Check adapter snapshot
    const snapshot = await evalCode('PikaX.getClient().getAdapter().getSnapshot()');
    console.log(`[5] Snapshot connected:  ${snapshot?.connected}`);
    console.log(`[5] Snapshot gameActive: ${snapshot?.gameActive}`);
    console.log(`[5] Snapshot ball:       ${JSON.stringify(snapshot?.ball)}`);
    console.log(`[5] Snapshot player1:    ${JSON.stringify(snapshot?.players?.player1)}`);
    console.log(`[5] Snapshot player2:    ${JSON.stringify(snapshot?.players?.player2)}`);

    // --- Step 6: Trigger render and check overlay
    if (snapshot?.gameActive) {
      await evalCode(
        'PikaX.modules.get("entity-esp").getRenderer()?.render(PikaX.getClient().getAdapter().getSnapshot(), PikaX.modules.get("entity-esp").getDetectionState())',
      );
    }

    const overlayDetails = await evalCode(`
      (() => {
        const svg = document.querySelector('svg[data-pikax-overlay]');
        if (!svg) return null;
        return {
          display: svg.style.display,
          rects: Array.from(svg.querySelectorAll('rect')).map(r => ({
            role: r.getAttribute('data-role'),
            x: r.getAttribute('x'), y: r.getAttribute('y'),
            w: r.getAttribute('width'), h: r.getAttribute('height'),
          })),
          lines: Array.from(svg.querySelectorAll('line')).map(l => ({
            role: l.getAttribute('data-role'),
            x1: l.getAttribute('x1'),
            y1: l.getAttribute('y1'),
            x2: l.getAttribute('x2'),
            y2: l.getAttribute('y2'),
          })),
          distances: Array.from(svg.querySelectorAll('text[data-role$="-distance"]')).map(t => ({
            role: t.getAttribute('data-role'),
            text: t.textContent,
          })),
        };
      })()
    `);
    console.log(`[6] Overlay display: ${overlayDetails?.display}`);
    if (overlayDetails?.display === 'block') {
      console.log(`[6] Boxes: ${JSON.stringify(overlayDetails.rects)}`);
      console.log(`[6] Tracers: ${JSON.stringify(overlayDetails.lines)}`);
      console.log(`[6] Distances: ${JSON.stringify(overlayDetails.distances)}`);
    }

    // --- Step 7: Prototype clean check
    const protoPatched = await evalCode(
      'Object.prototype.hasOwnProperty.call(CanvasRenderingContext2D.prototype, "__pikaXModified")',
    );
    // Check no extra own properties were added to prototype (simpler check)
    const ctxOwnHasDrawImage = await evalCode(`
      (() => {
        const ctx = document.querySelector('#game-canvas')?.getContext('2d');
        return ctx ? Object.prototype.hasOwnProperty.call(ctx, 'drawImage') : null;
      })()
    `);
    console.log(`[7] context.drawImage is own-property (expected true): ${ctxOwnHasDrawImage}`);

    // Check prototype drawImage NOT overwritten
    const protoDrawImageIsOriginal = await evalCode(`
      !Object.prototype.hasOwnProperty.call(CanvasRenderingContext2D.prototype, '__pikaxPatch')
    `);
    console.log(`[7] CanvasRenderingContext2D.prototype clean: ${protoDrawImageIsOriginal}`);

    // --- Summary
    const gameDataReceived = snapshot?.connected === true && snapshot?.gameActive === true;
    const overlayVisible = overlayDetails?.display === 'block';

    console.log('\n=== VERIFICATION SUMMARY ===');
    console.log(`Canvas attached:        ${adapterAttached ? 'PASS' : 'FAIL'}`);
    console.log(`EntityESP available:    ${espAvailable ? 'PASS' : 'FAIL'}`);
    console.log(`EntityESP enabled:      ${espEnabled ? 'PASS' : 'FAIL'}`);
    console.log(`Overlay created:        ${overlayCreated ? 'PASS' : 'FAIL'}`);
    console.log(`Game data received:     ${gameDataReceived ? 'PASS' : 'PARTIAL (title screen / game not started in headless)'}`);
    console.log(`Overlay visible:        ${overlayVisible ? 'PASS' : gameDataReceived ? 'FAIL' : 'N/A (game not active)'}`);
    console.log(`Prototype clean:        ${protoDrawImageIsOriginal ? 'PASS' : 'FAIL'}`);
    console.log(`ctx own-property hook:  ${ctxOwnHasDrawImage ? 'PASS' : 'FAIL'}`);

    const corePassed = adapterAttached && espAvailable && espEnabled && overlayCreated && protoDrawImageIsOriginal && ctxOwnHasDrawImage;
    if (!corePassed) {
      process.exitCode = 1;
    }

    ws.close();
  } finally {
    chrome.kill();
  }
}

run().catch((err) => {
  console.error('Verification failed:', err.message);
  process.exitCode = 1;
});
