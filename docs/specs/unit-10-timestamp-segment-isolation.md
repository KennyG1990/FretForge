# Unit 10 — Timestamp Segment Isolation (`M:SS–M:SS`), Play-Only-Segment Mode & Persistent Bookmarks

- **Lane:** FULL
- **Status:** `VERIFIED` (Software / Chrome E2E `14/14` / Visual Screenshot Inspection; physical guitar audition open)
- **Git Baseline:** `0b2e92f50dd17305cb706d67a7b63a08624d487e` (clean working tree; `:4173` `PID 49824` & `:4174` `PID 56684` untouched)

---

## 1. Problem Statement & Bounded Design

Unit 9 added pre-transcribe **Solo / Clip Trim** during Import and beat-based **Set A / Set B** looping, but already-imported songs (opened in **Songs → Free Play** or previewed in **Import Studio**) still rendered the entire song timeline, only had beat numbers rather than `M:SS` timestamps on the highway, lacked explicit `[Start – End]` timestamp entry after import, lacked persistent user-named bookmarks, and could not play **strictly only one segment** once with auto-stop at `End`.

### Unit 10 Solution
1. **Pure Helpers (`apps/web/src/audio/playbackClock.ts`):**
   - Added `beatToSec(beat, bpm)`, `secToBeat(sec, bpm)`, `computeSegmentBounds(segStartBeat, segEndBeat, maxBeat, bpm)` (`SegmentBounds`), and `filterEventsToSegment(events, bounds)`.
2. **Highway Timestamp Isolation & Strict Segment Playback (`apps/web/src/components/TabHighway.tsx`):**
   - Header displays `M:SS / M:SS · Beat X.X / Y` (`highway-time-readout`) plus `Isolated: M:SS–M:SS (N notes)` badge (`highway-isolated-pill`) when active.
   - Added **Segment Isolation (`M:SS`)** bar (`highway-seg-start`, `highway-seg-end`, `Isolate Segment` validated via `validateClipRange` with `highway-seg-error` alert on invalid/inverted bounds, `Segment name`, `+ Save Segment`, and `Full Song`).
   - Filters `visibleEvents` in both `StaffNotation` and `TabHighway` SVG lanes, zooms the `Seek` slider range to `[segStartBeat, segEndBeat]`, suppresses off-segment Guide Sound triggers, clamps Web Audio `AudioBufferSourceNode.start(startedAt, offsetSec, remainingSrcSec)` hardware-exact to `segmentBounds.endSec`, auto-rewinds to `segStartBeat` on `Start`/`Reset`, and stops cleanly at `segEndBeat` in `Loop: Off` mode (or wraps cleanly inside `[segStartBeat, segEndBeat]` when `Loop: On`).
   - Synced `Set A` / `Set B` / `Clear A–B` with `M:SS` inputs and added removable `seg-*` bookmark chips (`×`).
3. **Persistence Wiring (`apps/web/src/App.tsx`, `SongsScreen.tsx`, `ImportStudioScreen.tsx`):**
   - Added `onUpdateCustomSong` in `App.tsx`, `handleSaveSegment`/`handleDeleteSegment` in `SongsScreen.tsx` (keyed `stemBuffers` reload to `[freePlaySong?.id, freePlaySong?.audioAssetId]` so saving a segment never reloads IndexedDB audio), and `handleSaveDraftSegment`/`handleDeleteDraftSegment` in `ImportStudioScreen.tsx`.

---

## 2. Validation Record

| Gate | Command / Interaction | Exact Result |
|---|---|---|
| TypeScript + Vitest + Vite Build | `cd apps/web && npm run typecheck && npm test && npm run build` | `0` TS errors · `3/3` test files (`26/26` tests passed) · `dist/assets/index-KHIGnOug.js 454.18 kB` |
| Chrome E2E (`:4179`) | `scripts/e2e_verify.py` (`task-1916`, exit 0) | `all_passed: true` (**`14/14` audits**, `0` external requests, `0` console errors, `0` page errors). Audit 14 verified negative `0:08–0:02` rejection, `0:01–0:04` isolation (`4 < 12` notes), one-shot auto-stop at `0:04 / 0:11 · Beat 6.0 / 15`, persistent `Middle Riff` bookmark across page reload, and `Full Song` restore |
| Visual Screenshot Inspection | `read_file` on `evidence/screenshots/14-timestamp-segment-isolation.png` | Verified clean rendering of `0:01 / 0:11`, `Isolated: 0:01–0:04 (4 notes)`, `Middle Riff` bookmark chip + `×`, shaded A–B band across both Staff & Tab lanes, and `A–B: Beat 1.5–6.0 (0:01–0:04)` readout |

---

## 3. Review & AAR

- **Review:** All frontend type, unit, build, browser E2E (`14/14`), and visual inspection gates passed on the first run after fixing the `SongsScreen` `useEffect` dependency key (`[freePlaySong?.id, freePlaySong?.audioAssetId]`) ahead of coding. Backend daemons (`:4173` `PID 49824` and `:4174` `PID 56684`) remained undisturbed.
- **AAR:** `CLEAN: Unit 10 implemented without rework; key preventive insight was keying IndexedDB stem reload by song ID + audioAssetId so adding segment bookmarks never tears down active AudioBuffers.`
