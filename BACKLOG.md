# FretForge Backlog & Active Task Records

Authoritative requirement backlog: [docs/BACKLOG.json](docs/BACKLOG.json) (`FF-01`..`FF-22`) and GitHub issues `#1`..`#23`.
Status vocabulary: `SPECIFIED` | `VERIFIED` | `PARTIAL` | `FAILED` | `BLOCKED` | `REVERTED`.

---

## Issue Classification After Unit 1, Unit 2 & Unit 3 Close (`2026-12-06`)
| ID | Issue | Priority | Milestone | Current Status | Evidence / Remaining Gap |
|---|---|---|---|---|---|
| FF-01 | #1 Audio capture | P0 | M0 | PARTIAL | **Done (evidenced):** Real WebAudio `getUserMedia` + `AudioWorklet` + Rust WASM capture, device selector, room noise-floor calibration persistence, clipping indicator, permission-denied fallback (`evidence/e2e-browser-report.json`, `evidence/m0-dsp-benchmark.json`). **Remaining gap:** Physical human mic / USB interface & Android Oboe capture untested in headless session. |
| FF-02 | #2 Tuner | P0 | M0 | PARTIAL | **Done (evidenced):** EADGBE tuner, cents gauge, flat/in-tune/sharp, wrong-string detection, A4 config (`415–466 Hz`), `42/42` pass @ 48 kHz (`MAE 0.080c`), `40/42` @ 44.1 kHz (`MAE 0.557c`), Chrome WASM E2E `E2 82.4 Hz +0.0c ✓ In Tune`. **Remaining gap:** Physical guitar & Android testing. |
| FF-03 | #3 Monophonic note & onset | P0 | M0 | PARTIAL | **Done (evidenced):** YIN + Goertzel octave guard + energy onset (`precision 0.9730`, `recall 1.0000`, `p95 42.67 ms` @ 48k, `0` noise/silence credits). **Remaining gap:** Real human guitar recordings & Android latency measurement. |
| FF-16 | #16 Release engineering & harness | P0 | M0 | PARTIAL | **Done (evidenced):** Offline-core (`0` external requests), `0` default raw audio retention, reproducible Rust benchmark + Chrome Playwright E2E harness. **Remaining gap:** Android APK / physical device compatibility matrix. |
| FF-04 | #4 Fretboard diagrams & tab | P0 | M1 | VERIFIED | **Done (evidenced):** `FretboardDiagram` & `TabHighway` tested in Vitest + Playwright (`left_handed_nut_x = 632`, tab lanes `e-B-G-D-A-E`, `fingeringUnverified = true`). |
| FF-05 | #5 Lesson runtime | P0 | M1 | PARTIAL | **Done (evidenced):** Explain/Demo/Practice/Results state machine, pause/resume checkpoint persistence, simulated-lockout, E2 WASM progression (`L01 -> Open A2`). **Remaining gap:** End-to-end human completion of full 6-lesson course on real guitar. |
| FF-06 | #6 Original beginner curriculum | P0 | M1 | VERIFIED | **Done (evidenced):** 6 original rights-attributed lessons (`L01`–`L06`), 8 chords (`Em, Am, C, G, D, Dm, E, A`), 4 original songs validated against schema `1.0.0`. |
| FF-10 | #10 Local profiles & accessible UI | P0 | M1 | VERIFIED | **Done (evidenced):** Persistent `localStorage` profiles, export/import/reset, `100%/115%/130%` text scaling, high contrast, reduced motion, non-color-only icons+labels (`✓`/`✕`/`?`). |
| FF-18 | #18 Reference-based interface shell | P0 | M1 | VERIFIED | **Done (evidenced):** All screens reachable, original navy/teal design tokens, responsive portrait (`390x844`) and landscape (`844x390`) verified by screenshot inspection. |
| FF-19 | #19 Static fretboard interaction | P0 | M1 | VERIFIED | **Done (evidenced):** Em/C/Am/G/D/Dm/E/A diagrams, open/mute markers, finger numbers, left-handed mirror, `0` progress on `silence.wav`. |
| FF-22 | #22 Reference audit & UI verification | P0 | M1 | PARTIAL | **Done (evidenced):** Desktop & simulated mobile screenshots visually inspected (`evidence/screenshots/01..06`). **Remaining gap:** Watch linked YouTube reference videos with timestamps; physical Android phone UI verification. |
| FF-07 | #7 Chord recognition | P1 | M2 | PARTIAL | **Done (evidenced):** 8192-pt FFT peak-picked chroma `11/11` (`100%`) across `Em/Am/C/G/D/E/A`, partial Em rejected, wrong chords rejected, `0` noise FP. **Remaining gap:** Live human-strummed chords. |
| FF-08 | #8 Metronome & rhythm scoring | P1 | M2 | PARTIAL | **Done (evidenced):** WebAudio metronome (40–200 BPM, 3/4 & 4/4, tap tempo) + timed window early/late/missed evaluator. **Remaining gap:** Live human rhythm drift benchmark. |
| FF-09 | #9 Song practice | P1 | M2 | PARTIAL | **Done (evidenced):** 4 original songs, count-in, tempo/loop/seek transport, playback gate lockout tested. **Remaining gap:** Live human full-song run. |
| FF-11 | #11 Adaptive practice | P1 | M2 | VERIFIED | **Done (evidenced):** Checkpoint-first + lowest-accuracy skill drill explanation (`adaptiveEngine.ts`), evidence-backed achievements excluding simulated runs. |
| FF-12 | #12 Lesson authoring | P1 | M2 | VERIFIED | **Done (evidenced):** Strict Zod `1.0.0` schema validator (`lessonSchema.ts`), positive+negative tests + live Tools authoring panel. |
| FF-20 | #20 Timed tablature highway | P1 | M2 | VERIFIED | **Done (evidenced):** 6-lane `e-B-G-D-A-E` highway, count-in, `50/75/90/100%` tempo, seek, loop, landscape screenshot verified unclipped. |
| FF-21 | #21 Song & chord catalog / ungraded | P1 | M2 | VERIFIED | **Done (evidenced):** Song search/filter/favorites, chord library with live drill, distinct Ungraded Free Play isolated from mastery. |
| FF-15 | #15 User-owned song imports | P2 | M3 (Pulled forward by user) | PARTIAL | **Done (evidenced):** Pure-Rust WASM full-song audio-to-tab transcriber (`ff_transcribe_*`, `93,395 B`, `0` imports, `8/8` riff + `4/4` chords `Em->Am->C->G` + `0` events on silence/white noise, optional Stereo Sides `L-R`), ASCII Tab / Standard MIDI / MusicXML importers, audible `TabHighway` (`Guide Sound` + synced `Song Audio`), interactive event editor (`ImportStudioScreen`), `customSongs` persistence, `docs/NORTH-STAR.md`, Vitest `13/13` + Chrome E2E Audits 6–8 + screenshots `07`–`08`. **Remaining gap:** Live test on the project’s own full-length Suno `.mp3`/`.wav` file and real guitar play-along verification. |
| FF-13, 14, 17 | M3 Expansion | P2 | M3 | Deferred | Out of current scope (`AI tutor`, `alt tunings/techniques`, `cross-platform desktop/mobile packaging`). |
| OPS-01 | #23 Create/link Projects v2 board | Ops | Ops | BLOCKED | Local `gh` keyring token invalid; requires `gh auth login` + `gh auth refresh -s project` then `python bootstrap.py`. |

---

## Task Record — Unit 1: Rust DSP Core (`fretforge-dsp`) & Offline Fixture Harness (`fretforge-bench`)
Task: M0 DSP Feasibility Core, Chord Spectral Matcher & Independent WAV Benchmark (`FF-01`, `FF-02`, `FF-03`, `FF-07`, `FF-16`)
Lane: FULL | Status: PARTIAL (all desktop/offline/WASM gates VERIFIED; physical guitar & Android Oboe hardware gates remain maintainer-gated)

BASELINE
- Revision/version: `f81ec05b7f58179b4243ccccf6865ad55c9afc46`
- State: Planning-only repository (`docs/`, `prototype/index.html`), zero compiled crates. Toolchain: `rustc 1.100.1`, `cargo 1.100.1`, `wasm32-unknown-unknown` installed.

RECONCILE
- Searched entire cloned repo; no prior Rust or DSP implementation existed.
- Reused architectural contracts from `docs/ARCHITECTURE.md` and quantitative gates from `docs/VALIDATION.md`.
- Capability-map delta: Updated in [CAPABILITY-MAP.md](CAPABILITY-MAP.md).

IMPLEMENT
- Added workspace [Cargo.toml](Cargo.toml), pure-Rust zero-dep library `crates/fretforge-dsp` (`types.rs`, `filters.rs`, `pitch.rs`, `onset.rs`, `tuner.rs`, `chord.rs`, `evaluator.rs`, `engine.rs`, `lib.rs`), benchmark & Karplus-Strong WAV generator `crates/fretforge-bench` (`wav.rs`, `synth.rs`, `main.rs`), fixtures `fixtures/v1/*.wav`, and compiled WASM `apps/web/public/wasm/fretforge_dsp.wasm`.
- Calibration fixes applied after initial `fretforge-bench` run exposed `tonal_ratio` under-scoring rich `E2` harmonics (`YIN_THRESHOLD` `0.16 -> 0.24`, Parseval-normalized filtered Goertzel harmonics `1..=6`, `MAX_WAIT_AFTER_ONSET_MS` `95 -> 110 ms`) and chord sustain normalization in `synth.rs`.

VALIDATE
- `cargo test --workspace` -> exit 0 (`6 passed; 0 failed` in `fretforge-dsp`).
- `cargo clippy --workspace --all-targets -- -D warnings` -> exit 0 (`0` warnings).
- `cargo build --release --target wasm32-unknown-unknown -p fretforge-dsp` + Node `WebAssembly.Module.imports()` check -> exit 0 (`82,260 bytes`, `imports: []`).
- `cargo run --release -p fretforge-bench -- --fixtures fixtures/v1 --out evidence/m0-dsp-benchmark.json` -> exit 0 (`all_gates_passed: true`):
  - Tuner 48k: `42/42`, MAE `0.080c`, max `0.364c`, wrong-string & A4=432 `true`.
  - Tuner 44.1k: `40/42`, MAE `0.557c`, max `15.000c`, wrong-string & A4=432 `true`.
  - Held-out mono 48k: precision `0.9730` (36 TP, 1 FP), recall `1.0000`, `p50=37.33 ms`, `p95=42.67 ms`.
  - Held-out mono 44.1k: precision `0.9730`, recall `1.0000`, `p50=37.73 ms`, `p95=46.44 ms`.
  - Negative suite: `credited_events: 0`, `clipped_detected: true`, `playback_gate_blocked: true`, `octave_mismatch_rejected: true`, `wrong_note_rejected: true`.
  - Chord 48k: `11/11` (`100%`), `noise_false_positives: 0`.
- Unavailable: Physical human guitar recordings & Android device Oboe latency.

REVIEW
- All planned DSP contracts, WASM zero-import isolation, and negative guards verified; `prototype/index.html` and `docs/REQUIREMENTS.md` left untouched.

CLOSE
- Status: PARTIAL (desktop/offline/WASM gates VERIFIED; physical guitar & Android Oboe remain).
- Suggested commit title: `feat(dsp): add pure-Rust YIN/onset/tuner/chord DSP core, WASM ABI, and offline WAV benchmark`

AAR (Unit 1)
- Triggers: (1) Windows `rustup` and `git` schannel failed behind sandbox TLS proxy; (2) initial `fretforge-bench` failed on `E2` `tonal_ratio`, Karplus-Strong high-fret decay, and `SETTLE_MS` timeout.
- Sustain: Zero-dependency pure-Rust DSP crate + Karplus-Strong WAV bench caught real octave/harmonic weighting defects immediately before touching UI.
- Improve approach: Normalize synthetic pluck envelopes by body RMS with frequency-compensated decay from the start; inspect individual failure telemetry early.
- Improve tools: Behind sandboxed TLS proxies, use `git -c http.sslBackend=openssl` and Python `SSL_CERT_FILE` for verified toolchain tarballs.
- Highest-risk evidenced weakness: DSP benchmark currently validates against Karplus-Strong synthesized plucks/chords (`48k`/`44.1k`), not real human room-mic recordings with fret buzz, acoustic room reverb, and variable pick attack -> Fix: maintainer records real acoustic/electric test samples in Morning Test Script and feeds them through `fretforge-bench` + live app.

---

## Task Record — Unit 2: FretForge Offline-First Web/WASM App & Browser E2E (`FF-04`..`FF-12`, `FF-18`..`FF-21`)
Task: React/TS/WASM Offline Web App, Original Course 1, Tab Highway, Persistence, Schema Validator & Playwright Chrome E2E
Lane: FULL | Status: PARTIAL (Web/WASM/UI/E2E gates VERIFIED; Android APK & physical guitar gates remain maintainer-gated)

BASELINE
- Inherited Unit 1 WASM (`target/wasm32-unknown-unknown/release/fretforge_dsp.wasm`, `82,260 bytes`, 0 imports) + repo `HEAD f81ec05b`.

RECONCILE
- Reused visual tokens (`#111827`, `#1F2937`, `#F8FAFC`, `#2DD4BF`, `#FBBF24`, `#F87171`) and SVG geometry ideas from `prototype/index.html` without altering `prototype/index.html`.
- Reconciled AudioWorklet WASM memory layout against `crates/fretforge-dsp/src/engine.rs` (`SNAPSHOT_LEN = 36`) and `lib.rs` exports.

IMPLEMENT
- Built `apps/web` (`package.json`, `tsconfig.json`, `vite.config.ts`, `vitest.config.ts`, `index.html`), `public/worklets/fretforge-processor.js`, `public/wasm/fretforge_dsp.wasm`, `src/types/contracts.ts`, `src/audio/{audioEngine.ts,guitarSynth.ts}`, `src/engine/{lessonSchema.ts,lessonMachine.ts,adaptiveEngine.ts}`, `src/content/curriculum.ts`, `src/storage/profileStore.ts`, `src/styles/{tokens.css,app.css}`, `src/components/{AppShell.tsx,FretboardDiagram.tsx,TunerGauge.tsx,TabHighway.tsx,FeedbackOverlay.tsx}`, `src/screens/{OnboardingView.tsx,LearnScreen.tsx,TunerScreen.tsx,LessonScreen.tsx,SongsScreen.tsx,ChordLibraryScreen.tsx,ToolsScreen.tsx,SettingsScreen.tsx}`, `src/App.tsx`, `src/main.tsx`, `src/fretforge.test.ts`, `.gitignore`, `launch_fretforge.bat`, and `scripts/e2e_verify.py`.
- Post-E2E fixes applied & re-verified: emitted `Mic Live` status before awaiting `refreshDevices()`; added inline SVG favicon to eliminate `404` console noise; tightened `@media (max-height: 500px)` landscape practice layout so `844x390` fits all 6 tab lanes unclipped; persisted post-calibration `noiseFloorDb` in `App.tsx`.

VALIDATE (all re-run after final edit)
- `npm run typecheck` (`tsc --noEmit`) -> exit 0.
- `npm test` (`vitest run`) -> exit 0 (`7 passed`).
- `npm run build` (`vite build`) -> exit 0 (`dist/assets/index-CxXy9a62.js 362.17 kB`).
- `python scripts/e2e_verify.py` -> exit 0 (`all_passed: true`, `evidence/e2e-browser-report.json`):
  - `live_wasm_tuner_e2`: `"✓In Tune"`, `"+0.0 cents"`, `"Mic Live (WASM)"` via real `getUserMedia` -> `AudioWorklet` -> `fretforge_dsp.wasm`.
  - `lesson_wasm_persistence_settings`: L01 Step 2 advanced `Open E2` -> `Open A2 (2 of 2)` via real WASM; reload restored `"Resume Lesson →"`; bad schema rejected; left-handed `nut_x = 632.0`; export/reset verified.
  - `negative_silence_no_credit`: `silence.wav` kept `Open E2 (1 of 2)` after 3 s (`0` credited events).
  - `negative_permission_denied`: `NotAllowedError` surfaced `"Preview Only (Mic Denied)"`, zero crash, Browse works.
  - `tab_lane_order_e_to_E`: `["e", "B", "G", "D", "A", "E"]`.
  - `offline_zero_errors`: `external_count: 0`, `console_error_count: 0`, `page_error_count: 0`.
- Visual Experience Gate: inspected `evidence/screenshots/01..06.png` via `read_file`; confirmed `04-tab-highway-landscape.png` shows all 6 lanes + `PLAY LINE` without clipping.

CLOSE
- Status: PARTIAL (Web/WASM offline product & E2E VERIFIED; hardware guitar + Android APK + `FF-22` video audit remain).
- Suggested commit title: `feat(web): build offline-first React/TS/WASM FretForge app, Course 1, and Playwright audio E2E`

AAR (Unit 2)
- Triggers: (1) Initial E2E failed on `wait_for_server` routing `127.0.0.1` through env `http_proxy`; (2) `02-tuner-e2-intune.png` caught `"Mic Off"` race before `refreshDevices()`; (3) `/favicon.ico` produced 404 console errors; (4) `04-tab-highway-landscape.png` revealed bottom tab lanes clipping at `844x390`.
- Sustain: Running real Chrome `--use-file-for-fake-audio-capture` with `AudioWorklet` + inspecting screenshots via `read_file` caught 3 real UX/runtime defects that unit tests could never detect.
- Improve approach: Emit audio status synchronously on stream start before `enumerateDevices()`, include inline data-URI favicon in offline apps, and bypass `http_proxy` for `127.0.0.1` harnesses.
- Improve tools: `e2e_verify.py` now checks `console_errors`, `external_requests`, `mic_pill`, and landscape screenshots automatically.
- Highest-risk evidenced weakness: `AudioContext` + `AudioWorklet` latency and mic gain vary across physical Windows laptops/USB audio interfaces and Android WebView/Oboe paths -> Fix: Morning live guitar test via `launch_fretforge.bat` on the project’s machine, then Capacitor/Oboe Android spike (`M0` physical gate).

---

## Task Record — Unit 3: FF-15 Full-Song Audio-to-Tab, Score Importers, Audible TabHighway, North Star & GitHub Sync
Task: Song Audio-to-Tab Transcriber, ASCII/MIDI/MusicXML Importers, Audible Play-Along TabHighway, `docs/NORTH-STAR.md` & GitHub `main` + Issue Sync (`FF-15`, `FF-09`, `FF-20`, `OPS-01`)
Lane: FULL
Status: PARTIAL (all offline Rust/WASM/Vitest/Playwright E2E & visual gates VERIFIED; live Suno MP3 human test & #23 Projects v2 CLI auth remain maintainer-gated)

BASELINE
- Post-Unit-2 clean verified state (`cargo test` 6/6, `vitest` 7/7, `e2e_verify.py` 6/6). No prior full-song transcription or score importer existed.

RECONCILE
- Reused `crates/fretforge-dsp` pitch (`YIN` + Goertzel guard), `onset.rs` energy detector, `chord.rs` 8192-pt FFT chroma extractor (`pub(crate) fn extract_chroma` + 3rd-harmonic bleed suppression), `guitarSynth.ts`, `TabHighway.tsx`, and `profileStore.ts` (`customSongs`).
- Capability-map delta: Updated in [CAPABILITY-MAP.md](CAPABILITY-MAP.md).
- Authoritative boundary decision: Explicitly rejected Spotify DRM ripping and bundled YouTube downloading (`yt-dlp`); built unlimited local file audio-to-tab + ASCII/MIDI/MusicXML + optional YouTube reference link in [docs/NORTH-STAR.md](docs/NORTH-STAR.md).

PLAN
- Bounded unit: Add offline full-song audio-to-tab transcription in `crates/fretforge-dsp/src/transcribe.rs` (zero external crates, WASM exports `ff_transcribe_*`), score importers (`asciiTabParser`, `midiParser`, `musicXmlParser`, `audioTranscriber`, `fingeringOptimizer`), audible `TabHighway` (`Guide Sound` + synced `backingAudioBuffer`), interactive `ImportStudioScreen` + editable event table + `customSongs` persistence, `docs/NORTH-STAR.md` + `README.md`, Playwright E2E Audits 6–8, and commit/push on `main` + sync GitHub issues `#1`–`#23`.
- Assumptions: `AudioContext.decodeAudioData` decodes user-uploaded MP3/WAV/OGG/M4A/FLAC locally; full-band Suno tracks benefit from optional Stereo Sides (`L-R`) vocal/kick suppression plus explicit `uncertain` confidence tagging and interactive editing.
- Authoritative refs: `docs/REQUIREMENTS.md` (`FF-15`), `docs/ARCHITECTURE.md`, `docs/VALIDATION.md`, `docs/UI-REFERENCE.md`.
- In scope: `docs/NORTH-STAR.md`, `README.md`, `crates/fretforge-dsp/src/transcribe.rs`, `crates/fretforge-dsp/src/lib.rs`, `crates/fretforge-dsp/src/chord.rs`, `crates/fretforge-bench/src/main.rs`, `apps/web/src/importers/*`, `apps/web/src/components/TabHighway.tsx`, `apps/web/src/screens/{ImportStudioScreen.tsx,SongsScreen.tsx}`, `apps/web/src/components/AppShell.tsx`, `apps/web/src/{App.tsx,types/contracts.ts,storage/profileStore.ts,styles/app.css}`, `scripts/e2e_verify.py`, plus `BACKLOG.md`, `CAPABILITY-MAP.md`, `docs/WORK-LOG.md`, `SESSION-HANDOFF.md`.
- Out of scope: Spotify DRM ripping, bundled `yt-dlp` YouTube audio ripping, commercial bundled songs, cloud transcription APIs.
- Risks & auth bounds: Authorized explicitly by user to commit and push to `main` and update GitHub issues; `#23 [OPS-01]` Projects v2 creation remains blocked without Projects API/CLI token (document honestly).
- Rollback/checkpoint: Pre-Unit-3 commit history on `KennyG1990/FretForge` / `git revert`.
- Acceptance criteria:
  1. `cargo test`, `cargo clippy`, `wasm32` (`imports: []`), and `fretforge-bench` (`transcribe_suite` positive `first_riff.wav` & 4-chord strum + negative `silence.wav`/`white_noise.wav` returning `0` events) all pass exit 0.
  2. `npm run typecheck`, `npm test` (including `importers.test.ts`), and `npm run build` pass exit 0.
  3. Chrome Playwright E2E passes Audits 1–8 (`import_audio_wav_to_tab` saves & persists across reload, `import_audio_silence_negative` returns 0 events, `import_ascii_tab_playable` renders audible TabHighway), `0` external requests, `0` console/page errors, and screenshots `07`/`08` visually inspected cleanly.
  4. All commits pushed cleanly to `origin/main` and GitHub issues `#1`–`#23` updated with honest evidence.
- Required validation and negative path: Positive `first_riff.wav` + 4-chord progression + MIDI/MusicXML/ASCII tests; Negative `silence.wav` & `white_noise.wav` transcription returning 0 events + corrupt MIDI/XML/ASCII rejection.
- Evidence locations: `evidence/m0-dsp-benchmark.json`, `evidence/e2e-browser-report.json`, `evidence/screenshots/07..08.png`.

IMPLEMENT
- Added `docs/NORTH-STAR.md` and updated `README.md` with architecture/North Star navigation and honest Spotify/YouTube boundaries.
- Implemented `crates/fretforge-dsp/src/transcribe.rs` (`estimate_bpm`, YIN lead + Viterbi DP fretboard optimizer, 8192-pt FFT chroma 24-chord progression scorer, hysteresis, silence/noise gate) + `ff_transcribe_*` C/WASM ABI (`crates/fretforge-dsp/src/lib.rs`, `pub(crate) fn extract_chroma` in `chord.rs`), plus `transcribe_suite` in `crates/fretforge-bench/src/main.rs`.
- Built `apps/web/src/importers/{fingeringOptimizer.ts,asciiTabParser.ts,midiParser.ts,musicXmlParser.ts,audioTranscriber.ts}`, `importers.test.ts`, `ImportStudioScreen.tsx` (audio upload + `Stereo Sides (L-R)` + mode + ASCII/MIDI/MusicXML + interactive event editor + optional YouTube ref link), audible `TabHighway.tsx` (`Guide Sound` + synced `backingAudioBuffer`), and `customSongs` persistence (`profileStore.ts`, `SongsScreen.tsx`).
- Intentionally excluded Spotify Widevine ripping and bundled `yt-dlp`.

VALIDATE (re-run after final edit)
- `cargo test --workspace` -> exit 0 (`7/7 passed` in `fretforge-dsp`).
- `cargo clippy --workspace --all-targets -- -D warnings` -> exit 0 (`0 warnings`).
- `cargo build --release --target wasm32-unknown-unknown -p fretforge-dsp` -> `93,395 bytes`, Node `WebAssembly.Module.imports(mod)` = `[]`.
- `cargo run --release -p fretforge-bench -- --fixtures fixtures/v1 --out evidence/m0-dsp-benchmark.json` -> exit 0 (`all_gates_passed: true`, `transcribe_suite`: `riff_notes_matched: 8/8`, `chords_matched: 4/4`, `silence_events: 0`, `noise_events: 0`).
- `cd apps/web && npm run typecheck` -> exit 0 (`0 errors`).
- `cd apps/web && npm test` -> exit 0 (`2 test files, 13/13 passed`).
- `cd apps/web && npm run build` -> exit 0 (`dist/assets/index-BLlLiB13.js 390.05 kB`).
- `python scripts/e2e_verify.py` -> exit 0 (`all_passed: true`, `9/9` audits including `import_audio_wav_to_tab`, `import_audio_silence_negative`, `import_ascii_tab_playable`, `0` external requests, `0` console/page errors; `evidence/e2e-browser-report.json`).
- Visual Experience Gate: inspected `evidence/screenshots/05-learn-portrait-mobile.png`, `07-import-audio-to-tab.png`, `08-import-ascii-tab-editor.png` via `read_file`; all controls, editors, and 6-tab bottom nav unclipped and legible.
- Unavailable: Live human upload/play-along on the project’s Suno `.mp3` track and `#23 [OPS-01]` GitHub Projects v2 CLI creation (local `gh` keyring expired).

REVIEW
- All planned `FF-15` audio-to-tab, score importer, audible `TabHighway`, `NORTH-STAR.md`, `main` push (`30b0f0d`, `21fdc22`, `8190860`), and E2E audits `done (evidenced)`; physical guitar, Suno `.mp3` human test, Android Oboe, and `FF-22` video audit tracked honestly as `partial`/`pending`; GitHub issue writes (`#1`–`#23`) and `#23 [OPS-01]` Projects v2 board blocked by missing MCP write token / expired local `gh` keyring token (compensated with dry-run-verified `scripts/sync_github_tracker.py`). Zero `target/`, `node_modules/`, `dist/`, or credentials staged.

CLOSE
- Status: PARTIAL (`FF-15` offline audio-to-tab, score importers, audible `TabHighway`, desktop Chrome E2E, and `origin/main` push @ `8190860` **VERIFIED**; live Suno `.mp3` human test & physical guitar/Android gates remain maintainer-gated; GitHub issue writes & `#23 [OPS-01]` **BLOCKED** pending auth).
- Remaining risks/blockers: Heuristic `L-R` stereo sides + DSP chroma/YIN on dense full-band Suno mixes vs neural stems; GitHub MCP write auth + `#23 [OPS-01]` `gh` keyring auth.
- Suggested commit title: `docs(ops): record GitHub write-auth blocker and add idempotent issue sync script`

AAR (Unit 3)
- Triggers: (1) Initial `tsc` caught missing `@types/node` for `importers.test.ts`; (2) sandbox TLS proxy required `git -c http.sslBackend=openssl` for remote Git; (3) `github-mcp-server` returned `[REPRODUCED] Authentication Failed: Requires authentication` on `add_issue_comment` (reads only worked because repo is public) and lacked Projects v2 tools, while local `gh` keyring token was expired (`#23 [OPS-01]`).
- Sustain: Reusing `crates/fretforge-dsp` harmonic-suppressed FFT chroma + YIN inside WASM gave full-length zero-paywall audio-to-tab with zero Python/CUDA setup pain (important since system PyTorch 2.5.1+cu121 does not support RTX 5070 `sm_120`); caught and corrected optimistic pre-sync wording in docs immediately after MCP write failed.
- Improve approach: Never write post-execution sync claims into docs prior to running the remote API calls; add `@types/node` upfront whenever Vitest tests read local fixture files via `node:fs`.
- Improve tools: Pre-flight write auth on `github-mcp-server` / `gh auth status` before scheduling remote issue updates, and fall back to a `--dry-run`-verified CLI sync script (`scripts/sync_github_tracker.py`) when blocked.
- Highest-risk evidenced weakness: Pure-DSP `L-R` stereo sides + YIN/chroma separation on dense full-band commercial/Suno mixes can leave `?` uncertain events where drums/vocals overlap guitar frequencies -> Bounded experiment: maintainer tests an actual Suno `.mp3` via `Import` (`Hybrid` / `Chords Only` + `Stereo Sides (L-R)`) and flags accuracy gaps for an optional M3 local neural stem helper once PyTorch adds RTX 5070 `sm_120` support.
- Lessons banked: Recorded in `docs/WORK-LOG.md` & `BACKLOG.md`.

---

## Task Record — Unit 4: Audible Notes + Volume Slider, 0–100% Speed Slider, Standard Musical Notation & Notation Trainer
Task: Audible `TabHighway` Volume Slider (`0–100%`), Continuous Speed Slider (`0–100%`), Standard Guitar Treble-Clef (`8vb`) Musical Notation View + MusicXML Export, and Interactive Musical Notation Lessons (`L07`–`L09`) + `NotationTrainer`
Lane: FULL
Status: PARTIAL (all Web/JS/TS/WASM, Vitest `18/18`, Chrome E2E `11/11`, and visual screenshot gates VERIFIED; live human guitar & speaker listening check on the project’s machine remain maintainer-gated)

BASELINE
- Clean `main` @ `7e8d679`; prior Unit 3 had discrete `50/75/90/100%` `<select>` tempo, fixed `0.7` backing gain, un-attenuated synth gain, and no Standard Musical Notation renderer or trainer.

RECONCILE
- Extended `contracts.ts` (`playbackVolume`, `StepDisplayMode`), `lessonSchema.ts` (`displayMode`), `profileStore.ts`, `guitarSynth.ts` (`setMasterVolume`), `TabHighway.tsx`, `SongsScreen.tsx`, `ImportStudioScreen.tsx`, `LessonScreen.tsx`, `LearnScreen.tsx`, `ToolsScreen.tsx`, `curriculum.ts`, `SettingsScreen.tsx`, `App.tsx`, and `scripts/e2e_verify.py` (port `4179`, never touching the project’s `4173` server).
- Reused `musicXmlParser.ts` schema contracts (`divisions`, `<notations><technical><string><fret>`) for full bidirectional MusicXML round-trip export (`exportSongToMusicXml`).
- Capability-map delta: Updated in [CAPABILITY-MAP.md](CAPABILITY-MAP.md).

PLAN
- Bounded unit:
  1. Add `playbackVolume` (`0..1`) setting + global WebAudio synth gain scaling (`guitarSynth.ts`, `SettingsScreen.tsx`, `App.tsx`) where `0%` cleanly mutes with zero `pushPlaybackGate` lockout.
  2. Build standard guitar `8vb` musical notation mapper & MusicXML 3.1 exporter (`src/music/notation.ts`) + SVG 5-line Treble Clef (`8vb`) staff component (`src/components/StaffNotation.tsx`) supporting scrolling `highway` mode and `static` mode with click-to-hear.
  3. Upgrade `TabHighway.tsx` with `0–100%` continuous Speed slider (cleanly freezing at `0%` with zero `NaN`), `0–100%` Volume slider controlling both `Guide Sound` and synced `Song Audio`, `Tab | Notation | Tab + Notation` switcher, click-to-hear events, and MusicXML export.
  4. Add 3 original notation lessons (`L07`–`L09` in `curriculum.ts`, `LearnScreen.tsx`, `LessonScreen.tsx`) and an interactive `NotationTrainer` (`Tools -> Notation Trainer`) supporting live WASM mic sight-reading and clickable staff/fretboard exploration.
- Authoritative refs: `docs/REQUIREMENTS.md` (`FF-04`, `FF-06`, `FF-09`, `FF-15`, `FF-18`, `FF-20`), `docs/NORTH-STAR.md`, `PROJECT-ADAPTER.md`.
- In scope: `apps/web/src/{App.tsx,types/contracts.ts,styles/app.css}`, `apps/web/src/audio/guitarSynth.ts`, `apps/web/src/engine/lessonSchema.ts`, `apps/web/src/storage/profileStore.ts`, `apps/web/src/music/{notation.ts,notation.test.ts}`, `apps/web/src/components/{StaffNotation.tsx,TabHighway.tsx,NotationTrainer.tsx}`, `apps/web/src/content/curriculum.ts`, `apps/web/src/screens/{LearnScreen.tsx,LessonScreen.tsx,SongsScreen.tsx,ImportStudioScreen.tsx,ToolsScreen.tsx,SettingsScreen.tsx}`, `scripts/e2e_verify.py` (port `4179`, never killing port `4173`).
- Out of scope: Modifying Rust DSP/WASM, killing user's active `4173` server, or writing outside `FretForge`.
- Rollback: `7e8d679` / `git revert`.
- Acceptance criteria & negative checks:
  1. `npm run typecheck` (`0` errors), `npm test` (including `notation.test.ts`: `midiToStaffNote`, MusicXML round-trip + empty-song negative throw, `L07`–`L09` schema validation, `TabHighway` `0–100%` speed freeze & view switch), `npm run build` (clean `apps/web/dist` refresh).
  2. Chrome Playwright E2E on isolated port `4179` (`all_passed: true`, `0` external requests, `0` console/page errors, Audits 1–10 including `songs_volume_speed_notation` & `learn_musical_notation_trainer`), plus visual inspection of screenshots `04`, `09`, `10`.
- Evidence locations: `evidence/e2e-browser-report.json`, `evidence/screenshots/{04,09,10}*.png`.

IMPLEMENT
- Added shared `playbackVolume` control (`0–100%`) across `guitarSynth.ts` (zero-output mute at `0%`), `SettingsScreen.tsx`, `TabHighway.tsx`, `LessonScreen.tsx`, `SongsScreen.tsx`, `ImportStudioScreen.tsx`, and `NotationTrainer.tsx`.
- Built standard guitar Treble Clef (`8vb`) mapper + MusicXML 3.1 exporter (`apps/web/src/music/notation.ts`) and custom vector SVG renderer (`apps/web/src/components/StaffNotation.tsx`).
- Replaced `TabHighway.tsx` dropdown with continuous `0–100%` Speed slider (`0% Paused` safe freeze), `0–100%` Volume slider (`Guide Sound` + live `backingGainRef` `Song Audio`), `Tab | Notation | Tab + Notation` toggle, click-to-hear on tab & staff notes, and `Export MusicXML`.
- Added `NOTATION_LESSONS` (`L07`–`L09`), Track 2 section + `Notation Trainer` shortcut in `LearnScreen.tsx`, static/highway staff views + hint-hide toggle in `LessonScreen.tsx`, and `NotationTrainer.tsx` (`Tools -> Notation Trainer` Explore & live-mic Drill).
- Left `4173` preview process (`PID 49824`) untouched and ran isolated E2E on port `4179`.

VALIDATE (re-run after final CSS edit)
- `cd apps/web && npm run typecheck` -> exit 0 (`0` errors).
- `cd apps/web && npm test` -> exit 0 (`3 test files, 18/18 passed`).
- `cd apps/web && npm run build` -> exit 0 (`dist/assets/index-Dkve63OT.js 422.70 kB`, `index-ChXKmgGu.css 7.08 kB`).
- `python scripts/e2e_verify.py` (port `4179`) -> exit 0 (`all_passed: true`, `11/11` audits including `songs_volume_speed_notation` & `learn_musical_notation_trainer`, `0` external requests, `0` console/page errors; `evidence/e2e-browser-report.json`).
- Visual Experience Gate: inspected `09-songs-notation-controls.png`, `10-notation-trainer.png`, `01-learn-desktop.png`, `05-learn-portrait-mobile.png`, and `04-tab-highway-landscape.png` (after CSS fix tightening landscape slider badges so `844x390` renders on one clean row with zero clipping).

REVIEW
- All planned Unit 4 controls, sliders, MusicXML export, notation lessons, and trainer checks `done (evidenced)`. Hardware speaker/guitar audition remains maintainer-gated on `http://127.0.0.1:4173` after refresh.

CLOSE
- Status: PARTIAL (all Unit 4 offline/Chrome/Vitest/visual gates **VERIFIED**; human guitar + speaker audition check remains maintainer-gated).
- Suggested commit title: `feat(web): add audible volume/0-100% speed sliders, standard musical notation, MusicXML export, and notation trainer`

AAR (Unit 4)
- Triggers: (1) Visual inspection of `04-tab-highway-landscape.png` caught slider badge wrapping/clipping at `844x390` landscape height after adding Speed/Volume sliders; (2) avoided port `4173` collision with the project’s live preview server by isolating E2E on port `4179`.
- Sustain: Screenshot Experience Gate at `844x390` immediately exposed the wrapped `75%` badge that automated DOM assertions missed.
- Improve approach: Apply `flex-wrap: nowrap; min-width: 0` inside landscape compact rules whenever adding multi-slider rows.
- Improve tools: Keeping `e2e_verify.py` on a dedicated non-default port (`4179`) prevents test runs from disrupting an open user preview on `4173`.
- Highest-risk evidenced weakness: MusicXML export currently quantizes event offsets/durations to 16th-note subdivisions (`divisions = 4`) in 4/4 measures -> Fix: Add selectable time signatures (`3/4`, `6/8`) and triplet tuplets in a future M3 notation expansion if needed.
- Lessons banked: Recorded in `docs/WORK-LOG.md` & `BACKLOG.md`.

---

## Task Record — Unit 5: Multi-Track Audio-to-Tab (WASM HPSS Solo + Local AI 6-Stem Demucs/Basic Pitch + IndexedDB Audio)
Task: Multi-Track Audio-to-Tab Separation (`Lead Guitar / Solo`, `Guitar Full`, `Rhythm Chords`, `Bass`, `Vocals`) with Rust WASM Spectral HPSS, Local `htdemucs_6s` + `Basic Pitch` ONNX Studio, and IndexedDB Stem Persistence (`FF-15`, `FF-09`)
Lane: FULL
Status: VERIFIED (offline Rust DSP, WASM, Vitest, Chrome E2E, live `:4174` AI Studio HTTP & stem download, and visual screenshots all passed; GitHub issue sync `#1`–`#23` remains external-auth `BLOCKED` and live audition with the project’s Suno `.mp3` on his speakers is ready on `4173`/`4174`)

BASELINE
- Pushed `origin/main` at `853456b`; open user preview server on `http://127.0.0.1:4173` (`PID 49824`) preserved untouched; RTX 5070 (`sm_120`) confirmed unsupported under PyTorch `2.5.1+cu121` (`RuntimeError: no kernel image`), triggering clean CPU fallback.

RECONCILE
- Reused `ChordAnalyzer` in `crates/fretforge-dsp/src/chord.rs` (extracted shared `compute_spectrum_range` / `spectrum_slice`) rather than duplicating FFT transforms.
- Reused `audioTranscriber.ts`, `midiParser.ts`, `ImportStudioScreen.tsx`, `SongsScreen.tsx`, `TabHighway.tsx`, `App.tsx`, and `launch_fretforge.bat`.
- Added `.venv/`, `.models/`, `.tmp_stems/` to `.gitignore`; kept 3-strike / standing-hazard sweep clean (localhost `127.0.0.1:4174` bound, `<= 200 MB` upload limit, path-traversal-guarded stem downloads, no external requests on page load).

PLAN
- Root cause reproduced: `transcribe.rs` fed full-band mixes into monophonic live-mic YIN (`FretForgeEngine`) and dropped notes with `confidence < 0.80` in Hybrid mode, yielding zero solo notes on dense tracks, while `SongDefinition` flattened to one event array and lost uploaded audio after save.
- Bounded unit:
  1. Reuse `ChordAnalyzer` FFT in `chord.rs` -> upgrade `transcribe.rs` with STFT Spectral HPSS + locally-whitened harmonic comb melody/solo & bass extractors (`MAX_HALF_HZ = 22.0`, generalized `k = 2..=16` integer-harmonic ghost suppression, log-compressed chroma) + add `full_band_solo.wav` stress fixture in `fretforge-bench`.
  2. Set up isolated `.venv` + cached `.models/` (`htdemucs_6s` + Spotify `Basic Pitch` `nmp.onnx`) and `scripts/ai_studio_server.py` (`127.0.0.1:4174`, `ffmpeg`-backed full-song separation, silence rejection).
  3. Add `SongTrack[]`, IndexedDB `audioBlobStore.ts`, `ImportStudioScreen` multi-track switcher + stem audio selector, `midiParser.ts` all-track support, and `SongsScreen` persistent track + stem loading.
  4. Verify Rust (`cargo test`, `clippy`, `wasm32`, `fretforge-bench`), Vitest, Vite build, Chrome E2E on isolated port `4179` (leaving the project’s `4173` server untouched), live HTTP `:4174` AI server verification, plus screenshots `11` & `12`.
- Evidence: `evidence/m0-dsp-benchmark.json`, `evidence/e2e-browser-report.json`, `evidence/screenshots/{11-multitrack-import-solo,12-songs-multitrack-freeplay}.png`.

IMPLEMENT
- `crates/fretforge-dsp/src/chord.rs`, `crates/fretforge-dsp/src/transcribe.rs`: STFT HPSS Wiener masking + median local floor + `MAX_HALF_HZ = 22.0` + `k = 2..=16` harmonic suppression + `TranscribeMode::BassLine = 3` + log-compressed chord chroma; rebuilt `apps/web/public/wasm/fretforge_dsp.wasm` (`111,281` bytes, `[]` imports).
- `crates/fretforge-bench/src/{synth.rs,main.rs}`: added `synth_drum_loop` and `fixtures/v1/full_band_solo.wav` (`Em->Am->C->G` + drums + guitar solo `[64, 67, 69, 71, 69, 67, 64, 62]`).
- `.venv/`, `requirements-ai.txt`, `.models/`, `scripts/ai_studio_server.py`, `launch_fretforge.bat`: isolated PyTorch/Demucs (`htdemucs_6s`) + Spotify `Basic Pitch` (`nmp.onnx`) local API server on `127.0.0.1:4174`.
- `apps/web/src/types/contracts.ts`, `apps/web/src/storage/audioBlobStore.ts`, `apps/web/src/importers/{audioTranscriber.ts,midiParser.ts}`, `apps/web/src/screens/{ImportStudioScreen.tsx,SongsScreen.tsx}`, `apps/web/src/App.tsx`, `apps/web/src/importers/importers.test.ts`: multi-track `SongTrack[]`, engine selector (`wasm` vs `ai`), per-stem IndexedDB persistence across reload, and `Delete` cleanup.

VALIDATE (all re-run after final edit)
- `cargo test --workspace` -> exit 0 (`7/7` passed).
- `cargo clippy --workspace --all-targets -- -D warnings` -> exit 0 (`0` warnings).
- `cargo build --release --target wasm32-unknown-unknown -p fretforge-dsp` -> `111,281` bytes, Node `WebAssembly.Module.imports` = `[]`.
- `cargo run --release -p fretforge-bench -- --fixtures fixtures/v1 --out evidence/m0-dsp-benchmark.json` -> exit 0, `all_gates_passed: true` (`tuner_48k` 42/42 `0.080c`, `mono_48k` `P=0.9730 R=1.0000 p95=42.67ms`, `negative` `0` credited, `chord_48k` `11/11` `0` FP, `transcribe_suite`: `riff_notes_matched: 8/8`, `chords_matched: 4/4`, `full_band_solo_matched: 6/8`, `full_band_chords_matched: 3/4`, `silence_events: 0`, `noise_events: 0`).
- `cd apps/web && npm run typecheck` -> exit 0 (`0` errors).
- `cd apps/web && npm test` -> exit 0 (`3 test files, 19/19 passed`, including `first_riff.wav` starting at `E2=40` & `full_band_solo.wav` lead/chords/bass).
- `cd apps/web && npm run build` -> exit 0 (`dist/assets/index-DViV-0YF.js 433.57 kB`, `index-ChXKmgGu.css 7.08 kB`).
- `python scripts/e2e_verify.py` (port `4179`) -> exit 0, `all_passed: true`, `12/12` audits passed (Audit 11 `import_full_band_multitrack_solo`: `lead_count=12`, `chords_count=5`, `has_bass_btn=true`, `songs_tracks_visible=true`, `idb_backing_visible=true` after reload), `0` external requests, `0` console/page errors. Visually inspected `11-multitrack-import-solo.png` & `12-songs-multitrack-freeplay.png` (clean rendering, zero clipping).
- Live Local AI 6-Stem Studio daemon (`127.0.0.1:4174`, `PID 50708`): `GET /health` (`ok: true`, `htdemucs_6s + basic-pitch-onnx (cpu)`) & `POST /api/separate-and-transcribe` on `full_band_solo.wav` + `GET /api/stems/...` WAV downloads (`full`, `guitar`, `backing_no_guitar`, `bass`, `vocals` each `1,881,644` bytes; tracks `Guitar Lead / Solo (18)`, `Guitar Full (Polyphonic · 18)`, `Rhythm Chords (4)`). Both `:4173` (`PID 49824`) and `:4174` (`PID 50708`) verified `Listen`.

REVIEW
- All planned Unit 5 requirements `done (evidenced)`; multi-track extraction works offline in Chrome (`WASM HPSS`) and with true neural 6-stem isolation (`htdemucs_6s + Basic Pitch`) when `:4174` runs. GitHub issue writes (`#1`–`#23`) remain external-auth `BLOCKED`.

CLOSE
- Status: **VERIFIED** for Unit 5 deliverables; the project’s real Suno `.mp3` speaker/guitar test queued in `SESSION-HANDOFF.md`.
- Suggested commit title: `feat(audio): add multi-track HPSS solo WASM transcriber, local AI 6-stem Demucs+BasicPitch server, and IndexedDB stem persistence`

AAR (Unit 5)
- Triggers: Vitest `importers.test.ts:156` failed twice (`84` instead of `40` on `first_riff.wav` onset) due to uncapped `±28 cents` frequency tolerance (> half E2 spacing above 2.5 kHz) and `HARMONIC_OFFSETS` stopping at the 9th harmonic; RTX 5070 `sm_120` unsupported in `torch 2.5.1+cu121`.
- Sustain: Full-stack testing caught the onset harmonic leak via Vitest and proved both offline WASM and live HTTP stem-download contracts end-to-end.
- Improve approach: Bound high-frequency harmonic search windows in Hz (`MAX_HALF_HZ`) and suppress harmonics algorithmically (`k = 2..=16`) rather than fixed offset tables.
- Improve tools: Keeping `e2e_verify.py` on `:4179` + `--self-test` & live HTTP stem-download checks on `:4174` prevents integration contract drift (`stems` URL map vs base64).
- Highest-risk evidenced weakness: `htdemucs_6s` runs on CPU (`~5-6s` per `10s` audio) because PyTorch `2.5.1+cu121` lacks `sm_120` CUDA kernels for RTX 5070 -> Fix: Upgrade `.venv` to a CUDA 12.8+ PyTorch nightly/release build with native `sm_120` kernels when desired for faster long-song AI separation.
- Lessons banked: Recorded in `BACKLOG.md` & `docs/WORK-LOG.md`.
