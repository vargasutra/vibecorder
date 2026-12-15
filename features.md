# Vibecorder Features

This document describes the features currently implemented in Vibecorder.

## Core workflow

- Compact adaptive HUD: small capture strip when idle, expandable capture settings, and dedicated video/snip review states.
- Frameless custom title bar with drag, minimize, close, and capture-setup/review navigation.
- Custom application, installer, uninstaller, and taskbar icon combining the recording and snipping concepts; icon assets are generated reproducibly from `scripts/generate-icon.js`.
- Window size is state-dependent and controlled by the main process: compact setup, expanded settings, video review, and snip review. Expanded settings use enough vertical space for the full video/snip settings form instead of clipping lower controls.
- Invisible Windows sizing borders are disabled so the compact HUD's real screen footprint matches its intended size.
- Adaptive resizing keeps the HUD inside the visible monitor work area.
- Capture-settings expansion preference is remembered locally.
- In-app quick help is available from the title bar and summarizes the capture flow, saved defaults, recording controls, review/handoff flow, and current shortcut assignments without requiring the user to read external documentation first.
- Quick help can hand off directly to the interactive shortcut editor.
- Video format, snip mode, and snip delay controls are labeled as auto-saved so users can tell those selections become future defaults.
- Repeat last capture reuses the most recent successful video or snip rectangle without requiring the user to redraw it.
- Repeat state survives application restart and is disabled with an explanatory label before the first capture.
- Snipping Tool-style desktop region selection with a draggable rectangle.
- Recording preview inside the application after video capture finalizes.
- Screenshot preview inside the application after snip capture.
- Automatic MP4 copy saved under the user's `Videos\Vibecorder` folder.
- Automatic PNG copy saved under the user's `Pictures\Vibecorder` folder.
- New snips are copied to the Windows image clipboard automatically.
- Large snip annotation editor with fit/100% zoom, panning, pen, highlighter, eraser, crop, colors, undo, clear, clipboard copy, and annotated-copy saving. Annotations render at the original image resolution.
- **Save copy as…** and **Open folder** actions for completed recordings and snips. Automatic backup files are preserved instead of accidentally overwritten.
- One-click prompt copying to the Windows clipboard.

## Screen selection and capture

- Multi-monitor aware region selection.
- Video rectangles can span monitor boundaries; affected monitors are captured and composited into one output video.
- Rectangular snips currently must fit within one physical monitor; the boundary is validated explicitly instead of producing a corrupt image.
- Windows display-scaling/DPI differences are accounted for when mapping screen coordinates to captured pixels.
- Selection cancellation with **Esc** or right-click.
- Configurable global hotkeys for recording, snipping, repeat-last-capture, pause/resume, important-moment marking, stop, and selection cancellation.
- Hotkeys can be captured interactively, cleared individually, reset to defaults, and persisted across restarts. Registration conflicts and duplicate assignments are reported instead of silently failing.
- Global hotkeys are temporarily suspended while the shortcut editor is open so new combinations can be typed safely. Opening the editor temporarily expands the compact HUD for usable space.
- Minimum selection-size validation prevents accidental tiny recordings.
- Configurable capture frame rate: 15, 20, 24, or 30 fps, with 20 fps as the default.

## Recording controls

- Floating always-available control bar during recording.
- Pause, resume, important-moment mark, and stop controls with elapsed-time/status feedback.
- Important-moment marks use pause-aware recording timestamps, show a running mark count on the control bar, and are included in the generated video prompt as `Important moments: 0:12, 0:38` style references.
- Draggable control bar.
- Automatic control-bar placement outside the selected capture rectangle where desktop space allows.
- Control bar repositioning when display metrics change.
- Windows content protection is applied to the control bar on a best-effort basis so it is not included in the recording.

## Audio recording

- Optional microphone audio during screen recording.
- Optional system-output audio during screen recording using Windows/Chromium loopback support where available.
- Microphone and system-audio choices are independent.
- Microphone enumeration, selection, access request, refresh, and device-change handling.
- Microphone and system-audio sources are mixed into one recording audio track when both are enabled.
- Live microphone level meter in capture settings whenever microphone recording is enabled, using the same audio processing constraints as the real recording so users can confirm narration input before starting.
- Live microphone level strip in the floating recording controls, driven by the actual capture pipeline, so silent or failed microphone input is visible mid-recording.
- Live input level strip in the prompt card while dictation is listening, computed directly from the captured dictation audio, so users can confirm their voice is being captured before stopping.
- Meter levels are decibel-scaled with attack/decay smoothing; the pre-recording monitor stops automatically when recording starts.
- Audio failures are non-fatal: video recording continues and the user is shown a warning after capture.

## Video encoding and file handling

- Streamable WebM capture is preferred so incomplete recordings retain usable incremental data after a crash.
- MP4 capture remains a fallback when WebM capture is unavailable.
- Normal captures are automatically converted to final H.264/AAC MP4 files through bundled `ffmpeg` when MP4 output is selected.
- WebM is the default output format because desktop agents can ingest WebM directly but not MP4; MP4 and **Both** remain explicit opt-in choices. **Both** auto-saves same-timestamp MP4 and WebM copies. WebM captures use the streamable recording directly when available and ffmpeg conversion for fallback MP4 captures.
- Video prompts prefer the `.webm` path whenever a WebM exists (with the MP4 mentioned as an additional path under Both), since the prompt's consumer is an agent. File copying, save-copy behavior, preview, and agent bundles adapt to the available outputs; bundles can include the secondary WebM when Both is selected.
- Recording chunks are written continuously to disk instead of being held only in memory, with each chunk explicitly flushed for crash durability.
- Temporary capture files are retained when conversion or automatic saving fails.
- Retry action is available for failed MP4 conversion.
- Odd-sized captures are normalized to even dimensions during MP4 conversion for codec compatibility.
- Completed recordings include duration, format, save path, conversion state, and warning metadata in the application state.

## Screenshot capture and image file handling

- Rectangle screenshot capture through the same desktop-region selection overlay used for recording.
- Window screenshot capture by clicking a visible top-level application window. Vibecorder resolves the Windows window bounds and excludes its own selection overlays from hit-testing.
- Fullscreen screenshot capture for the monitor under the cursor, supporting multi-monitor setups one display at a time.
- Optional 3, 5, or 10-second snip delay so menus, hover states, or window arrangements can be prepared before capture.
- Snip mode and delay preferences persist across application restarts.
- Captures use Chromium/Electron desktop capture at native screen resolution where available.
- Screen coordinates are mapped into capture pixels, including negative monitor coordinates in multi-monitor layouts.
- Snips are encoded and saved as PNG files.
- Automatic clipboard copy uses Electron's current `ClipboardItem` image API with compatibility fallback for older image clipboard APIs.
- Manual **Copy image** action reloads the saved PNG and places it back on the Windows image clipboard.
- Clipboard copy failures are non-fatal: the PNG remains saved and the interface explains how to retry.
- Windows spanning multiple displays are clipped to the largest intersecting monitor because mixed-monitor stitching is deferred; rectangle snips still require a single display.

## Dictation and transcription

- Post-recording voice dictation through the selected microphone.
- Dictation is independent of the screen-recording audio toggles.
- Local speech-to-text with Whisper through Transformers.js/ONNX Runtime.
- Default model: quantized `Xenova/whisper-tiny.en` ONNX files, approximately 40 MB total.
- Release builds bundle the default quantized Whisper model so first-use dictation does not require network access.
- Model preparation progress is shown in the dictation status when model files are being prepared or downloaded.
- Alternative Whisper models can be selected with the `VIBECORDER_WHISPER_MODEL` environment variable; `VIBECORDER_WHISPER_DTYPE` can override the default `q8` precision for advanced testing.
- Dictation audio is saved as a WAV file before transcription is attempted.
- Failed transcription does not erase existing typed or transcribed instructions.
- Retry transcription is available for preserved WAV files.
- Successful transcription is appended to the editable instruction text instead of replacing it.
- Users can type or edit instructions manually at any time.

## Agent prompt handoff

- Automatically generated prompt preview combines the user's instructions with the capture evidence.
- **Copy Agent Prompt is the complete one-step handoff** and adapts to the Handoff mode. In **Cloud chat** mode it creates a zip with the capture, `prompt.md`, `instructions.txt`, metadata, and extracted video frames, then copies the zip itself to the file-drop clipboard so one paste into a zip-capable chat delivers everything; the button flashes **Zip copied!**. For snips with empty instructions it skips zip creation and copies the PNG image directly instead — a zip of a bare image adds nothing, and the snip is already auto-copied at capture time. In **Local agent** mode it copies the prompt text, which is the entire local workflow because the agent reads the capture from the referenced path. Multi-format clipboard writes (text+image in one write) were tried and abandoned: chat apps like Grok silently discard the text when an image is present, and there is no way to control the target app's paste behavior.
- The bundled `prompt.md` is bundle-aware — it references the included files (`recording.webm`, `screenshot.png`, frames folder) rather than dangling local paths or attachment notes.
- **Copy dictation** copies only the user's raw instructions text without the prompt scaffolding, for chats where the user wants to paste just their own words.
- Copy buttons flash **Copied!** feedback on success because status-line-only feedback proved too subtle to notice.
- A persisted **Handoff** mode toggle in the review panel selects how the prompt references evidence: **Local agent** mode includes the local WebM/PNG file path for agents that can read this machine, while **Cloud chat** mode omits the path and instead states that the user is providing the capture as a separate attachment in the chat.
- Video prompts explicitly state that copying/pasting text does not upload, transfer, or attach the video by itself.
- Screenshot prompts explicitly state that copying/pasting text does not upload, transfer, or attach the screenshot by itself.
- Clipboard copy is validated so empty prompts are not copied.
- **Copy image** and **Copy video file** remain available in the media cards as backups when a target app mishandles the combined clipboard write.

## Capture handoff and agent bundles

- **Copy video file** writes the finalized video (WebM preferred when available) to the Windows file-drop clipboard so it can be pasted into Explorer or compatible chat/file tools.
- Zip export creates a timestamped folder plus a sibling zip archive under `Documents\Vibecorder Agent Bundles`, then copies the zip itself to the file-drop clipboard so it can be pasted directly into a chat or Explorer.
- Bundles include the final capture, generated `prompt.md`, raw `instructions.txt`, metadata JSON with important-moment timestamps where applicable, and first/middle/last extracted PNG frames for videos.
- Bundle export uses the currently edited prompt/instructions so manual corrections are included.
- Bundle creation is quiet: no Explorer window is opened, and the completion status names the bundle location so the HUD never loses focus unexpectedly.
- Dictated/typed instructions belong to the current capture: when a new video or snip arrives in review, previous instructions, transcription state, and any in-progress dictation are reset so stale text never leaks into a new capture's prompt. Transcription completions are generation-guarded so a slow Whisper result cannot append to the wrong capture.

## Packaging and distribution

- Custom icon is embedded in the application executable, installer, uninstaller, shortcuts, and app windows.
- Packaging downloads the pinned quantized Whisper model with SHA-256 verification and includes it as an application resource with its Apache-2.0 license/attribution notice; the model binary files are reproducibly generated rather than committed to Git.
- Installer lifecycle validation covered silent install, Start Menu integration, upgrade from v0.5.1 to v0.6.0, launch of the installed app, real snip capture, silent uninstall, shortcut removal, and preservation of user application data.
- Release executables are currently unsigned; README documents the Authenticode certificate path and electron-builder signing environment variables.

## Resilience and error handling

- Canceling a selection returns to the main window without creating a recording.
- Missing microphones disable or constrain microphone selection where detectable.
- Missing microphone permission does not prevent video-only or system-audio recording.
- Missing system-audio loopback does not abort capture.
- Recorder-window and capture errors are surfaced in the main interface.
- Partial capture paths are reported when finalization fails.
- Recording sessions write recovery metadata at startup and key lifecycle transitions.
- Startup scanning detects interrupted non-empty recording sessions without requiring the user to inspect temporary folders manually.
- A compact recovery banner appears only when an interrupted recording is available.
- Recovery is best-effort: temporary WebM/MP4 capture data is repaired or converted with ffmpeg and auto-saved as an MP4 with a `Recovered-Vibecorder` filename prefix.
- Recovered recordings open in the normal compact video-review state with save, open-folder, dictation, and prompt-copy behavior intact.
- Recovery warnings explain that the end of the original recording may be missing.
- Discarding an interrupted capture requires a two-step confirmation and removes only that temporary recovery session.
- Automatic-save failures preserve the temporary MP4 path and prompt the user to use **Save as…**.
- Single-instance behavior prevents multiple independent recorder sessions from conflicting.

## Privacy and local processing

- Recordings remain local files unless the user explicitly copies or attaches them elsewhere.
- Dictation transcription runs locally after the Whisper model files are available.
- No cloud transcription service is required.
- Release builds include the default quantized Whisper model; alternate/custom models may require a one-time download and cache.
- Renderer pages use a restrictive content-security policy, context isolation, and no renderer Node integration.

## Windows packaging and verification

- Windows NSIS installer output: `Vibecorder-Setup-0.6.1-x64.exe`.
- Windows portable output: `Vibecorder-Portable-0.6.1-x64.exe`.
- Installer and portable artifacts use distinct filenames.
- Bundled `ffmpeg` is unpacked from the ASAR archive so the main process can execute it.
- Smoke tests cover JavaScript syntax, required renderer files, geometry helpers, WAV decoding/resampling, bundled ffmpeg, ONNX Runtime presence, prompt disclaimers, snip UI/IPC wiring, quick-help wiring, and packaging regression settings.
- Dependency-free Chrome DevTools Protocol validation scripts can drive real snip and video captures. The snip harness verifies the PNG file, preview, adaptive window sizes, automatic image copy, manual image copy, and prompt copy against the Windows clipboard. The video harness verifies MP4 creation, control-bar layout, pause/resume behavior, important-moment marks in the final prompt, review-mode sizing, preview readiness, prompt copy, repeated video capture geometry, and live microphone-level reporting in both capture settings and the floating controls. A hotkey/repeat harness verifies quick-help visibility/content/adaptive sizing, the quick-help-to-shortcut-editor handoff, accelerator validation, duplicate rejection, shortcut editing, real operating-system global-hotkey delivery, cancellation, persistence-facing state, and repeated snip geometry.
- The crash-recovery CDP harness starts a real recording, force-kills the application process tree, relaunches it, verifies the recovery banner and adaptive recovery window size, performs recovery, validates the recovered MP4 and prompt copy, and verifies confirmation-based discard behavior.
- The dictation CDP harness verifies bundled quantized-model seeding, main-process Whisper transcription through the preload IPC bridge, and preserved WAV output in an isolated application-data directory.
- Windows packaging currently skips electron-builder's ASAR-integrity resource embedding because that step produced a packaged executable whose renderer crashed during validation.

## Current boundaries

- Windows 10/11 is the supported target platform.
- System-audio capture depends on Windows/Chromium loopback availability.
- The copied prompt does not automatically upload or attach the MP4/PNG to an external chat.
- Snips that span multiple physical monitors are not supported yet.
- Crash recovery is best-effort. Severe crashes, power loss, or truncation inside critical video data can still make part or all of an interrupted recording unrecoverable.
- The application is not currently code-signed, so Windows or antivirus software may show trust prompts for packaged executables.
- Whisper transcription is local and offline for the default bundled model in release builds; switching to a custom or uncached model requires network access for its one-time download.
