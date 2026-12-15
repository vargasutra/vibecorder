# Vibecorder Feature Requests

This document lists proposed features, organized by how directly they improve the intended workflow: recording a visual problem, explaining it by voice, and handing both the video and instructions to an AI coding agent. Completed items are retained with implementation status so the original priorities remain visible.

## Highest priority

### 1. Crash recovery on next launch — implemented in v0.4.0

Vibecorder now scans temporary recording folders for incomplete sessions at startup. If recoverable video data exists, the compact HUD shows a recovery banner with:

- Best-effort ffmpeg finalization/conversion
- Automatic save into the normal recordings folder with a `Recovered-Vibecorder` filename prefix
- Normal video-review actions after recovery, including Open folder
- Confirmation-based discard for unwanted temporary recovery data

This is especially important after a system crash, power loss, or unexpected application termination. Recovery remains best-effort because severe crashes can truncate critical video data.

### 2. Copy video file button — implemented

The compact video-review state includes a **Copy video file** action that places the finalized MP4 on the Windows file-drop clipboard. It can then be pasted into Explorer or compatible chat/file tools independently of **Copy Agent Prompt**.

### 3. Agent-ready bundle export — implemented

The **Agent bundle** action creates a timestamped export folder and sibling zip archive under `DocumentsVibecorder Agent Bundles` containing:

- The final MP4 video or PNG screenshot
- The generated prompt as `prompt.md`
- The dictated/transcribed or manually edited instructions as `instructions.txt`
- First/middle/last extracted video frames where applicable
- Metadata such as capture type, resolution, duration, paths, warnings, and export time

This supports chats that accept archives or images but not video, and makes visual evidence portable across agent tools.

### 4. Repeat last region — implemented

Add a **Repeat last recording area** option.

This should reuse the most recent successful screen rectangle so the user does not need to redraw the same selection after a failed or incomplete take.

### 5. Global hotkeys — implemented

Add configurable keyboard shortcuts for common actions:

- Start a new recording
- Pause/resume recording
- Stop recording
- Mark an important moment
- Cancel selection

Hotkeys should be removable or configurable because they can conflict with other applications.

### 6. ~~Optional WebM export~~ — implemented

Add an output-format choice:

- MP4 only
- WebM only
- Both MP4 and WebM

MP4 should remain the default because it is broadly compatible, but WebM may work better with some AI chat or browser-based video-processing pipelines.

## High value

### 7. Mark important moments during recording — implemented

The floating recording controls include a **Mark** button, and the configurable global shortcut defaults to Ctrl+Shift+M. Marks use the recorder's pause-aware elapsed timestamp rather than wall-clock time, so paused periods do not shift the references.

The generated prompt includes the marked moments, for example:

```text
Important moments: 0:12, 0:38, 1:04
```

The control bar shows the running mark count, and video agent-bundle metadata includes the raw millisecond timestamps. Marks are also written into best-effort recovery metadata so a crash does not inherently discard them.

This helps an AI agent focus on the most important parts of a longer video.

### 8. Microphone level meter — implemented

A small live input-level meter is available before and during recording:

- Capture settings includes a thin mic level bar beneath the microphone controls whenever microphone recording is enabled, using the same audio processing constraints as the real recording.
- The meter uses decibel-scaled levels with attack/decay smoothing so normal speech is easy to distinguish from silence.
- While recording, the floating control bar shows a slim live level strip driven by the actual capture pipeline, so silent or failed microphone input is visible mid-recording.
- While dictating a prompt, the prompt card shows a live level strip computed from the captured dictation audio itself.
- The monitor stream only runs while capture settings is expanded and microphone recording is enabled; it stops automatically when a recording starts.

This helps the user confirm that the selected microphone is working before they waste time recording silent narration.

### 9. Simple trimming — declined

Declined by the owner: recordings already have a manual stop button, re-recording a take is cheap, and trimming pulls Vibecorder toward video-editor territory, which is out of scope for a capture-and-handoff tool. Do not re-propose unless the owner asks.

### 10. Countdown before recording — declined

Declined by the owner: waiting on a timer slows down the capture workflow. The existing snip delay option remains available for screenshots specifically, but a pre-recording countdown is not wanted.

### 11. Cursor highlight and click indicator — declined

Declined by the owner: the current recordings already serve the workflow well, and the owner prefers keeping Vibecorder super simple. Note for any future reconsideration: cursor highlighting alone is feasible with pure Electron, but click/key indicators require a native global-input-hook dependency and raise privacy concerns (displaying typed keys), which is a large complexity cost for this app.

### 12. Prompt templates — partially implemented

The owner's primary need behind this item is implemented and since expanded into a full handoff redesign: a persisted **Handoff** mode toggle switches the prompt between **Local agent** (includes the capture file path) and **Cloud chat** (omits the path, states the capture arrives as a separate attachment). **Copy Agent Prompt** is a one-click handoff: for snips it copies prompt text and the PNG image in a single multi-format clipboard write; for videos the text references the agent-consumable WebM path in local mode. The secondary handoff button adapts to the evidence type — **Copy dictation** for snips, **Zip bundle** for videos — and zip creation copies the zip itself to the clipboard.

Still open if the owner wants it: selectable prompt templates for common use cases:

- Bug report
- Feature request
- Explain this behavior
- Compare expected and actual behavior
- Before/after regression report
- Audio/video synchronization issue

Templates should remain editable before copying.

## Additional useful ideas

### 13. Recording time and file-size estimate

Show elapsed time and approximate current file size while recording.

This helps the user avoid accidentally creating very long or very large recordings.

### 14. Audio monitoring/test button

Add a small microphone test that records a few seconds and plays it back or reports whether speech was detected.

### 15. Session metadata file

Save a small metadata file beside each recording containing:

- Recording date/time
- Duration
- Resolution
- Frame rate
- Audio options used
- Warnings
- Application version
- Selected microphone name, if available

This can help future debugging and agent handoff.

### 16. Safe mode

Add a troubleshooting mode that uses more conservative capture settings, such as:

- Lower frame rate
- No system audio
- No microphone audio
- Reduced hardware acceleration where controllable
- Smaller capture scale

This would help isolate unstable graphics, audio, or capture-driver behavior.

### 17. Privacy tools

Optional privacy features could include:

- Blur selected parts of the capture after recording
- Warn before recording the full screen
- Exclude password-manager or sensitive windows where technically possible

These are more complex and should be considered carefully before implementation.

### 18. Automatic cleanup controls

Add user-controlled cleanup settings for old temporary files and recovered sessions.

Examples:

- Keep temporary sessions for 7 days
- Delete temporary files after successful save
- Ask before deleting anything

Automatic deletion should never happen without a clear setting or confirmation.

## Recommended implementation order

The most useful first batch would be:

1. ~~Crash recovery on next launch~~ — implemented in v0.4.0
2. ~~Copy video file button~~ — implemented
3. ~~Agent-ready bundle export~~ — implemented
4. ~~Repeat last region~~ — implemented
5. ~~Global hotkeys~~ — implemented
6. ~~Optional WebM export~~ — implemented

The remaining features most directly support the core purpose of Vibecorder: quickly showing an AI coding agent exactly what happened and what the user wants changed.
