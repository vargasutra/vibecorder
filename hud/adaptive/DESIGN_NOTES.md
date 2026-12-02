# Adaptive HUD Design Notes — Video + Snip

This is the second adaptive HUD concept. It revises the earlier video-only design after recognizing an important product fact: users often need a screenshot, not a video. If Vibecorder is the visual evidence tool for AI coding handoff, it should handle both motion evidence and still-image evidence instead of forcing the user back to Snipping Tool.

## Product direction

Vibecorder should become a compact **visual evidence capture tool** for AI-assisted development:

- Use **video** when motion, timing, audio, clicks, or reproduction steps matter.
- Use a **snip** when a static visual state is enough.
- Dictate or type the explanation once.
- Copy or export the evidence in a form an AI coding agent can use.

This is not a clone of Snipping Tool. Snipping Tool compatibility is the baseline expectation; the differentiator is voice, transcription, agent-ready prompts, video, recovery, hotkeys, and export bundles.

## Design goal

Keep the default interface compact and tool-like. Do not show every capability at once. The HUD should adapt around the current job:

1. Choose capture type
2. Capture
3. Review or annotate
4. Explain
5. Hand off

## Recommended adaptive dimensions

These are visual design targets, not hard implementation limits:

| State | Target size | Purpose |
| --- | ---: | --- |
| Setup/idle, compact | **380 × 240** | Choose recording or snip quickly |
| Setup/idle, settings expanded | **380 × 480** | Configure snip, audio, frame rate, and format |
| Video review | **380 × 512** | Preview video and prepare agent handoff |
| Snip review | **380 × 560** | Annotate/copy/save image and prepare handoff |
| Compact setup + recovery banner | **380 × 296** | Recovery alert without hiding capture actions |
| Expanded setup + recovery banner | **380 × 536** | Recovery alert plus full capture settings |

The compact setup state is the default because screen real estate is the core constraint. Capture settings should persistently expand/collapse rather than disappearing after every use. The snip review state is taller because an image needs enough vertical space to be useful. It should expand only after a snip exists; it should not permanently occupy that space.

The large markup editor is intentionally **not a fixed HUD size**. It should open only when needed and size itself to the available monitor space, commonly around 70–85% of the work area while preserving comfortable margins. It must support Fit and 100% zoom rather than forcing every image into one fixed rectangle.

## Setup mode

The former single large red recording button is split into two equal primary actions:

- **New recording** — red/video affordance
- **New snip** — blue/scissors affordance

This communicates the two capture types immediately and avoids hiding snipping behind a mode dropdown.

Compact setup mode includes only the frequent capture actions:

- New recording
- New snip
- Repeat last capture
- Capture settings disclosure
- Brief cancellation/hotkey help
- Status footer

Expanding **Capture settings** reveals the set-and-adjust controls:

- Rectangular / Freeform / Window / Fullscreen snip mode
- Snip delay: none / 1 / 3 / 5 seconds
- Microphone and system-audio switches for video
- Microphone selection and refresh
- Frame-rate selection
- MP4 / WebM / Both output selection

This is the most important small-screen decision in the design: advanced capture configuration is available in one click, but it does not permanently consume vertical space. The expanded/collapsed preference should persist.

## Snip review mode

After a screenshot exists, the HUD changes shape and shows a compact review card:

- Real image preview scaled to fit
- Annotate button for the large editor
- Quick markup tool strip for simple rough annotations
- Pen / highlighter / eraser / crop affordances
- Ink colors
- Undo annotation
- Clear annotations
- Save as
- Open folder
- Copy image
- Agent bundle

The most important action is **Copy image** because a screenshot is often pasted directly into chat. For Snipping Tool parity, a new snip should be copied to the clipboard automatically by default, with a setting to disable that behavior. If the user annotates afterward, completing or copying from the editor should replace the clipboard contents with the annotated image. **Agent bundle** is the more robust handoff path when a file, metadata, prompt, transcript, and extracted context are needed.

The mockup uses a stylized image preview only because it is a static design artifact. Production should render the real capture, scaled to fit while preserving aspect ratio.

The quick markup strip is useful for rough circles, arrows, and highlights. It is not sufficient for precise annotation of a large screenshot, which is why the large editor exists.

## Video review mode

The video review state remains similar to the first adaptive design:

- Compact preview
- Save as / folder
- Copy video
- Agent bundle
- Dictate/type instructions
- Collapsed final-prompt preview
- Copy Agent Prompt

The review header now includes both **+ Video** and **+ Snip** so the user can collect additional evidence without returning through a large setup screen.

## Snipping Tool feature coverage

The design accounts for the core Snipping Tool feature set:

- New capture
- Rectangular mode
- Freeform mode
- Window mode
- Fullscreen mode
- Delay
- Copy image
- Save image
- Pen
- Highlighter
- Eraser
- Crop
- Ink color selection
- Undo/clear annotations
- Compact always-available capture entry point

Some classic Snipping Tool menu items are intentionally represented differently:

- **Options** belongs in the keyboard/options popover or settings dialog.
- **Share/email** is intentionally omitted because the target workflow is AI handoff, not email.
- Image format selection can be handled by the Save As flow rather than adding another permanent setup control.

## Large screenshots and annotation interaction models

A full-screen or multi-window screenshot cannot be both fully visible and precisely editable inside a 380 px-wide HUD. Those are conflicting goals. The design should separate **quick review** from **precision markup**.

### Option A — always scale the image into the HUD

The image uses fit-to-rectangle scaling inside the compact snip review state.

Advantages:

- Smallest and most predictable interface
- Fast copy/save workflow
- No extra window management
- Good enough for recognizing the screenshot and copying it immediately

Disadvantages:

- Full-screen text becomes too small to read
- Precise drawing is difficult because pointer movement is magnified by the scale factor
- Crop and detailed erasing are frustrating

Verdict: **required, but not sufficient**. This should be the default quick-review behavior.

### Option B — stretch or resize the HUD around the image

The main HUD grows according to the image dimensions or aspect ratio.

Advantages:

- One-window mental model
- Larger images become easier to inspect

Disadvantages:

- The HUD can suddenly become huge and cover the very content the user is working with
- Window position and size become unpredictable
- A large screenshot would permanently disrupt the compact tool identity
- Returning to compact mode becomes awkward

Verdict: **do not use as the default**. At most, allow a user-controlled modest expansion.

### Option C — expand the same window into editor mode

The HUD itself temporarily becomes a larger editor window.

Advantages:

- No separate window lifetime to manage
- Clear transition from review to editing

Disadvantages:

- Sudden resizing/repositioning can feel unstable
- The compact HUD cannot remain visible as a small control surface
- Large editor layouts and compact HUD layouts have different needs

Verdict: **acceptable fallback**, especially if multiple windows prove difficult. Not the first choice.

### Option D — open a separate on-demand markup editor window

The compact HUD stays compact. Clicking **Annotate** opens a larger temporary editor window with zoom, pan, tools, and direct copy/save/bundle actions.

Advantages:

- Best use of available screen space only while editing
- Supports Fit, 100% zoom, zoom in/out, and panning
- Much better precision for large screenshots
- Editor can close independently and return the user to the compact HUD
- Matches the familiar Snipping Tool editing model without permanently copying its size

Disadvantages:

- More implementation complexity because the app manages another window or view
- Users must understand when the editor opens

Verdict: **recommended default for precise markup**.

### Option E — fullscreen overlay editor

After snipping, the image opens in a fullscreen translucent editing surface with a floating toolbar.

Advantages:

- Maximum editing space
- Can show the image almost native size on the same monitor
- Potentially the best precision experience

Disadvantages:

- Most complex multi-monitor/DPI implementation
- Can feel disorienting or heavy for small screenshots
- Higher risk of focus, escape, always-on-top, and accidental-capture bugs
- Overkill when the user only wants to paste a screenshot quickly

Verdict: **possible later power mode**, not the initial design.

## Recommended large-image behavior

Use a hybrid of Option A and Option D:

1. After capture, always show the image fitted inside the compact snip review rectangle.
2. If the user only needs the image, they can immediately use **Copy image**, **Save as**, or **Agent bundle**.
3. The user may make simple rough annotations in the compact preview if quick markup is implemented.
4. Clicking **Annotate**, double-clicking the preview, or choosing a precision tool opens the larger editor.
5. The editor opens fit-to-window by default and provides 100% zoom, zoom controls, and panning.
6. Annotations should be stored as resolution-independent vector/layer data, not baked into the tiny preview scale.
7. Saving/copying/exporting renders annotations at the original image resolution.
8. Closing or completing the editor returns to the compact snip review with the updated annotated thumbnail.
9. Do not automatically open the large editor for every snip; that would slow down quick copy/paste workflows. A future setting can offer auto-open for users who annotate almost every capture.

This preserves the compact HUD while acknowledging a simple truth: precise drawing needs space.

## How the six original priority features fit

### 1. Crash recovery

A slim amber banner appears only when recoverable captures exist. It covers both videos and screenshots. Recovery review should happen in a larger dialog because destructive discard decisions need room and explicit confirmation.

### 2. Copy video file

Visible in video review mode only.

### 3. Agent-ready bundle export

Visible in both video and snip review modes. The bundle concept should support mixed evidence eventually: video, screenshots, transcript, prompt, metadata, and selected frames.

### 4. Repeat last region

Presented as **Repeat last capture**. It should repeat the most recent capture type and geometry. If the last capture was video, it records the last video region; if it was a rectangular snip, it snips the same rectangle.

### 5. Global hotkeys

The setup heroes show example hotkeys. A titlebar keyboard button can open a compact popover for viewing and configuring shortcuts.

### 6. Optional WebM export

The MP4/WebM/Both control remains in setup. It is relevant only to video, but it is compact enough to keep visible for now.

## Important design tradeoffs

### Why not exactly copy Snipping Tool's tiny toolbar?

Snipping Tool can be extremely small because it mostly captures images. Vibecorder must also handle audio devices, video settings, dictation, recovery, and agent handoff. A literal 400 × 110 interface would hide too much and make ordinary use slower.

The compact setup state still is not as tiny as Snipping Tool's toolbar, but at roughly **380 × 240** it is small enough to behave like a capture strip rather than a control panel. The realistic target is **small enough that the user does not feel the need to close it**, with advanced settings hidden behind progressive disclosure.

### Why split the hero button evenly?

Recording is not the only primary workflow anymore. If snipping is hidden behind a dropdown, the user will continue opening Snipping Tool out of habit. Equal visual weight teaches that both capture types are native.

### Why does snip review become taller?

A screenshot cannot be reviewed or annotated meaningfully in a tiny strip. The interface should change shape only after content exists. This is better than permanently allocating blank preview space.

### Why keep Dictate in snip mode?

A screenshot alone often lacks intent. The important sentence might be “this spacing is wrong” or “this should not be visible.” Dictation is one of Vibecorder's major advantages over Snipping Tool and should remain available for both media types.

## Implementation cautions

- Do not force precise annotation into the compact HUD. Keep quick review compact, but open the larger temporary editor for precision markup.
- Use a real image canvas/preview with correct device-pixel-ratio scaling.
- Screen coordinates must account for multi-monitor layouts, negative coordinates, mixed DPI scaling, and fractional scaling.
- Rectangular capture is the minimum viable mode. Freeform and window capture are more complex and can be phased.
- Annotation should preserve the unmodified original separately. Save/copy should use the annotated output, while the original remains available for recovery or re-editing.
- Copy image should put image data on the clipboard where possible, not merely copy a file path.
- Copy video should copy the file object/path in whatever form Windows/Electron supports reliably.
- Text areas must remain selectable/editable even if the HUD shell disables selection elsewhere.
- Do not use one-click destructive recovery actions.
- Keep the opaque fallback for systems where transparent frameless Electron windows render poorly.

## Suggested implementation phases

### Phase 1 — screenshot parity foundation

- Dual capture buttons
- Rectangular snip capture
- Save/copy image
- Snip review state
- Real image preview
- Include screenshot path in generated prompt

### Phase 2 — adaptive HUD and workflow

- Adaptive window sizing
- Repeat last capture
- Global hotkeys
- Video/snip mini-actions in review mode
- Crash recovery for both capture types

### Phase 3 — annotation

- Fit-to-window large editor
- Pen, highlighter, eraser
- Ink colors
- Undo/clear
- Crop
- Zoom and pan
- Preserve original plus annotated output
- Render annotations at original image resolution

### Phase 4 — advanced snip modes and bundles

- Freeform, window, fullscreen capture
- Delayed capture polish
- Mixed-media agent bundles
- Extracted video keyframes
- Optional WebM output
