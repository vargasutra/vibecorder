'use strict';

const fs = require('fs');
const path = require('path');
const {
  WebSocketConnection,
  closeAllConnections,
  delay,
  foregroundDebuggeeWindow,
  evaluate,
  listPageTargets,
  waitFor,
} = require('./cdp-test-utils');

const outputDirectory = path.join(__dirname, '..', 'docs', 'screenshots');

async function capture(connection, name) {
  const result = await connection.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
  fs.writeFileSync(path.join(outputDirectory, name), Buffer.from(result.data, 'base64'));
  console.log(name);
}

async function connectTarget(target) {
  const connection = new WebSocketConnection(target.webSocketDebuggerUrl);
  await connection.connect();
  await connection.send('Page.enable').catch(() => {});
  return connection;
}

async function findMain() {
  const targets = await listPageTargets();
  const target = targets.find((candidate) => candidate.url.includes('/renderer/main/index.html'));
  if (!target) throw new Error('Vibecorder main window target not found.');
  return connectTarget(target);
}

async function dragOverlay(overlayConnection, startX, startY, endX, endY) {
  await overlayConnection.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: startX, y: startY, button: 'none', buttons: 0, clickCount: 0 });
  await overlayConnection.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: startX, y: startY, button: 'left', buttons: 1, clickCount: 1 });
  await delay(80);
  await overlayConnection.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: endX, y: endY, button: 'left', buttons: 1, clickCount: 0 });
  await delay(80);
  await overlayConnection.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: endX, y: endY, button: 'left', buttons: 0, clickCount: 1 });
}

async function primaryOverlay() {
  return waitFor('primary selection overlay', async () => {
    const targets = await listPageTargets();
    for (const target of targets.filter((candidate) => candidate.url.includes('/renderer/overlay/index.html'))) {
      const connection = new WebSocketConnection(target.webSocketDebuggerUrl);
      try {
        await connection.connect();
        const config = await evaluate(connection, 'window.vibecorderSelection.getConfig()', 3000);
        if (config && config.display && config.display.primary) return { connection, config };
        connection.close();
      } catch (_error) {
        connection.close();
      }
    }
    return null;
  }, 8000, 150);
}

async function main() {
  fs.mkdirSync(outputDirectory, { recursive: true });
  const mainConnection = await findMain();
  foregroundDebuggeeWindow();

  await evaluate(mainConnection, `window.localStorage.removeItem('vibecorder.settingsOpen'); true`);
  await mainConnection.send('Page.reload', { ignoreCache: true }).catch(() => {});
  await waitFor('main readiness', async () => evaluate(mainConnection, `document.readyState === 'complete' && !!document.getElementById('new-recording')`));
  await delay(500);
  await capture(mainConnection, '01-compact-setup.png');

  await evaluate(mainConnection, `document.getElementById('toggle-capture-settings').click(); true`);
  await waitFor('expanded settings', async () => evaluate(mainConnection, `window.innerHeight === 554 && document.body.classList.contains('settings-open')`));
  await delay(250);
  await capture(mainConnection, '02-capture-settings.png');

  await evaluate(mainConnection, `document.getElementById('hotkeys-button').click(); true`);
  await delay(350);
  await capture(mainConnection, '03-hotkey-settings.png');
  await evaluate(mainConnection, `document.getElementById('close-hotkeys').click(); document.getElementById('toggle-capture-settings').click(); true`);
  await delay(350);

  await evaluate(mainConnection, `(()=>{const select=document.getElementById('output-format-select');select.value='webm';select.dispatchEvent(new Event('change'));document.getElementById('new-recording').click();return true})()`);
  let overlay = await primaryOverlay();
  await dragOverlay(overlay.connection, 80, 80, 340, 250);
  const controlTarget = await waitFor('control target', async () => (await listPageTargets()).find((target) => target.url.includes('/renderer/control/index.html')) || null, 8000, 150);
  const controlConnection = await connectTarget(controlTarget);
  await waitFor('control ready', async () => evaluate(controlConnection, `document.readyState === 'complete' && !!document.getElementById('stop')`));
  await delay(800);
  await capture(controlConnection, '04-recording-controls.png');
  await delay(700);
  await evaluate(controlConnection, `document.getElementById('stop').click(); true`);
  await waitFor('video review', async () => evaluate(mainConnection, `document.body.classList.contains('mode-video') && document.getElementById('video-path').textContent.endsWith('.webm')`), 20000, 250);
  await delay(1000);
  await capture(mainConnection, '05-video-review.png');

  await evaluate(mainConnection, `(()=>{document.getElementById('snip-mode-select').value='rectangle';document.getElementById('snip-delay-select').value='0';document.getElementById('review-new-snip').click();return true})()`);
  overlay = await primaryOverlay();
  await dragOverlay(overlay.connection, 90, 95, 630, 470);
  await waitFor('snip review', async () => evaluate(mainConnection, `document.body.classList.contains('mode-snip') && document.getElementById('snip-path').textContent.endsWith('.png')`), 10000, 250);
  await delay(600);
  await capture(mainConnection, '06-snip-review.png');

  await evaluate(mainConnection, `document.getElementById('annotate-snip').click(); true`);
  const editorTarget = await waitFor('editor target', async () => (await listPageTargets()).find((target) => target.url.includes('/renderer/editor/index.html')) || null, 8000, 150);
  const editorConnection = await connectTarget(editorTarget);
  await waitFor('editor ready', async () => evaluate(editorConnection, `document.readyState === 'complete' && !!document.querySelector('canvas')`), 8000, 150);
  await delay(700);
  await capture(editorConnection, '07-annotation-editor.png');

  closeAllConnections();
}

main().catch((error) => {
  console.error(error.stack || error.message || error);
  process.exitCode = 1;
  closeAllConnections();
});
