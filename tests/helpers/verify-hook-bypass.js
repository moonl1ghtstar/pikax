/**
 * verify-hook-bypass.js - Test if game's PixiJS caches drawImage before our hook installs.
 */

import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 9230;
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
  chrome.stderr.on('data', () => {});

  try {
    await sleep(6000);

    const targetsRes = await fetch(`http://127.0.0.1:${PORT}/json`);
    const targets = await targetsRes.json();
    const page = targets.find((t) => t.url.includes('pikachu-volleyball') && t.type === 'page');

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
      if (r?.exceptionDetails) console.error('JS error:', r.exceptionDetails.exception?.description);
      return r?.result?.value;
    };

    // Inject PikaX to hook the canvas
    const bundleCode = await readFile(path.resolve('dist/pikax-console.js'), 'utf8');
    await evalCode(bundleCode);
    console.log('PikaX injected, adapter attached:', await evalCode('PikaX.getClient().getAdapter().attached'));

    // Now install a secondary counter on the SAME context instance
    // If PikaX's own-property wrapper is called, our counter should increment too
    const hookResult = await evalCode(`
      (() => {
        const canvas = document.querySelector('#game-canvas');
        const ctx = canvas?.getContext('2d');
        if (!ctx) return 'no ctx';

        // Check current state: does PikaX already own drawImage?
        const pikaXOwns = Object.prototype.hasOwnProperty.call(ctx, 'drawImage');

        // Track calls via the PikaX wrapper (if it owns the property)
        window.__pikaXDrawCalls = 0;
        if (pikaXOwns) {
          const pikaXWrapper = ctx.drawImage;
          ctx.drawImage = function(...args) {
            window.__pikaXDrawCalls++;
            return pikaXWrapper.apply(this, args);
          };
        }

        return { pikaXOwns };
      })()
    `);
    console.log('Hook state:', hookResult);

    // Click canvas to start game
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
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: cx, y: cy, button: 'left', clickCount: 1, modifiers: 0, buttons: 1 });
      await sleep(80);
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: cx, y: cy, button: 'left', clickCount: 1, modifiers: 0, buttons: 0 });
    }

    await sleep(3000);

    const pikaXCalls = await evalCode('window.__pikaXDrawCalls');
    console.log('PikaX wrapper draw calls (via secondary hook):', pikaXCalls);

    // Also check PikaX's own snapshot
    const snapshot = await evalCode('PikaX.getClient().getAdapter().getSnapshot()');
    console.log('Snapshot connected:', snapshot?.connected);
    console.log('Snapshot gameActive:', snapshot?.gameActive);
    console.log('Snapshot ball:', JSON.stringify(snapshot?.ball));

    ws.close();
  } finally {
    chrome.kill();
  }
}

run().catch(console.error);
