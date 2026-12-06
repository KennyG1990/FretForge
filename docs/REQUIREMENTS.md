# Product requirements v0.1 (draft)

## Intent
Teach a beginner using their actual acoustic or electric guitar, progressing from tuning to complete songs and independent practice. The player receives honest, understandable feedback, not just points. Success means improved measurable playing ability and a usable offline experience.

Priority: P0 required for MVP; P1 required for a complete beginner product; P2 expansion. Requirements are planned, not implemented. Each ID maps to an initial GitHub issue.

| ID | Priority | System and functions | Acceptance outcome |
|---|---|---|---|
| FF-01 | P0 | Audio capture, permissions, input selection, noise-floor calibration, clipping warnings, interruptions | Real microphone works; no permission denial crash; silent/noisy input never auto-passes |
| FF-02 | P0 | Tuner, standard EADGBE, cents, sharp/flat, reference A4 | Each open string measured against reference; stable in-tune indicator; wrong string identified when unambiguous |
| FF-03 | P0 | Monophonic note and onset recognition; confidence, octave, release | Expected and wrong notes distinguished; ambiguous input marked unknown; latency measured end to end |
| FF-04 | P0 | Fretboard diagrams, string/fret labels, right/left-handed UI, tablature | Open strings and frets rendered correctly; identical pitch at different fingerings not falsely distinguished by sound |
| FF-05 | P0 | Lesson runtime: explain, demonstrate, practice, assess, retry, unlock; pause/resume | Offline learner completes a lesson only from genuine performance; interrupted progress restored |
| FF-06 | P0 | Original beginner curriculum: posture, tuning, open strings, first frets, simple riffs | Coherent prerequisites, demonstrations, practice and mastery rules; all content rights recorded |
| FF-07 | P1 | Chord recognition, expected-note matching, partial/incorrect chord feedback | Separate right, incomplete, wrong and uncertain chords; do not infer exact fingering from audio alone |
| FF-08 | P1 | Metronome, onset timing, rhythm scoring, chord transitions, strumming exercises | Score known rhythm patterns against target; distinguish missed and early/late events; low-confidence direction unknown |
| FF-09 | P1 | Song practice, scrolling tabs, count-in, backing tracks, loops, tempo controls | Timing and transport stay synchronized across pause, seek and tempo changes; no self-audio credit |
| FF-10 | P0 | Local profiles, skill mastery, session history, settings, accessible UI | Progress persists across relaunch; clear/reset/export data; large text, non-color-only feedback, permission fallback |
| FF-11 | P1 | Adaptive practice, weak skills, spaced repetition, skill tree, achievements | Explain why a drill is chosen; repeat missed skills; achievements backed by real session evidence |
| FF-12 | P1 | Lesson authoring, validated versioned content schema, import/export, preview | Invalid or incompatible lesson rejected with useful errors; original content reusable without code change |
| FF-13 | P2 | Optional AI tutor using scored performance and lesson context | Useful explanations with uncertainty; no unsupported claims about physical technique; works with AI disabled |
| FF-14 | P2 | Alternate tunings, technique recognition, bends/slides/hammer-ons/pull-offs/vibrato/palm muting | Per-technique accuracy measured on labeled recordings; unsupported features visibly disabled |
| FF-15 | P2 | User-owned song imports: MIDI/MusicXML/tab first, optional audio transcription | Imported score editable; transcription marked uncertain; rights and formats documented; no unlicensed bundled music |
| FF-16 | P0 | Release engineering, fixture harness, privacy, accessibility, real device testing | Offline core, no default raw-audio retention or upload; reproducible test report and device compatibility evidence |
| FF-17 | P2 | Cross-platform desktop, web and iOS; optional sync | Portability proven by platform tests; explicit opt-in sync with export/delete and conflict handling |

## User journey
First launch: choose experience, handedness, guitar type; request microphone only for audio features; calibrate; tune; play first note; receive feedback; finish lesson; see mastery. Returning learner resumes or practices a weak skill. Free practice supports tuner, chord reference, and metronome as implemented.

## UX / nonfunctional
Audio feedback should be understandable and fast. Use green/red plus text/icon and uncertainty state; avoid punishing device problems. Phone portrait and landscape where appropriate, readable tabs, adjustable font/contrast, pause/restart and no microphone requirement for browsing content. Store progress locally; never upload raw audio by default. Optional AI/sync requires informed opt-in and transparent costs. No mandatory account for offline lessons. Track battery, CPU, underruns, latency, crash rate and app size; define budgets from measured Android baseline. No subscription model chosen.

## Out of scope for MVP
Full commercial song catalog, exact finger-position inference from sound, arbitrary audio-to-perfect-tab conversion, social multiplayer, video-based posture correction, cloud-required scoring and full commercial parity. These are not commitments.
