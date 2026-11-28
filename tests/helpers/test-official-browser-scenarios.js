/**
 * test-official-browser-scenarios.js
 *
 * Real browser automation on the official website:
 * https://gorisanson.github.io/pikachu-volleyball/en/
 *
 * Scenarios tested:
 * 1. One-player mode, selected as Player 1 (started with KeyZ).
 * 2. One-player mode, selected as Player 2 (started with Enter).
 * 3. Two-player mode with PikaX set to Player 1.
 * 4. Two-player mode with PikaX set to Player 2.
 * 5. Two-player mode with Auto detection (dispatches player keys).
 * 6. Change controlled-player setting while match is running.
 * 7. Return to game menu and start another match with different player selection.
 */

import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 9226;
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
    await sleep(5000);

    const targetsRes = await fetch(`http://127.0.0.1:${PORT}/json`);
    const targets = await targetsRes.json();
    const page = targets.find((t) => t.url.includes('pikachu-volleyball') && t.type === 'page');
    if (!page) throw new Error('No page target found');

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
        console.error('JS error:', r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      }
      return r?.result?.value;
    };

    // Close about box if any
    await evalCode(`
      const b = document.querySelector('#close-about-btn');
      if (b) b.click();
    `);

    // Inject built PikaX bundle
    const bundleCode = await readFile(path.resolve('dist/pikax-console.js'), 'utf8');
    await evalCode(bundleCode);

    console.log('PikaX initialized:', await evalCode('PikaX.isInitialized()'));
    await evalCode('PikaX.modules.enable("entity-esp")');
    console.log('EntityESP enabled:', await evalCode('PikaX.modules.get("entity-esp").enabled'));

    const esp = 'PikaX.modules.get("entity-esp")';
    const settings = 'PikaX.getClient().getSettings()';

    const press = async (code, key, vkey) => {
      await send('Input.dispatchKeyEvent', { type: 'keyDown', code, key, windowsVirtualKeyCode: vkey });
      await sleep(50);
      await send('Input.dispatchKeyEvent', { type: 'keyUp', code, key, windowsVirtualKeyCode: vkey });
      await sleep(100);
    };

    // Scenario 1: One-player mode, selected as Player 1 (KeyZ start)
    console.log('\n--- Scenario 1: One-player mode, Player 1 (KeyZ) ---');
    await evalCode(`${settings}.set("entity-esp", "controlledPlayer", "auto")`);
    // Press KeyZ on window
    await press('KeyZ', 'z', 90);
    let det = await evalCode(`${esp}.getDetectionState()`);
    console.log('Scenario 1 detection:', det);

    // Scenario 2: One-player mode, selected as Player 2 (Enter start)
    console.log('\n--- Scenario 2: One-player mode, Player 2 (Enter) ---');
    await press('Enter', 'Enter', 13);
    det = await evalCode(`${esp}.getDetectionState()`);
    console.log('Scenario 2 detection:', det);

    // Scenario 3: Two-player mode with PikaX set to Player 1
    console.log('\n--- Scenario 3: Two-player mode, PikaX set to Player 1 ---');
    await evalCode(`${settings}.set("entity-esp", "controlledPlayer", "player1")`);
    // Simulate keyboard activity
    await press('ArrowLeft', 'ArrowLeft', 37);
    det = await evalCode(`${esp}.getDetectionState()`);
    console.log('Scenario 3 detection:', det);

    // Scenario 4: Two-player mode with PikaX set to Player 2
    console.log('\n--- Scenario 4: Two-player mode, PikaX set to Player 2 ---');
    await evalCode(`${settings}.set("entity-esp", "controlledPlayer", "player2")`);
    await press('KeyD', 'd', 68);
    det = await evalCode(`${esp}.getDetectionState()`);
    console.log('Scenario 4 detection:', det);

    // Scenario 5: Two-player mode with Auto detection
    console.log('\n--- Scenario 5: Two-player mode, Auto detection via input ---');
    await evalCode(`${settings}.set("entity-esp", "controlledPlayer", "auto")`);
    // Notify 2-player mode on detector
    await evalCode(`${esp}.getPlayerDetector()?.notifyGameMode("with-friend")`);
    // Press Player 1 key
    await press('KeyV', 'v', 86);
    det = await evalCode(`${esp}.getDetectionState()`);
    console.log('Scenario 5 (after KeyV for P1):', det);

    // Press Player 2 key
    await press('ArrowRight', 'ArrowRight', 39);
    det = await evalCode(`${esp}.getDetectionState()`);
    console.log('Scenario 5 (after ArrowRight for P2):', det);

    // Scenario 6: Change controlled-player setting while match is running
    console.log('\n--- Scenario 6: Dynamic setting change while match running ---');
    await evalCode(`${settings}.set("entity-esp", "controlledPlayer", "player1")`);
    let detP1 = await evalCode(`${esp}.getDetectionState()`);
    await evalCode(`${settings}.set("entity-esp", "controlledPlayer", "player2")`);
    let detP2 = await evalCode(`${esp}.getDetectionState()`);
    console.log('Scenario 6 P1:', detP1);
    console.log('Scenario 6 P2:', detP2);

    // Scenario 7: Return to game menu and start another match with different player selection
    console.log('\n--- Scenario 7: Return to game menu and start new match ---');
    await evalCode(`${settings}.set("entity-esp", "controlledPlayer", "auto")`);
    await evalCode(`${esp}.getPlayerDetector()?.notifyGameMode("with-computer")`);
    await press('KeyZ', 'z', 90);
    const match1 = await evalCode(`${esp}.getDetectionState()`);
    console.log('Scenario 7 match 1 (KeyZ):', match1);

    await evalCode(`${esp}.getPlayerDetector()?.notifyGameMode("with-computer")`);
    await press('Enter', 'Enter', 13);
    const match2 = await evalCode(`${esp}.getDetectionState()`);
    console.log('Scenario 7 match 2 (Enter):', match2);

    // Check SVG overlay state
    const overlayStatus = await evalCode(`
      (() => {
        const svg = document.querySelector('svg[data-pikax-overlay]');
        if (!svg) return 'none';
        return {
          roles: Array.from(svg.querySelectorAll('[data-role]')).map(el => el.getAttribute('data-role')),
        };
      })()
    `);
    console.log('\nSVG Overlay roles present:', overlayStatus.roles);

    ws.close();
  } finally {
    chrome.kill();
  }
}

run().catch((err) => {
  console.error('Browser scenario test failed:', err);
  process.exitCode = 1;
});
