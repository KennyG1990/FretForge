# Spec Sheet — Unit 6: Multi-Pass Stem Separation, Per-Section Gap Recovery & Sustain Bars

- **Task ID:** `FF-15-MULTIPASS-RECOVERY`
- **Lane:** `FULL`
- **Status:** `VERIFIED`
- **Requirements:** `FF-15` (Song/Tab Import & Playable Highway), `FF-09` (TabHighway Clarity & Timing)

## 1. Reproduced Root Causes (Measured on `.tmp_stems/6bd6d5732c83`, 293.52s)
1. **Demucs stem leakage (`guitar` -> `other` / `piano`):** During `155–170s`, `htdemucs_6s` routed distorted/lead guitar mostly into `other` (`rms=0.0362`, `281` Basic Pitch notes) instead of `guitar` (`rms=0.0104`, `52` notes); during the `0–4s` intro, clean guitar went into `piano` (`rms=0.0423`, `guitar=0.0000`). The old fallback (`len(guitar_lead_ev) < 3`) never triggered globally because the song had 1,353 notes overall.
2. **Distorted attack sustains dropped at rigid `0.28` frame gate:** During `212–213s`, `guitar.wav` had `rms=0.0806` and strong onsets (`0.60–0.75`) whose sustained frames sat at `0.23–0.275` (`< 0.28`), leaving a `1.5s` empty tab hole while the guitar remained loud.
3. **Held notes vanished off the left edge of `TabHighway`:** Sustained notes (`289–293s`, `midi 42`, ~3.5s) rendered only a point pill at `startBeat`, which disappeared once scrolled past `x < 64` while the held note kept ringing.
4. **Single-shift Demucs recall loss:** Running `apply_model(..., shifts=2)` instead of `shifts=0` improved Basic Pitch guitar note yield by `+22%` (`0–10s`), `+75%` (`155–170s`), and `+12%` (`208–218s`).

## 2. Implemented Changes
- **Backend ([scripts/ai_studio_server.py](../../scripts/ai_studio_server.py)):**
  - Added `X-Passes` CORS/request support (`1..5`, header or `?passes=`), driving Demucs shift-equivariance (`shifts=max(0, min(4, passes - 1))`).
  - Parameterized `infer_basic_pitch` (`onset_thresh=0.34`, `frame_thresh=0.22`, `strong_onset_thresh=0.45`, `strong_frame_thresh=0.18`, `legato_thresh=0.46`, `min_dur_sec=0.06`, `local_chunk_norm`).
  - Added per-section `recover_gap_notes` across uncovered `>= 0.45s` gaps: scans `guitar` -> `guitar + other` -> `piano` with local chunk normalization, capping confidence `<= 0.70` (`?`) on notes rescued from `other`/`piano`, computing `guitarCoveragePct`, and saving `guitar_plus_other.wav` when `other` RMS > `0.012`.
- **Web Importer & UI ([audioTranscriber.ts](../../apps/web/src/importers/audioTranscriber.ts), [ImportStudioScreen.tsx](../../apps/web/src/screens/ImportStudioScreen.tsx), [SongsScreen.tsx](../../apps/web/src/screens/SongsScreen.tsx), [TabHighway.tsx](../../apps/web/src/components/TabHighway.tsx), [StaffNotation.tsx](../../apps/web/src/components/StaffNotation.tsx)):**
  - Added `Accuracy Passes` `<select data-testid="import-passes-select">` (`1 / 2 / 3 / 5`, defaulting to `2` when Local AI 6-Stem Studio is checked/selected).
  - Upgraded WASM `passes >= 2` to run second-pass alternate `sides`/`mono` gap fill (`uncertain: true`) plus active `0.5s` window coverage %.
  - Added horizontal sustain tail bars (`data-testid="tab-sustain-<id>"` and `data-testid="staff-sustain-<id>"`) so sustained chords/notes remain visible while ringing across `PLAY LINE`.
- **Governance ([PROJECT-ADAPTER.md](../../PROJECT-ADAPTER.md), [docs/specs/INDEX.md](INDEX.md)):**
  - Switched active FretForge task documentation from monolithic `BACKLOG.md` / `SESSION-HANDOFF.md` to segmented per-task spec sheets under `docs/specs/`.

## 3. Verified Results
- **`apps/web` Static + Unit + Build:**
  - `npm run typecheck`: `0` errors.
  - `npm test`: `3 test files, 20/20 passed` ([notation.test.ts](../../apps/web/src/music/notation.test.ts) verified `tab-sustain-sustained-1` before and after seeking past `startBeat`).
  - `npm run build`: `dist/assets/index-u1D9Rwt9.js 436.51 kB`, `index-ChXKmgGu.css 7.08 kB`.
- **AI Studio Self-Test (`.\.venv\Scripts\python.exe scripts\ai_studio_server.py --self-test`):**
  - Exit `0`: `passes: 2`, `recoveredGapNotes: 64`, `guitarCoveragePct: 100.0`, `full_band_tracks: ["Guitar Lead / Solo (20)", "Guitar Full (Polyphonic · 20)", "Rhythm Chords (3)"]`, `solo_notes_matched: 6/8`, `silence_tracks: 0`.
- **Forensic Verification on `.tmp_stems/6bd6d5732c83/full.wav` Excerpts (previously empty gaps):**
  - `0–10s (intro piano leak)`: `p1: ev=31 unc=26 rec=13 cov=100.0%` | `p2: ev=31 unc=25 rec=9 cov=100.0%`
  - `155–170s (other leak)`: `p1: ev=64 unc=64 rec=39 cov=100.0%` | `p2: ev=72 unc=68 rec=51 cov=100.0%`
  - `210–215s (distorted sustain)`: `p1: ev=27 unc=24 rec=0 cov=100.0%` | `p2: ev=27 unc=24 rec=0 cov=100.0%`
  - `289–293.5s (held chord)`: `p1: ev=7 unc=7 rec=0 cov=100.0%` | `p2: ev=7 unc=6 rec=0 cov=100.0%`
- **Chrome Playwright E2E (`python scripts/e2e_verify.py` on `:4179`):**
  - Exit `0`, **`all_passed: true` (`12/12` audits)**, **`0` external requests**, **`0` console/page errors**. Audit 11 verified `has_passes_status: true`, `sustain_bar_visible: true`, `chords_count: 5`, `lead_count: 12`, `songs_tracks_visible: true`, `idb_backing_visible: true`; visually inspected [11-multitrack-import-solo.png](../../evidence/screenshots/11-multitrack-import-solo.png) and [12-songs-multitrack-freeplay.png](../../evidence/screenshots/12-songs-multitrack-freeplay.png).
- **Live `:4174` Daemon (`PID 48776`, `:4173` `PID 49824` untouched):**
  - `GET /health`: `ok: true`, `htdemucs_6s + basic-pitch-onnx (cpu)`.
  - `POST /api/separate-and-transcribe` (`X-Passes: 2`, `fixtures/v1/full_band_solo.wav`): `passes: 2`, `recoveredGapNotes: 76`, `guitarCoveragePct: 100.0`, `tracks: [Guitar Lead / Solo (22), Guitar Full (Polyphonic · 22), Rhythm Chords (3)]`, all 5 WAV stems (`1,881,644` bytes each) downloadable via `/api/stems/...`.

## 4. Close & AAR
- **Close status:** **VERIFIED** for all Unit 6 changes; suggested commit: `feat(audio): add multi-pass Demucs shifts, per-section guitar/other/piano gap recovery, sustain tails, and segmented specs`.
- **AAR:** Windows `NamedTemporaryFile` raises `LibsndfileError` if reopened by `soundfile.write` while held open; in-memory `io.BytesIO()` WAV buffers solved excerpt verification cleanly.
- **Highest-risk evidenced weakness:** High-pass count (`5` passes = `shifts=4`) increases Demucs CPU runtime linearly (`~5×` baseline) because RTX 5070 `sm_120` kernels are unsupported in `torch 2.5.1+cu121`; default `2 Passes` balances quality and runtime until CUDA `sm_120` PyTorch is installed.
