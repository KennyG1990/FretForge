# FretForge — North Star & System Architecture

> **North Star:** *Learn guitar by playing guitar — honest, deterministic offline feedback plus an interactive studio that turns any user-owned audio recording or static tab into a living, audible, moving practice highway.*

## Core Mission & Invariants
1. **Offline-First & Private by Default:** Core tuning, note/chord recognition, song transcription, curriculum, and progress persistence run 100% locally (`crates/fretforge-dsp` compiled to native + `wasm32-unknown-unknown` inside Web Audio `AudioWorklet`). Zero external telemetry, zero default raw audio uploads, zero paywalls.
2. **Honest Deterministic Feedback:** Scoring never uses LLMs or fake animations. Silence, noise, clipping, and app playback bleed never auto-pass (`playbackGateActive` lockout). Ambiguous detections surface explicitly as `Uncertain`; audio alone never falsely claims physical fingering (`fingeringUnverified: true`).
3. **Interactive Practice Over Static Paper (`FF-15` & Standard Notation):** Static guitar tabs and sheet music are silent paper. FretForge converts user-owned audio files (`.mp3`, `.wav`, `.ogg`, `.flac`, `.m4a`, such as Suno creations), ASCII guitar tablature, MIDI (`.mid`), and MusicXML (`.xml` / `.musicxml`) into an editable, audible, **0–100% speed- & volume-controlled** 6-lane `TabHighway` and synchronized **Treble Clef (`8vb`) Standard Musical Notation** view—with one-click MusicXML export plus built-in lessons (`L07`–`L09`) and an interactive **Notation Trainer** for learning to read sheet music.

## FF-15 Multi-Track Song / Tab Import Architecture & Honest Boundaries
- **Fast Offline Multi-Track Audio-to-Tab (WASM, Zero Install):** Decodes full user-owned audio via `AudioContext.decodeAudioData`, optionally applies Stereo Sides (`L - R`) to attenuate center-panned vocals/kick/bass in full-band mixes, and executes `ff_transcribe_run` in Rust WASM across the entire track to populate separate selectable `SongTrack[]` tracks:
  - Autocorrelation BPM estimator (`60–180 BPM`).
  - **Lead Guitar / Solo:** STFT Spectral HPSS harmonic masking + locally-whitened harmonic comb (`k = 2..=16` overtone suppression) + Viterbi DP fretboard placement.
  - **Rhythm Chords:** Log-compressed 8192-point FFT harmonic-suppressed chroma progression scorer across 24 major/minor chord templates with explicit `uncertain` tagging (`confidence < 0.72`).
  - **Bass Line:** Sub-58 MIDI whitened harmonic comb extractor.
- **Local AI 6-Stem Studio (`127.0.0.1:4174`, 100% Local Free Neural Separation):** Companion sidecar (`scripts/ai_studio_server.py`, started automatically by `launch_fretforge.bat`) running Meta's `htdemucs_6s` + Spotify's `Basic Pitch` (`nmp.onnx`) locally to isolate real `guitar`, `backing_no_guitar`, `bass`, `vocals`, `drums`, and `full` stems plus separate MIDI/tab tracks, saved across sessions in browser IndexedDB (`audioBlobStore.ts`).
- **Score Importers & Editor:** ASCII 6-line tab parser, pure-TS binary MIDI parser (Format 0/1 with track selection), MusicXML `DOMParser`, and interactive per-event editor (`string`, `fret`, `startBeat`, add/delete).
- **Platform Boundaries (Why Spotify / YouTube ripping are NOT bundled):**
  - **Spotify** streams are encrypted with Widevine DRM; ripping violates DRM laws and Spotify Terms of Service.
  - **YouTube** audio extraction violates YouTube ToS and breaks client-side offline portability.
  - **Supported alternative:** Upload any local audio file you own (e.g., Suno `.mp3`/`.wav` downloads) or paste/upload ASCII tabs, `.mid`, or `.xml`/`.musicxml`, plus optionally attach a YouTube reference link in the Import Studio for side-by-side play-along.

## Authoritative Repo Map & Milestones
- **Specs & Requirements:** [docs/REQUIREMENTS.md](REQUIREMENTS.md) (`FF-01`–`FF-22`), [docs/ARCHITECTURE.md](ARCHITECTURE.md), [docs/UI-REFERENCE.md](UI-REFERENCE.md), [docs/VALIDATION.md](VALIDATION.md), [docs/ROADMAP.md](ROADMAP.md)
- **Live Planning & Governance:** [PROJECT-ADAPTER.md](../PROJECT-ADAPTER.md), [BACKLOG.md](../BACKLOG.md), [CAPABILITY-MAP.md](../CAPABILITY-MAP.md), [docs/WORK-LOG.md](WORK-LOG.md), [SESSION-HANDOFF.md](../SESSION-HANDOFF.md)
- **Evidence Artifacts:** [evidence/m0-dsp-benchmark.json](../evidence/m0-dsp-benchmark.json), [evidence/e2e-browser-report.json](../evidence/e2e-browser-report.json), `evidence/screenshots/*.png`
- **Launch:** Run [launch_fretforge.bat](../launch_fretforge.bat) (`http://127.0.0.1:4173`).

| Milestone | Scope | Current Status |
|---|---|---|
| **M0 Feasibility** | `FF-01`, `FF-02`, `FF-03`, `FF-16` | **PARTIAL** (Desktop Rust DSP, WASM AudioWorklet, Chrome WAV E2E **VERIFIED**; physical guitar & Android Oboe device tests remain) |
| **M1 MVP** | `FF-04`, `FF-05`, `FF-06`, `FF-10`, `FF-18`, `FF-19`, `FF-22` | **PARTIAL** (Offline web app, Course 1, persistence, UI/screenshots **VERIFIED**; real-guitar walkthrough, Android device & `FF-22` video audit remain) |
| **M2 Beginner Product** | `FF-07`, `FF-08`, `FF-09`, `FF-11`, `FF-12`, `FF-20`, `FF-21` | **PARTIAL** (Chords benchmark, metronome, 6-lane highway, adaptive drill, schema validator, catalog **VERIFIED**; live guitar human benchmark remains) |
| **M3 Expansion** | `FF-13`, `FF-14`, `FF-15`, `FF-17` | **In Progress (`FF-15` Desktop/Web)** — `FF-15` audio-to-tab, score importers & audible TabHighway built; `FF-13/14/17` deferred |
