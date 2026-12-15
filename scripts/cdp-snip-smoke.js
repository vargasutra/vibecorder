'use strict';

// End-to-end CDP harness for manually launched Vibecorder instances.
// Usage: launch the app with --remote-debugging-port=9222, then run:
//   node scripts/cdp-snip-smoke.js

const fs = require('fs');
const path = require('path');
const {
  WebSocketConnection,
  closeAllConnections,
  delay,
  evaluate,
  foregroundDebuggeeWindow,
  listPageTargets,
  pngDimensions,
  runPowerShell,
  waitFor,
} = require('./cdp-test-utils');

async function main() {
  const initialTargets = await listPageTargets();
  const mainTarget = initialTargets.find((target) => target.url.includes('/renderer/main/index.html'));
  if (!mainTarget) throw new Error('Could not find the Vibecorder main window target.');

  const mainConnection = new WebSocketConnection(mainTarget.webSocketDebuggerUrl);
  await mainConnection.connect();

  try {
    await mainConnection.send('Page.enable').catch(() => {});
    await mainConnection.send('Page.bringToFront').catch(() => {});
    await evaluate(mainConnection, `window.localStorage.removeItem('vibecorder.settingsOpen'); window.localStorage.removeItem('vibecorder.snipMode'); window.localStorage.removeItem('vibecorder.snipDelayMs'); window.localStorage.removeItem('vibecorder.handoffMode'); true`);
    await mainConnection.send('Page.reload', { ignoreCache: true }).catch(() => {});
    await waitFor('main window readiness', async () => evaluate(
      mainConnection,
      `document.readyState === 'complete' && !!document.getElementById('new-snip')`,
    ));

    foregroundDebuggeeWindow();
    await waitFor('main window OS visibility', async () => {
      foregroundDebuggeeWindow();
      return (await evaluate(mainConnection, `document.visibilityState`)) === 'visible' ? true : null;
    }, 8000, 400);

    const initialWindowState = await waitFor('compact setup window size', async () => {
      const state = await evaluate(mainConnection, `({ width: window.innerWidth, height: window.innerHeight, mode: document.body.className })`);
      return state.width === 380 && state.height === 240 && state.mode.includes('mode-setup') ? state : null;
    }, 5000, 100);

    await evaluate(mainConnection, `document.getElementById('toggle-capture-settings').click(); true`);
    const expandedWindowState = await waitFor('expanded settings window size', async () => {
      const state = await evaluate(mainConnection, `({ width: window.innerWidth, height: window.innerHeight, expanded: document.body.classList.contains('settings-open') })`);
      return state.width === 380 && state.height === 554 && state.expanded ? state : null;
    }, 5000, 100);
    await evaluate(mainConnection, `document.getElementById('toggle-capture-settings').click(); true`);
    await waitFor('compact settings collapse', async () => (
      await evaluate(mainConnection, `window.innerHeight === 240 && !document.body.classList.contains('settings-open')`)
    ), 5000, 100);

    const beforePath = await evaluate(mainConnection, `document.getElementById('snip-path').textContent`);
    await evaluate(mainConnection, `document.getElementById('instructions').value='stale instructions from a previous capture'; true`);
    await evaluate(mainConnection, `document.getElementById('new-snip').click(); true`);

    const overlayChoice = await waitFor('selection overlay windows', async () => {
      const targets = await listPageTargets();
      const overlayTargets = targets.filter((target) => target.url.includes('/renderer/overlay/index.html'));
      if (!overlayTargets.length) return null;
      const choices = [];
      for (const target of overlayTargets) {
        const connection = new WebSocketConnection(target.webSocketDebuggerUrl);
        try {
          await connection.connect();
          const config = await evaluate(connection, 'window.vibecorderSelection && window.vibecorderSelection.getConfig()', 3000);
          if (config) choices.push({ target, connection, config });
          else connection.close();
        } catch (_error) {
          connection.close();
        }
      }
      if (!choices.length) return null;
      const preference = String(process.env.VIBECORDER_SNIP_DISPLAY || 'primary').toLowerCase();
      if (preference === 'negative') {
        return choices.find((choice) => choice.config.display && choice.config.display.bounds.x < 0) || choices[0];
      }
      if (preference === 'nonprimary') {
        return choices.find((choice) => choice.config.display && !choice.config.display.primary) || choices[0];
      }
      return choices.find((choice) => choice.config.display && choice.config.display.primary) || choices[0];
    }, 8000, 150);

    if (overlayChoice.config.mode !== 'snip') {
      overlayChoice.connection.close();
      throw new Error(`Selection overlay used mode ${overlayChoice.config.mode || '(missing)'} instead of snip mode.`);
    }
    const selectionHint = await waitFor('snip selection hint', async () => {
      const text = await evaluate(overlayChoice.connection, `document.getElementById('hint').textContent`);
      return text.includes('snip') ? text : null;
    }, 3000, 100);

    const width = Math.min(240, Math.max(40, overlayChoice.config.display.bounds.width - 160));
    const height = Math.min(140, Math.max(40, overlayChoice.config.display.bounds.height - 160));
    const startX = 80;
    const startY = 80;
    const endX = startX + width;
    const endY = startY + height;

    await overlayChoice.connection.send('Page.enable').catch(() => {});
    await overlayChoice.connection.send('Page.bringToFront').catch(() => {});
    await delay(150);
    await overlayChoice.connection.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved', x: startX, y: startY, button: 'none', buttons: 0, clickCount: 0,
    });
    await overlayChoice.connection.send('Input.dispatchMouseEvent', {
      type: 'mousePressed', x: startX, y: startY, button: 'left', buttons: 1, clickCount: 1,
    });
    await delay(80);
    await overlayChoice.connection.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved', x: endX, y: endY, button: 'left', buttons: 1, clickCount: 0,
    });
    await delay(80);
    await overlayChoice.connection.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased', x: endX, y: endY, button: 'left', buttons: 0, clickCount: 1,
    });

    const domState = await waitFor('snip review UI', async () => {
      const state = await evaluate(mainConnection, `({
        status: document.getElementById('status').textContent,
        hidden: document.getElementById('snip-card').classList.contains('hidden'),
        path: document.getElementById('snip-path').textContent,
        src: document.getElementById('snip-preview').src,
        naturalWidth: document.getElementById('snip-preview').naturalWidth,
        naturalHeight: document.getElementById('snip-preview').naturalHeight,
        complete: document.getElementById('snip-preview').complete,
        copyDisabled: document.getElementById('copy-image').disabled,
        saveDisabled: document.getElementById('save-snip-as').disabled,
        copyPromptDisabled: document.getElementById('copy-prompt').disabled,
        prompt: document.getElementById('prompt-preview').value,
        instructions: document.getElementById('instructions').value,
        warnings: document.getElementById('snip-warnings').textContent,
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        modeSnip: document.body.classList.contains('mode-snip'),
      })`);
      return !state.hidden && state.modeSnip && state.path !== beforePath && state.path.endsWith('.png') && state.complete && state.naturalWidth > 0 ? state : null;
    }, 12000, 200);

    if (!fs.existsSync(domState.path)) throw new Error(`Snip file does not exist: ${domState.path}`);
    const png = pngDimensions(domState.path);
    if (png.width !== domState.naturalWidth || png.height !== domState.naturalHeight) {
      throw new Error(`PNG dimensions ${png.width}x${png.height} do not match preview ${domState.naturalWidth}x${domState.naturalHeight}`);
    }
    if (!domState.prompt.includes('Windows desktop screenshot') || !domState.prompt.includes(domState.path)) {
      throw new Error('The copied prompt text does not correctly reference the snip.');
    }
    if (domState.instructions !== '' || domState.prompt.includes('stale instructions from a previous capture')) {
      throw new Error(`Instructions were not reset for the new snip: ${JSON.stringify({ instructions: domState.instructions })}`);
    }
    if (domState.copyDisabled || domState.saveDisabled || domState.copyPromptDisabled) {
      throw new Error('One or more snip actions remained disabled.');
    }
    if (domState.innerWidth !== 380 || domState.innerHeight !== 560) {
      throw new Error(`Snip review window size was ${domState.innerWidth}x${domState.innerHeight}, expected 380x560.`);
    }
    if (domState.warnings.trim()) throw new Error(`Unexpected snip warning: ${domState.warnings}`);

    const clipboardScript = 'Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Clipboard]::ContainsImage()';
    const automaticClipboardImage = runPowerShell(clipboardScript);
    if (automaticClipboardImage !== 'True') throw new Error('Automatic snip capture did not place an image on the Windows clipboard.');

    runPowerShell('Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Clipboard]::SetText(\'cdp validation text\')');
    await evaluate(mainConnection, `document.getElementById('copy-image').click(); true`);
    await waitFor('manual Copy image button', () => (
      runPowerShell(clipboardScript) === 'True'
    ), 5000, 150);

    const handoffButtons = await evaluate(mainConnection, `({
      dictationEnabled: !document.getElementById('copy-dictation').disabled,
      promptEnabled: !document.getElementById('copy-prompt').disabled,
    })`);
    if (!handoffButtons.dictationEnabled || !handoffButtons.promptEnabled) {
      throw new Error(`Snip handoff buttons are wrong: ${JSON.stringify(handoffButtons)}`);
    }

    await evaluate(mainConnection, `document.getElementById('copy-prompt').click(); true`);
    await waitFor('Copy prompt button', () => {
      const text = runPowerShell('Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Clipboard]::GetText()');
      return text.includes('Windows desktop screenshot') && text.includes(domState.path);
    }, 5000, 150);
    const promptOnlyClipboardImage = runPowerShell('Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Clipboard]::ContainsImage()');
    if (promptOnlyClipboardImage === 'True') {
      throw new Error('Copy Agent Prompt should copy text only; the image must not ride along.');
    }

    await evaluate(mainConnection, `(()=>{const box=document.getElementById('instructions');box.value='raw dictated words only';box.dispatchEvent(new Event('input'));return true})()`);
    await evaluate(mainConnection, `document.getElementById('copy-dictation').click(); true`);
    await waitFor('Copy dictation button', () => (
      runPowerShell('Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Clipboard]::GetText()') === 'raw dictated words only'
    ), 5000, 150);

    await evaluate(mainConnection, `document.getElementById('handoff-cloud').click(); true`);
    await evaluate(mainConnection, `document.getElementById('copy-prompt').click(); true`);
    const snipZipPath = await waitFor('cloud copy-prompt zip clipboard copy', () => {
      const text = runPowerShell('Add-Type -AssemblyName System.Windows.Forms; $files = [System.Windows.Forms.Clipboard]::GetFileDropList(); if ($files -and $files.Count -gt 0) { $files[0] } else { \"\" }');
      return text.toLowerCase().endsWith('.zip') && fs.existsSync(text.trim()) ? text.trim() : null;
    }, 20000, 300);
    const snipBundlePrompt = fs.readFileSync(path.join(snipZipPath.replace(/\.zip$/, ''), 'prompt.md'), 'utf8');
    if (!snipBundlePrompt.includes('included in this bundle as screenshot.png')) {
      throw new Error(`Snip bundle prompt.md is not bundle-aware: ${snipBundlePrompt.slice(0, 120)}`);
    }
    if (!snipBundlePrompt.includes('raw dictated words only')) {
      throw new Error('Snip bundle prompt.md does not include the dictated instructions.');
    }
    try { fs.unlinkSync(snipZipPath); } catch (_error) {}
    try { fs.rmSync(snipZipPath.replace(/\.zip$/, ''), { recursive: true, force: true }); } catch (_error) {}

    await evaluate(mainConnection, `(()=>{const box=document.getElementById('instructions');box.value='';box.dispatchEvent(new Event('input'));return true})()`);
    runPowerShell('Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Clipboard]::SetText(\'clipboard reset\')');
    await evaluate(mainConnection, `document.getElementById('copy-prompt').click(); true`);
    await waitFor('cloud copy-prompt without instructions falls back to image copy', () => (
      runPowerShell(clipboardScript) === 'True'
    ), 5000, 150);
    const fallbackStatus = await evaluate(mainConnection, `document.getElementById('status').textContent`);
    if (!fallbackStatus.includes('no zip needed')) {
      throw new Error(`Snip zip fallback status missing: ${fallbackStatus}`);
    }
    await evaluate(mainConnection, `document.getElementById('handoff-local').click(); true`);

    await evaluate(mainConnection, `document.getElementById('copy-image').click(); true`);
    await waitFor('clipboard image restoration', () => (
      runPowerShell(clipboardScript) === 'True'
    ), 5000, 150);

    overlayChoice.connection.close();
    console.log(JSON.stringify({
      ok: true,
      path: domState.path,
      png,
      preview: { width: domState.naturalWidth, height: domState.naturalHeight },
      automaticClipboardImage: true,
      manualCopyImage: true,
      copyPrompt: true,
      windowSize: { width: domState.innerWidth, height: domState.innerHeight },
      setupWindowSize: initialWindowState,
      expandedWindowSize: expandedWindowState,
      selectionMode: overlayChoice.config.mode,
      selectionHint,
      display: {
        id: overlayChoice.config.display.id,
        bounds: overlayChoice.config.display.bounds,
        primary: Boolean(overlayChoice.config.display.primary),
      },
      status: domState.status,
      promptStartsWith: domState.prompt.split('\n')[0],
    }, null, 2));
  } finally {
    closeAllConnections();
  }
}

main().catch((error) => {
  console.error(error.stack || error.message || error);
  process.exitCode = 1;
});
