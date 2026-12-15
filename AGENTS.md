# Vibecorder agent handoff

This file is the durable project handoff for future developers and coding agents. It is intentionally model-agnostic: a future agent should be able to continue the project without access to the original conversation.

## Current project state

- Repository: `https://github.com/vargasutra/vibecorder`
- Current application version: **0.6.1**
- License: **MIT**
- Primary platform: Windows 10/11
- Framework: Electron 45 + Node.js
- Important dependencies: `@huggingface/transformers`, ONNX Runtime, and `ffmpeg-static`
- The working tree may contain generated local artifacts that are intentionally untracked; check `git status` before assuming anything important is missing.
- `dist/` and `build/whisper-models/` are intentionally ignored by Git.
- Preferred active working copy on the owner's primary machine: `C:\dev\vibecorder`. Do not keep the active development checkout inside Google Drive or another cloud-synced folder; syncing `node_modules/`, `dist/`, and model artifacts caused unnecessary upload traffic and file-locking problems.
- Current unreleased source state adds video important-moment marking: a floating-control **Mark** button, configurable Ctrl+Shift+M hotkey, pause-aware timestamps in generated video prompts, and timestamp propagation into recovery/agent-bundle metadata. Validate this as source work; it is not part of the published 0.6.1 binaries.
- Current unreleased source state also adds in-app discoverability help: a title-bar **?** quick-help popover with workflow/default/shortcut guidance, a handoff button into the shortcut editor, and auto-saved labels for video format, snip mode, and snip delay. The expanded HUD is taller and compact select flex sizing is fixed so the full capture-settings form remains visible.
- Current unreleased source state also adds microphone level metering: a decibel-scaled live meter in expanded capture settings (only while microphone recording is enabled) plus a slim live level strip in the floating recording controls driven by the recorder's real capture pipeline. Meter updates use a 50ms interval rather than requestAnimationFrame so they survive Chromium occlusion/visibility throttling. Expanded HUD heights are now 554/618 because of the added meter row.
- Current unreleased source state also adds a persisted Handoff mode toggle in the review panel: Local agent (prompt includes the capture file path) vs Cloud chat (prompt omits the path and describes separate attachment). Dictation also shows a live input level strip computed from the captured audio chunks. Feature requests 9-11 (trimming, countdown, cursor/click/key indicators) are owner-declined; see `requests.md`.
- Current unreleased source state also redesigns the handoff UX around zip-first semantics and agent-first video. WebM is now the DEFAULT video output format because desktop agents ingest WebM directly but not MP4; MP4/Both are explicit opt-ins, and video prompts prefer the `.webm` path whenever one exists. **Zip bundle** is the primary handoff for cloud chats: it copies the zip itself to the clipboard, and its `prompt.md` is bundle-aware (references bundled files, not local paths). For snips without instructions it copies the image directly instead of zipping. **Copy Agent Prompt** copies text only — IMPORTANT: multi-format clipboard writes (text+image together) were tried and abandoned because chat apps like Grok silently discard the text when an image is present; do not reintroduce combined clipboard writes. Copy dictation copies raw instructions only. Copy buttons flash Copied! feedback. Instructions/dictation state resets when a new capture arrives in review, generation-guarded against slow Whisper completions. Agent bundle creation no longer opens an Explorer window.

The 0.6.1 source fix was committed as `a29daef` and merged with a remote README edit in `c9f1dca`. This handoff may be committed after those hashes, so use `git log` rather than treating those hashes as the permanent head.

## Release state

**Vibecorder 0.6.1 has been published to GitHub Releases.**

Release page:

```text
https://github.com/vargasutra/vibecorder/releases/tag/v0.6.1
```

Latest-release redirect:

```text
https://github.com/vargasutra/vibecorder/releases/latest
```

Published assets are the exact locally validated binaries:

```text
Vibecorder-Setup-0.6.1-x64.exe
SHA256: 866E1A3FE7E60161B3DB7A656A5688020079D681347DD760424C8AA0E379DBF9
Size: 277,484,383 bytes, approximately 265 MB

Vibecorder-Portable-0.6.1-x64.exe
SHA256: 72C82D533E73FBE3F52BC39CAEF400BC36F4E8440D3E18390C62824464A4F9AF
Size: 240,970,142 bytes, approximately 230 MB

SHA256SUMS.txt is also attached to the release.
```

The GitHub API-reported asset digests were verified to match those local SHA-256 hashes after upload. Do not assume future rebuilt binaries will have the same hash even when built from the same commit; packaging timestamps and binary layout can make builds non-deterministic.

The manual upload took a long time because the owner's upload connection is slow. For future releases, consider a GitHub Actions Windows release workflow so large binaries are built and uploaded cloud-side. Do not add such a workflow unless the owner asks; the 0.6.1 release intentionally used the exact locally validated artifacts.

## Fresh-machine setup

Requirements:

- Windows 10 or 11
- Node.js 20 or newer
- npm 10 or newer
- Git

Fresh checkout, preferably outside cloud-synced folders:

```powershell
mkdir C:\dev
cd C:\dev
git clone https://github.com/vargasutra/vibecorder.git
cd vibecorder
npm install
npm run smoke
npm start
```

If Electron or ffmpeg binaries are missing because npm install scripts were blocked, inspect/approve only the known binary dependencies. In particular, these should exist before testing or packaging:

```text
node_modules\electron\dist\electron.exe
node_modules\ffmpeg-static\ffmpeg.exe
```

## Build and validation commands

Common commands:

```powershell
npm run smoke              # dependency-free source/package sanity tests
npm start                  # launch source build
npm run download:whisper   # download/verify pinned quantized Whisper model
npm run pack               # unpacked packaged app for quicker validation
npm run dist               # installer + portable executable
```

Additional real-application CDP validation scripts exist under `scripts/`:

- `cdp-snip-smoke.js`
- `cdp-video-smoke.js`
- `cdp-hotkey-repeat-smoke.js`
- `cdp-recovery-smoke.js`
- `cdp-dictation-smoke.js`

Read each script before running because some launch real application windows, use temporary user-data directories, or synthesize input. Packaged capture behavior should be validated separately from source behavior whenever capture, packaging, ffmpeg, transcription, or windowing code changes.

When validating from source while the installed Vibecorder app is already running, launch the source build with an isolated user-data directory so Electron's single-instance lock and Chromium cache do not conflict with the installed app, for example:

```powershell
node scripts/start-electron.js --remote-debugging-port=9222 --user-data-dir=C:\dev\vibecorder\dump\cdp-user-data
```

Do not close or kill the owner's installed `Vibecorder.exe` merely to run a source validation.

The hotkey CDP harness intentionally uses test-specific `Ctrl+Shift+K` delivery for its real operating-system global-hotkey check because the owner's installed app may already own the default `Ctrl+Shift+S` registration. When launching a packaged executable from an agent shell, unset `ELECTRON_RUN_AS_NODE` first if it is present; otherwise the executable runs as Node.js and rejects Chromium switches such as `--remote-debugging-port`/`--user-data-dir` as bad options.

## Whisper/dictation release notes

The default dictation model is:

```text
Xenova/whisper-tiny.en
revision 79fb389fc764e7c395bd330e9531d9d32ada7049
dtype q8
approximately 40 MB total
```

`npm run dist` first runs `scripts/download-whisper-model.js`, which downloads pinned quantized ONNX files and verifies exact sizes and SHA-256 hashes. The model files are copied into packaged resources but are not committed to Git.

At runtime, release builds seed the bundled model into:

```text
%APPDATA%\Vibecorder\whisper-models
```

Important regression information:

- The 0.6.0 dictation failure was caused by passing `task: 'transcribe'` into Transformers.js generation for the English-only `Xenova/whisper-tiny.en` model. Transformers.js 4.3.2 rejects that option for this model. Do not reintroduce unconditional `task`/`language` generation options unless compatibility is tested.
- The old behavior also downloaded the unquantized model, roughly 150 MB, without useful progress. The release now uses the quantized q8 model and reports model preparation/transcription progress.
- Custom models can be selected with `VIBECORDER_WHISPER_MODEL`; custom/uncached models may require network access. `VIBECORDER_WHISPER_DTYPE` can override the default `q8` precision for advanced testing.
- Whisper model files are Apache-2.0 licensed. Keep the license and attribution files in `licenses/` and packaged resources.

## Important user-data locations

Runtime user data is outside the installation directory and normally survives reinstall/upgrade:

```text
%APPDATA%\Vibecorder
%APPDATA%\Vibecorder\whisper-models
%APPDATA%\Vibecorder\dictation-audio
Videos\Vibecorder
Pictures\Vibecorder
Documents\Vibecorder Agent Bundles
```

Do not delete these directories during installer or uninstall testing unless the user explicitly asks.

## Architecture map

Start with `README.md` and `features.md`; they are intentionally detailed.

Important source files:

- `src/main/main.js` — main Electron process, windows, IPC, capture orchestration, packaging/runtime integration
- `src/main/transcription.js` — Whisper model preparation, cache seeding, transcription
- `src/main/hotkeys.js` — global hotkey parsing/validation/registration
- `src/main/recovery.js` — interrupted recording recovery
- `src/main/geometry.js` — monitor/region/DPI geometry helpers
- `src/main/preload-main.js` — renderer IPC bridge
- `src/renderer/main/` — compact HUD and capture review UI
- `src/renderer/overlay/` — capture selection overlay
- `src/renderer/editor/` — annotation editor
- `scripts/smoke-test.js` — fast static/package sanity tests
- `scripts/download-whisper-model.js` — pinned/checksummed model preparation

## Distribution and security constraints

- Current Windows executables are unsigned. SmartScreen warnings are expected.
- Do not commit signing certificates, private keys, certificate passwords, `.env` files, or other secrets.
- electron-builder signing environment variables may include `WIN_CSC_LINK`, `WIN_CSC_KEY_PASSWORD`, `CSC_LINK`, or `CSC_KEY_PASSWORD`; store values outside the repository.
- `disableAsarIntegrity: true` is intentional. ASAR integrity previously produced a packaged executable whose renderer crashed during validation. Do not re-enable it without a full packaged-app validation pass.
- `build/whisper-models/` is generated and intentionally ignored. Do not commit the large ONNX files.
- `dist/` is generated and intentionally ignored. Release binaries must be uploaded to GitHub Releases manually or through an owner-approved release process.

## Known limitations and boundaries

- No automatic update mechanism currently exists.
- Rectangular video capture can span monitors; screenshots are captured from one physical monitor at a time.
- Windows spanning multiple displays are clipped to the largest intersecting monitor; true cross-monitor screenshot stitching is not implemented.
- Freeform snips are not implemented.
- Fullscreen means the full monitor under the cursor, not a stitched all-monitor screenshot.
- The annotation editor is currently oriented around snips/images.
- The default Whisper model is English-only and optimized for small size; larger models may improve accuracy but cost memory, CPU, and download size.
- Installer/portable artifacts are large because they include Electron/Chromium, ffmpeg, ONNX runtime dependencies, and the offline Whisper model.

## Website/marketing state

The live site is `https://vibecorder.app`.

Relevant handoff files:

- `docs/web-to-do.md` — detailed website release/marketing checklist
- `docs/web-to-do.zip` — zipped copy for the website agent
- `docs/vibecorder-web-handoff.zip` — features document plus product screenshots
- `docs/screenshots/` — individual product screenshots

Important website facts:

- The site has been updated for v0.6.1 and now emphasizes bundled offline Whisper dictation, local processing, no account, no cloud transcription, and privacy.
- Download buttons currently point to `https://github.com/vargasutra/vibecorder/releases/latest`, which is live. A future polish item is to make **Download installer** and **Download portable** link directly to their respective release assets rather than both linking to the release page.
- The shortcuts-page spacing bug was fixed: it now correctly says `Backspace or Delete`.
- The site includes a Buy Me a Coffee link: `https://buymeacoffee.com/vibecorder`.

## Product direction and owner preferences

- Keep Vibecorder local-first and practical.
- Do not rewrite Electron merely to reduce size unless the owner explicitly asks; the owner understands the size tradeoff.
- The owner is comfortable with MIT licensing and does not object to commercial use or resale.
- Donations should be optional and low-pressure.
- Prefer incremental, validated improvements over broad rewrites.
- Validate real Windows capture behavior, not just unit/static tests.
- The owner may be using limited/free access to coding agents, so write clear commits and documentation that allow another agent to resume quickly.

## If the original PC is unavailable

1. Clone the repository on the new Windows machine.
2. Run `npm install` and `npm run smoke`.
3. Read `README.md`, `features.md`, and this file before changing code.
4. If the 0.6.1 release was not published yet, either locate the original validated artifacts or rebuild them with `npm run dist`.
5. Validate the rebuilt artifacts before publishing, especially dictation and one real video/snip capture.
6. Create the GitHub Release and only then treat the website download links as live.
