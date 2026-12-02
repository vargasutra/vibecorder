# Vibecorder Features

This document describes the features currently implemented in Vibecorder.

## Core workflow

- Guided three-step interface: configure recording, preview/save the result, then dictate and copy an agent prompt.
- Snipping Tool-style desktop region selection with a draggable rectangle.
- Recording preview inside the application after capture finalizes.
- Automatic MP4 copy saved under the user's `Videos\Vibecorder` folder.
- **Save as…** and **Open folder** actions for completed recordings.
- One-click prompt copying to the Windows clipboard.

## Screen selection and capture

- Multi-monitor aware region selection.
- Rectangles can span monitor boundaries; affected monitors are captured and composited into one output video.
- Windows display-scaling/DPI differences are accounted for when mapping screen coordinates to captured pixels.
- Selection cancellation with **Esc** or right-click.
- Minimum selection-size validation prevents accidental tiny recordings.
- Configurable capture frame rate: 15, 20, 24, or 30 fps, with 20 fps as the default.

## Recording controls

- Floating always-available control bar during recording.
- Pause, resume, and stop controls with elapsed-time/status feedback.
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
- Audio failures are non-fatal: video recording continues and the user is shown a warning after capture.

## Video encoding and file handling

- Direct MP4 recording when the Chromium `MediaRecorder` implementation supports a suitable MP4/H.264 format.
- WebM capture with automatic H.264/AAC MP4 conversion through bundled `ffmpeg` when direct MP4 is unavailable.
- Recording chunks are streamed continuously to disk instead of being held only in memory.
- Temporary capture files are retained when conversion or automatic saving fails.
- Retry action is available for failed MP4 conversion.
- Odd-sized captures are normalized to even dimensions during MP4 conversion for codec compatibility.
- Completed recordings include duration, format, save path, conversion state, and warning metadata in the application state.

## Dictation and transcription

- Post-recording voice dictation through the selected microphone.
- Dictation is independent of the screen-recording audio toggles.
- Local speech-to-text with Whisper through Transformers.js/ONNX Runtime.
- Default model: `Xenova/whisper-tiny.en` for a small, fast first download.
- Alternative Whisper models can be selected with the `VIBECORDER_WHISPER_MODEL` environment variable.
- Dictation audio is saved as a WAV file before transcription is attempted.
- Failed transcription does not erase existing typed or transcribed instructions.
- Retry transcription is available for preserved WAV files.
- Successful transcription is appended to the editable instruction text instead of replacing it.
- Users can type or edit instructions manually at any time.

## Agent prompt handoff

- Automatically generated prompt preview combines the user's instructions with the local MP4 path.
- Prompt text explicitly states that copying/pasting text does not upload, transfer, or attach the video by itself.
- Clipboard copy is validated so empty prompts are not copied.
- Designed for agent chats where the user pastes text first and attaches the MP4 separately when supported.

## Resilience and error handling

- Canceling a selection returns to the main window without creating a recording.
- Missing microphones disable or constrain microphone selection where detectable.
- Missing microphone permission does not prevent video-only or system-audio recording.
- Missing system-audio loopback does not abort capture.
- Recorder-window and capture errors are surfaced in the main interface.
- Partial capture paths are reported when finalization fails.
- Automatic-save failures preserve the temporary MP4 path and prompt the user to use **Save as…**.
- Single-instance behavior prevents multiple independent recorder sessions from conflicting.

## Privacy and local processing

- Recordings remain local files unless the user explicitly copies or attaches them elsewhere.
- Dictation transcription runs locally after the Whisper model has been downloaded.
- No cloud transcription service is required.
- The first transcription can take longer because the selected Whisper model must be downloaded and cached.
- Renderer pages use a restrictive content-security policy, context isolation, and no renderer Node integration.

## Windows packaging and verification

- Windows NSIS installer output: `Vibecorder-Setup-0.1.0-x64.exe`.
- Windows portable output: `Vibecorder-Portable-0.1.0-x64.exe`.
- Installer and portable artifacts use distinct filenames.
- Bundled `ffmpeg` is unpacked from the ASAR archive so the main process can execute it.
- Smoke tests cover JavaScript syntax, required renderer files, geometry helpers, WAV decoding/resampling, bundled ffmpeg, ONNX Runtime presence, prompt disclaimers, and packaging regression settings.
- Windows packaging currently skips electron-builder's ASAR-integrity resource embedding because that step produced a packaged executable whose renderer crashed during validation.

## Current boundaries

- Windows 10/11 is the supported target platform.
- System-audio capture depends on Windows/Chromium loopback availability.
- The copied prompt does not automatically upload or attach the MP4 to an external chat.
- The application is not currently code-signed, so Windows or antivirus software may show trust prompts for packaged executables.
- Whisper model download requires network access on first use or when switching to an uncached model.
