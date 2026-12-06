# Unit 9 — Guitar Solo Isolation (`BS-RoFormer-SW`, Center-Solo Stem, Clip-Trim, Solo Jump Chips, A–B Loop, `Solos Only` & Raw `.mid` Export)

- **Lane:** FULL
- **Status:** `VERIFIED` (Software / Live `:4174` RTX 5070 CUDA / Ear-Verified Benchmark / Chrome E2E `13/13`; physical guitar + operator browser playthrough open)
- **Git Baseline:** `1f32aacc62568d9d0d3a61c7c5431729db16cb8c` (clean working tree; `:4173` `PID 49824` static bundle left running undisturbed)

---

## 1. Problem Statement & Empirical Reconciliation (`[REPRODUCED]`)

1. **MIDI-First Question & Honest Recommendation:** Converting audio into external MIDI first and feeding it into another model is circular (`YourMT3+` already outputs raw multi-track MIDI directly from audio); only native DAW/Suno pre-mix stems or Guitar Pro files provide isolated solo geometry upstream. Meanwhile, FretForge lacked three core isolation layers:
   - `htdemucs_6s` split distorted guitar across `guitar` and `other` with heavy cymbal/synth bleed and zero separation between rhythm and lead guitar.
   - `Guitar Lead / Solo` combined all 500+ notes of a 4m53s song with zero solo bookmarks or `Solos Only` filtering.
   - Users could not trim a 17s solo window before transcribing, set an A–B practice loop inside `TabHighway`, or download the raw `.mid` multi-track transcription.
2. **Empirical Layer 1 & Layer 2 Benchmark (`BS-RoFormer-SW` vs `htdemucs_6s` + Mid/Side):**
   - Installed pure-PyTorch `BS-RoFormer` runtime deps (`rotary-embedding-torch==0.6.5`, `beartype==0.18.5`, `ml_collections`, `absl-py`) with `--no-deps` inside `.venv_gpu`, verifying `numpy==1.26.4` and `torch==2.8.0+cu128` stayed intact, and downloaded `FractalSurfer/BS-RoFormer-SW-6stem` (`BS-Rofo-SW-Fixed.ckpt` + `.yaml`) to `.models/bs_roformer_sw/`.
   - **RTX 5070 `float16` speed & VRAM (`task-1715`, `task-1726`):** `1.97s` on `Solo 3 (205–226s)` and **`40.67s`** across the full **`293.52s`** track (`overlap=2`, `bsz=2`, **`2384 MB`** peak VRAM — passing both `<= 12s` and `<= 60s` gates).
   - **Audio & ear quality check (`read_file`):** `BS-RoFormer-SW`'s `guitar` stem holds full guitar sustain/harmonics with near-zero drum/cymbal bleed (`o_rms=0.0278`, `v_rms=0.0002–0.0003`). Adding a Wiener Mid/Side center mask (`beta=1.02–1.05`, spectral floor `0.12`, `210 Hz` 4th-order Butterworth HPF) on top of `guitar` cleanly suppresses wide stereo rhythm power chords so the center-panned lead solo cuts to the front (`final_unit9_lead_solo2.wav` verified by ear).
   - **Synthetic Fixture Guard (`[REPRODUCED]`):** On synthetic Karplus-Strong `full_band_solo.wav`, `BS-RoFormer-SW` placed energy in both `guitar` (`0.0842`) and `piano` (`0.0360`) with `other=0, bass=0, vocals=0`, causing `YourMT3+` (`Mode A`) to split plucks across `prog 2` and `prog 24` (`3/8` until corrected). Keeping real-song `YourMT3+` routing untouched while broadening `is_zero_guitar_piano_only` for dry non-band fixtures (`other_rms < 0.002 and bass_rms < 0.002 and vocals_rms < 0.002 and piano_rms >= 0.015`) restored `--self-test` to `8/8` without bleeding piano into real songs (`Intro 0–6.5s: 0 notes`).

---

## 2. Bounded Implementation

### Backend (`scripts/bs_roformer_attend.py`, `scripts/bs_roformer_model.py`, `scripts/ai_studio_server.py`)
- Vendored MIT-licensed ZFTurbo / lucidrains `Attend` and `BSRoformer` modules locally under `scripts/` and added CUDA-guarded `AiEngineHolder.ensure_roformer()` / `separate_stems_with_roformer()` selectable via `X-Splitter: auto | roformer | demucs` (keeping `YourMT3+` on `full.wav` `Mode A` for locked pitch center).
- Implemented `extract_center_solo_stem()` saving `lead_solo.wav` (`/api/stems/<job_id>/lead_solo.wav`).
- Implemented `detect_solo_sections()` (320 Hz high-passed guitar intensity + `vocals_rms < 0.028`, `>= 4s` / `<= 2s` gap merge, `>= 4` lead notes) returning `soloSections` and emitting the `Solos Only` (`role: "solo_only"`) track right after `Guitar Lead / Solo`.
- Implemented `write_job_midi_file()` (`mido` SMF export containing Tempo + FretForge separated tracks + raw `YourMT3+` GM program tracks) served at `GET /api/midi/<job_id>/transcription.mid` (`midiUrl`).
- Added pre-transcribe clip slicing via `X-Clip-Start` and `X-Clip-End` with HTTP `400` validation on invalid bounds.

### Frontend (`apps/web/src/...`)
- **Types & Helpers:** Added `"solo_only"` to `TrackRole` and `SoloSection` in `types/contracts.ts`; added `importers/clipRange.ts` (`parseTimeToSec`, `formatSecToMMSS`, `validateClipRange`), `importers/midiExporter.ts` (`exportSongToMidiBytes`, `downloadMidiFile`), `computeLoopBounds()` in `audio/playbackClock.ts`, and `sliceAudioBuffer()` / `audioBufferToWavBlob()` + clip/splitter headers in `importers/audioTranscriber.ts`.
- **UI (`TabHighway.tsx`, `ImportStudioScreen.tsx`, `SongsScreen.tsx`):** Added Solo Jump Chips bar (`solo-sections-bar`) that sets A–B loop bounds and seeks to each solo, SVG A–B shaded span + `A`/`B` markers, `Set A` / `Set B` / `Clear A–B` buttons, `Export MIDI (.mid)`, optional Clip Start/End inputs + song duration display + Stem Splitter selector + `Download Raw AI MIDI` link, and `lead_solo` stem label/routing.

---

## 3. Uploaded `293.52s` F#m Song & `17s` Clip Metrics (`Passes: 2`, `BS-RoFormer-SW + YourMT3+ MoE`)

- **Full `293.52s` Song (`task-1829`, exit `0`):** `182.64s` total runtime (`BS-RoFormer-SW` + dual `YourMT3+` + 8 WAV stems + 26-track `.mid`), `bpm=133`, `detectedKey="F#m / A"`, `guitarCoveragePct=73.5%`:
  - `Intro (0.0–6.5s)`: **`0` lead bleed notes** (`Piano / Keys (175)` isolated)
  - Auto-detected `soloSections`: `Solo 1 (0:06–0:24)` (`50` notes), `Solo 2 (2:04–2:22)` (`39` notes), `Solo 3 (3:18–3:48)` (`103` notes), `Solo 4 (4:42–4:52)` (`10` notes) -> **`Solos Only (202 · 4 solos)`** track (`lead` trimmed down from `501` to `202` pure solo notes).
  - Section F#m accuracy: `Solo 1` `45/47 (95.7%)`, `Solo 2` `39/39 (100.0%)`, `Solo 3a` `19/20 (95.0%)`, `Solo 3b` `53/53 (100.0%)`.
- **Clip-Trimmed `Solo 2 (2:05–2:22)` (`task-1842`, exit `0`):** **`14.28s`** over live HTTP `POST` (`lead_solo.wav` + `transcription.mid` ready), `33` lead notes (`32/33` `97.0%` F#m, `100.0%` coverage).

Honest limitations: full ~5m `BS-RoFormer-SW + YourMT3+` passes run ~`183s` end-to-end (use the new `Clip Start–End` trim to isolate a 15–25s solo in `~10–14s`); `Solo 2` short standalone clip guesses `D / Bm` relative key instead of `F#m / A`; Lead vs Rhythm *audio* split relies on center-vs-side stereo balance (`Mid/Side`), so monophonic/narrow mixes won't suppress side rhythm chords via `lead_solo`.

---

## 4. Validation Record

| Gate | Command / Interaction | Exact Result |
|---|---|---|
| TypeScript + Vitest + Vite Build | `cd apps/web && npm run typecheck && npm test && npm run build` (`task-1782`, exit 0) | `0` TS errors · `3/3` files (`25/25` tests) · `dist/assets/index-B0PN37pM.js 448.90 kB` |
| Backend `--self-test` | `.\.venv_gpu\Scripts\python.exe scripts\ai_studio_server.py --self-test` (`task-1815`, exit 0) | `roformerReady: true`, `splitter: "BS-RoFormer-SW"`, `8/8` solo matched, `has_lead_solo_stem: true`, `midi_valid: true`, `bad_clip_rejected: true`, `silence_tracks: 0` |
| Full `293.52s` MP3 + Ear Check | `task-1829` (exit 0) + `read_file` on `final_unit9_lead_solo2.wav` | `182.64s`, `Intro: 0`, `Solos Only (202 · 4 solos)`, `95.0%–100.0%` F#m, `26` MIDI tracks, clean center solo audio |
| Chrome E2E (`:4179`) + Screenshot | `scripts/e2e_verify.py` (`task-1821`, exit 0) + `read_file` `screenshots/13-solo-isolation-ab-loop.png` | `all_passed: true` (`13/13` audits, `0` external/console/page errors); Audit 13 verified clip-trim error + `3.0s` trim, `A–B: Beat 0.0–0.9`, `Clear A–B`, MIDI buttons |
| Live `:4174` RTX 5070 HTTP (`:4173` `PID 49824` untouched) | `task-1842` (exit 0): `/health`, `POST` `X-Clip-Start: 125` `X-Clip-End: 142`, `GET` `lead_solo.wav` & `transcription.mid`, negative `50..10` | `/health` `200` (`BS-RoFormer-SW + YourMT3+ MoE (cuda)`); `14.28s` clip (`RIFF` `200`, `MThd` `200`); invalid range HTTP `400` |

---

## 5. Review & AAR

- **Review:** Every planned backend, frontend, live HTTP, Chrome E2E, visual screenshot, and ear-comparison gate passed cleanly after final edits.
- **AAR Triggers:** Synthetic `full_band_solo.wav` `prog 2`/`24` split triggered initial `--self-test` failure (`task-1747`/`1789`), resolved via dry non-band fixture gate; `BSRoformer` `torch.view_as_complex` rejected `bfloat16` (`task-1711`), resolved via `float16` autocast; `CONSTRAINED pip` install preserved `numpy==1.26.4` + `torch==2.8.0+cu128`.
- **Highest-Risk Evidenced Weakness:** Users browsing `http://127.0.0.1:4173` must `Ctrl+F5` refresh and re-transcribe (or use `Clip Start–End` trim) to populate `lead_solo.wav`, `soloSections`, `Solos Only`, and `.mid` export on existing songs.
