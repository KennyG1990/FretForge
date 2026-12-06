# FretForge Segmented Task Specs Index

Each non-trivial task lives in its own focused, bounded spec sheet under `docs/specs/`. (Monolithic `BACKLOG.md` and `SESSION-HANDOFF.md` were frozen on `2026-12-06` per Ken's instruction.)

| Unit | Spec Sheet | Status | Summary |
|---|---|---|---|
| Units 1–5 (Historical) | Frozen in `BACKLOG.md` / git log `30b0f0d..53fdde6` | Archived | Rust DSP + WAV bench (`m0`), Offline Web/WASM UI (`m1/m2`), Audio-to-Tab + North Star, Volume/Speed sliders + Notation/Trainer, Multi-Track HPSS + AI 6-Stem `:4174` + IndexedDB |
| **Unit 6** | [unit-06-multipass-gap-recovery.md](unit-06-multipass-gap-recovery.md) | **Verified** | Fix audible-guitar empty-tab gaps (`other`/`piano` Demucs leakage, distorted attack sustain, missing sustain bars) + user-configurable `Accuracy Passes` (`1/2/3/5`) |
