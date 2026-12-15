# Vibecorder session handoff — December 2025

This file captures the state of the project after the capture-handoff UX redesign sessions (December 14-15, 2025). Read `AGENTS.md` first for the durable project-wide handoff; this file covers what changed since, why, and what comes next. Everything described here is **committed and pushed** to `origin/main` (`2f2d26c`).

## Where things stand

- App version is still **0.6.1** in source, but main contains a substantial post-0.6.1 redesign that is effectively **0.7.0 material** (unreleased).
- The 0.6.1 binaries on GitHub Releases do **not** include any of this work.
- All validation passing: `npm run smoke`, real snip capture harness, real video capture harness in both MP4 and WebM modes.
- The end-to-end workflow was verified in production use: the owner dictated a snip, clicked Copy Agent Prompt once, pasted into Grok, and Grok correctly read the zip — instructions.txt as the request, prompt.md as context, metadata.json as provenance, screenshot.png as visual evidence.

## The handoff UX as it now works (do not regress this)

The design principle the owner set: **one click should complete the operation**. The review panel handoff row has exactly two buttons:

### Copy Agent Prompt — the one-click handoff, adapts to the Handoff mode

- **Cloud chat mode**: creates a zip containing the capture, a bundle-aware `prompt.md`, `instructions.txt`, metadata JSON, and extracted first/middle/last video frames (videos only), then copies the zip itself to the Windows file-drop clipboard and flashes **"Zip copied!"**. One paste into a zip-capable chat delivers everything.
- **Cloud chat mode, snip without instructions**: skips zip creation entirely and copies the PNG directly, flashing **"Image copied"** — a zipped bare image adds nothing. Bare snips are effectively zero-click because snips are auto-copied to the clipboard the moment they are captured (intentional, the owner likes this).
- **Local agent mode**: copies only the prompt text. This is the complete local workflow because the prompt references the `.webm`/`.png` path and a local agent (Devin CLI etc.) reads the file itself.

### Copy dictation — text-only escape hatch

Copies just the user's raw dictated/typed instructions without prompt scaffolding. Lives in the handoff row next to Copy Agent Prompt.

### Supporting behavior

- **Handoff toggle** (Local agent / Cloud chat) persists in localStorage, auto-saved. Cloud-mode prompt text omits the file path and instead says the capture is provided as an attachment.
- **Bundle-aware prompt.md**: inside zips, the prompt references the bundled files (`recording.webm`, `screenshot.png`, `frames/`) rather than dangling local paths. See `buildBundlePromptText` in `src/renderer/main/main.js`.
- **WebM is the default video format** because desktop agents consume WebM directly but not MP4. MP4 and Both remain opt-in. Prompts reference the `.webm` path whenever one exists. Users with a persisted MP4 preference keep it until they flip the dropdown once — preferences only persist on explicit user change, so untouched installs migrate automatically.
- Copy image / Copy video file / Open folder stay in the media cards as backup actions.
- Copy buttons flash **Copied!**-style feedback on success — status-line-only feedback proved too subtle and twice caused the owner to think clicks did nothing.

## Hard-won technical lessons (read before touching clipboard or windowing code)

1. **Electron multi-format clipboard writes silently drop text on Windows.** `clipboard.write({text, image})` lands only the image. This is why the one-paste-text-and-image dream is dead. Do not resurrect it.
2. **Even if both formats landed, target apps choose one.** Grok's paste handler grabs the image and discards the text. There is no clipboard "primary format" flag. This is why zip-everything won.
3. **Windows refuses to resize occluded windows.** This caused flaky harness failures, not an app bug. The harnesses now call `foregroundDebuggeeWindow` in `scripts/cdp-test-utils.js` (PowerShell + user32 SetForegroundWindow) before resize-sensitive assertions. `Page.bringToFront` over CDP is ineffective for Electron windows.
4. **Zip file-drop clipboard** works through `copyFilePathsToClipboard` in `src/main/main.js` using a PowerShell `DataObject` write (STA + base64-encoded script, infrastructure already existed).
5. **Windows file-drop clipboard paste into chats** is verified working with Grok for zips.
6. Launching Electron directly with flags requires flags **after** the app path, or use `node scripts/start-electron.js --user-data-dir=... --remote-debugging-port=9222` as documented in AGENTS.md.
7. The owner's dev instance runs with `--user-data-dir=dump\dev-test-profile`. Never run validation against that profile — the single-instance lock makes the validation instance fail cryptically (cache access denied). Use `dump\cdp-user-data`.

## Validation infrastructure

- `npm run smoke` — fast static checks, includes regression assertions for the handoff UX.
- `scripts/cdp-snip-smoke.js` — real snip capture; validates cloud copy-prompt zip-on-clipboard, bundle-aware prompt.md contents, no-instructions image-copy fallback, dictation-only copy, local-mode text-only copy, instructions reset.
- `scripts/cdp-video-smoke.js` — real video capture; same zip validation plus all video-specific behavior. Supports `VIBECORDER_OUTPUT_FORMAT=mp4|webm|both`.
- Harnesses reset `vibecorder.handoffMode` from localStorage at start because the mode persists across runs.
- Harnesses clean up their own zip artifacts in `Documents\Vibecorder Agent Bundles` but do **not** clean captures in Videos/Pictures — small litter accumulates.
- `scripts/capture-screenshots.js` — regenerates the 7 product screenshots in `docs/screenshots/`; records in WebM and foregrounds the window.

## Website materials state (ready for the 0.7.0 website update)

- `docs/screenshots/` — all 7 regenerated against current build; review shots show the new handoff row and Handoff toggle; video shot shows "Saved WebM".
- `docs/vibecorder-web-handoff.zip` — rebuilt with fresh screenshots + current features.md (8 entries).
- `docs/web-to-do.md` — has a **0.7.0 update notes** section at the top written for the website agent: one-click zip handoff, cloud/local modes, zero-click bare snips, WebM-default differentiator.
- The site is live at vibecorder.app, currently describing 0.6.1. Do not update it until 0.7.0 actually ships.

## Owner preferences established this session

- "Simple dumb" UX: one click completes the operation. Fewer, clearer buttons over more powerful options.
- Zip is the preferred handoff vehicle for everyone; prompt-text-only, copy-file, and open-folder are backups.
- WebM default is non-negotiable: "this is a vibe coding tool... I don't ever want MP4 unless I click it."
- Silent success is a bug — every action needs visible feedback.
- The owner tests in production with Grok and reports back; treat those reports as ground truth.

## What comes next — the 0.7.0 release checklist

1. Decide what else (if anything) goes into 0.7.0. Open item: `requests.md` #12 prompt templates (bug report / feature request structures) — the owner never confirmed whether the handoff toggle was enough; it was marked partially implemented.
2. Bump version in `package.json`.
3. `npm run dist` — builds installer + portable (runs the Whisper model download first).
4. Validate the **packaged** binaries, not just source: dictation plus one real video and one real snip capture, plus the zip handoff. Remember `disableAsarIntegrity: true` is intentional (see AGENTS.md).
5. Create the GitHub Release, upload binaries + SHA256SUMS.txt, verify API-reported digests.
6. Only then hand the website agent `docs/vibecorder-web-handoff.zip` and the 0.7.0 section of `docs/web-to-do.md`.
7. Consider a GitHub Actions Windows release workflow for future releases (owner-approved only — uploads are slow on the owner's connection).

## Small loose ends (none urgent)

- Test-capture litter in `Videos\Vibecorder` and `Pictures\Vibecorder` from validation runs (timestamps 23:53-00:05 on Dec 14-15). Harmless.
- The owner's own test bundles from ~22:04-22:05 and their 23:55 Grok-test snip were intentionally left in place.
- `requests.md` item 3 still describes the old "Agent bundle" naming; it is a historical request-tracking document, mildly stale but not misleading in context.
