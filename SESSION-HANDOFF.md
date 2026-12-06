# FretForge — Session Handoff & Morning Test Script

**One-line state:** FretForge M0–M2, Unit 3 (`FF-15` full-length offline Audio-to-Tab + ASCII/MIDI/MusicXML Import Studio + `docs/NORTH-STAR.md`), and Unit 4 (Volume slider `0–100%`, continuous Speed slider `0–100%`, Treble Clef `8vb` Musical Notation view & MusicXML export, `L07`–`L09` + interactive `NotationTrainer`) are built, verified across `18/18` unit tests and `11/11` Chrome/WASM E2E audits, and pushed on `KennyG1990/FretForge` `main`. *(If you still have `http://127.0.0.1:4173` open in your browser, press **`Ctrl+F5`** once to load the rebuilt app!)*

---

## Honest Status Summary
| Gate | Status | Notes |
|---|---|---|
| Rust DSP + Audio-to-Tab & WAV Benchmark (`evidence/m0-dsp-benchmark.json`) | **VERIFIED** | `cargo test` 7/7, `clippy` 0 warnings, `wasm32` `93,395 B` (`0` imports), `fretforge-bench` `all_gates_passed: true` (`0.080c` tuner MAE @ 48k, `97.3%` prec / `100%` rec / `42.67 ms` p95, `11/11` chords, `transcribe_suite` `8/8` riff + `4/4` chords + `0` silence/noise). |
| Offline Web/WASM Build & Unit Tests (`apps/web`) | **VERIFIED** | `tsc --noEmit` 0 errors, `vitest run` 18/18 pass (3 files, includes Node WASM transcription, Treble Clef `8vb` notation, MusicXML round-trip & sliders), `vite build` clean (`422.70 kB` JS bundle). |
| Chrome Real `AudioWorklet` + Visual E2E (`evidence/e2e-browser-report.json`) | **VERIFIED** | `0` external network requests, `0` console/page errors, `11/11` audits green (`e2_open.wav` drives Tuner & L01, `silence.wav` gives `0` progress, denied permission degrades cleanly, Audio-to-Tab WAV & ASCII Tab produce audible playable `TabHighway`, Songs `0–100%` Speed & Volume sliders + `Tab \| Notation` switch + `L07`–`L09` + `NotationTrainer`, all 10 screenshots `01..10` inspected). |
| GitHub `main` Code & Docs Push | **VERIFIED** | Pushed on `KennyG1990/FretForge` `main` (`30b0f0d`, `21fdc22`, `8190860`, `7e8d679` + Unit 4 commit; `HEAD == origin/main`). |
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
   - **Full-Song Audio-to-Tab:** Select your local Suno `.mp3` / `.wav` / `.m4a` -> try `Hybrid (Chords + Lead)` (or `Chords Only` for rhythm) and toggle `Stereo Sides (L-R)` if center vocals/kick drums dominate -> click **Transcribe Full Song (Free Offline)** (zero length cap).
   - **Convert to Musical Notation & Save:** Click **Convert / Export MusicXML** to download standard `.musicxml` sheet music for any song/tab, fix any `?` uncertain event in the editor, optionally attach a YouTube reference URL, and click **Save to My Songs**.
   - **Audible Practice + Sliders + Notation View:** On `Songs -> Free Play (Audible)` (e.g. `Iron Porch Blues`) or `Import Studio`, test:
     - **Speed slider (`0%–100%`):** Slide down to `0%` (`0% Paused`), `40%`, `65%`, `100%` smoothly.
     - **Volume slider (`0%–100%`):** Adjust `Guide Sound`, metronome, and `Song Audio` (`0%` mutes cleanly).
     - **Tab | Notation | Tab + Notation:** Switch views live and click any notehead on the staff or fret pill on the tab highway to hear it immediately!
   - **Static Tab / MIDI / MusicXML:** Paste any 6-line ASCII tab or upload `.mid` / `.xml` / `.musicxml` -> confirm instant playable Tab + Treble Clef (`8vb`) Notation.
7. **Test Learning Musical Notation (`Learn -> Track 2` & `Tools -> Notation Trainer`):**
   - Open `Learn` -> scroll to **Track 2: Learn Musical Notation (Treble Clef 8vb)** -> start lesson **07 Read Musical Notation: The 6 Open Strings** (`Hide Fretboard Hint` toggles pure sight-reading!).
   - Click **Notation Trainer** (hero button or `Tools -> Notation Trainer`) -> click notes in **Explore Staff ↔ Fretboard** to hear them and see Treble Clef + fretboard mapping together, then test **Sight-Reading Quiz** with note buttons or your real guitar mic!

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
