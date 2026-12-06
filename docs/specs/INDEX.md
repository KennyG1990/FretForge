# FretForge Segmented Task Specs Index

Each non-trivial task lives in its own focused, bounded spec sheet under `docs/specs/`. (Monolithic `BACKLOG.md` and `SESSION-HANDOFF.md` were frozen on `2026-12-06` per Ken's instruction.)

| Unit | Spec Sheet | Status | Summary |
|---|---|---|---|
| Units 1–5 (Historical) | Frozen in `BACKLOG.md` / git log `30b0f0d..53fdde6` | Archived | Rust DSP + WAV bench (`m0`), Offline Web/WASM UI (`m1/m2`), Audio-to-Tab + North Star, Volume/Speed sliders + Notation/Trainer, Multi-Track HPSS + AI 6-Stem `:4174` + IndexedDB |
| **Unit 6** | [unit-06-multipass-gap-recovery.md](unit-06-multipass-gap-recovery.md) | **Verified** | Fix audible-guitar empty-tab gaps (`other`/`piano` Demucs leakage, distorted attack sustain, missing sustain bars) + user-configurable `Accuracy Passes` (`1/2/3/5`) |
| **Unit 7** | [unit-07-solo-isolation-viterbi-key.md](unit-07-solo-isolation-viterbi-key.md) | **Verified** | Fix missed/wrong guitar solo notes (`245 Hz` HPF Mid `guitar + 0.85*other`, Krumhansl-Schmuckler key prior, overtone pruning, Viterbi continuity, vibrato merge, `1/8`-beat shred grid, separate `Piano / Keys` track, adaptive `TabHighway` zoom) |
| **Unit 8** | [unit-08-gpu-yourmt3-sync.md](unit-08-gpu-yourmt3-sync.md) | **Verified** | Native RTX 5070 CUDA `YourMT3+ MoE` (`Mode A` full-mix + Demucs-guided bend routing + dual-offset 2-pass consensus) + `TabHighway` `AudioContext.currentTime` hardware clock sync & `Click: On/Off` |
| **Unit 9** | [unit-09-solo-isolation.md](unit-09-solo-isolation.md) | **Verified** | Guitar Solo Isolation: `BS-RoFormer-SW` 6-stem CUDA splitter + `lead_solo` Mid/Side center mask + pre-transcribe Clip-Trim + auto Solo Jump markers + `Solos Only` track + A–B Loop + SMF `.mid` export |
| **Unit 10** | [unit-10-timestamp-segment-isolation.md](unit-10-timestamp-segment-isolation.md) | **Verified** | `M:SS–M:SS` timestamp segment isolation inside `TabHighway` (`visibleEvents` filter, zoomed Seek bar, strict one-shot play-only-segment Web Audio clamping, persistent custom segment bookmarks across Songs & Import) |
