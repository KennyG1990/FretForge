#!/usr/bin/env python3
"""Idempotently sync FretForge GitHub issues #1-#23 after `gh auth login`."""
from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
from typing import Any

OWNER = "KennyG1990"
REPO = f"{OWNER}/FretForge"
MARKER = "<!-- fretforge-sync-unit10 -->"

COMMIT_REFS = (
    "Commits on `main`: `30b0f0d` (North Star & workflow docs), "
    "`21fdc22` (pure-Rust DSP & WAV benchmark), `8190860` (offline React/WASM app & E2E), "
    "`853456b` (0-100% volume/speed sliders, Treble Clef 8vb notation, MusicXML export, NotationTrainer), "
    "`53fdde6` (multi-track HPSS WASM + Local AI 6-stem Demucs/BasicPitch `:4174` + IndexedDB stem persistence), "
    "`c45ccbc` (multi-pass Demucs shifts, per-section guitar/other/piano gap recovery, sustain tails, and segmented `docs/specs/`), "
    "`e13d5c8` (README/sync GitHub docs alignment), `a718f8e` (Unit 7: 245 Hz HPF Mid solo isolation, Viterbi key prior, 1/8-beat shred grid, separate Piano track), `1f32aac` (Unit 8: RTX 5070 CUDA YourMT3+ MoE full-mix + Demucs-guided bend recovery + Web Audio hardware clock sync), `0b2e92f` (Unit 9: BS-RoFormer-SW 6-stem CUDA, Mid/Side center-solo `lead_solo.wav`, Clip-Trim, Solo Jump Chips, A-B Loop, `Solos Only` track & SMF `.mid` export), plus Unit 10 (`M:SS–M:SS` timestamp segment isolation, strict one-shot play-only-segment playback, and persistent bookmarks). "
    "See `docs/NORTH-STAR.md`, `docs/specs/INDEX.md`, `evidence/m0-dsp-benchmark.json`, and `evidence/e2e-browser-report.json`."
)

VERIFIED_CLOSE_COMMENTS: dict[int, str] = {
    4: (
        "**Status: VERIFIED (Closed on `main` @ `8190860`)**\n\n"
        "- Implemented `apps/web/src/components/FretboardDiagram.tsx` and `TabHighway.tsx`.\n"
        "- Verified open/mute markers, finger numbers, left-handed mirror (`left_handed_nut_x = 632.0`), "
        "`e-B-G-D-A-E` tab lane order, and explicit `fingeringUnverified = true` badge in Vitest (`13/13`), "
        "Chrome Playwright E2E, and inspected screenshots (`evidence/screenshots/03, 04, 06`).\n\n"
        + COMMIT_REFS
    ),
    6: (
        "**Status: VERIFIED (Closed on `main` @ `8190860`)**\n\n"
        "- Implemented `apps/web/src/content/curriculum.ts`: 6 original rights-attributed beginner lessons (`L01`-`L06`), "
        "8 open chords (`Em, Am, C, G, D, Dm, E, A`), and 4 original songs validated against Zod schema `1.0.0`.\n"
        "- Verified in `npm test` (`13/13` passing).\n\n"
        + COMMIT_REFS
    ),
    10: (
        "**Status: VERIFIED (Closed on `main` @ `8190860`)**\n\n"
        "- Implemented `apps/web/src/storage/profileStore.ts` and `SettingsScreen.tsx` with `localStorage` persistence, "
        "JSON export/import/reset, text scaling (`100%/115%/130%`), high-contrast mode, reduced motion, "
        "left-handed mirror, and non-color-only icons (`✓`/`✕`/`?`).\n"
        "- Verified across browser reload with `0` external requests and `0` console/page errors (`evidence/screenshots/06`).\n\n"
        + COMMIT_REFS
    ),
    11: (
        "**Status: VERIFIED (Closed on `main` @ `8190860`)**\n\n"
        "- Implemented `apps/web/src/engine/adaptiveEngine.ts` with checkpoint-first resume priority, "
        "lowest-accuracy drill explanations, and strict exclusion of simulated/preview runs from mastery.\n"
        "- Verified in Vitest (`apps/web/src/fretforge.test.ts`) and Chrome reload persistence checks.\n\n"
        + COMMIT_REFS
    ),
    12: (
        "**Status: VERIFIED (Closed on `main` @ `8190860`)**\n\n"
        "- Implemented strict Zod `1.0.0` lesson validator (`apps/web/src/engine/lessonSchema.ts`) "
        "plus live authoring panel in `ToolsScreen.tsx`.\n"
        "- Verified positive schema validation and negative rejection (`bad_schema_msg`) in Vitest and Chrome E2E.\n\n"
        + COMMIT_REFS
    ),
    18: (
        "**Status: VERIFIED (Closed on `main` @ `8190860`)**\n\n"
        "- Implemented responsive navigation and original design system (`AppShell.tsx`, `tokens.css`, `app.css`) "
        "across Learn, Tuner, Chord Library, Songs, Import Studio, Tools, and Settings.\n"
        "- Visually verified across desktop, portrait mobile (`390x844`), and landscape (`844x390`) in screenshots `01`-`08`.\n\n"
        + COMMIT_REFS
    ),
    19: (
        "**Status: VERIFIED (Closed on `main` @ `8190860`)**\n\n"
        "- Implemented interactive static fretboard lesson steps (`FretboardDiagram.tsx` + `LessonScreen.tsx`).\n"
        "- Verified zero auto-advancement on `silence.wav` (`0` progress after 3s) and live `e2_open.wav` WASM advancement.\n\n"
        + COMMIT_REFS
    ),
    20: (
        "**Status: VERIFIED (Closed on `main` @ `c45ccbc`)**\n\n"
        "- Implemented 6-lane clock-synced `TabHighway.tsx` (`e-B-G-D-A-E`) + synchronized Treble Clef (`8vb`) `StaffNotation.tsx`, "
        "continuous `0-100%` Speed & Volume sliders, horizontal sustain tail bars (`tab-sustain-*` / `staff-sustain-*`), "
        "loop/seek transport, `♪ Guide Sound` synth, click-to-hear events, MusicXML export, and synced multi-stem `Song Audio` playback.\n"
        "- Verified in Vitest (`20/20`), Chrome E2E (`12/12`), and screenshots (`evidence/screenshots/04, 09, 11, 12`).\n\n"
        + COMMIT_REFS
    ),
    21: (
        "**Status: VERIFIED (Closed on `main` @ `8190860`)**\n\n"
        "- Implemented `SongsScreen.tsx` & `ChordLibraryScreen.tsx` with search/filters/favorites, live chord drills, "
        "and Ungraded Free Play isolated from mastery tracking.\n"
        "- Verified in Vitest and Chrome E2E.\n\n"
        + COMMIT_REFS
    ),
}

PARTIAL_OPEN_COMMENTS: dict[int, str] = {
    1: (
        "**Status: PARTIAL — Desktop/WASM AudioWorklet VERIFIED; physical guitar & Android Oboe gates remain**\n\n"
        "- **Verified (`21fdc22`, `8190860`):** WebAudio `getUserMedia` + `AudioWorklet` + zero-import `fretforge_dsp.wasm` "
        "(`93,395 B`), room noise-floor calibration persistence, clipping detector, and `NotAllowedError` permission fallback.\n"
        "- **Remaining gate:** Physical mic / USB interface & Android native Oboe latency testing.\n\n"
        + COMMIT_REFS
    ),
    2: (
        "**Status: PARTIAL — Rust/WASM & Chrome E2E VERIFIED; physical guitar test remains**\n\n"
        "- **Verified:** `42/42` pass @ 48 kHz (`MAE 0.080c`), `40/42` @ 44.1 kHz (`MAE 0.557c`), `A4 = 432 Hz` config, "
        "wrong-string guard, and Chrome live WASM `e2_open.wav` (`✓ In Tune`, `+0.0 cents`).\n"
        "- **Remaining gate:** Live acoustic/electric guitar tuning verification.\n\n"
        + COMMIT_REFS
    ),
    3: (
        "**Status: PARTIAL — Offline WAV/WASM benchmark VERIFIED; real human guitar & Android gates remain**\n\n"
        "- **Verified:** YIN + Goertzel octave guard + Parseval harmonics `1..6` + onset detector: "
        "`precision 0.9730`, `recall 1.0000`, `p95 = 42.67 ms` @ 48 kHz; `0` false credits across silence/noise/hum/clipped/playback-gate.\n"
        "- **Remaining gate:** Real human-plucked room recordings and Android Oboe latency validation.\n\n"
        + COMMIT_REFS
    ),
    5: (
        "**Status: PARTIAL — Lesson runtime & WASM progression VERIFIED; full human Course 1 run remains**\n\n"
        "- **Verified:** `Explain -> Demo -> Practice -> Results` state machine, checkpoint reload persistence, playback-gate lockout, "
        "`e2_open.wav` advancing `L01` Step 2 (`Open E2 -> Open A2`), and `silence.wav` non-progression.\n"
        "- **Remaining gate:** End-to-end human playthrough of Course 1 (`L01`-`L06`) on real guitar.\n\n"
        + COMMIT_REFS
    ),
    7: (
        "**Status: PARTIAL — Spectral chord benchmark VERIFIED; live strummed human chords remain**\n\n"
        "- **Verified:** 8192-pt FFT peak-picked chroma with 3rd-harmonic suppression achieved `11/11` (`100%`) across "
        "`Em/Am/C/G/D/E/A`, rejected partial `Em`, rejected wrong chords, and recorded `0` noise false positives.\n"
        "- **Remaining gate:** Live human-strummed acoustic/electric chord evaluation.\n\n"
        + COMMIT_REFS
    ),
    8: (
        "**Status: PARTIAL — Metronome & timed rhythm evaluator VERIFIED; live human rhythm benchmark remains**\n\n"
        "- **Verified:** WebAudio metronome (`40-200 BPM`, `3/4` & `4/4`, tap tempo) + early/late/missed beat evaluator.\n"
        "- **Remaining gate:** Live human rhythm-drift session on real instrument.\n\n"
        + COMMIT_REFS
    ),
    9: (
        "**Status: PARTIAL — Song practice transport, multi-track switcher & playback gate VERIFIED; human full-song run remains**\n\n"
        "- **Verified:** Original songs + multi-track `customSongs`, count-in, `0-100%` continuous Speed & Volume sliders, loop/seek, "
        "`Tab | Notation | Tab + Notation` views, audible `Guide Sound` + IndexedDB stem playback, and deterministic playback-gate lockout.\n"
        "- **Remaining gate:** Live human full-song play-along score run.\n\n"
        + COMMIT_REFS
    ),
    15: (
        "**Status: PARTIAL (Pulled forward from M3) — `BS-RoFormer-SW` + RTX 5070 `YourMT3+ MoE`, Solo Isolation (`lead_solo`, Clip-Trim, Solo Jump Chips, A–B Loop, `Solos Only`), SMF `.mid` Export & `AudioContext.currentTime` Clock Sync VERIFIED; physical guitar/ear check remains**\n\n"
        "- **Verified:** Rust WASM HPSS multi-track extractor (`Lead Guitar / Solo`, `Rhythm Chords`, `Bass Line`, `8/8` riff + `6/8` full-band solo + `0` silence/noise + client Clip-Trim slicing), "
        "Local AI 6-Stem Studio (`127.0.0.1:4174` on `.venv_gpu` `NVIDIA GeForce RTX 5070`, `BS-RoFormer-SW` CUDA `float16` + `htdemucs_6s` fallback + full-mix `YourMT3+ MoE` `bfloat16` + dual-offset `+1.024s` consensus at `Accuracy Passes >= 2` + `lead_solo` Mid/Side center mask + auto `soloSections` & `Solos Only` track + raw 26-track `.mid` export + `X-Clip-Start`/`X-Clip-End` trim: `8/8` fixture solo matched, `Intro` `0` bleed, `95.0%–100.0%` F#m across `Solo 1..3b`), "
        "IndexedDB stem persistence (`audioBlobStore.ts`), `AudioContext.currentTime`-synced `TabHighway` with Solo Jump Chips, A–B Section Loop, non-restarting Volume/Speed sliders & default-off backing `Click: On/Off`, offline multi-track Standard MIDI / ASCII Tab / MusicXML import & export (`25/25` Vitest, `448.90 kB` bundle), "
        "and Chrome E2E Audits 6-14 (`14/14` passed, `evidence/screenshots/07, 08, 11, 12, 13, 14`). See `docs/specs/unit-06-multipass-gap-recovery.md` through `docs/specs/unit-10-timestamp-segment-isolation.md`.\n"
        "- **Honest boundaries:** Spotify DRM ripping and bundled YouTube downloading (`yt-dlp`) are intentionally excluded per ToS/DRM (optional YouTube reference links supported).\n"
        "- **Remaining gate:** Live human audition with physical guitar + speakers.\n\n"
        + COMMIT_REFS
    ),
    16: (
        "**Status: PARTIAL — Offline web/WASM build, privacy defaults & reproducible harnesses VERIFIED; Android APK matrix remains**\n\n"
        "- **Verified:** `0` external network requests in Chrome E2E, `0` default raw audio retention, `cargo test` (`7/7`), `clippy` (`0`), "
        "`fretforge-bench` (`all_gates_passed: true`), `npm test` (`13/13`), `e2e_verify.py` (`9/9`).\n"
        "- **Remaining gate:** Android APK packaging and physical device compatibility matrix.\n\n"
        + COMMIT_REFS
    ),
    22: (
        "**Status: PARTIAL — Desktop & simulated mobile screenshots visually inspected; YouTube video & physical phone audit remain**\n\n"
        "- **Verified:** Visual inspection of `evidence/screenshots/01..08.png` across desktop, mobile portrait (`390x844`), "
        "and mobile landscape (`844x390`).\n"
        "- **Remaining gate:** Review linked YouTube walkthrough videos with timestamps and verify on physical Android handset.\n\n"
        + COMMIT_REFS
    ),
}

OPS_01_COMMENT = (
    "**Status update from `main` (Units 1–10):**\n\n"
    "- Segmented GitHub documentation live under `docs/specs/INDEX.md` and `docs/specs/unit-06-multipass-gap-recovery.md` through `docs/specs/unit-10-timestamp-segment-isolation.md` alongside `docs/NORTH-STAR.md`, `README.md`, `PROJECT-ADAPTER.md`, `CAPABILITY-MAP.md`, and `docs/WORK-LOG.md`.\n"
    "- Monolithic `BACKLOG.md` and `SESSION-HANDOFF.md` frozen; all active task specs live segmented in GitHub under `docs/specs/`.\n"
    "- Issue tracker synced via `scripts/sync_github_tracker.py` after `gh auth login`; see `bootstrap.py` for private Projects v2 linkage.\n\n"
    + COMMIT_REFS
)


def run_gh(*args: str) -> str:
    return subprocess.check_output(["gh", *args], text=True, encoding="utf-8").strip()


def existing_marker(issue_number: int) -> bool:
    raw = run_gh(
        "issue",
        "view",
        str(issue_number),
        "--repo",
        REPO,
        "--json",
        "comments",
    )
    data: dict[str, Any] = json.loads(raw)
    return any(MARKER in (c.get("body") or "") for c in data.get("comments", []))


def sync_issue(issue_number: int, body: str, close: bool, dry_run: bool) -> None:
    tagged_body = f"{body.rstrip()}\n\n{MARKER}"
    action = "COMMENT + CLOSE" if close else "COMMENT (keep open)"
    if dry_run:
        first_line = body.splitlines()[0]
        print(f"[DRY-RUN] #{issue_number:2d} -> {action} | {first_line}")
        return

    if not existing_marker(issue_number):
        run_gh("issue", "comment", str(issue_number), "--repo", REPO, "--body", tagged_body)
        print(f"[SYNCED]  #{issue_number:2d} comment posted")
    else:
        print(f"[SKIP]    #{issue_number:2d} comment already present ({MARKER})")

    if close:
        run_gh("issue", "close", str(issue_number), "--repo", REPO)
        print(f"[CLOSED]  #{issue_number:2d}")


def main() -> int:
    parser = argparse.ArgumentParser(description="Sync FretForge GitHub issues #1-#23")
    parser.add_argument("--dry-run", action="store_true", help="Print actions without mutating GitHub")
    parser.add_argument("--close-ops01", action="store_true", help="Close #23 after linking Projects v2")
    args = parser.parse_args()

    if not args.dry_run:
        if not shutil.which("gh"):
            print("ERROR: Install GitHub CLI (`gh`) first.", file=sys.stderr)
            return 1
        try:
            who = run_gh("api", "user", "--jq", ".login")
        except subprocess.CalledProcessError:
            print(
                "ERROR: `gh` is not authenticated. Run:\n"
                "  gh auth login -h github.com && gh auth refresh -s project",
                file=sys.stderr,
            )
            return 1
        if who.casefold() != OWNER.casefold():
            print(f"ERROR: Authenticated as `{who}`, expected `{OWNER}`.", file=sys.stderr)
            return 1

    for num in sorted(VERIFIED_CLOSE_COMMENTS):
        sync_issue(num, VERIFIED_CLOSE_COMMENTS[num], close=True, dry_run=args.dry_run)
    for num in sorted(PARTIAL_OPEN_COMMENTS):
        sync_issue(num, PARTIAL_OPEN_COMMENTS[num], close=False, dry_run=args.dry_run)
    sync_issue(23, OPS_01_COMMENT, close=args.close_ops01, dry_run=args.dry_run)

    print("Deferred M3 issues left open unchanged: #13, #14, #17")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
