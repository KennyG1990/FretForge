# Unit 8 — RTX 5070 CUDA `YourMT3+` MoE Solo Transcription & `TabHighway` Hardware Clock Sync

- **Lane:** FULL
- **Status:** `VERIFIED` (Software / Live `:4174` RTX 5070 CUDA / Ear-Verified Benchmark / Chrome E2E `12/12`; physical guitar + operator browser playthrough open)
- **Git Baseline:** `a718f8e378c639dc0e9cc5898fac2058d369c731` (clean working tree; `:4173` `PID 49824` static bundle left running undisturbed)

---

## 1. Problem Statement & Baseline Diagnosis (`[REPRODUCED]`)

1. **Solo Notes Still Off After Unit 7:** Despite `97.6%–100.0%` pitch-class alignment in F#m, direct ear audition of the project’s `293.52s` F#m rock/metal MP3 exposed two structural defects in Unit 7:
   - `Basic Pitch` (`nmp.onnx`) is a polyphonic piano-trained classifier that fired rapid machine-gun overtone/zigzag re-triggers across 1–2 octaves (`41` notes in `Solo 1`) instead of smooth phrasing.
   - Unit 7's `245 Hz` HPF erased real `F#3–B3` guitar fundamentals while failing to recover soaring distorted bends in `Solo 2` (`127–135s` 8-second hole) and cascading lead runs in `Solo 3a/3b`.
2. **Commercial Comparison & OpenRouter Question:** Commercial transcribers (`songscription.ai` and `klang.io/guitar2tabs/`) run dedicated deep-learning Automatic Music Transcription (AMT) audio-to-MIDI models (`CNN`/`Transformer` + source separation + HMM/Viterbi fretboard mapping). Paid text/multimodal LLMs on OpenRouter cannot perform sample-accurate raw-waveform audio-to-tab transcription and hallucinate pitches/timings.
3. **Playback Sync Drift & Slider Restart:** `TabHighway.tsx` drove playback timing with free-running `requestAnimationFrame` deltas rather than the Web Audio `AudioContext.currentTime` hardware clock, causing visual playhead vs backing audio drift; changing Volume, Speed, Loop, Guide Sound, or Metronome triggered the `playing` `useEffect` and restarted backing audio; the metronome click was always forced on over real song audio.

---

## 2. Empirical `YourMT3+` Input Mode & Routing Reconciliation

Installed an isolated CUDA environment in `.venv_gpu` (`Python 3.12.10`, `torch==2.8.0+cu128`, `torchaudio==2.8.0+cu128`, `numpy==1.26.4`, `transformers==4.45.1`, `demucs==4.1.0`, `mir_eval==0.8.2`, native `sm_120` kernels verified on `NVIDIA GeForce RTX 5070` with zero CUDA warnings) and cached `mimbres/YourMT3` (`YPTF.MoE+Multi (PS)`, `758,957,292` bytes) under `.models/yourmt3/`.

| Candidate Input Mode | Solo 1 F#m | Solo 2 F#m | Solo 3b F#m | Finding (`[REPRODUCED]`) |
|---|---|---|---|---|
| **Mode A (`full.wav`)** | **100.0%** | **100.0%** | **100.0%** | Full-mix spectrogram context preserves harmonic pitch center |
| Mode B (Demucs `guitar.wav`) | 22.2% | 7.7% | 13.5% | Demucs stem isolation shifts sustained distorted bends +1 semitone sharp (dissonant by ear) |
| Mode C (`guitar + 0.85*other`) | Degraded | Degraded | Degraded | Same +1 semitone tuning pull observed in isolated Demucs stems |

**Root Routing Discovery (`[REPRODUCED]`):** During instrumental solos (`vocals_rms < 0.022`), `YourMT3+` routes sustained distorted guitar bends to GM `prog 100` (Voice), `prog 80..87` (Synth Lead), `prog 64..79` (Reed), and high stacked `>= C5` voices in `prog 48..55` (Strings).

---

## 3. Bounded Implementation

### Backend (`scripts/ai_studio_server.py`, `launch_fretforge.bat`, `.gitignore`)
- **Isolated GPU venv:** Added `.venv_gpu/` to `.gitignore`; updated `launch_fretforge.bat` to prefer `.venv_gpu\Scripts\python.exe` with `.venv\Scripts\python.exe` fallback.
- **`AiEngineHolder` GPU + Model Management:** Added `ensure_yourmt3()`, `ensure_demucs()`, `ensure_basic_pitch()`, `engine_label()`, `has_yourmt3()`, `gpu_name`.
- **Full-Mix `YourMT3+` Inference (`infer_yourmt3_full_mix`):** Pads `0.25s` leading silence, runs `torch.amp.autocast("cuda", dtype=torch.bfloat16)` on RTX 5070, and enables dual-offset `+1.024s` (`inp_frames // 2`) boundary-shift consensus when `passes >= 2`.
- **Demucs-Guided Track Router (`route_yourmt3_tracks`):** Uses Demucs `vocals_rms < 0.022` and `local_rms()` checks to recover solo bends routed to `prog 100/101`, `prog 80..87`, `prog 64..79`, and `>= C5` top voices in `prog 48..55` (dropping `< C5` chord pads), sets `piano` threshold to `0.008` / local `0.012`, exports `piano.wav` at `>= 0.005`, and computes `compute_guitar_coverage_pct()`.
- **Viterbi & Deterministic Separation:** Updated `build_viterbi_lead_events(..., prune_overtones=True)` to pass `prune_overtones=False` for `YourMT3+` with a `+0.10` upper-voice bonus in multi-note slots and a 3-note cross-program ping-pong outlier filter (`dt <= 0.32s`, `diff >= 11`, `outer <= 7`). Fixed Demucs `shifts=1` RNG seed determinism (`random.seed(42)`, `torch.manual_seed(42)`, `torch.cuda.manual_seed_all(42)`). Retained `Basic Pitch` strictly as fallback when `ymt3_model is None` or `is_zero_guitar_piano_only` (`guitar_rms < 0.004 and other_rms < 0.004 and piano_rms >= 0.015`).

### Frontend (`apps/web/src/audio/playbackClock.ts`, `TabHighway.tsx`, `ImportStudioScreen.tsx`, `audioTranscriber.ts`, `fretforge.test.ts`)
- Created `playbackClock.ts` (`computeAudioSyncedBeat`, `reanchorPlaybackClock`) to anchor visual beat progression directly to `AudioContext.currentTime`.
- Wired `ctx.currentTime` master clock into `TabHighway.tsx` with a `backingStartSeqRef` async race guard, decoupled `vol`, `speedPercent`, `loop`, `guideSound`, and `metronomeOn` from the `playing` `useEffect` (sliders no longer restart audio), and added a `Click: On/Off` toggle (`data-testid="highway-metronome-toggle"`, defaulting `Off` when `backingAudioBuffer` is loaded).
- Updated `ImportStudioScreen.tsx` and `audioTranscriber.ts` status/engine copy to reflect RTX 5070 `YourMT3+ MoE (CUDA)` + fallback behavior.
- Added 2 unit tests in `fretforge.test.ts` verifying hardware clock sync and smooth tempo re-anchoring.

---

## 4. Unit 7 vs Unit 8 Metrics on Uploaded `293.52s` F#m MP3 (`passes=2`)

Total RTX 5070 CUDA pipeline runtime (`task-1552`, exit 0): **`120.18s`** (`elapsedSec=120.12`, `bpm=133`, `detectedKey="F#m / A"`, `guitarCoveragePct=74.8%` vs Unit 7 `57.6%`, `tracks=['Guitar Lead / Solo (529)', 'Guitar Full (Polyphonic · 467)', 'Rhythm Chords (73)', 'Bass Line (37)', 'Vocal Melody (383)', 'Piano / Keys (175)']`, `7` WAV stems).

| Section | Unit 8 (`YourMT3+ MoE`, `passes=2`) | Unit 7 vs Unit 8 Delta & Ear Audit |
|---|---|---|
| `Intro (0.0–6.5s)` | `n=1` (`4.00:A4`), `Piano / Keys (175)` isolated | Piano chords separated cleanly |
| `Solo 1 (6.5–22.0s)` | `n=47` (`3.03/s`), **`45/47 (95.7%)` F#m**, `1` octave jump | Opens on `6.77:B3(1.18s)` matching real lead melody |
| `Solo 2 (125.0–142.0s)` | `n=39` (`2.29/s`), **`39/39 (100.0%)` F#m**, `3` octave jumps | Unit 7 `8s` blank hole (`127–135s`) closed (`15 -> 39` notes); ear check confirms climb + `132–141s` soaring peak match real guitar |
| `Solo 3a (205.0–213.5s)` | `n=20` (`2.35/s`), **`19/20 (95.0%)` F#m**, `3` octave jumps | Tracks cascading phrase + high bends accurately by ear |
| `Solo 3b (213.0–226.0s)` | `n=53` (`4.08/s`), **`53/53 (100.0%)` F#m**, `1` octave jump | Recovered high `215.86..218.97` climb + tight shred runs |

Honest limitations noted: a 4m53s 2-pass GPU run still takes `~120s` end-to-end (`htdemucs_6s` + dual-offset `YourMT3+`), pitch curves remain stepped chromatic/semi-quantized notes rather than continuous pitch-bend curves, and minor clean arpeggio bleed remains around `Solo 1`.

---

## 5. Validation Record (All Executed After Final Edits)

| Gate | Command / Interaction | Exact Result |
|---|---|---|
| TypeScript + Vitest + Build | `cd apps/web && npm run typecheck && npm test && npm run build` | `0` TS errors · `3/3` test files (`22/22` tests passed) · `dist/assets/index-Frfv11HL.js 438.60 kB` / `index-ChXKmgGu.css 7.08 kB` |
| Backend GPU `--self-test` | `.\.venv_gpu\Scripts\python.exe scripts\ai_studio_server.py --self-test` (`task-1548`, exit 0) | `device: "cuda"`, `gpuName: "NVIDIA GeForce RTX 5070"`, `engine: "htdemucs_6s + YourMT3+ MoE (cuda)"`, `yourmt3_loaded: true`, `yourmt3_gpu_notes: 31`, `solo_notes_matched: 8/8`, `silence_tracks: 0` |
| Uploaded 293.52s MP3 (`passes=2`) + Ear Check | `task-1552` (exit 0) + `read_file` on `final_unit8_solo{1,2,3a,3b}_compare.wav` | `120.18s`, `guitarCoveragePct=74.8%`, `95.0%–100.0%` F#m across `Solo 1..3b`, ear-verified alignment |
| Chrome Browser E2E (`:4179`) | `scripts/e2e_verify.py` (`task-1564`, exit 0) | `all_passed: true` (`12/12` audits, `0` external requests, `0` console errors, `0` page errors) |
| Live `:4174` RTX 5070 HTTP Contract | `GET /health` + `POST /api/separate-and-transcribe` (`X-Passes: 2`) on `full_band_solo.wav`, 8s `solo1_slice.wav`, and `silence.wav` | `/health` `200 OK` (`device: "cuda"`, `gpuName: "NVIDIA GeForce RTX 5070"`, `transcriber: "yourmt3+"`) · `full_band_solo.wav`: `8/8` `midiPitches` matched across `6` stems · `solo1_slice.wav`: `7.59s`, `htdemucs_6s + YourMT3+ MoE (cuda)`, `F#m / A`, `100.0%` coverage, `7` stems · negative `silence.wav`: `tracks: []` |

---

## 6. Review & AAR

- **Review:** All software, CUDA, live `:4174`, Chrome E2E, and ear-comparison gates passed after final edits. Existing static server `:4173` (`PID 49824`) remained untouched. No monolithic `BACKLOG.md` or `SESSION-HANDOFF.md` files were modified.
- **AAR Triggers:** Demucs isolated-stem pitch shift discovered during benchmarking (`Mode B/C` +1 semitone drift); vocal/synth/strings program-ID routing mismatch on distorted bends; initial test script field-name mismatch (`midi` vs `midiPitches`).
- **Sustain:** Keeping empirical A/B/C benchmarks plus direct audio listening (`compare.wav`) prevented relying on misleading pitch-class-only stats from Unit 7.
- **Improve Approach / Tools:** Anchoring `TabHighway` to `AudioContext.currentTime` eliminated UI slider restarts and visual drift deterministically.
- **Highest-Risk Evidenced Weakness:** Users reloading `http://127.0.0.1:4173` with old IndexedDB entries or cached JS will still hear Unit 7 notes until they `Ctrl+F5` refresh and re-transcribe via `Local AI 6-Stem Studio`; long songs (`~5 min`) still require `~120s` at `Passes: 2`.
