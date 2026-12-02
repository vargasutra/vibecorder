# Vibecorder

Vibecorder is a Windows desktop app that combines Snipping Tool-style rectangle selection with desktop-region recording, optional microphone/system audio, MP4 preview/save, local voice dictation, and a one-click agent prompt copied to the clipboard.

## Technical choices

- **Framework:** Electron 45 on Node.js. Electron provides stable Windows windowing, multi-monitor DPI information, always-on-top utility windows, clipboard/file dialogs, and straightforward NSIS/portable packaging.
- **Screen capture:** Chromium `desktopCapturer` + `getDisplayMedia` through Electron's `session.setDisplayMediaRequestHandler`. A hidden renderer composites the selected region onto a canvas. Selections can intersect multiple monitors; each affected monitor is captured and only the selected pixels are composited. Coordinates are handled in DIPs and scaled from each monitor's actual capture-frame size, so Windows display scaling is accounted for.
- **Recording audio:** microphone input comes from `getUserMedia`; system output uses Chromium's Windows WASAPI loopback (`audio: 'loopback'`) where available. The two sources are independent and are mixed in a Web Audio graph. No virtual audio cable is required for system loopback.
- **Video encoding:** `MediaRecorder` writes fragmented chunks continuously to disk so a long recording is not held in memory. Direct H.264 MP4 is used when Chromium supports it. Otherwise Vibecorder records WebM and converts it to H.264/AAC MP4 with the bundled `ffmpeg-static` binary.
- **Speech-to-text:** local Whisper inference through `@huggingface/transformers` and ONNX Runtime. The default model is `Xenova/whisper-tiny.en` for a small/fast first-run download. Dictation WAVs are preserved if transcription fails, and the text area is never overwritten automatically.

## Install and run from source

Requirements:

- Windows 10 or 11
- Node.js 20 or newer and npm 10 or newer

```powershell
cd "B:\Google Drive\Devin\vibecorder"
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

The ffmpeg executable is configured to be unpacked from the ASAR archive so the main process can spawn it. Whisper model files are downloaded at runtime into the user's Vibecorder application-data directory rather than embedded in the installer.

## Full usage flow

1. Open Vibecorder.
2. Optionally enable **Microphone during screen recording** and/or **System sound during screen recording**. These choices are independent of post-recording dictation.
3. Choose a microphone and frame rate.
4. Click **New recording**.
5. Drag a rectangle over any part of any monitor. Press **Esc** or right-click to cancel. Cross-monitor rectangles are supported; the output canvas uses the highest capture scale among the affected displays.
6. Use the small floating bar to **Pause**, **Resume**, or **Stop**. Drag the bar by its grip. The app positions/repositions it outside the selected rectangle where desktop space allows and marks it with Windows content protection so it is not included in the capture.
7. After stopping, wait for MP4 finalization. Preview the video in the main window. Vibecorder also auto-saves a copy under `Videos\Vibecorder`; use **Save as…** to choose a different location or **Open folder** to locate it.
8. Click **Describe what you want** and speak. Click it again to stop. The first transcription downloads the Whisper model, so it can take longer.
9. Edit the transcribed text manually. If transcription fails, the WAV remains saved and **Retry transcription** is available.
10. Review the generated prompt preview and click **Copy prompt**.
11. Paste the text into an agent chat. If the chat supports attachments, attach the MP4 separately. The prompt intentionally states that pasted text does **not** upload or transfer the video by itself.

## Error-handling behavior

- Canceled selections return to the main window without creating a recording.
- Missing/unavailable microphones disable microphone selection where detectable. If microphone capture fails at recording start, screen recording continues and the warning is shown after stopping.
- Missing system-audio loopback does not abort video capture; a warning is shown.
- Video chunks are streamed to a temporary file during recording instead of accumulated only in memory.
- Completed captures are retained in the temporary session directory even if MP4 conversion, auto-save, or Save As fails.
- Dictation audio is written before transcription. A transcription/model/network failure does not erase typed or previously transcribed text.
- The copied prompt includes the local MP4 path and an explicit attachment disclaimer.

## Configuration

Set `VIBECORDER_WHISPER_MODEL` before starting the app to use another Transformers.js Whisper model, for example:

```powershell
$env:VIBECORDER_WHISPER_MODEL = "Xenova/whisper-base.en"
npm start
```

`Xenova/whisper-base.en` usually improves accuracy but downloads more data and uses more memory/CPU than the default tiny model.

## Crash/stability note

A normal user-mode application cannot directly cause a Windows bugcheck, but graphics, audio, memory, or capture drivers can be exercised heavily by screen recording. If Windows bugchecks occur while recording, update the GPU/audio drivers and Windows installation, avoid third-party screen-capture/overlay utilities during testing, and inspect the minidump. Vibecorder keeps recordings as streaming files so a partially written session can be investigated rather than held only in memory.
