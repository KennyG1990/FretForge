# FretForge — interface reference and implementation specification
2026-12-05 | v0.2 | Proposed; no production UI implemented

## Intent
Reproduce the practical learn-by-playing workflow of Simply Guitar, with original FretForge assets, text, code, typography, palette and curriculum. Reference screenshots are research links, not distributable app assets. Prioritize visual simplicity and hands-free practice. Android first; portrait browsing and landscape practice are proposed, not verified mandates of the reference app.

## Research evidence
| ID | Source | Observed or reported |
|---|---|---|
| R1 | [Guitar World illustrated review](https://www.guitarworld.com/reviews/simply-guitar-review) | Screens show color-coded course cards, static chord fretboard with finger numbers and mute/open markers, landscape scrolling tab and hit line. Older interface; not evidence of current exact layout. |
| R2 | [App Store](https://apps.apple.com/ca/app/simply-guitar-learn-guitar/id1476695335) | Vendor describes step-by-step videos, live feedback, tuning, progress, tabs, chord switching and strumming. |
| R3 | [Google Play](https://play.google.com/store/apps/details?id=com.joytunes.simplyguitar) | Android listing confirms guided lessons and feedback; user reviews report recognition and retry problems (anecdotal). |
| R4 | [Guitar Chalk illustrated review](https://www.guitarchalk.com/simply-guitar-review/) | Structured beginner curriculum, colorful UI. |
| R5 | [Walkthrough video](https://www.youtube.com/watch?v=3qoMTH6oPh4) | Candidate video for implementation-agent review; title/description inspected, footage not watched in this session. |
| R6 | [30-day experience video](https://www.youtube.com/watch?v=FmHODu4_X-Y) | Candidate demonstration of progression; description inspected, footage not watched. |
| R7 | [Official PLAY help](https://piano-help.hellosimply.com/en/articles/14588852-what-is-play-in-simply-guitar) | iOS PLAY section scrolls chords/lyrics; explicitly ungraded. Separate this from scored lessons. |
| R8 | [Guitar.com review](https://guitar.com/reviews/accessories/simply-guitar-review/) | Reviewer reports rhythm-recognition limitations; not a controlled performance measurement. |
| R9 | [Acoustic Life comparison](https://acousticlife.tv/online-guitar-lessons/yousician-vs-simply-guitar/) | Scrolling tablature screenshot shows numbered notes on six strings. |
| R10 | [Sweetwater screenshots](https://www.sweetwater.com/store/detail/SimplyGtr3M--simply-guitar-interactive-instructional-guitar-app-3-month-subscription) | Song cards with difficulty stars, artist, title, favorites. |

## Screen contracts
| Screen | Required elements | Interaction and outcome |
|---|---|---|
| Onboarding | Experience, instrument, handedness, microphone permission | Select path; allow non-scored preview when permission denied. |
| Home / Learn | Continue card, progress, ordered skill tracks, prerequisites | Resume last checkpoint; open eligible lesson; explain locks. |
| Lesson intro | Objective, estimated duration, demonstration, start | Play/pause/replay original video, then move to guided exercise. |
| Tuner | Six open strings, target note, cents, flat/sharp gauge | Select string or auto-detect if unambiguous; do not advance on noise. |
| String/fret tutorial | Horizontal guitar neck, numbered strings and frets, finger position and instructions | Teach one action at a time, highlight target, await recognition. |
| Static chord practice | Chord name, neck with numbered fingers, open/mute markers, strum arrow | Await chord onset; classify correct/partial/incorrect/uncertain. No inference of exact physical fingering from pitch alone. |
| Timed note highway | Six tab lanes (high e at top), fret digits, chord captions, hit line, timeline, pause, tempo | Events move right-to-left against audio clock; evaluate note/onset against timing window; support loop and retry. |
| Results | Accuracy, timing where supported, mistakes by exercise, replay/continue | Derive score from validated events only; retain history, targeted remediation. |
| Songs | Search, level filters, title/artist, difficulty, favorites | Original or properly licensed catalog, skill prerequisites, practice/play mode. |
| Chord library | Search, chord diagrams, variations, practice | Preview and enter static recognition drill. |
| Free practice | Metronome, chord/lyric timeline, tempo and loop | Ungraded play-along; no false success or mastery. |
| Settings | Calibration, input, handedness, text scale, motion, audio privacy | Save locally, reversible; show microphone state. |

## Original visual system
- Dark navy canvas #111827, raised panels #1F2937, warm ivory foreground #F8FAFC, teal accent #2DD4BF, amber timing #FBBF24, red error #F87171. Not the reference's purple identity.
- Landscape practice: top status/progress, central fretboard or note highway occupying majority of screen, bottom contextual cue; no persistent browse navigation during exercise.
- Portrait browsing: compact header, Continue card, course rails, bottom tabs Learn / Songs / Chords / Tools. Minimum touch target proposed 48 dp; contrast and font scaling must be verified.
- Color must never be the only signal. Correct = check plus label; missed = cross plus label; uncertain = question/neutral plus retry cue. Stable feedback avoids per-frame flickering. Reduced-motion support.
- Distinguish physical fretboard (fret axis horizontal) from timeline (time axis horizontal). Handedness can mirror physical diagrams without reversing musical time or tab convention. Label strings explicitly.

## Lesson state machine
Setup -> Explain -> Demonstrate -> Untimed practice -> Timed practice (where appropriate) -> Assessment -> Results -> Next lesson or targeted retry. Pause/interruption preserves checkpoint; permission loss pauses scoring. Static exercises wait; timed practice follows audio clock. Silence is not a wrong note until a timed window expires. Low confidence is uncertain, not a success. Free practice is separate and never advances mastery automatically.

## Implementation boundaries
Components: AppShell, CourseMap, LessonIntro, FretboardDiagram, ChordDiagram, TunerGauge, TabHighway, Transport, FeedbackOverlay, Results, SongCatalog, ChordLibrary. Data: LessonStep, NoteEvent (pitch, intended string/fret, time, duration), ChordTarget, DetectionEvent (pitch set, onset, confidence, timestamp), ScoreEvent (matched/missed/wrong/uncertain), SessionCheckpoint. UI consumes evaluator events; never implements scoring in visual animation. Audio-clock transport supports seek, tempo and loops. LLM not in realtime recognition path. Video assets must be original/licensed.

## Acceptance / visual QA
- Android portrait and landscape, small phone and tablet, safe areas, rotation, pause, interruption, text scaling, reduced motion and left-handed diagrams. No clipping of six strings or notes; all playback controls reachable.
- Fretboard markers: test open/muted strings, known C/Em shapes and fret indexing. Tab: correct high-e-first order, zero for open, same-time notes grouped, hit-line alignment based on clock, seek and loop repeatability.
- Inject deterministic detector events to test feedback states; live microphone accuracy and latency separately measured under docs/VALIDATION.md. Demo data cannot unlock real progress.
- Check course locks, resume, retry failed segment, tempo controls, and offline original lessons. Compare against functional reference checklist, not pixel-identical artwork.
- Inspect candidate videos with permitted playback before final UI decisions; document observations with timestamps and date. Do not invent unseen interactions. Record reference version differences and reconcile issue scope.

## Prototype
`prototype/index.html` is an original, standalone browser UI prototype. Course navigation, static chord view, and a synthetic note highway demonstrate layout. No microphone, scoring, curriculum, real transport synchronization, or production app integration is implemented. Visual demo only.
