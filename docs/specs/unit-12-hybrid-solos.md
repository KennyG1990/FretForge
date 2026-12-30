# FF-15 · Hybrid solo import · v1

Full lane. The requested outcome is a playable solo transcription at ear-chart parity.
The builder owns the isolated sidecar, web importer, import selector, tests and preview bundle.
Keep the legacy engines available. No account, external services, new model, recording in the repository or song-specific templates.
Use one local GPU job at a time, stop on memory pressure. Recheck original files before integration.
Restore changed files from pre-edit copies if needed. Never discard unrelated work.

- Import a full mix in a fresh browser, combine separated guitar pitch and onset evidence with the browser chord pass, select solo view, play, reopen and inspect result.
- Compare exact MIDI attacks one-to-one within 100 ms on the fixed four excerpts against the earlier strongest baseline. Report misses, extras, precision, recall and F1, plus chord checkpoints. Parity requires all reference attacks without extras. Do not edit the original reference.
- Test silence, ambiguous pitches, transposed phrases, repeated picks and stale server response. Verify timing after tempo conversion. Run web checks and browser regressions.
- Keep the input, expected chart, raw outputs, local rollback copies and diagnostics private. Independent review is advisory. Musical feel is judged by ear, and protected acceptance remains separate.
