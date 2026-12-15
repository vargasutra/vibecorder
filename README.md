# Vibecorder

Vibecorder is a compact Windows desktop HUD that combines Snipping Tool-style capture with desktop-region video recording and rectangle, window, fullscreen, and delayed screenshot capture. It supports optional microphone/system audio, important-moment timestamps, MP4/PNG preview and save, automatic image clipboard copy, local voice dictation, and a one-click agent prompt copied to the clipboard.

## Technical choices

- **Framework:** Electron 45 on Node.js. Electron provides stable Windows windowing, multi-monitor DPI information, always-on-top utility windows, clipboard/file dialogs, and straightforward NSIS/portable packaging.
- **Adaptive compact HUD:** the frameless main window starts as a small capture strip and changes size only for expanded settings, video review, or snip review. Window-state changes are coordinated through validated main-process IPC rather than arbitrary renderer resizing.
- **Screen capture:** video recording uses Chromium `desktopCapturer` + `getDisplayMedia` through Electron's `session.setDisplayMediaRequestHandler`. A hidden renderer composites the selected region onto a canvas. Video selections can intersect multiple monitors; each affected monitor is captured and only the selected pixels are composited. Rectangular snips use desktop-capture screenshots cropped in the main process and currently must fit within one physical monitor. Coordinates are scaled from each monitor's actual capture-frame size, so Windows display scaling and negative multi-monitor coordinates are accounted for.
- **Recording audio:** microphone input comes from `getUserMedia`; system output uses Chromium's Windows WASAPI loopback (`audio: 'loopback'`) where available. The two sources are independent and are mixed in a Web Audio graph. No virtual audio cable is required for system loopback.
- **Video encoding:** `MediaRecorder` prefers streamable WebM chunks so interrupted recordings are recoverable; chunks are written and flushed to disk continuously instead of being held in memory. After a normal stop, Vibecorder converts the temporary capture to H.264/AAC MP4 with the bundled `ffmpeg-static` binary. MP4 capture remains a fallback if WebM capture is unavailable.
- **Speech-to-text:** local Whisper inference through `@huggingface/transformers` and ONNX Runtime. The default model is the quantized `Xenova/whisper-tiny.en` ONNX model, approximately 40 MB. Release builds bundle it so dictation can work offline immediately; source builds can use the same checked/downloaded bundle or fall back to a runtime model download. Dictation WAVs are preserved if transcription fails, and the text area is never overwritten automatically.

## Install and run from source

Requirements:

- Windows 10 or 11
- Node.js 20 or newer and npm 10 or newer

```powershell
cd "...\vibecorder"
npm install
npm start
```

If npm's install-script approval feature prevents dependency binaries from being installed, review the packages first with `npm install-scripts ls`, then approve only the required well-known binary dependencies or run the missing installer directly. In particular, `node_modules/electron/dist/electron.exe` and `node_modules/ffmpeg-static/ffmpeg.exe` must exist.

Useful verification commands:

```powershell
npm run smoke
npm start
```

## Package for Windows

```powershell
npm run dist
```

This creates NSIS installer and portable executable artifacts under `dist\`. `npm run pack` creates an unpacked application directory for quicker packaging verification.

The ffmpeg executable is configured to be unpacked from the ASAR archive so the main process can spawn it. Packaging first runs `scripts/download-whisper-model.js`, which downloads the pinned quantized Whisper model files and verifies their SHA-256 hashes. Those files are included as release resources and copied into the user's Vibecorder application-data cache on first use. The model files themselves are not committed to Git; use `npm run download:whisper` to prepare or verify them before packaging.

The bundled ONNX Whisper files come from `Xenova/whisper-tiny.en` and are licensed under Apache License 2.0. Release builds include the license and attribution notice beside the model and under `resources\licenses`; source copies are in `licenses\`.

## Full usage flow

1. Open Vibecorder. The compact HUD starts as a small capture strip; expand **Capture settings** only when you need microphone, system-audio, or frame-rate options. Click the **?** button in the title bar for in-app quick help, current shortcuts, and direct access to shortcut customization.
2. Optionally expand **Capture settings** and enable microphone and/or system audio. These choices are independent of post-capture dictation. When the microphone is enabled, a live **Mic level** meter appears so you can speak and confirm input before recording; the floating recording controls show the same live level while capturing, and a live level strip appears while dictating your prompt.
3. Choose a microphone, frame rate, and video output format: WebM, MP4, or Both. WebM is the default because desktop agents can ingest WebM directly but not MP4; pick MP4 or Both only when you need them for human-oriented workflows. The selected video format is remembered automatically.
4. Click **New recording** for video or **New snip** for a screenshot. After a successful capture, **Repeat last capture** can reuse the same capture type and rectangle without dragging again.
5. Choose the snip mode in **Capture settings**: Rectangle, Window, or Full screen, with an optional 3/5/10-second preparation delay. Rectangle snips use the normal drag overlay; window snips capture the clicked visible window; fullscreen snips capture the monitor under the cursor. Cross-monitor rectangles are supported for video; screenshots are captured from one physical monitor at a time.
6. Use the keyboard button in the title bar to configure global shortcuts. Defaults are Ctrl+Shift+R for recording, Ctrl+Shift+S for snips, Ctrl+Shift+X for repeat, Ctrl+Shift+P for pause/resume, Ctrl+Shift+M for important moments, and Ctrl+Shift+O for stop. Shortcuts can be changed, cleared individually, or reset to defaults; they are suspended while being edited.
7. For video, use the small floating bar to **Pause**, **Resume**, **Mark**, or **Stop**. **Mark** adds the current pause-aware recording timestamp to the final agent prompt as an important moment. Drag the bar by its grip. The app positions/repositions it outside the selected rectangle where desktop space allows and marks it with Windows content protection so it is not included in the capture.
8. For video, wait for MP4 finalization and preview the result in the compact video-review state. Vibecorder auto-saves a copy under `Videos\Vibecorder`. For a snip, preview the PNG in the compact snip-review state; Vibecorder auto-saves it under `Pictures\Vibecorder` and copies the image to the clipboard automatically.
9. Use **Save copy as…** to rename the capture or choose a different folder without overwriting the automatic backup, **Open folder** to locate the capture, **Copy video file** to copy the actual MP4, or **Copy image** to place a snip back on the clipboard. For snips, **Annotate** opens a large editor for resolution-independent markup before copying or saving.
10. Click **Dictate** and speak. Click **Stop** when finished. Release builds include the quantized Whisper model; if a source/custom model must be downloaded instead, the dictation status shows model-preparation progress.
11. Edit the transcribed text manually. If transcription fails, the WAV remains saved and **Retry transcription** is available.
12. Choose how you are handing off with the **Handoff** toggle: **Local agent** keeps the file path in the prompt for agents that can read this machine (such as a local CLI agent), while **Cloud chat** removes the path and instead tells the agent you are attaching the capture in the conversation. The choice is remembered automatically.
13. Optionally open **Preview final prompt**, review the generated text, and click **Copy Agent Prompt** — the one-click handoff. For snips it copies the prompt text and the PNG image in a single clipboard write, so one paste into a supporting chat delivers both. For videos it copies the prompt text; in local mode the agent reads the video from the referenced WebM path itself.
14. The secondary handoff button adapts to the capture: snips offer **Copy dictation** (only your raw instructions), while videos offer **Zip bundle**, which exports a timestamped folder and zip with the capture, prompt, instructions, metadata, and extracted frames — and copies the zip itself to the clipboard for direct pasting. **Copy image** and **Copy video file** remain in the media cards as backups. The prompt intentionally states that pasted text does **not** upload or transfer the capture by itself.

## Error-handling behavior

- Canceled selections return to the main window without creating a recording.
- Missing/unavailable microphones disable microphone selection where detectable. If microphone capture fails at recording start, screen recording continues and the warning is shown after stopping.
- Missing system-audio loopback does not abort video capture; a warning is shown.
- Video chunks are streamed to a temporary file during recording instead of accumulated only in memory, and each chunk is flushed to disk as a crash-durability measure.
- WebM output uses the streamable capture directly when possible and converts fallback MP4 captures when necessary. **Both** auto-saves same-timestamp MP4 and WebM files; the agent prompt prefers the WebM path because agents can consume it, with the MP4 noted as an additional file.
- Incomplete recording sessions include recovery metadata. On the next launch, Vibecorder shows a compact recovery banner with **Recover** and confirmation-based **Discard** actions.
- Recovered videos are converted best-effort to MP4 and auto-saved with a `Recovered-Vibecorder` filename prefix. Because a crash can truncate the final chunk, the end of a recovered recording may be missing.
- Completed captures are retained in the temporary session directory even if MP4 conversion, auto-save, or Save As fails.
- Dictation audio is written before transcription. A transcription/model/network failure does not erase typed or previously transcribed text.
- In local handoff mode the copied prompt includes the local WebM/MP4 or PNG path and an explicit attachment disclaimer; cloud mode omits the path.
- Automatic snip image clipboard failure does not delete the saved PNG; use **Copy image** to retry.
- Window snips rely on Windows window bounds and are clipped to the largest intersecting monitor when a window spans multiple displays. Fullscreen means the full monitor under the cursor rather than a stitched all-monitor image.
- File clipboard copies use Windows file-drop clipboard data. Zip bundles are created under `Documents\Vibecorder Agent Bundles` and the zip is copied to the clipboard automatically after creation.

## Branding assets

The application icon is generated with `node scripts/generate-icon.js`, which writes `build/icon.svg`, `build/icon.png`, and `build/icon.ico`. The PNG is used by application windows and the ICO by Windows packaging/installer shortcuts.

## Code signing and Windows SmartScreen

The current release executables are intentionally unsigned. Windows may show SmartScreen or publisher warnings because the files have no Authenticode signature and little reputation. That does not mean the build is malicious, but other users will reasonably be cautious.

For personal use, signing is optional. For wider distribution, use Azure Artifact Signing, a traditional Authenticode certificate, or a qualifying open-source signing program. Signed applications can still show SmartScreen warnings while reputation builds; EV certificates no longer provide the instant SmartScreen bypass they historically did.

electron-builder can sign Windows builds automatically when the certificate is supplied through environment variables such as `WIN_CSC_LINK`/`WIN_CSC_KEY_PASSWORD` or `CSC_LINK`/`CSC_KEY_PASSWORD`. Store the certificate and password outside the repository, preferably in a secrets manager. Never commit either one. After signing, verify the installer and portable executable with `Get-AuthenticodeSignature` in PowerShell and confirm the status is `Valid`.

## Configuration

Hotkey assignments and the most recent successful capture region are stored in the application-data directory and restored on the next launch.

Set `VIBECORDER_WHISPER_MODEL` before starting the app to use another Transformers.js Whisper model, for example:

```powershell
$env:VIBECORDER_WHISPER_MODEL = "Xenova/whisper-base.en"
npm start
```

`Xenova/whisper-base.en` usually improves accuracy but downloads more data and uses more memory/CPU than the default tiny model. `VIBECORDER_WHISPER_DTYPE` can override the default `q8` model precision for advanced testing. The bundled offline model is included only for the default `Xenova/whisper-tiny.en` + `q8` configuration; alternate configurations are downloaded and cached at runtime.

## Crash/stability note

A normal user-mode application cannot directly cause a Windows bugcheck, but graphics, audio, memory, or capture drivers can be exercised heavily by screen recording. If Windows bugchecks occur while recording, update the GPU/audio drivers and Windows installation, avoid third-party screen-capture/overlay utilities during testing, and inspect the minidump. Vibecorder keeps recordings as streaming files and offers best-effort recovery on the next launch, but a severe system crash can still make the final portion of a capture unrecoverable.

## License and support

Vibecorder is free software released under the [MIT License](LICENSE). Anyone may use, copy, modify, redistribute, or sell it, with or without commercial purposes, as long as the license notice is preserved.

Optional donations are welcome but never required. A GitHub Sponsors, Buy Me a Coffee, Ko-fi, or pay-what-you-want link can be added here when the project owner chooses one.
