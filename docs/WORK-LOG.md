# FretForge work log

Append dated updates after each meaningful work session. Record completed actions, issue/PR/commit links, verification, blockers, and next eligible work. GitHub issues are the authoritative task state; do not mark features complete merely because planning or a mockup exists.

## 2026-12-06 — Planning import and project initialization
- Repository was empty and public, with write access. Visibility was left unchanged; no private workspace references were published.
- Initial README commit: c97ab79ddabc37fb00aedc4a3886c53189817c3c.
- Interface specification, agent instructions and HTML prototype: 68a1482cbc74ae9946945b04ca638be8b375a29f.
- Requirements, architecture, validation, roadmap and backlog: 97f24c9c0569765249b2e0fbeb7999cc498df766.
- Verified Git blob hashes against the original v0.2 archive: README (before adding tracking links), AGENTS, requirements, architecture, validation, backlog, UI reference and prototype matched exactly. Roadmap intentionally expanded to cover FF-18 through FF-22.
- Created and read back all 22 open feature issues (#1–#22), preserving requirement IDs, scope, dependencies and acceptance criteria. Initial planning only; no implementation claimed.
- Opened [OPS-01](https://github.com/KennyG1990/FretForge/issues/23) because the connected GitHub interface cannot create or link Projects v2. Added project setup instructions and an adapted bootstrap script for an existing repository; no native board creation verified.
- No CI workflows or paid resources created. Prototype is simulated; no physical guitar test or runtime acceptance completed.
- Next: create/link the private Projects board with the authenticated CLI, verify all issue items, then execute M0 audio feasibility work (FF-01, FF-02, FF-03 and FF-16). Keep all progress in issues and this work log.

## 2026-12-06 — Unit 1 (Rust DSP + Benchmark) & Unit 2 (Offline Web/WASM App + E2E)
- Cloned `KennyG1990/FretForge` at baseline `f81ec05b7f58179b4243ccccf6865ad55c9afc46`. Left working tree uncommitted per Git policy (no `commit`/`push`/branch mutations).
- Added Universal Workflow governance files: `PROJECT-ADAPTER.md`, `BACKLOG.md`, `CAPABILITY-MAP.md`, `.gitignore`, `SESSION-HANDOFF.md`.
- Implemented **Unit 1 (`FF-01`, `FF-02`, `FF-03`, `FF-07`, `FF-16`)**:
  - `crates/fretforge-dsp` (pure Rust `std`, zero external deps; YIN pitch detector with Goertzel octave-up guard, energy onset + 2-hop confirmation, EADGBE tuner with A4/wrong-string/stability, 8192-pt FFT peak-picked chord matcher, deterministic evaluator with playback-gate lockout).
  - `crates/fretforge-bench` (Karplus-Strong WAV fixture synthesizer into `fixtures/v1/*.wav` and multi-sample-rate validation harness).
  - Verification results (`evidence/m0-dsp-benchmark.json`): `cargo test --workspace` (6/6 pass), `cargo clippy --workspace --all-targets -- -D warnings` (0 warnings), `wasm32-unknown-unknown` (`82,260 bytes`, `WebAssembly.Module.imports` = `[]`), `fretforge-bench` (`all_gates_passed: true`: Tuner 48k MAE `0.080c` [42/42], 44.1k MAE `0.557c` [40/42]; Mono 48k P=`0.9730` R=`1.0000` p95=`42.67 ms`, 44.1k P=`0.9730` R=`1.0000` p95=`46.44 ms`; Negative `0` credited events across silence/white/pink/60Hz/clipped/playback-gate/octave/wrong-note; Chords 48k `11/11` `100%`, `0` noise FP).
- Implemented **Unit 2 (`FF-04`..`FF-12`, `FF-18`..`FF-21`)**:
  - `apps/web` (React 19, TypeScript, Vite, Vitest, Zod) with `AudioWorklet` hosting `fretforge_dsp.wasm`, WebAudio playback-gated guitar synth & metronome, Course 1 (6 original rights-attributed lessons `L01`–`L06`), 8 chords (`Em, Am, C, G, D, Dm, E, A`), 4 original songs, checkpoint persistence, export/import/reset, adaptive recommendations, Lesson JSON 1.0.0 schema validator, accessibility controls, and `launch_fretforge.bat`.
  - Verification results (`evidence/e2e-browser-report.json`, `evidence/screenshots/01..06.png`): `npm run typecheck` (exit 0), `npm test` (7/7 pass), `npm run build` (exit 0), `python scripts/e2e_verify.py` (`all_passed: true`, exit 0: `0` external network requests, `0` console/page errors, Chrome `e2_open.wav` live WASM Tuner `✓ In Tune +0.0c` and L01 Step 2 advance `Open E2 -> Open A2`, `silence.wav` `0` progress, denied permission graceful fallback, left-handed mirror `nut_x=632` with tab order `e-B-G-D-A-E`, all 6 screenshots visually inspected).
- **Honest Status:** Desktop/web/WASM/synthetic gates are **VERIFIED**; overall `M0`/`M1`/`M2` remain **PARTIAL** until tested with a real physical guitar on the project’s mic/interface, Android Oboe physical device test, and `#23 [OPS-01]` board setup.
- **Triggered AAR highlights:** Worked around sandbox TLS proxy (`git -c http.sslBackend=openssl`, verified Python `SSL_CERT_FILE` download for `wasm32`, cleared proxy env in localhost E2E); calibrated YIN/tonal_ratio/onset settling after first bench failure; fixed `AudioWorklet` `Mic Live` status ordering and `844x390` landscape clipping caught by screenshot inspection.
- **Next:** maintainer tests live guitar via `launch_fretforge.bat` (see `SESSION-HANDOFF.md`), reviews & commits local changes, runs `gh auth login && python bootstrap.py` for `#23`, and decides Android Oboe/Capacitor setup.

## 2026-12-06 — Unit 3 (FF-15 Full-Song Audio-to-Tab, Score Importers, Audible TabHighway, North Star & GitHub Sync)
- User explicitly authorized committing and pushing all work directly to `main` on `KennyG1990/FretForge` and documenting specs, North Star, and progress inside the GitHub repository and issue tracker.
- Authored [docs/NORTH-STAR.md](NORTH-STAR.md) and updated [README.md](../README.md) with repo architecture, Quick Start (`launch_fretforge.bat`), and explicit scope boundaries: full-length offline user audio upload + ASCII/MIDI/MusicXML import + optional YouTube reference URL storage built; Spotify DRM ripping and bundled `yt-dlp` YouTube ripping honestly rejected.
- Implemented **Unit 3 (`FF-15`, `FF-09`, `FF-20`)**:
  - `crates/fretforge-dsp/src/transcribe.rs` + `ff_transcribe_*` C/WASM exports (`crates/fretforge-dsp/src/lib.rs`, `pub(crate) fn extract_chroma` in `chord.rs`): pure-Rust BPM estimation, YIN lead transcription + Viterbi DP fretboard placement, 8192-pt FFT chroma 24-chord progression detection with hysteresis, explicit `uncertain` confidence tagging, and silence/noise rejection.
  - `apps/web/src/importers/{fingeringOptimizer.ts,asciiTabParser.ts,midiParser.ts,musicXmlParser.ts,audioTranscriber.ts}` + `ImportStudioScreen.tsx` + `TabHighway.tsx` (`♪ Guide Sound` synthesis + tempo-scaled synced `♫ Song Audio`) + `SongsScreen.tsx` & `profileStore.ts` (`customSongs`).
- Verification results (re-run after final edit):
  - `cargo test --workspace` (`7/7`), `cargo clippy --workspace --all-targets -- -D warnings` (`0` warnings), `wasm32-unknown-unknown` (`93,395 bytes`, `imports: []`), `fretforge-bench` (`all_gates_passed: true`, `transcribe_suite`: `8/8` riff notes, `4/4` chords `Em->Am->C->G`, `0` silence/noise events; `evidence/m0-dsp-benchmark.json`).
  - `npm run typecheck` (`0` errors), `npm test` (`2 test files, 13/13 passed` including Node WASM transcription), `npm run build` (`390.05 kB` JS bundle).
  - `python scripts/e2e_verify.py` (`all_passed: true`, `9/9` audits including `import_audio_wav_to_tab`, `import_audio_silence_negative`, `import_ascii_tab_playable`, `0` external requests, `0` console/page errors; `evidence/e2e-browser-report.json`); visually inspected `evidence/screenshots/05,07,08.png`.
- Pushed 3 clean commits (`30b0f0d`, `21fdc22`, `8190860`) to `origin/main` (verified `HEAD == origin/main` @ `819086042333dd21a9e449c52df70ddcf1851983`).
- Attempted GitHub issue sync via `github-mcp-server` (`add_issue_comment` on `#4,#6,#10,#11,#12`) -> `[REPRODUCED] Authentication Failed: Requires authentication` (public reads worked; write token missing/invalid; local `gh` keyring token also expired).
- Added dry-run-verified `scripts/sync_github_tracker.py` alongside `bootstrap.py` so maintainer can create/link Projects v2 and sync issues `#1`–`#23` idempotently in one command after `gh auth login`.
- **Next:** maintainer launches `launch_fretforge.bat`, runs the Morning Test Script including his own Suno `.mp3` song in the **Import** tab, and runs `gh auth login -h github.com && gh auth refresh -s project && python bootstrap.py && python scripts/sync_github_tracker.py --close-ops01`.

## 2026-12-06 — Unit 4 (Audible Volume Slider, 0–100% Speed Slider, Treble-Clef 8vb Notation, MusicXML Export & Notation Trainer)
- User requested: hear notes play in real time with a dedicated volume control, continuous `0–100%` speed slider, conversion to standard musical notation, and interactive musical notation learning inside the app.
- Implemented Unit 4 across `apps/web`:
  - Shared `playbackVolume` (`0–100%`) persistence + global WebAudio synth gain scaling (`guitarSynth.ts`, `SettingsScreen.tsx`, `TabHighway.tsx`, `NotationTrainer.tsx`, `LessonScreen.tsx`, `SongsScreen.tsx`, `ImportStudioScreen.tsx`), cleanly silencing at `0%` without triggering `pushPlaybackGate`.
  - Pure-TS Treble Clef `8vb` guitar notation mapper + MusicXML 3.1 exporter (`apps/web/src/music/notation.ts`) and custom vector SVG staff renderer (`apps/web/src/components/StaffNotation.tsx`) supporting scrolling `highway` mode and `static` mode with click-to-hear.
  - Replaced `TabHighway.tsx` discrete tempo dropdown with continuous `0–100%` Speed slider (`0% Paused` freeze), `0–100%` Volume slider (`Guide Sound` + live `Song Audio` gain), `Tab | Notation | Tab + Notation` switcher, click-to-hear on events, and `Export MusicXML`.
  - Added 3 original notation lessons (`L07`–`L09` in `curriculum.ts`, `LearnScreen.tsx` Track 2 section + shortcut, `LessonScreen.tsx` static staff + sight-read hint toggle) and `NotationTrainer.tsx` (`Tools -> Notation Trainer` Explore Staff ↔ Fretboard & live-mic Sight-Reading Drill).
- Verification results (re-run after final CSS refinement on isolated E2E port `4179`, leaving the project’s `4173` server untouched):
  - `npm run typecheck` (`0` errors), `npm test` (`3 test files, 18/18 passed`), `npm run build` (`422.70 kB` JS bundle, `7.08 kB` CSS).
  - `python scripts/e2e_verify.py` -> `all_passed: true` (`11/11` audits including `songs_volume_speed_notation` & `learn_musical_notation_trainer`, `0` external requests, `0` console/page errors; `evidence/e2e-browser-report.json`); visually inspected `04, 05, 09, 10` confirming clean single-row `844x390` landscape layout.
- Pushed Unit 4 commit (`853456b`) cleanly to `origin/main`.
- **Next:** Hard-refresh `http://127.0.0.1:4173` (`Ctrl+F5`) to pick up the updated `apps/web/dist` bundle, test Songs/Notation/Trainer & Suno `.mp3` upload, and run the 1-line `gh auth login` + `bootstrap.py` + `sync_github_tracker.py --close-ops01` command.

## 2026-12-06 — Unit 5 (Multi-Track Audio-to-Tab: WASM HPSS Solo/Chords/Bass + Local AI 6-Stem Demucs & Basic Pitch + IndexedDB Stems)
- User reported that importing a dense full-band song with a guitar solo showed only rhythm/wrong notes and did not separate tracks.
- Reproduced & fixed both causes:
  1. Replaced monophonic live-mic YIN inside `crates/fretforge-dsp/src/transcribe.rs` with STFT HPSS Wiener masking + median local whitening + `MAX_HALF_HZ = 22.0` + generalized `k = 2..=16` overtone suppression + `TranscribeMode::BassLine` + log-compressed chord chroma; shared FFT helpers in `chord.rs`; added `full_band_solo.wav` stress fixture in `crates/fretforge-bench`.
  2. Set up isolated `.venv` + cached `.models/` (`htdemucs_6s` + Spotify `Basic Pitch` `nmp.onnx`) and `scripts/ai_studio_server.py` (`127.0.0.1:4174`, CPU fallback verified for RTX 5070 `sm_120`), wired into `launch_fretforge.bat`.
  3. Added `SongTrack[]` multi-track data model (`contracts.ts`), IndexedDB `audioBlobStore.ts`, engine switcher (`Fast Multi-Track WASM` vs `Local AI 6-Stem Studio`), track pills + stem audio selector (`ImportStudioScreen.tsx`, `SongsScreen.tsx`, `midiParser.ts`), and `Delete` cleanup (`App.tsx`).
- Verification results (re-run after final edit, leaving the project’s `:4173` server untouched):
  - `cargo test --workspace` (`7/7`), `cargo clippy --workspace --all-targets -- -D warnings` (`0` warnings), `wasm32` (`111,281 bytes`, `imports: []`), `fretforge-bench` (`all_gates_passed: true`, `riff_notes_matched: 8/8`, `chords_matched: 4/4`, `full_band_solo_matched: 6/8`, `full_band_chords_matched: 3/4`, `0` silence/noise).
  - `npm run typecheck` (`0` errors), `npm test` (`3 test files, 19/19 passed` including `first_riff.wav` & `full_band_solo.wav`), `npm run build` (`433.57 kB` JS, `7.08 kB` CSS).
  - `python scripts/e2e_verify.py` (`12/12` audits `all_passed: true`, `0` external requests, `0` console/page errors; Audit 11 verified multi-track UI + IndexedDB stem reload; inspected screenshots `11` & `12`).
  - Live AI 6-Stem HTTP daemon (`127.0.0.1:4174`, `PID 50708`): verified `GET /health`, `POST /api/separate-and-transcribe` on `full_band_solo.wav`, and `GET /api/stems/...` WAV downloads (`full`, `guitar`, `backing_no_guitar`, `bass`, `vocals`).

## 2026-12-06 — Unit 6 (Multi-Pass Demucs Shifts, Per-Section Guitar/Other/Piano Gap Recovery, Sustain Bars & Segmented Specs)
- Diagnosed the project’s real 293.52s song stems (`.tmp_stems/6bd6d5732c83`): Demucs `htdemucs_6s` leaked intro guitar (`0–4s`) into `piano` and distorted sections (`155–170s`) into `other`, rigid `0.28` frame gates dropped distorted attacks (`212–213s`), and held chords (`289–293s`) disappeared when scrolled past `PLAY LINE` without sustain tail bars.
- Switched project documentation from monolithic `BACKLOG.md`/`SESSION-HANDOFF.md` to segmented spec sheets under [docs/specs/INDEX.md](specs/INDEX.md) & [docs/specs/unit-06-multipass-gap-recovery.md](specs/unit-06-multipass-gap-recovery.md) ([PROJECT-ADAPTER.md](../PROJECT-ADAPTER.md)).
- Implemented `Accuracy Passes` (`1/2/3/5`), Demucs shift-equivariance (`shifts=passes-1`), relaxed onset-sustain gates + local chunk norm + `recover_gap_notes` (`guitar` -> `guitar+other` -> `piano`) in `scripts/ai_studio_server.py`, alternate `L-R`/`mono` second-pass gap fill in `audioTranscriber.ts`, and sustain tail bars in `TabHighway.tsx` & `StaffNotation.tsx`.
- Verified: `20/20` Vitest, `vite build` (`436.51 kB`), AI `--self-test` (`64` recovered gap notes, `100.0%` coverage, `0` silence tracks), `100.0%` excerpt coverage across all 4 failing song segments (`0–10s`, `155–170s`, `210–215s`, `289–293.5s`), `12/12` Chrome E2E on `:4179`, screenshots `11`/`12`, and restarted `:4174` daemon (`PID 48776`) live HTTP `X-Passes: 2`.
