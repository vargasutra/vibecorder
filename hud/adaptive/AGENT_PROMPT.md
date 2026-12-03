# Vibecorder Adaptive Video + Snip HUD Implementation Prompt

Refactor the Vibecorder Electron application into a compact adaptive visual-evidence capture HUD using plain HTML, CSS, and JavaScript. Do not use React, Vue, or another renderer framework. Preserve all existing recording, IPC, preload, Whisper dictation, file-saving, prompt-generation, retry, warning, and validation behavior.

Use `index.html`, `style.css`, and `mockup.js` in this directory only as visual/state concepts, not as production logic.

## Implementation status

- Completed in v0.2.0: rectangular snip capture, PNG save/preview, automatic/manual image clipboard copy, and snip-aware prompt generation.
- Completed in v0.3.0: adaptive compact setup, expanded capture settings, video review, snip review, frameless window controls, validated window resizing, and reusable video/snip CDP validation harnesses. The expanded settings height is currently tuned to 440 px because snip-mode, delay, and output-format controls are not implemented yet.
- Completed in v0.4.0: video crash-recovery metadata, startup scan, compact recovery banner, best-effort ffmpeg recovery, confirmation-based discard, streamable WebM capture preference, per-chunk disk flushing, and an end-to-end force-kill/relaunch CDP validation harness.
- Next implementation phase: repeat last capture and global hotkeys.

## Product intent

Vibecorder is a compact evidence capture tool for AI coding handoff:

- Video for motion, timing, audio, clicks, and reproduction steps
- Screenshots for static visual states
- Dictation/transcription for intent and explanation
- Agent-ready copy/export flows

Do not merely clone Snipping Tool. Match its core capture convenience while preserving Vibecorder's voice/video/prompt advantages.

## Required adaptive states

Implement adaptive layout/window sizing approximately as follows:

1. Compact setup mode: **380 × 240**
2. Expanded setup/settings mode: **380 × 480**
3. Video review mode: **380 × 512**
4. Snip review mode: **380 × 560**
5. Compact setup plus recovery banner: **380 × 304**
6. Expanded setup plus recovery banner: **380 × 504** with the current reduced settings content; this may need to grow when unimplemented snip/output controls are added

Resize the BrowserWindow or adapt internal layout according to state. Do not leave large blank regions. Slight dimensional adjustments are acceptable if needed for readability, DPI behavior, or platform constraints.

Compact setup is the default. Capture settings expand/collapse through a persistent disclosure control; remember the user's expanded/collapsed preference.

## Setup mode requirements

1. Split the primary capture action into two equal hero buttons:
   - New recording, red/video styling
   - New snip, blue/scissors styling

2. Keep compact setup limited to frequent actions: capture type, repeat last capture, capture-settings disclosure, concise hints, and status. Put lower-frequency configuration inside the expandable Capture settings section.

3. Include snip configuration in the expandable section:
   - Rectangular
   - Freeform
   - Window
   - Fullscreen
   - Delay: no delay, 1 second, 3 seconds, 5 seconds

4. Preserve video configuration in the expandable section:
   - Microphone/system audio toggles
   - Microphone selection, permission, and refresh
   - Frame-rate selection
   - MP4/WebM/Both output selection

5. Include Repeat last capture:
   - Repeat the most recent capture type and geometry
   - For video, repeat the last video region
   - For rectangular snip, repeat the last rectangle
   - Disable or explain when no compatible previous capture exists

6. Expose global hotkeys through a compact keyboard/options popover. Do not consume permanent layout space with hotkey settings.

## Snip capture requirements

Implement at minimum rectangular screenshot capture in the first production pass. Architect for freeform, window, fullscreen, and delayed capture even if those modes are implemented later.

Correctly handle:

- Multiple monitors
- Negative screen coordinates
- Mixed DPI scaling
- Fractional display scaling
- Screen bounds changing between capture sessions
- Canceling with Escape
- Very small or invalid selections

Save the unmodified original capture separately from any annotated output.

## Snip review requirements

After a snip exists, switch to snip review mode and show:

1. Real screenshot preview scaled to fit while preserving aspect ratio
2. Annotate action that opens the large precision editor
3. Save as
4. Open folder
5. Copy image
6. Agent bundle
7. Dictation and editable instructions
8. Collapsed final prompt preview
9. Copy Agent Prompt

Copy image should place actual image data on the clipboard where the platform supports it, not only a file path.

For Snipping Tool parity, copy a new snip to the clipboard automatically by default. Provide a setting to disable auto-copy. If the user annotates afterward, copying or completing annotation should replace the clipboard contents with the annotated image.

## Annotation requirements

Implement annotation progressively if needed, but design the architecture for it now:

- Pen
- Highlighter
- Eraser
- Crop
- Ink colors
- Undo annotation
- Clear annotations

Important behavior:

- Preserve the original image.
- Annotated output should be a separate derived image or losslessly reversible annotation layer.
- Save/copy/export should use the annotated version after edits.
- Do not destroy annotation state merely because the user switches tools.
- Store annotations as resolution-independent vector/layer data where practical.
- Render annotations at the original image resolution when copying, saving, or exporting.
- The compact snip review may support simple rough quick markup, but it must not be the only editing surface.
- Provide an **Annotate** action that opens a larger temporary editor for precise work.
- The large editor should fit-to-window by default and support 100% zoom, zoom in/out, and panning.
- The large editor should provide Save as, Copy image, Agent bundle, and Done actions.
- Closing or completing the large editor returns to compact snip review with the updated annotated thumbnail.
- Do not automatically open the large editor for every snip by default; quick copy/paste must remain fast. An auto-open preference may be added later.

## Video review requirements

Preserve and compactly present existing video behavior:

- Real video preview
- Save as
- Open folder
- Retry conversion when needed
- Copy video file
- Agent bundle
- Dictation and editable instructions
- Collapsed final prompt preview
- Copy Agent Prompt

The review header should offer compact + Video and + Snip actions so users can capture additional evidence without returning through the full setup state.

## Crash recovery

Recovery must cover both videos and screenshots where practical.

- Show a slim non-destructive recovery banner when recoverable captures exist.
- Review opens a larger recovery dialog.
- Discard requires explicit confirmation.
- Preserve partial video assets and original screenshot assets whenever possible.
- Do not delete temporary capture data merely because the user chooses Later.

## Agent prompt and bundle behavior

Generated prompts must accurately describe the evidence type:

- Video file path, duration, dimensions, and audio/transcript context when available
- Screenshot file path, dimensions, and annotation status when available
- Clear warning if copy does not attach or upload the media automatically

Agent bundles should eventually support mixed evidence:

- Videos
- Screenshots
- Annotated derivative images
- Transcript
- Final prompt
- Metadata
- Relevant extracted video frames

## Window shell requirements

- Frameless dark compact HUD
- Custom draggable titlebar
- Minimize/close IPC controls
- No default application menu
- Keyboard-accessible controls and visible focus states
- Opaque fallback if transparent frameless rendering is unreliable
- Text areas remain selectable/editable

## Packaging and regression requirements

Do not regress existing packaging fixes:

- Keep distinct NSIS and portable artifact names.
- Keep `disableAsarIntegrity: true` unless the upstream packaged-renderer issue is fixed and verified.
- Update smoke tests for critical new UI element IDs and state behavior where practical.
- Verify both source-launched and packaged Windows builds.

## Suggested implementation order

1. ~~Rectangular snip capture, save, real preview, copy image~~
2. ~~Adaptive setup/video/snip layout states~~
3. Repeat last capture and global hotkeys
4. ~~Recovery integration for screenshots and videos~~ (video recovery implemented; snips are atomic enough that partial-snip recovery is not currently a separate workflow)
5. Large annotation editor, zoom/pan, and annotation tools
6. Freeform/window/fullscreen/delay polish
7. Mixed-media agent bundles and optional WebM output
