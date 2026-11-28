/**
 * verify-transform.js - Wait for game to produce sprites, then capture transform at draw time.
 */

import { spawn } from 'node:child_process';

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 9229;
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
    // Wait longer for page load & assets
    await sleep(6000);

    const targetsRes = await fetch(`http://127.0.0.1:${PORT}/json`);
    const targets = await targetsRes.json();
    const page = targets.find((t) => t.url.includes('pikachu-volleyball') && t.type === 'page');
    if (!page) throw new Error('No page found');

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
        console.error('JS error:', r.exceptionDetails.exception?.description);
      }
      return r?.result?.value;
    };

    // Check game readiness
    const canvasInfo = await evalCode(`
      (() => {
        const c = document.querySelector('#game-canvas');
        return c ? { w: c.width, h: c.height } : null;
      })()
    `);
    console.log('Canvas:', canvasInfo);

    // Install hook BEFORE starting game
    await evalCode(`
      window.__ballSamples = [];
      window.__playerSamples = [];
      window.__totalDraws = 0;
      const canvas = document.querySelector('#game-canvas');
      const ctx = canvas?.getContext('2d');
      if (ctx) {
        const BALL_X = new Set([88, 130, 172, 214, 256, 298]);
        const PLAYER_X = new Set([2, 68, 134, 200, 266, 332, 398]);
        const PLAYER_Y = new Set([266, 332, 398, 464]);
        const orig = ctx.drawImage;
        ctx.drawImage = function() {
          window.__totalDraws++;
          const args = arguments;
          if (args.length === 9) {
            const sx = args[1], sy = args[2], sw = args[3], sh = args[4];
            const dx = args[5], dy = args[6], dw = args[7], dh = args[8];
            if (sw === 40 && sh === 40 && sy === 158 && BALL_X.has(sx)) {
              if (window.__ballSamples.length < 3) {
                const m = this.getTransform();
                window.__ballSamples.push({
                  sx, sy, dx, dy, dw, dh,
                  m: { a: m.a, b: m.b, c: m.c, d: m.d, e: m.e, f: m.f }
                });
              }
            } else if (sw === 64 && sh === 64 && PLAYER_Y.has(sy) && PLAYER_X.has(sx)) {
              if (window.__playerSamples.length < 3) {
                const m = this.getTransform();
                window.__playerSamples.push({
                  sx, sy, dx, dy, dw, dh,
                  m: { a: m.a, b: m.b, c: m.c, d: m.d, e: m.e, f: m.f }
                });
              }
            }
          }
          return orig.apply(this, arguments);
        };
      }
      true
    `);
    console.log('Hook installed');

    // Click Play button (via JS, then also mouse)
    await evalCode(`
      const closeBtn = document.querySelector('#close-about-btn');
      if (closeBtn) closeBtn.click();
      const btns = Array.from(document.querySelectorAll('button'));
      const playBtn = btns.find(b => /^Play$/.test(b.textContent.trim()));
      if (playBtn) {
        playBtn.focus();
        playBtn.click();
      }
    `);
    await sleep(1000);

    // Try mouse click on the canvas (at center)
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
        type: 'mousePressed', x: cx, y: cy, button: 'left', clickCount: 1,
        modifiers: 0, buttons: 1
      });
      await sleep(100);
      await send('Input.dispatchMouseEvent', {
        type: 'mouseReleased', x: cx, y: cy, button: 'left', clickCount: 1,
        modifiers: 0, buttons: 0
      });
      console.log(`Canvas clicked at ${cx.toFixed(0)},${cy.toFixed(0)}`);
    }

    // Also press Enter
    for (let i = 0; i < 3; i++) {
      await send('Input.dispatchKeyEvent', { type: 'keyDown', code: 'Enter', key: 'Enter', windowsVirtualKeyCode: 13 });
      await sleep(80);
      await send('Input.dispatchKeyEvent', { type: 'keyUp', code: 'Enter', key: 'Enter', windowsVirtualKeyCode: 13 });
      await sleep(200);
    }

    // Wait for game to render
    await sleep(3000);

    const totalDraws = await evalCode('window.__totalDraws');
    console.log('Total drawImage calls:', totalDraws);

    const ballSamples = await evalCode('window.__ballSamples');
    const playerSamples = await evalCode('window.__playerSamples');
    console.log('Ball samples:', ballSamples?.length);
    console.log('Player samples:', playerSamples?.length);

    if (ballSamples?.length > 0) {
      for (const s of ballSamples) {
        const m = s.m;
        // Transform corners
        const corners = [
          [s.dx, s.dy],
          [s.dx + s.dw, s.dy],
          [s.dx + s.dw, s.dy + s.dh],
          [s.dx, s.dy + s.dh],
        ].map(([x, y]) => ({
          bx: m.a * x + m.c * y + m.e,
          by: m.b * x + m.d * y + m.f,
        }));
        const minBX = Math.min(...corners.map((c) => c.bx));
        const maxBX = Math.max(...corners.map((c) => c.bx));
        const minBY = Math.min(...corners.map((c) => c.by));
        const maxBY = Math.max(...corners.map((c) => c.by));
        const scaleX = 864 / 432;
        const scaleY = 608 / 304;
        const lx = (minBX + maxBX) / 2 / scaleX;
        const ly = (minBY + maxBY) / 2 / scaleY;
        console.log(`Ball: dx=${s.dx} dy=${s.dy} transform={a=${m.a},d=${m.d},e=${m.e},f=${m.f}} -> logical center=(${lx.toFixed(1)},${ly.toFixed(1)})`);
      }
    }

    if (playerSamples?.length > 0) {
      for (const s of playerSamples) {
        const m = s.m;
        const corners = [
          [s.dx, s.dy],
          [s.dx + s.dw, s.dy],
          [s.dx + s.dw, s.dy + s.dh],
          [s.dx, s.dy + s.dh],
        ].map(([x, y]) => ({
          bx: m.a * x + m.c * y + m.e,
          by: m.b * x + m.d * y + m.f,
        }));
        const minBX = Math.min(...corners.map((c) => c.bx));
        const maxBX = Math.max(...corners.map((c) => c.bx));
        const minBY = Math.min(...corners.map((c) => c.by));
        const maxBY = Math.max(...corners.map((c) => c.by));
        const scaleX = 864 / 432;
        const scaleY = 608 / 304;
        const lx = (minBX + maxBX) / 2 / scaleX;
        const ly = (minBY + maxBY) / 2 / scaleY;
        console.log(`Player: dx=${s.dx} dy=${s.dy} transform={a=${m.a},d=${m.d},e=${m.e},f=${m.f}} -> logical center=(${lx.toFixed(1)},${ly.toFixed(1)})`);
      }
    }

    ws.close();
  } finally {
    chrome.kill();
  }
}

run().catch(console.error);
