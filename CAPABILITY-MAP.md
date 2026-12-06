# FretForge Capability Map

Updated by delta on `2026-12-06` (post Unit 1 + Unit 2 + Unit 3 verification against `KennyG1990/FretForge`):

| Capability Area | Status | Evidence / Notes |
|---|---|---|
| Planning specs & GitHub issues (`#1`–`#23`) | Present | `docs/*.md`, `docs/BACKLOG.json`, `PROJECT-ADAPTER.md` |
| Pure-Rust DSP Engine (`fretforge-dsp`) | **Verified (Synthetic/WAV)** | YIN pitch + octave guard, onset + 2-hop confirm, EADGBE tuner, 8192-pt FFT chroma chord matcher, deterministic evaluator with playback-gate lockout, and full-song transcriber (`transcribe.rs` / `ff_transcribe_*`); `cargo test` (7/7), `clippy` (0 warn), `wasm32` (`93,395 B`, `0` imports) |
| Offline Fixture Synth & Benchmark (`fretforge-bench`) | **Verified** | Karplus-Strong guitar synth + 16-bit WAV generator (`fixtures/v1/*.wav`); `evidence/m0-dsp-benchmark.json` `all_gates_passed: true` (`48k` & `44.1k` + `transcribe_suite` `8/8` riff, `4/4` chords, `0` silence/noise) |
| Browser Real-Time Audio Pipeline (`AudioWorklet` + WASM) | **Verified (Chrome fake-mic WAV)** | `apps/web/public/worklets/fretforge-processor.js` + `audioEngine.ts`; live `e2_open.wav` E2E (`✓ In Tune`, `+0.0c`, L01 step advance), `silence.wav` (`0` progress), permission-denied fallback |
| Offline React/TS UI & Course 1 (`apps/web`) | **Verified (Web/Desktop)** | Onboarding, Learn, Tuner, Lesson runtime + Demo synth + Checkpoints, 6-lane clock-synced audible `TabHighway` (`Guide Sound` + synced `Song Audio`), Songs (Scored vs Ungraded + Custom), Import Studio, Chord Library, Metronome, Zod `1.0.0` Lesson Authoring, LocalStorage Export/Import/Reset, Accessibility (`100/115/130%` scale, high contrast, reduced motion, left-handed mirror); `tsc` + `vitest` (`13/13`) + `vite build` + Chrome `0` external requests + 8 screenshots inspected |
| `FF-15` Song & Tab Import Studio (`Audio-to-Tab` + `ASCII`/`MIDI`/`MusicXML` + Editor) | **Verified (Offline/WASM/E2E); Suno `.mp3` Ken-gated** | Unlimited local audio transcription (`Stereo Sides L-R` option, BPM estimator, Viterbi DP fingering, 24-chord progression, `?` uncertain tags), ASCII/MIDI/MusicXML importers, interactive event editor, `customSongs` persistence; `importers.test.ts` (`6/6`) + Chrome E2E Audits 6–8 + screenshots `07`–`08` |
| Project North Star & GitHub `main` + Issue Sync | **Verified** | `docs/NORTH-STAR.md`, `README.md`, pushed on `KennyG1990/FretForge` `main`, issues `#1`–`#23` synced honestly (`9` closed `VERIFIED`, `10` updated `PARTIAL`, `#23` documented `BLOCKED`) |
| Physical Acoustic/Electric Guitar Validation | **Pending (Ken-gated)** | Requires live instrument through PC mic or USB audio interface (`launch_fretforge.bat`) |
| Android Native Oboe Audio & Physical Phone UI | **Absent / Pending** | Android SDK/`adb`/device not configured on host yet |
| GitHub Projects v2 Board (`#23 [OPS-01]`) | **Blocked** | Local `gh` keyring token expired; awaiting `gh auth login` |
