# Vibecorder website to-do handoff

This handoff summarizes the recommended website updates for `vibecorder.app` after the Vibecorder 0.6.1 release.

> **Status update:** these recommendations have now been implemented. GitHub Release `v0.6.1` is published, the live site links to it, the Whisper/privacy/FAQ/download sections are present, the shortcut spacing bug is fixed, SEO/Open Graph metadata exists, and SHA-256 hashes are published. The remaining polish item is optional: make **Download installer** and **Download portable** link directly to their respective release assets rather than both linking to `/releases/latest`. The rest of this document is retained as the original implementation checklist/reference.

---

## 0.7.0 update notes (unreleased — apply when 0.7.0 ships)

The capture-handoff UX was redesigned after 0.6.1. When 0.7.0 is released, the website should be updated to describe the new workflow. The key changes:

- **Copy Agent Prompt is now the one-click handoff.** In **Cloud chat** mode (new persisted Handoff toggle in the review panel) it creates a zip containing the capture, a bundle-aware `prompt.md`, `instructions.txt`, metadata, and extracted video frames, then copies the zip itself to the clipboard — one paste into a zip-capable chat (verified working with Grok) delivers everything. In **Local agent** mode it copies the prompt text, which is the complete local workflow because the agent reads the capture from the referenced file path.
- **Snips without instructions** skip zip creation entirely: the PNG is copied directly (and is in fact auto-copied the moment the snip is captured), so bare screenshots are a zero-click paste.
- **Copy dictation** copies just the user's raw words without prompt scaffolding.
- **WebM is now the default video format** because desktop agents consume WebM directly; MP4 is opt-in. Prompts reference the `.webm` path whenever one exists. This is a meaningful differentiator to mention: the videos Vibecorder produces are directly consumable by coding agents.
- The product positioning "voice-to-agent handoff" is now literally one click; the workflow section of the site should show: capture → dictate → click once → paste once.
- Fresh screenshots are in `docs/screenshots/` and inside `docs/vibecorder-web-handoff.zip`; the review shots (05/06) show the new Handoff toggle and two-button handoff row.

## Current site status

The site already looks clean, confident, and professional. The screenshots communicate the product well, and the existing structure is strong:

- Hero section
- Feature cards
- Workflow section
- Screenshots
- Shortcuts page
- Download section
- Buy Me a Coffee link
- MIT/open-source positioning
- SmartScreen/code-signing warning

The biggest problems are not visual. They are distribution and positioning issues.

---

## 1. Critical: download buttons do not currently download the app

All current **Download** buttons link to the GitHub repository:

`https://github.com/vargasutra/vibecorder`

That is only the source repository page, not the application download.

At the time this handoff was written, there were **no GitHub Releases** published for the repository. Visitors therefore cannot one-click download the actual installer.

### Required release step

Create GitHub Release `v0.6.1` and upload these two assets:

- `Vibecorder-Setup-0.6.1-x64.exe` — approximately 265 MB
- `Vibecorder-Portable-0.6.1-x64.exe` — approximately 230 MB

SHA-256 hashes:

```text
Vibecorder-Setup-0.6.1-x64.exe
866E1A3FE7E60161B3DB7A656A5688020079D681347DD760424C8AA0E379DBF9

Vibecorder-Portable-0.6.1-x64.exe
72C82D533E73FBE3F52BC39CAEF400BC36F4E8440D3E18390C62824464A4F9AF
```

GitHub Releases should be preferred over hosting the executables directly on the website because it is free, reliable, and keeps the binaries connected to the open-source project.

### Website download buttons

After the release exists:

- Main **Download for Windows** button should point to the installer asset or the latest release page
- Add a secondary **Portable** download link
- Keep **View on GitHub** as a separate repository link

Suggested stable release-page link:

`https://github.com/vargasutra/vibecorder/releases/latest`

Direct asset links can be used after the release assets are uploaded.

---

## 2. Make bundled offline Whisper a major selling point

The current feature card says:

> Local voice-to-text for instructions, so you can talk through a bug instead of typing it all.

That is accurate, but it undersells the feature.

The important differentiators are:

- Whisper is bundled inside the installer
- The bundled model is quantized and approximately 40 MB
- Dictation can work offline immediately
- No account is required
- No cloud transcription service is required
- There is no first-use model download for the default release build
- Audio and transcription remain local unless the user chooses to share them

### Suggested replacement feature card

**Offline Whisper dictation, built in**  
Talk through the bug instead of typing it. Vibecorder ships with a compact quantized Whisper model, so speech-to-text runs locally on your PC — no account, no cloud transcription, and no first-use model download.

### Suggested hero revision

Current hero copy:

> Record a region or snip a window, mark it up, then copy a prompt you can paste into any AI chat.

Stronger version:

> Record a region, snip a window, dictate what happened, mark it up, and copy an agent-ready prompt into any AI chat.

This integrates voice into the core workflow instead of treating it as a secondary feature.

---

## 3. Add a privacy/local-processing section

Suggested section heading:

### Your captures stay yours

Suggested copy:

> Vibecorder records, transcribes, annotates, and saves locally. Screenshots, videos, dictation audio, and prompts are not uploaded by Vibecorder — you choose what to paste or attach to your AI chat.

Useful bullets/badges:

- No account required
- No cloud transcription
- Offline Whisper model included
- MIT open source
- No subscription

These claims are accurate for the current application.

---

## 4. Improve the download section

Suggested structure:

### Download Vibecorder 0.6.1

**Recommended:** Windows installer — approximately 265 MB  
**Advanced:** Portable executable — approximately 230 MB

Both versions include the bundled offline Whisper dictation model.

Keep the existing warning:

> Not code-signed yet, so Windows may warn you. That is expected until a signing certificate is added.

Optionally add a small collapsible **Verify download** section with the SHA-256 hashes above.

---

## 5. Small site fixes

### Shortcuts page spacing

Current text appears as:

`BackspaceorDelete`

It should be:

`Backspace or Delete`

### Version visibility

The site should state the current version somewhere visible:

`Latest release: v0.6.1`

### Installer versus portable clarity

The current generic **Download for Windows** label is ambiguous once both formats are available. Recommended labels:

- **Download installer**
- **Download portable**

### SEO/social metadata

Suggested meta description:

> Vibecorder — Windows screen recorder and snipping tool with offline Whisper dictation for AI agents.

A social-share/Open Graph image would also be useful if the link is posted publicly. A simple hero-style image using the existing compact HUD screenshot would be enough.

---

## 6. Suggested marketing angle

The strongest positioning is:

> **A local-first capture tool for the AI-agent era.**

Vibecorder is not just a screen recorder. The unique workflow is:

1. Capture the visual problem
2. Speak the explanation
3. Whisper transcribes it locally
4. Annotate the evidence
5. Copy an agent-ready prompt or bundle

That is the key differentiator: **voice-to-agent handoff**.

---

## 7. Optional FAQ entries

### Does dictation use the cloud?

No. The default release build includes a quantized Whisper model and transcribes locally on your PC.

### Does Vibecorder require an account?

No.

### Does Vibecorder upload my recordings?

No. Recordings, screenshots, dictation audio, and prompts remain local unless you choose to paste or attach them somewhere else.

### Why is the installer large?

Vibecorder includes the Windows application runtime, video-conversion components, and a bundled offline Whisper speech-recognition model.

### Why does Windows warn about the installer?

The application is not currently code-signed. This is expected for unsigned software and does not itself mean the application is malicious.

---

## 8. Implementation checklist

- [x] Create GitHub Release `v0.6.1`
- [x] Upload `Vibecorder-Setup-0.6.1-x64.exe`
- [x] Upload `Vibecorder-Portable-0.6.1-x64.exe`
- [x] Update main download button to the real installer download or latest release page
- [x] Add a secondary portable download link
- [x] Add `Latest release: v0.6.1`
- [x] Replace the Whisper feature card with the stronger bundled/offline copy
- [x] Add the local/privacy section
- [x] Fix `BackspaceorDelete` spacing on the shortcuts page
- [x] Update SEO meta title/description
- [x] Consider adding an Open Graph social-share image
- [x] Optionally publish SHA-256 hashes in a verify-download details section
- [ ] Optional polish: link installer and portable buttons directly to their respective release assets instead of `/releases/latest`
