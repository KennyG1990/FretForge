# Spec Sheet — Unit 7: 245 Hz HPF Lead Solo Isolation, Auto Key Prior, Viterbi Continuity & Separate Piano Track

- **Task ID:** `FF-15-SOLO-ISOLATION-VITERBI`
- **Lane:** `FULL`
- **Status:** `VERIFIED`
- **Requirements:** `FF-15` (Song/Tab Import & Playable Highway), `FF-09` (TabHighway Clarity & Timing)

## 1. Reproduced Root Causes (Diagnosed on the project’s Uploaded 293.52s F#m Rock/Metal Song)
Auditioned the uploaded audio directly (`0:00–0:07` solo piano intro, `0:07–0:22` Intro Lead Solo #1, `2:05–2:22` Solo #2, `3:25–3:33` Solo #3a high bends, `3:33–3:48` Solo #3b 16th-note shred) and compared stem RMS / Basic Pitch outputs:
1. **`other` stem split away Lead Solo notes:** `htdemucs_6s` routed heavy/lead solo notes partly into `other` (`Solo 1`: `raw_g=231` vs `raw_g+o=282`; `Solo 2`: `raw_g=264` vs `raw_g+o=359`; `Solo 3b shred`: `raw_g=208` vs `raw_g+o=376`). Lead extraction on `guitar`-only dropped huge portions of the solo.
2. **Low rhythm chugs hijacked Lead (`min_midi=40`, `0.25`-beat grid):** Without high-pass isolation, heavy `F#2 / C#3 / F#3 / E3` rhythm power-chords overlapped Lead Solo slots (`Solo 1` had only `16/90` high solo notes `>= C4`; `Solo 3a` ping-ponged to `E3 / A2`).
3. **`1/4`-beat (`0.25`) quantize + `150ms` grouping collapsed fast 16th-note shred (`Solo 3b`):** At ~110 BPM, 16th/32nd shred notes spacing (`~70–130ms`) collided into identical quantized slots and got dropped or merged wrongly.
4. **Distortion harmonics & vibrato stutters caused wrong notes:** Harmonic partials (`+12/+19/+24`) and rapid vibrato pitch oscillations triggered phantom out-of-key notes (`G5`, `F3`, `C4`, `D#5`) and fragmented held bends.
5. **`0:00–0:07` solo piano intro leaked into Guitar:** Unit 6 Priority 3 (`piano_mono` gap fallback) injected non-guitar piano arpeggios straight onto the guitar tab.
6. **`TabHighway` cramped rapid shred notes:** Fixed `96px/beat` and `34px` pill width overlapped fast `0.125`-beat shred runs.

## 2. Implemented Solution
- **Backend ([scripts/ai_studio_server.py](../../scripts/ai_studio_server.py)):**
  - `detect_song_key`: Krumhansl-Schmuckler 24-key correlation (`detectedKey`, 7 diatonic scale pitch classes).
  - `merge_vibrato_retriggers`: merges consecutive same-MIDI retriggers within `<= 0.08s` when `next.confidence < 0.86`.
  - `build_viterbi_lead_events`: prunes brief low-confidence out-of-key glitches (`< 0.78` conf, `< 0.14s`), groups within `45ms`, suppresses distortion harmonic ghosts (`{12, 19, 24}` while preserving strong `60..79` solo notes over `<= 54` chugs), decodes melodic path via Viterbi DP + key prior, quantizes to `1/8`-beat (`0.125`) grid with monophonic beat uniqueness (`abs(sb - prev_sb) < 0.05` keeps higher `(in_scale, conf)`), and optimizes neck fingerings.
  - `extract_hpf_lead_solo`: `guitar + 0.85 * other` Mid channel filtered with 4th-order Butterworth `245.0 Hz` HPF (`min_midi=55, max_midi=84`) + `0.18s` local RMS gate (`>= 0.015`).
  - Removed `piano_mono` injection from per-section `recover_gap_notes`; added separate `Piano / Keys` track (`role="piano"`, `stemKey="piano"`) + `piano.wav` stem; kept song-level clean/synthetic guitar-in-`piano` fallback strictly when zero guitar exists globally (`len(guitar_lead_ev) == 0 and len(guitar_poly_ev) == 0`).
  - Upgraded `poly` mode to `merge_vibrato_retriggers` + `1/8`-beat (`0.125`) grid; set `lead.stemKey = "guitar_plus_other"` when available; returned `"detectedKey"`.
- **Web ([contracts.ts](../../apps/web/src/types/contracts.ts), [audioTranscriber.ts](../../apps/web/src/importers/audioTranscriber.ts), [ImportStudioScreen.tsx](../../apps/web/src/screens/ImportStudioScreen.tsx), [SongsScreen.tsx](../../apps/web/src/screens/SongsScreen.tsx), [TabHighway.tsx](../../apps/web/src/components/TabHighway.tsx)):**
  - Added `"piano"` `TrackRole`, `"piano"` `STEM_LABELS`, `detectedKey` display in status banner, and adaptive `isDenseShred` horizontal zoom (`pxPerBeat = 132`, `pillW = 28`, font size `13`) across `TabHighway` & `StaffNotation`.

## 3. Verified Results
- **`apps/web` Static + Unit + Build:**
  - `npm run typecheck`: `0` errors.
  - `npm test`: `3 test files, 20/20 passed`.
  - `npm run build`: `dist/assets/index-DQSsgZM1.js 436.91 kB`, `index-ChXKmgGu.css 7.08 kB`.
- **AI Studio Self-Test (`.\.venv\Scripts\python.exe scripts\ai_studio_server.py --self-test`):**
  - Exit `0`: `passes: 2`, `detectedKey: "Em / G"`, `guitarCoveragePct: 100.0`, `full_band_tracks: ["Guitar Lead / Solo (13)", "Guitar Full (Polyphonic · 14)", "Rhythm Chords (3)", "Piano / Keys (14)"]`, **`solo_notes_matched: 8/8`**, `silence_tracks: 0`.
- **Verification Across All Sections of Uploaded 4m53s Song (`.tmp_stems/6bd6d5732c83/full.wav`, `passes=2`):**
  - **Intro (`0–7s`):** `Piano / Keys (21)` extracted separately; `early_bleed = 0` during `0–3.9s` (`Guitar Lead / Solo (3)` starts cleanly at `3.99s:A3`, `3/3` `100.0%` in F#m, `low = 0`, `dup_beats = 0`).
  - **Solo #1 (`0:07–0:15`):** `key = F#m / A`, `41` lead notes, **`41/41` (`100.0%`) in F#m**, `low(<55) = 0`, `dup_beats = 0`.
  - **Solo #2 (`2:05–2:14`):** `key = F#m / A`, `42` lead notes, **`41/42` (`97.6%`) in F#m**, `low(<55) = 0`, `dup_beats = 0`.
  - **Solo #3a high bends (`3:25–3:33`):** `key = A / F#m`, `25` lead notes, **`25/25` (`100.0%`) in F#m**, `low(<55) = 0`, `dup_beats = 0`.
  - **Solo #3b shred (`3:33–3:41`):** `key = F#m / A`, `38` lead notes, **`38/38` (`100.0%`) in F#m**, `low(<55) = 0`, `dup_beats = 0`.
- **Chrome Playwright E2E (`python scripts/e2e_verify.py` on `:4179`):**
  - Exit `0`, **`all_passed: true` (`12/12` audits)**, `0` external requests, `0` console/page errors; inspected [11-multitrack-import-solo.png](../../evidence/screenshots/11-multitrack-import-solo.png) and [12-songs-multitrack-freeplay.png](../../evidence/screenshots/12-songs-multitrack-freeplay.png).
- **Live `:4174` Daemon (`PID 32432`, `:4173` `PID 49824` untouched):**
  - Verified `GET /health` (`ok: true`) and `POST /api/separate-and-transcribe` (`X-Passes: 2`, `full_band_solo.wav`): `detectedKey: "Em / G"`, `guitarCoveragePct: 100.0%`, 6 downloadable WAV stems (`full`, `guitar`, `backing_no_guitar`, `bass`, `vocals`, `piano`, `1,881,644` bytes each).

## 4. Close & AAR
- **Close status:** **VERIFIED** for all Unit 7 deliverables; suggested commit: `feat(audio): isolate lead guitar solos via 245Hz HPF Mid, Viterbi path, key prior, 1/8-beat shred grid, and separate piano track`.
- **Triggers & Root Lessons:** (1) Initial removal of `piano` fallback broke synthetic `full_band_solo.wav` because `htdemucs_6s` classifies pure dry Karplus-Strong clean guitar into `piano`; gate song-level piano fallback strictly on `len(guitar_lead_ev) == 0 and len(guitar_poly_ev) == 0`. (2) Loose `strong_frame_thresh=0.15` + 45ms slot tolerance + post-quantize same-pitch-only dedup caused out-of-key `G5`/`A#4`/`D#5` bleed and simultaneous duplicate lead timestamps on `Solo 2` & `Solo 1`.
- **Highest-risk evidenced weakness:** Heavy pitch bends (`> 1.5` semitones) and squeal/pinch harmonics in distorted metal solos still discretize to nearest equal-temperament semitones in Basic Pitch (without pitch-bend curve notation -> future M3 bend/vibrato MIDI pitch-wheel articulation extraction).
