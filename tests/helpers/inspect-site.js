import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

async function run() {
  const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  const chrome = spawn(chromePath, [
    '--headless=new',
    '--disable-gpu',
    '--remote-debugging-port=9225',
    'https://gorisanson.github.io/pikachu-volleyball/en/'
  ]);

  try {
    await new Promise((r) => setTimeout(r, 4000));
    const res = await fetch('http://127.0.0.1:9225/json');
    const targets = await res.json();
    const page = targets.find((t) => t.url.includes('pikachu-volleyball'));
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((r) => { ws.onopen = r; });

    let id = 1;
    const send = (method, params = {}) =>
      new Promise((resolve) => {
        const curId = id++;
        const handler = (evt) => {
          const msg = JSON.parse(evt.data);
          if (msg.id === curId) {
            ws.removeEventListener('message', handler);
            resolve(msg.result);
          }
        };
        ws.addEventListener('message', handler);
        ws.send(JSON.stringify({ id: curId, method, params }));
      });

    await send('Runtime.enable');
    const evalCode = async (expr) => {
      const result = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
      return result.result?.value;
    };

    console.log('Clicking #close-about-btn...');
    const clicked = await evalCode(`(() => {
      const btn = document.querySelector('#close-about-btn');
      if (btn) {
        btn.click();
        return true;
      }
      return false;
    })()`);
    console.log('Clicked:', clicked);

    // Let game initialize after closing about dialog
    await new Promise((r) => setTimeout(r, 1000));

    // Install drawImage inspector
    const hooked = await evalCode(`(() => {
      window.__drawCalls = [];
      const canvas = document.querySelector('#game-canvas');
      const ctx = canvas.getContext('2d');
      const orig = ctx.drawImage;
      ctx.drawImage = function(...args) {
        if (args.length === 9) {
          const [img, sx, sy, sWidth, sHeight, dx, dy, dWidth, dHeight] = args;
          if (window.__drawCalls.length < 50) {
            window.__drawCalls.push({ sx, sy, sWidth, sHeight, dx, dy, dWidth, dHeight, src: img.src?.slice(-35) });
          }
        }
        return orig.apply(this, args);
      };
      return true;
    })()`);
    console.log('Hooked:', hooked);

    await new Promise((r) => setTimeout(r, 2000));
    const drawCalls = await evalCode('window.__drawCalls');
    console.log('Draw calls count:', drawCalls?.length);
    console.log('Sample draw calls:', drawCalls?.slice(0, 5));

    // Now inject PikaX bundle
    const bundleCode = await readFile(path.resolve('dist/pikax-console.js'), 'utf8');
    await evalCode(bundleCode);
    console.log('PikaX initialized:', await evalCode('PikaX.isInitialized()'));

    // Enable EntityESP
    await evalCode('PikaX.modules.enable("entity-esp")');

    // Press Enter / click canvas to start game
    const press = async (code, key, vkey) => {
      await send('Input.dispatchKeyEvent', { type: 'keyDown', code, key, windowsVirtualKeyCode: vkey });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', code, key, windowsVirtualKeyCode: vkey });
    };

    console.log('Pressing Enter to start match...');
    for (let i = 0; i < 6; i++) {
      await press('Enter', 'Enter', 13);
      await new Promise((r) => setTimeout(r, 500));
    }

    await new Promise((r) => setTimeout(r, 1000));

    const snapshot = await evalCode('PikaX.getClient().getAdapter().getSnapshot()');
    console.log('Snapshot connected:', snapshot?.connected);
    console.log('Snapshot gameActive:', snapshot?.gameActive);
    console.log('Snapshot ball:', snapshot?.ball);
    console.log('Snapshot player1:', snapshot?.players?.player1);
    console.log('Snapshot player2:', snapshot?.players?.player2);

    const overlay = await evalCode(`(() => {
      const el = document.querySelector('svg[data-pikax-overlay]');
      if (!el) return null;
      return {
        display: el.style.display,
        childrenCount: el.children.length,
        rects: Array.from(el.querySelectorAll('rect')).map(r => ({ x: r.getAttribute('x'), y: r.getAttribute('y'), w: r.getAttribute('width'), h: r.getAttribute('height') })),
        line: el.querySelector('line') ? { x1: el.querySelector('line').getAttribute('x1'), y1: el.querySelector('line').getAttribute('y1'), x2: el.querySelector('line').getAttribute('x2'), y2: el.querySelector('line').getAttribute('y2') } : null,
        text: el.querySelector('text')?.textContent
      };
    })()`);
    console.log('Overlay details:', JSON.stringify(overlay, null, 2));

    ws.close();
  } finally {
    chrome.kill();
  }
}

run().catch(console.error);
