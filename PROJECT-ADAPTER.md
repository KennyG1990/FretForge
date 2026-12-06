# FretForge Project Adapter (Universal AI Task Workflow)

## Authoritative Specifications & References
- Engineering governance & workflow: [AGENTS.md](AGENTS.md), [g:\F-rescue-2026-09-26\DEV_ENV\UNIVERSAL_AI_TASK_WORKFLOW.md](file:///g:/F-rescue-2026-09-26/DEV_ENV/UNIVERSAL_AI_TASK_WORKFLOW.md)
- Product requirements & issue IDs (`FF-01`..`FF-22`): [docs/REQUIREMENTS.md](docs/REQUIREMENTS.md), [docs/BACKLOG.json](docs/BACKLOG.json)
- Architecture & data contracts: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- Screen contracts, tokens & visual acceptance: [docs/UI-REFERENCE.md](docs/UI-REFERENCE.md)
- Validation strategy & quantitative gates: [docs/VALIDATION.md](docs/VALIDATION.md)
- Roadmap & release gates (`M0`..`M3`): [docs/ROADMAP.md](docs/ROADMAP.md)

## Planning, Ledger, and Segmented Spec Paths
- Segmented per-task spec index: [docs/specs/INDEX.md](docs/specs/INDEX.md) (all new work uses individual bounded files under `docs/specs/<slug>.md`; do NOT append to monolithic `BACKLOG.md` or `SESSION-HANDOFF.md`)
- Capability map (delta-updated): [CAPABILITY-MAP.md](CAPABILITY-MAP.md)
- Session work log (concise dated summary): [docs/WORK-LOG.md](docs/WORK-LOG.md)
- Frozen legacy records (historical reference only, deprecated 2026-12-06): `BACKLOG.md`, `SESSION-HANDOFF.md`

## Build, Lint, Typecheck, Test, and Packaging Commands
- Rust DSP tests: `cargo test --workspace`
- Rust lints: `cargo clippy --workspace --all-targets -- -D warnings`
- Rust WASM target: `cargo build --release --target wasm32-unknown-unknown -p fretforge-dsp`
- Offline DSP fixture benchmark: `cargo run --release -p fretforge-bench -- --fixtures fixtures/v1 --out evidence/m0-dsp-benchmark.json`
- Web typecheck: `cd apps/web && npm run typecheck`
- Web unit/integration tests: `cd apps/web && npm test`
- Web production bundle: `cd apps/web && npm run build`
- Real-browser audio/UI E2E (against `vite preview`): `python scripts/e2e_verify.py`
- Local user launch: `launch_fretforge.bat` (starts `vite preview` on `127.0.0.1:4173`)

## Runtime Diagnostics, UI Launch & Evidence Locations
- Browser runtime: Chrome (`C:\Program Files\Google\Chrome\Application\chrome.exe`) driven by Playwright against `http://127.0.0.1:4173`.
- Machine-readable validation reports: `evidence/m0-dsp-benchmark.json`, `evidence/e2e-browser-report.json`.
- Visual Experience Gate screenshots: `evidence/screenshots/*.png` (all captured PNGs must be inspected directly via `read_file`).
- Deterministic audio fixtures: `fixtures/v1/*.wav` (16-bit PCM mono 48 kHz & 44.1 kHz, compatible with Chromium `--use-file-for-fake-audio-capture`).

## Gates & Policies
- **Machine vs Experience Gate:** Rust benchmark + Vitest prove DSP math and state-machine invariants; browser `AudioWorklet` + WASM + Playwright screenshot inspection prove web audio pipeline and visible UI. **Physical human-played guitar recordings** and **physical Android device / Oboe latency** require Ken's hardware and MUST remain `PARTIAL` until Ken executes them.
- **Privacy, Network, Spending, Credentials:** 100% offline-first; zero external network requests during runtime; zero raw audio retention or upload by default; zero paid APIs/CI; zero credentials in repo; zero LLM calls in deterministic scoring.
- **Git & Remote Ownership:** Read-only Git inspection allowed after initial clone; never `commit`, `push`, switch/create branches, `reset`, `clean`, or alter remote GitHub issues/PRs without explicit per-operation user authorization.
- **Isolation & Rollback:** Keep pure DSP in `crates/fretforge-dsp` with zero external crate deps; keep static `prototype/index.html` untouched as historical demo; rollback is `git checkout -- <file>` / removing untracked scaffold files (only when authorized).
