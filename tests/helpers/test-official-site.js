import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

async function testOfficialSite() {
  const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  const chrome = spawn(chromePath, [
    '--headless=new',
    '--disable-gpu',
    '--remote-debugging-port=9223',
    'https://gorisanson.github.io/pikachu-volleyball/en/'
  ]);

  try {
    await new Promise((r) => setTimeout(r, 4000));

    const targetsRes = await fetch('http://127.0.0.1:9223/json');
    const targets = await targetsRes.json();
    const pageTarget = targets.find((t) => t.url.includes('pikachu-volleyball'));
    if (!pageTarget) {
      throw new Error('Page target not found');
    }

    const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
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
      const res = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
      return res.result.value;
    };

    console.log('Canvas present:', await evalCode('Boolean(document.querySelector("#game-canvas"))'));

    // Inject PikaX bundle!
    const bundleCode = await readFile(path.resolve('dist/pikax-console.js'), 'utf8');
    await evalCode(bundleCode);

    console.log('PikaX initialized:', await evalCode('PikaX.isInitialized()'));
    console.log('Adapter attached:', await evalCode('PikaX.getClient().getAdapter().attached'));
    console.log('Adapter canvas element:', await evalCode('Boolean(PikaX.getClient().getAdapter().getCanvasElement())'));
    console.log('Adapter state capability:', await evalCode('PikaX.getClient().getAdapter().getCapabilities().state'));

    // Press Enter to start 1P match
    const press = async (code, key, vkey) => {
      await send('Input.dispatchKeyEvent', { type: 'keyDown', code, key, windowsVirtualKeyCode: vkey });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', code, key, windowsVirtualKeyCode: vkey });
    };

    // Press Enter a few times to get past intro / select 1P Game
    for (let i = 0; i < 5; i++) {
      await press('Enter', 'Enter', 13);
      await new Promise((r) => setTimeout(r, 600));
    }

    // Check adapter snapshot
    const snapshot = await evalCode('PikaX.getClient().getAdapter().getSnapshot()');
    console.log('Snapshot connected:', snapshot?.connected);
    console.log('Snapshot gameActive:', snapshot?.gameActive);
    console.log('Snapshot ball:', snapshot?.ball);
    console.log('Snapshot player1:', snapshot?.players?.player1);
    console.log('Snapshot player2:', snapshot?.players?.player2);

    // Enable EntityESP
    await evalCode('PikaX.modules.enable("entity-esp")');
    console.log('EntityESP enabled:', await evalCode('PikaX.modules.get("entity-esp").enabled'));
    console.log('Overlay present:', await evalCode('Boolean(document.querySelector("svg[data-pikax-overlay]"))'));
    console.log('Overlay display:', await evalCode('document.querySelector("svg[data-pikax-overlay]")?.style.display'));

    ws.close();
  } finally {
    chrome.kill();
  }
}

testOfficialSite().catch(console.error);
