# FretForge — Session Handoff & Morning Test Script

**One-line state:** FretForge M0–M2, Unit 3 (`FF-15` Audio-to-Tab + ASCII/MIDI/MusicXML + `docs/NORTH-STAR.md`), Unit 4 (`0–100%` Speed & Volume sliders, Treble Clef `8vb` Musical Notation, MusicXML export, `L07`–`L09`, `NotationTrainer`), and Unit 5 (Multi-Track `Lead Guitar / Solo`, `Rhythm Chords`, `Bass` extraction via offline Rust WASM HPSS + optional Local AI 6-Stem Studio `htdemucs_6s` & `Basic Pitch` ONNX on `:4174` + IndexedDB persistent stem audio across reloads) are built, verified across `7/7` Rust tests, `19/19` Vitest tests, and `12/12` Chrome/WASM E2E audits, and pushed on `KennyG1990/FretForge` `main`.

> **IMPORTANT REFRESH NOTE:** If you still have `http://127.0.0.1:4173` open from earlier, press **`Ctrl+F5`** once to load the new rebuilt UI! Both your preview server (`127.0.0.1:4173`, PID `49824`) and the Local AI 6-Stem Studio (`127.0.0.1:4174`, PID `50708`) are currently running and listening.

---

## Honest Status Summary
| Gate | Status | Notes |
|---|---|---|
| Rust DSP + Multi-Track HPSS Audio-to-Tab (`evidence/m0-dsp-benchmark.json`) | **VERIFIED** | `cargo test` 7/7, `clippy` 0 warnings, `wasm32` `111,281 B` (`0` imports), `fretforge-bench` `all_gates_passed: true` (`0.080c` tuner MAE @ 48k, `97.3%` prec / `100%` rec / `42.67 ms` p95, `11/11` chords, `transcribe_suite` `8/8` riff + `4/4` chords + `6/8` full-band solo + `3/4` full-band chords + `0` silence/noise). |
| Local AI 6-Stem Studio (`127.0.0.1:4174`) | **VERIFIED** | `htdemucs_6s` + Spotify `Basic Pitch` `nmp.onnx` (CPU mode — RTX 5070 `sm_120` unsupported in `torch 2.5.1+cu121`). Live `GET /health`, `POST /api/separate-and-transcribe` on `full_band_solo.wav` (`Guitar Lead / Solo (18)`, `Guitar Full (Polyphonic · 18)`, `Rhythm Chords (4)`), and `GET /api/stems/...` (`full`, `guitar`, `backing_no_guitar`, `bass`, `vocals`) all verified. |
| Offline Web/WASM Build & Unit Tests (`apps/web`) | **VERIFIED** | `tsc --noEmit` 0 errors, `vitest run` 19/19 pass (3 files, includes `first_riff.wav` starting at `E2=40` & `full_band_solo.wav` lead/chords/bass), `vite build` clean (`433.57 kB` JS bundle). |
| Chrome Real `AudioWorklet` + Visual E2E (`evidence/e2e-browser-report.json`) | **VERIFIED** | `0` external requests, `0` console/page errors, `12/12` audits passed (including Audit 11 `import_full_band_multitrack_solo` saving multi-track + IndexedDB audio across reload; all 12 screenshots `01..12` visually inspected). |
| GitHub `main` Code & Docs Push | **VERIFIED** | Pushed on `KennyG1990/FretForge` `main` (`HEAD == origin/main`). |
| GitHub Issues (`#1`–`#23`) & Projects v2 (`#23`) | **BLOCKED** | `[REPRODUCED]` `github-mcp-server` returned authentication error on write and local `gh` keyring token expired; `scripts/sync_github_tracker.py` + `bootstrap.py` ready after `gh auth login`. |
| Real Acoustic/Electric Guitar & Your Suno `.mp3` Audio Test | **Pending (Ken-gated)** | Ready for your eyeball & ear check below on `:4173` + `:4174`. |

---

## Testing Your Suno Song With Multi-Track + AI 6-Stem Separation (5 Minutes)
1. **Hard-refresh `http://127.0.0.1:4173` (`Ctrl+F5`)** (or run `launch_fretforge.bat` anytime to start both `:4173` UI and `:4174` AI Studio).
2. Go to **Import -> Audio Song -> Multi-Track Tab** and click **Check Local AI 6-Stem Studio (:4174)** — verify it shows `Local AI 6-Stem Studio online (cpu)`.
3. Upload your full Suno `.mp3` / `.wav`, select **Separation Engine -> Local AI 6-Stem Studio**, and click **Transcribe Multi-Track (Free Offline)**. *(Wait ~15–60s on CPU while Demucs separates 6 stems; or choose **Fast Multi-Track WASM** for instant offline separation.)*
4. Switch **TRACKS** pills between **`Lead Guitar / Solo`**, **`Guitar Full (Polyphonic)`**, **`Rhythm Chords`**, **`Bass`**, and **`Vocals`** — verify the lead solo notes appear on the tab/staff highway!
5. Switch **Play Audio Stem** between `Isolated Guitar Only`, `Backing Track (No Guitar — Play Along!)`, and `Full Original Song` and press **Start** (`Speed` slider `0–100%`, `Volume` slider `0–100%`, `Tab | Notation | Tab + Notation`).
6. Click **Save to My Songs**, reload the page (`Ctrl+R`), open **Songs -> Free Play (Audible)** on your saved song, and confirm both the **TRACKS** pills and **Song Audio** stem selector stayed saved!

---

## Hot Files, Git State & Projects v2 Setup
- Rust DSP & multi-track transcriber: `crates/fretforge-dsp/src/{pitch.rs,onset.rs,tuner.rs,chord.rs,transcribe.rs,evaluator.rs,engine.rs,lib.rs}`
- Local AI 6-Stem sidecar: `scripts/ai_studio_server.py`, `requirements-ai.txt` (weights cached in `.models/`, isolated `.venv/`, both gitignored)
- Web UI, IndexedDB & Importers: `apps/web/src/importers/*`, `apps/web/src/storage/audioBlobStore.ts`, `apps/web/src/screens/{ImportStudioScreen.tsx,SongsScreen.tsx}`, `apps/web/src/components/TabHighway.tsx`
- **One-command fix for Projects v2 (`#23 [OPS-01]`) & issue tracker (`#1`–`#23`):**
  ```powershell
  gh auth login -h github.com && gh auth refresh -s project && python bootstrap.py && python scripts/sync_github_tracker.py --close-ops01
  ```
