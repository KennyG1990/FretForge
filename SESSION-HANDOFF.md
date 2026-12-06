# FretForge — Session Handoff & Morning Test Script

**One-line state:** FretForge M0 (Rust DSP + WASM), M1/M2 (offline React/TS web app, Course 1, Tuner, Chords, 6-lane audible Tab Highway, Songs, Metronome, Local Profiles, Lesson Schema Authoring), and Unit 3 (`FF-15` full-length offline Audio-to-Tab + ASCII/MIDI/MusicXML Import Studio + `docs/NORTH-STAR.md`) are built, verified on Chrome/WASM, and pushed on `KennyG1990/FretForge` `main` (`PARTIAL` overall pending your real guitar, real Suno `.mp3`, Android device, and `BLOCKED` on GitHub issue/board API writes until `gh auth login`).

---

## Honest Status Summary
| Gate | Status | Notes |
|---|---|---|
| Rust DSP + Audio-to-Tab & WAV Benchmark (`evidence/m0-dsp-benchmark.json`) | **VERIFIED** | `cargo test` 7/7, `clippy` 0 warnings, `wasm32` `93,395 B` (`0` imports), `fretforge-bench` `all_gates_passed: true` (`0.080c` tuner MAE @ 48k, `97.3%` prec / `100%` rec / `42.67 ms` p95, `11/11` chords, `transcribe_suite` `8/8` riff + `4/4` chords + `0` silence/noise). |
| Offline Web/WASM Build & Unit Tests (`apps/web`) | **VERIFIED** | `tsc --noEmit` 0 errors, `vitest run` 13/13 pass (2 files, includes Node WASM transcription), `vite build` clean (`390.05 kB` JS bundle). |
| Chrome Real `AudioWorklet` + Visual E2E (`evidence/e2e-browser-report.json`) | **VERIFIED** | `0` external network requests, `0` console/page errors, `9/9` audits green (`e2_open.wav` drives Tuner `✓ In Tune +0.0c` & L01 `Open E2 -> Open A2`, `silence.wav` gives `0` progress, denied permission degrades cleanly, Audio-to-Tab WAV & ASCII Tab produce audible playable `TabHighway`, all 8 screenshots `evidence/screenshots/01..08.png` visually inspected). |
| GitHub `main` Code & Docs Push | **VERIFIED** | Commits `30b0f0d`, `21fdc22`, `8190860` + sync-script commit pushed on `KennyG1990/FretForge` `main` (verified `HEAD == origin/main`). |
| GitHub Issues (`#1`–`#23`) & Projects v2 (`#23`) | **BLOCKED** | `[REPRODUCED]` `github-mcp-server` write returned `Authentication Failed: Requires authentication` (reads only worked because repo is public) and local `gh` keyring token expired; dry-run-verified `scripts/sync_github_tracker.py` + `bootstrap.py` are ready to execute after `gh auth login`. |
| Real Acoustic/Electric Guitar & Suno `.mp3` Audio Test | **PARTIAL (Ken-gated)** | Needs your actual guitar + mic/USB interface and a real Suno song file via `launch_fretforge.bat`. |
| Physical Android Device / Oboe Low-Latency | **PARTIAL (Not Started)** | Android SDK / `adb` / physical phone not configured on this PC yet. |
| Reference Video Audit (`FF-22`) | **PARTIAL** | Web/mobile layouts verified visually; linked YouTube walkthrough videos still unreviewed. |

---

## Morning Test Script (5 Minutes With Your Guitar + Suno Song)
1. **Launch offline app:** Double-click `launch_fretforge.bat` in `g:\F-rescue-2026-09-26\DEV_ENV\projects\FretForge` (opens `http://127.0.0.1:4173`, zero internet calls).
2. **Onboarding:** Pick Experience, Acoustic/Electric, Right/Left-handed -> click **Enable Mic & Calibrate Noise Floor** -> stay quiet for 1.5 s -> click **Start Learning ->**.
3. **Test Live Tuner (`Quick Tuner` or `Tools -> Tuner`):**
   - Pluck each open string `E2 A2 D3 G3 B3 e4` on **Auto-Detect** -> verify pitch stabilizes and shows `✓ In Tune` inside `±5 cents`.
   - Click `E2` (lock string 6) and intentionally pluck `A2` -> verify red `✕ Wrong string — heard A2` badge appears.
   - Click `♪ Play E2` -> verify app tone plays cleanly and does NOT falsely register as your mic input.
4. **Test Guided Lesson (`Learn -> L01 Posture & Tuning` -> `L02 Open Strings Walk`):**
   - Walk `Explain -> See & Hear Demo -> Your Turn` -> pluck `E2` and `A2` -> confirm real progression to `Results`, and check `Learn` unlocks `L02`.
   - Test **Silence** (do not play for 3 s) -> confirm it stays waiting and never auto-passes.
5. **Test Songs / Chords / Tools / Settings:**
   - Open `Chords`, pick `Em`, click **Start Live Chord Check**, strum full `Em` (`✓ Matched`) vs muted `G` string (`✕ Partial Em`) vs `Am` (`✕ Wrong notes`).
   - Open `Songs -> Iron Porch Blues -> Free Play (Ungraded)` -> test `Tempo 75%`, `Loop`, `Seek`.
   - Open `Settings` -> test `Left-handed (mirrored)` + `130%` text scale -> confirm `Chords` diagram mirrors while `TabHighway` lanes stay `e B G D A E` top-to-bottom. Click `Export Progress JSON` to inspect local state.
6. **Test Import Studio With Your Suno Song & Tabs (`Import` tab):**
   - **Full-Song Audio-to-Tab:** Select your local Suno `.mp3` / `.wav` / `.m4a` -> try `Hybrid (Chords + Lead)` (or `Chords Only` for rhythm) and toggle `Stereo Sides (L-R)` if center vocals/kick drums dominate -> click **Analyze & Convert Full Song** (runs across the whole track with zero length cap).
   - **Review & Edit:** Fix any `?` uncertain bar/note in the event editor table, optionally paste a YouTube reference URL, and click **Save to Songs & Open in Player**.
   - **Hear the Moving Tab:** On the `TabHighway`, verify `♪ Guide Sound: On` plays the transcribed guitar notes/chords in sync with the moving playhead and `♫ Song Audio: On` plays your original uploaded audio aligned at `50/75/90/100%` speed.
   - **Static Tab / MIDI / MusicXML:** Paste any 6-line ASCII tab or upload `.mid` / `.xml` / `.musicxml` -> confirm instant conversion into a live, audible moving practice highway.

---

## Hot Files, Git State & Projects v2 Setup
- Rust DSP & full-song transcriber: `crates/fretforge-dsp/src/{pitch.rs,onset.rs,tuner.rs,chord.rs,transcribe.rs,evaluator.rs,engine.rs,lib.rs}`
- WAV fixture synth & benchmark: `crates/fretforge-bench/src/{synth.rs,wav.rs,main.rs}`, fixtures in `fixtures/v1/`
- Web AudioWorklet + WASM bridge: `apps/web/public/worklets/fretforge-processor.js`, `apps/web/src/audio/{audioEngine.ts,guitarSynth.ts}`
- Importers & Audible Highway: `apps/web/src/importers/*`, `apps/web/src/screens/ImportStudioScreen.tsx`, `apps/web/src/components/TabHighway.tsx`
- App & logic: `apps/web/src/engine/{lessonMachine.ts,lessonSchema.ts,adaptiveEngine.ts}`, `apps/web/src/content/curriculum.ts`, `apps/web/src/storage/profileStore.ts`
- Note on repo visibility: `KennyG1990/FretForge` on GitHub is currently **public** (the Notion handoff originally requested private — toggle in GitHub Settings if you want it private).
- Git state: Changes committed cleanly and pushed to `origin/main` per your authorization (`30b0f0d`, `21fdc22`, `8190860` + sync-script commit; `target/`, `node_modules/`, `dist/` excluded via `.gitignore`).
- **One-command fix for Projects v2 (`#23 [OPS-01]`) & issue tracker (`#1`–`#23`):**
  ```powershell
  gh auth login -h github.com && gh auth refresh -s project && python bootstrap.py && python scripts/sync_github_tracker.py --close-ops01
  ```
