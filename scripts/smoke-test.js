'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { BUNDLED_WHISPER_FILES, decodeWavToMono16k, seedBundledWhisperModel, TARGET_SAMPLE_RATE } = require('../src/main/transcription');
const { intersectRect, displaysForRegion, virtualBounds, cropRectForRegion, regionEqualsIntersection } = require('../src/main/geometry');
const { normalizeImportantMomentsMs, removeRecoveryMetadata, scanRecoverySessions, writeRecoveryMetadata } = require('../src/main/recovery');
const { defaultHotkeyAssignments, findHotkeyConflict, mergeHotkeyAssignments, normalizeAccelerator } = require('../src/main/hotkeys');

const root = path.join(__dirname, '..');

function checkSyntax(relativePath) {
  const result = spawnSync(process.execPath, ['--check', path.join(root, relativePath)], { encoding: 'utf8' });
  assert.strictEqual(result.status, 0, `${relativePath} failed syntax check:\n${result.stderr}`);
}

[
  'src/main/main.js',
  'src/main/transcription.js',
  'src/main/geometry.js',
  'src/main/recovery.js',
  'src/main/preload-main.js',
  'src/main/preload-control.js',
  'src/main/preload-overlay.js',
  'src/main/preload-recorder.js',
  'src/renderer/main/main.js',
  'src/renderer/control/control.js',
  'src/renderer/overlay/overlay.js',
  'src/renderer/editor/editor.js',
  'src/renderer/recorder/recorder.js',
  'scripts/cdp-test-utils.js',
  'scripts/cdp-recovery-smoke.js',
  'scripts/cdp-hotkey-repeat-smoke.js',
  'scripts/cdp-snip-smoke.js',
  'scripts/cdp-video-smoke.js',
  'scripts/cdp-dictation-smoke.js',
  'scripts/download-whisper-model.js',
  'scripts/start-electron.js',
].forEach(checkSyntax);

for (const file of [
  'src/renderer/main/index.html',
  'src/renderer/control/index.html',
  'src/renderer/overlay/index.html',
  'src/renderer/editor/index.html',
  'src/renderer/recorder/index.html',
]) {
  assert.ok(fs.existsSync(path.join(root, file)), `${file} is missing`);
}

assert.deepStrictEqual(
  intersectRect({ x: 0, y: 0, width: 100, height: 100 }, { x: 50, y: 50, width: 100, height: 100 }),
  { x: 50, y: 50, width: 50, height: 50 },
);
assert.strictEqual(intersectRect({ x: 0, y: 0, width: 10, height: 10 }, { x: 20, y: 20, width: 5, height: 5 }), null);

const displays = [
  { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 } },
  { id: 2, bounds: { x: 1920, y: 0, width: 1920, height: 1080 } },
];
assert.deepStrictEqual(virtualBounds(displays), { x: 0, y: 0, width: 3840, height: 1080 });
assert.strictEqual(displaysForRegion({ x: 1800, y: 100, width: 300, height: 200 }, displays).length, 2, 'cross-monitor regions must be detected');

const containedRegion = { x: 100, y: 120, width: 250, height: 140 };
const containedDisplay = {
  bounds: { x: 0, y: 0, width: 1000, height: 800 },
};
assert.strictEqual(
  regionEqualsIntersection(containedRegion, intersectRect(containedRegion, containedDisplay.bounds)),
  true,
  'single-display snip containment detection failed',
);
assert.deepStrictEqual(
  cropRectForRegion(containedRegion, containedDisplay, { width: 2000, height: 1600 }),
  { x: 200, y: 240, width: 500, height: 280 },
  'snip crop mapping must scale logical screen coordinates into capture pixels',
);
assert.deepStrictEqual(
  cropRectForRegion({ x: -900, y: 100, width: 400, height: 200 }, { bounds: { x: -1920, y: 0, width: 1920, height: 1080 } }, { width: 1920, height: 1080 }),
  { x: 1020, y: 100, width: 400, height: 200 },
  'snip crop mapping must handle negative multi-monitor coordinates',
);

assert.strictEqual(normalizeAccelerator('ctrl+shift+k'), 'CommandOrControl+Shift+K');
assert.strictEqual(normalizeAccelerator(' CommandOrControl + Alt + F9 '), 'CommandOrControl+Alt+F9');
assert.strictEqual(normalizeAccelerator('shift+control+down'), 'CommandOrControl+Shift+Down');
assert.strictEqual(normalizeAccelerator('shift+K'), null, 'Shift alone must not be accepted as the only effective hotkey modifier');
assert.strictEqual(normalizeAccelerator('K'), null, 'hotkeys must require a global modifier');
assert.strictEqual(normalizeAccelerator('Ctrl+Shift+NotAKey'), null, 'unknown hotkey keys must be rejected');
assert.strictEqual(normalizeAccelerator(''), '', 'empty hotkeys represent an intentionally removed assignment');
assert.strictEqual(normalizeAccelerator(null), '', 'null hotkeys normalize to an empty assignment');
const hotkeyDefaults = defaultHotkeyAssignments();
assert.strictEqual(hotkeyDefaults.newRecording, 'CommandOrControl+Shift+R');
assert.strictEqual(hotkeyDefaults.newSnip, 'CommandOrControl+Shift+S');
assert.strictEqual(hotkeyDefaults.repeatLastCapture, 'CommandOrControl+Shift+X');
assert.strictEqual(hotkeyDefaults.markImportantMoment, 'CommandOrControl+Shift+M');
assert.strictEqual(hotkeyDefaults.cancelSelection, '', 'cancel selection should be available but unassigned by default because overlays already support Esc');
assert.deepStrictEqual(normalizeImportantMomentsMs([4200, -1, 1200.4, 1200, Number.NaN, 3800]), [1200, 3800, 4200], 'important-moment timestamps must be normalized and sorted');
const mergedHotkeys = mergeHotkeyAssignments({ newSnip: 'ctrl+alt+j', repeatLastCapture: 'not valid' });
assert.strictEqual(mergedHotkeys.newSnip, 'CommandOrControl+Alt+J');
assert.strictEqual(mergedHotkeys.repeatLastCapture, hotkeyDefaults.repeatLastCapture, 'invalid persisted assignments must fall back to defaults');
assert.strictEqual(findHotkeyConflict(mergedHotkeys, 'newRecording', 'ctrl+alt+j'), 'newSnip');
assert.strictEqual(findHotkeyConflict(mergedHotkeys, 'newSnip', 'ctrl+alt+j'), null, 'an action must not conflict with itself');

function makeWavPcm16(samples, sampleRate) {
  const buffer = Buffer.alloc(44 + samples.length * 2);
  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(36 + samples.length * 2, 4);
  buffer.write('WAVE', 8, 'ascii');
  buffer.write('fmt ', 12, 'ascii');
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36, 'ascii');
  buffer.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((sample, index) => buffer.writeInt16LE(sample, 44 + index * 2));
  return buffer;
}

const sourceRate = 8000;
const sourceSamples = Array.from({ length: sourceRate }, (_, index) => Math.round(Math.sin(index / 10) * 10000));
const decoded = decodeWavToMono16k(makeWavPcm16(sourceSamples, sourceRate));
assert.ok(decoded instanceof Float32Array);
assert.strictEqual(decoded.length, TARGET_SAMPLE_RATE, '8 kHz one-second audio should resample to 16 kHz');

const ffmpegPath = require('ffmpeg-static');
assert.ok(ffmpegPath && fs.existsSync(ffmpegPath), `ffmpeg binary missing at ${ffmpegPath}`);
assert.ok(fs.existsSync(path.join(root, 'node_modules/onnxruntime-node')), 'onnxruntime-node dependency is missing');

const transcriptionSource = fs.readFileSync(path.join(root, 'src/main/transcription.js'), 'utf8');
assert.ok(transcriptionSource.includes("dtype = 'q8'"), 'Whisper transcription must use the smaller quantized model by default');
assert.ok(!transcriptionSource.includes("task: 'transcribe'"), 'English-only Whisper models reject an explicit transcribe task in current Transformers.js');
assert.ok(transcriptionSource.includes('seedBundledWhisperModel') && transcriptionSource.includes('decoder_model_merged_quantized.onnx'), 'bundled Whisper model seeding is missing');
assert.ok(transcriptionSource.includes('progress_callback'), 'Whisper model download/load progress reporting is missing');

const mainRenderer = fs.readFileSync(path.join(root, 'src/renderer/main/main.js'), 'utf8');
assert.ok(mainRenderer.includes('does not upload, transfer, or attach the video by itself'), 'copy-prompt disclaimer is missing');
assert.ok(mainRenderer.includes('does not upload, transfer, or attach the screenshot by itself'), 'screenshot copy-prompt disclaimer is missing');
assert.ok(mainRenderer.includes('startNewSnip'), 'renderer snip startup flow is missing');
assert.ok(mainRenderer.includes('copySnipImage'), 'renderer snip clipboard flow is missing');
assert.ok(mainRenderer.includes('setHudState'), 'renderer does not synchronize adaptive HUD sizing with the main process');
assert.ok(mainRenderer.includes('recoveryVisible'), 'renderer does not include recovery visibility in adaptive HUD sizing');
assert.ok(mainRenderer.includes('getRecoveryState'), 'renderer does not load interrupted-recording state');
assert.ok(mainRenderer.includes('vibecorder.settingsOpen'), 'capture settings expansion preference is missing');
assert.ok(mainRenderer.includes('repeatLastCapture'), 'renderer repeat-last-capture flow is missing');
assert.ok(mainRenderer.includes('hotkeyCaptureAction'), 'renderer hotkey capture editing flow is missing');
assert.ok(mainRenderer.includes('setHotkeysSuspended'), 'renderer must suspend global hotkeys while editing shortcuts');
assert.ok(mainRenderer.includes('snipCaptureOptions') && mainRenderer.includes('vibecorder.snipMode'), 'renderer snip mode/delay persistence is missing');
assert.ok(mainRenderer.includes('outputFormat') && mainRenderer.includes('vibecorder.outputFormat'), 'renderer output format persistence is missing');
assert.ok(mainRenderer.includes('dictation-progress') && mainRenderer.includes('transcriptionInProgress'), 'renderer dictation progress state handling is missing');
assert.ok(mainRenderer.includes('Important moments:') && mainRenderer.includes('importantMomentsMs'), 'renderer important-moment prompt generation is missing');
assert.ok(mainRenderer.includes('helpPopoverOpen') && mainRenderer.includes('renderHelpShortcutSummary'), 'renderer quick-help state and shortcut summary are missing');
assert.ok(mainRenderer.includes('helpCustomizeShortcuts') && mainRenderer.includes('closeCapturePopovers'), 'renderer quick-help/hotkey popover coordination is missing');
assert.ok(mainRenderer.includes('syncMicMonitor') && mainRenderer.includes('micMonitorWanted'), 'renderer microphone level-monitor lifecycle is missing');
assert.ok(mainRenderer.includes('getFloatTimeDomainData') && mainRenderer.includes('createAnalyser'), 'renderer microphone level metering is missing');
assert.ok(mainRenderer.includes('dictationMeterFill') && mainRenderer.includes('smoothedLevel'), 'renderer dictation level metering is missing');
assert.ok(mainRenderer.includes('handoffMode') && mainRenderer.includes('vibecorder.handoffMode'), 'renderer handoff mode persistence is missing');
assert.ok(mainRenderer.includes('separate attachment in this chat'), 'cloud handoff prompt wording is missing');
assert.ok(mainRenderer.includes('resetInstructionsForNewCapture') && mainRenderer.includes('evidenceGeneration'), 'renderer must reset instructions when a new capture arrives');
assert.ok(mainRenderer.includes('abortDictationCapture'), 'renderer must abort in-progress dictation when a new capture arrives');
assert.ok(mainRenderer.includes('copyDictationText') && mainRenderer.includes('copy-dictation'), 'snip copy-dictation handoff button wiring is missing');
assert.ok(mainRenderer.includes('copyFilePath') && mainRenderer.includes('copied to the clipboard. Paste it into your chat'), 'zip bundle must be copied to the clipboard after creation');
assert.ok(mainRenderer.includes('webmPath || primaryPath'), 'video prompts must prefer the WebM path when one exists');

const mainHtml = fs.readFileSync(path.join(root, 'src/renderer/main/index.html'), 'utf8');
assert.ok(mainHtml.includes('id="new-snip"'), 'main UI is missing the New snip button');
assert.ok(mainHtml.includes('id="snip-preview"'), 'main UI is missing the snip preview');
assert.ok(mainHtml.includes('value="webm" selected'), 'WebM must be the default video format in capture settings');
assert.ok(mainHtml.includes('Copy dictation') && mainHtml.includes('Copy Agent Prompt'), 'handoff buttons are missing from the review UI');
assert.ok(mainHtml.includes('id="toggle-capture-settings"'), 'main UI is missing expandable capture settings');
assert.ok(mainHtml.includes('id="review-new-video"') && mainHtml.includes('id="review-new-snip"'), 'review mode must keep video and snip capture actions available');
assert.ok(mainHtml.includes('id="window-minimize"') && mainHtml.includes('id="window-close"'), 'frameless HUD window controls are missing');
assert.ok(mainHtml.includes('id="recovery-banner"'), 'main UI is missing the crash recovery banner');
assert.ok(mainHtml.includes('id="recover-recording"') && mainHtml.includes('id="discard-recovery"'), 'main UI is missing recovery actions');
assert.ok(mainHtml.includes("img-src 'self' file: blob: data:"), 'main UI CSP must allow local snip image previews');
assert.ok(mainHtml.includes('id="repeat-last"'), 'main UI is missing repeat-last-capture');
assert.ok(mainHtml.includes('id="hotkey-popover"'), 'main UI is missing the hotkey configuration popover');
assert.ok(mainHtml.includes('id="reset-hotkeys"'), 'main UI is missing hotkey reset controls');
assert.ok(mainHtml.includes('id="annotate-snip"'), 'main UI is missing the snip annotation editor button');
assert.ok(mainHtml.includes('id="copy-video-file"'), 'main UI is missing the copy-video-file action');
assert.ok(mainHtml.includes('id="snip-mode-select"') && mainHtml.includes('id="snip-delay-select"'), 'main UI is missing snip mode and delay controls');
assert.ok(mainHtml.includes('id="output-format-select"') && mainHtml.includes('value="both"'), 'main UI is missing video output format controls');
assert.ok(mainHtml.includes('id="help-button"') && mainHtml.includes('id="help-popover"'), 'main UI is missing the quick-help affordance');
assert.ok(mainHtml.includes('id="help-customize-shortcuts"') && mainHtml.includes('id="help-shortcut-summary"'), 'quick help does not expose shortcut discovery/customization');
assert.ok(mainHtml.includes('WebM is the default video format'), 'quick help does not explain the WebM default video format');
assert.ok(mainHtml.includes('one-step handoff'), 'quick help does not explain the zip handoff workflow');
assert.ok((mainHtml.match(/class="persisted-chip"/g) || []).length === 4, 'persisted capture defaults are not clearly labeled');
assert.ok(mainHtml.includes('id="handoff-local"') && mainHtml.includes('id="handoff-cloud"'), 'main UI is missing the local/cloud handoff mode selector');
assert.ok(mainHtml.includes('id="mic-meter-row"') && mainHtml.includes('id="mic-meter-fill"') && mainHtml.includes('id="mic-meter-status"'), 'main UI is missing the microphone level meter');
assert.ok(mainHtml.includes('id="dictation-meter"') && mainHtml.includes('id="dictation-meter-fill"'), 'main UI is missing the live dictation level meter');
const mainIds = [...mainHtml.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]);
assert.strictEqual(new Set(mainIds).size, mainIds.length, 'main UI contains duplicate element IDs');

const mainCss = fs.readFileSync(path.join(root, 'src/renderer/main/style.css'), 'utf8');
assert.ok(mainCss.includes('.help-popover') && mainCss.includes('.help-content'), 'quick-help popover styling is missing');
assert.ok(mainCss.includes('.persisted-chip') && mainCss.includes('.option-label-row'), 'auto-saved settings label styling is missing');
assert.ok(mainCss.includes('.compact-select { flex: 0 0 auto; width: 112px; height: 30px;'), 'compact capture selects must not use their width as vertical flex-basis in stacked settings');

const controlHtml = fs.readFileSync(path.join(root, 'src/renderer/control/index.html'), 'utf8');
assert.ok(controlHtml.includes('id="mark"'), 'recording controls are missing the important-moment mark button');
assert.ok(controlHtml.includes('id="mic-meter"') && controlHtml.includes('id="mic-meter-fill"'), 'recording controls are missing the live microphone level meter');
const controlRenderer = fs.readFileSync(path.join(root, 'src/renderer/control/control.js'), 'utf8');
assert.ok(controlRenderer.includes("action('mark')") && controlRenderer.includes('recording-marked'), 'recording controls do not handle important-moment marking');
assert.ok(controlRenderer.includes('updateMicMeter') && controlRenderer.includes('data.micLevel'), 'recording controls do not render microphone levels');

const mainProcess = fs.readFileSync(path.join(root, 'src/main/main.js'), 'utf8');
assert.ok(mainRenderer.includes('buildBundlePromptText') && mainRenderer.includes('included in this bundle as'), 'bundle prompt.md must reference the bundled files rather than local paths');
assert.ok(mainRenderer.includes('no zip needed'), 'snip zip bundle must fall back to image copy when there are no instructions');
assert.ok(mainRenderer.includes('copyCloudHandoff') && mainRenderer.includes('createAndCopyZipBundle'), 'cloud-mode Copy Agent Prompt must perform the zip/image handoff directly');
assert.ok(mainRenderer.includes('flashButtonCopied'), 'copy buttons must flash Copied feedback');
assert.ok(mainProcess.includes("ipcMain.handle('file:copy-path'"), 'main process file-copy IPC for zip clipboard handoff is missing');
assert.ok(mainProcess.includes("? value : 'webm'"), 'main process capture default must fall back to WebM output');
assert.ok(mainProcess.includes("ipcMain.handle('ui:new-snip'"), 'main process snip capture IPC is missing');
assert.ok(mainProcess.includes("ipcMain.handle('snip:copy-image'"), 'main process snip clipboard IPC is missing');
assert.ok(mainProcess.includes('Snips that span multiple displays are not supported yet'), 'multi-display snip boundary must be explicit');
assert.ok(mainProcess.includes('writeImageToClipboard'), 'main process image clipboard compatibility helper is missing');
assert.ok(mainProcess.includes('ClipboardItem'), 'main process must support the Electron 45 ClipboardItem image API');
assert.ok(mainProcess.includes("selectRegionOnScreen(options.mode === 'window' ? 'window-snip' : 'snip')"), 'snip capture must use snip-specific selection modes');
assert.ok(mainProcess.includes('normalizeSnipCaptureOptions') && mainProcess.includes('fullscreenRegionAtCursor'), 'main process fullscreen/delayed snip support is missing');
assert.ok(mainProcess.includes('findWindowRegionAtPoint') && mainProcess.includes('VibecorderWindowLookup'), 'main process window snip support is missing');
assert.ok(mainProcess.includes('HUD_SIZES'), 'main process is missing adaptive HUD size definitions');
assert.ok(mainProcess.includes('setupExpanded: { width: HUD_WIDTH, height: 554 }') && mainProcess.includes('setupRecoveryExpanded: { width: HUD_WIDTH, height: 618 }'), 'expanded HUD sizes must fit the full capture-settings form');
assert.ok(mainProcess.includes("ipcMain.handle('ui:set-hud-state'"), 'main process adaptive HUD resize IPC is missing');
assert.ok(mainProcess.includes('helpOpen'), 'main process does not expand the HUD for quick help');
assert.ok(mainProcess.includes('frame: false'), 'compact HUD must use the custom frameless window shell');
assert.ok(mainProcess.includes('resizable: false'), 'compact HUD must remain fixed-width instead of inheriting the old large resizable window');
assert.ok(mainProcess.includes('thickFrame: false'), 'compact HUD must avoid invisible Windows sizing borders that enlarge its real screen footprint');
assert.ok(mainProcess.includes('transparent: true') && mainProcess.includes("backgroundColor: '#00000000'"), 'compact HUD must use real window transparency for rounded corners');
assert.ok(mainProcess.includes('defaultCopyPath') && mainProcess.includes('Save a copy of the recording as'), 'save-as must default to a copy instead of overwriting the automatic backup');
assert.ok(mainProcess.includes('normalizeOutputFormat') && mainProcess.includes('convertCaptureToWebm') && mainProcess.includes('promoteVideoOutputs'), 'main process optional WebM export is missing');
assert.ok(mainProcess.includes('setMenu(null)'), 'compact HUD must remove the default application menu');
assert.ok(mainProcess.includes('keepMainWindowWithinWorkArea'), 'adaptive resizing must keep the HUD inside the visible work area');
assert.ok(mainProcess.includes('closeOverlayWindow();') && mainProcess.includes('recorderWindow.close()'), 'closing the HUD must also close hidden recorder/overlay windows so the app can exit');
assert.ok(mainProcess.includes('writeRecoveryMetadata'), 'main process must persist recording recovery metadata');
assert.ok(mainProcess.includes('fsyncSync'), 'recording chunks must be flushed to disk so process/system crashes do not lose buffered data');
assert.ok(mainProcess.includes('scanRecoverySessions'), 'main process must scan for interrupted recordings at startup');
assert.ok(mainProcess.includes("ipcMain.handle('recovery:recover'"), 'main process recovery IPC is missing');
assert.ok(mainProcess.includes("ipcMain.handle('recovery:discard'"), 'main process recovery discard IPC is missing');
assert.ok(mainProcess.includes('Recovered-Vibecorder'), 'recovered videos must use a distinct output filename');
assert.ok(mainProcess.includes('setupRecovery'), 'adaptive HUD must reserve space for the recovery banner');
assert.ok(mainProcess.includes('last-capture.json'), 'main process must persist the last capture region');
assert.ok(mainProcess.includes('hotkeys.json'), 'main process must persist configurable hotkeys');
assert.ok(mainProcess.includes('globalShortcut.register'), 'main process must register configurable global hotkeys');
assert.ok(mainProcess.includes("ipcMain.handle('ui:repeat-last-capture'"), 'main process repeat capture IPC is missing');
assert.ok(mainProcess.includes("ipcMain.handle('hotkeys:set'"), 'main process hotkey configuration IPC is missing');
assert.ok(mainProcess.includes('performGlobalControlHotkey'), 'main process recording-control hotkey actions are missing');
assert.ok(mainProcess.includes("performControlAction('mark')") && mainProcess.includes('importantMomentsMs') && mainProcess.includes("broadcastEvent('recording-marked'"), 'main process important-moment recording flow is missing');
assert.ok(mainProcess.includes("ipcMain.handle('editor:open'") && mainProcess.includes('finishAnnotatedSnip'), 'main process snip annotation editor IPC is missing');
assert.ok(mainProcess.includes("ipcMain.handle('video:copy-file'") && mainProcess.includes('copyFilePathsToClipboard'), 'main process video file clipboard IPC is missing');
assert.ok(mainProcess.includes('createAgentBundle') && mainProcess.includes('extractVideoFramesForBundle') && mainProcess.includes('Compress-Archive'), 'main process agent-ready bundle export is missing');
assert.ok(!mainProcess.includes('shell.showItemInFolder(zipPath || bundlePath)'), 'agent bundle export must not open an Explorer window');
assert.ok(mainProcess.includes('findBundledWhisperModelDir') && mainProcess.includes('seedBundledWhisperModel'), 'main process bundled Whisper seeding is missing');
assert.ok(mainProcess.includes("broadcastEvent('dictation-progress'"), 'main process dictation progress events are missing');

const overlayRenderer = fs.readFileSync(path.join(root, 'src/renderer/overlay/overlay.js'), 'utf8');
assert.ok(overlayRenderer.includes("config.mode === 'snip'"), 'selection overlay must distinguish snip and recording instructions');

const recorderRenderer = fs.readFileSync(path.join(root, 'src/renderer/recorder/recorder.js'), 'utf8');
assert.ok(
  recorderRenderer.indexOf('video/webm;codecs=vp9,opus') !== -1
    && recorderRenderer.indexOf('video/webm;codecs=vp9,opus') < recorderRenderer.indexOf('video/mp4'),
  'capture must prefer streamable WebM so interrupted recordings can be recovered before final MP4 conversion',
);
assert.ok(recorderRenderer.includes('markRecording') && recorderRenderer.includes("message.command === 'mark'"), 'recorder pause-aware important-moment command is missing');
assert.ok(recorderRenderer.includes('micAnalyser') && recorderRenderer.includes('micLevel'), 'recorder microphone level reporting is missing');
assert.ok(recorderRenderer.includes('readMicLevel'), 'recorder microphone level sampling is missing');

const preloadMain = fs.readFileSync(path.join(root, 'src/main/preload-main.js'), 'utf8');
assert.ok(preloadMain.includes('startNewSnip'), 'main preload does not expose snip capture');
assert.ok(preloadMain.includes('copySnipImage'), 'main preload does not expose snip image copying');
assert.ok(preloadMain.includes('setHudState'), 'main preload does not expose adaptive HUD sizing');
assert.ok(preloadMain.includes('minimizeWindow') && preloadMain.includes('closeWindow'), 'main preload does not expose frameless window controls');
assert.ok(preloadMain.includes('getRecoveryState') && preloadMain.includes('recoverRecording') && preloadMain.includes('discardRecovery'), 'main preload does not expose crash recovery controls');
assert.ok(preloadMain.includes('repeatLastCapture') && preloadMain.includes('getRepeatState'), 'main preload does not expose repeat-last-capture');
assert.ok(preloadMain.includes('getHotkeyState') && preloadMain.includes('setHotkey') && preloadMain.includes('resetHotkeys'), 'main preload does not expose configurable hotkeys');
assert.ok(preloadMain.includes('openSnipEditor'), 'main preload does not expose the snip annotation editor');
assert.ok(preloadMain.includes('copyVideoFile') && preloadMain.includes('createAgentBundle'), 'main preload does not expose capture handoff actions');
assert.ok(preloadMain.includes('copyFilePath'), 'main preload does not expose the file-copy bridge');
assert.ok(preloadMain.includes('startNewSnip: (options)'), 'main preload does not pass snip capture options');

assert.ok(fs.existsSync(path.join(root, 'build/icon.ico')) && fs.existsSync(path.join(root, 'build/icon.png')), 'generated application icon assets are missing');
assert.ok(fs.readFileSync(path.join(root, 'scripts/generate-icon.js'), 'utf8').includes('pngIconDirectoryEntry'), 'reproducible icon generation script is missing');

const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
assert.strictEqual(packageJson.build.win.icon, 'build/icon.ico', 'Windows packaging must use the Vibecorder icon');
assert.strictEqual(packageJson.build.nsis.installerIcon, 'build/icon.ico', 'NSIS installer must use the Vibecorder icon');
assert.strictEqual(packageJson.build.disableAsarIntegrity, true, 'Windows packaging must skip the ASAR integrity resource update that breaks the packaged renderer');
assert.notStrictEqual(packageJson.build.nsis.artifactName, packageJson.build.portable.artifactName, 'NSIS and portable artifacts must use distinct filenames');
assert.ok(packageJson.scripts.dist.includes('download-whisper-model.js') && packageJson.scripts.pack.includes('download-whisper-model.js'), 'packaging must prepare the bundled Whisper model');
assert.ok(packageJson.build.extraResources.some((resource) => resource.from === 'build/whisper-models' && resource.to === 'whisper-models'), 'packaging must include the quantized Whisper model as an extra resource');
assert.ok(packageJson.build.extraResources.some((resource) => resource.from === 'licenses' && resource.to === 'licenses'), 'packaging must include third-party Whisper license notices');
assert.ok(fs.existsSync(path.join(root, 'licenses/Apache-2.0.txt')) && fs.existsSync(path.join(root, 'licenses/whisper-model-notice.txt')), 'Whisper license notice files are missing');
assert.ok(fs.readFileSync(path.join(root, 'scripts/download-whisper-model.js'), 'utf8').includes('whisper-model-notice.txt'), 'Whisper packaging script must copy license notices beside the model');

async function verifyRecoveryMetadataLifecycle() {
  const recoveryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vibecorder-recovery-test-'));
  try {
    const directory = path.join(recoveryRoot, 'session-test');
    fs.mkdirSync(directory, { recursive: true });
    const partPath = path.join(directory, 'capture.part');
    fs.writeFileSync(partPath, Buffer.alloc(2048, 7));
    const sessionState = {
      id: 'test-session',
      directory,
      partPath,
      state: 'recording',
      createdAt: new Date('2026-01-02T03:04:05Z'),
      capturePath: null,
      mp4Path: path.join(directory, 'recording.mp4'),
      captureExtension: '.webm',
      mimeType: 'video/webm;codecs=vp9,opus',
      bytesWritten: 2048,
      importantMomentsMs: [5200, 1300, 5200],
      region: { x: 1, y: 2, width: 300, height: 200 },
      options: { microphone: false, systemAudio: false, micDeviceId: '', fps: 20 },
    };

    await writeRecoveryMetadata(sessionState);
    const candidates = await scanRecoverySessions(recoveryRoot);
    assert.strictEqual(candidates.length, 1, 'recovery scan should find a session with non-empty capture data');
    assert.strictEqual(candidates[0].sessionId, 'test-session');
    assert.strictEqual(candidates[0].partBytes, 2048);
    assert.strictEqual(candidates[0].captureExtension, '.webm');
    assert.deepStrictEqual(candidates[0].importantMomentsMs, [1300, 5200], 'recovery metadata must preserve normalized important-moment timestamps');
    assert.strictEqual(candidates[0].hasRecoverableData, true);

    await removeRecoveryMetadata(directory);
    assert.deepStrictEqual(await scanRecoverySessions(recoveryRoot), [], 'removing recovery metadata should clear the recovery prompt');
  } finally {
    fs.rmSync(recoveryRoot, { recursive: true, force: true });
  }
}

async function verifyWhisperBundleSeeding() {
  const testRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vibecorder-whisper-seed-test-'));
  try {
    const bundleDir = path.join(testRoot, 'bundle');
    const cacheDir = path.join(testRoot, 'cache');
    const sourceRoot = path.join(bundleDir, 'Xenova', 'whisper-tiny.en');
    for (const [index, relativeFile] of BUNDLED_WHISPER_FILES.entries()) {
      const filePath = path.join(sourceRoot, relativeFile);
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, Buffer.alloc(128 + index, index + 1));
    }

    const first = await seedBundledWhisperModel({ bundleDir, cacheDir });
    assert.strictEqual(first.seeded, true, 'bundled Whisper model should seed the user cache');
    assert.strictEqual(first.copied, BUNDLED_WHISPER_FILES.length, 'all bundled Whisper files should be copied initially');
    const second = await seedBundledWhisperModel({ bundleDir, cacheDir });
    assert.strictEqual(second.copied, 0, 'unchanged bundled Whisper files should not be copied again');
    assert.strictEqual(second.verified, BUNDLED_WHISPER_FILES.length, 'existing bundled Whisper files should be verified by size');
    const copiedDecoder = path.join(cacheDir, 'Xenova', 'whisper-tiny.en', 'onnx', 'decoder_model_merged_quantized.onnx');
    assert.ok(fs.existsSync(copiedDecoder), 'bundled quantized decoder should exist in the user cache');
  } finally {
    fs.rmSync(testRoot, { recursive: true, force: true });
  }
}

verifyRecoveryMetadataLifecycle()
  .then(verifyWhisperBundleSeeding)
  .then(() => console.log('Smoke tests passed.'))
  .catch((error) => {
    console.error(error.stack || error.message || error);
    process.exit(1);
  });
