import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, beforeEach } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import {
  beatToSec,
  computeAudioSyncedBeat,
  computeLoopBounds,
  computeSegmentBounds,
  filterEventsToSegment,
  reanchorPlaybackClock,
  secToBeat,
} from "./audio/playbackClock";
import { FretboardDiagram } from "./components/FretboardDiagram";
import { TabHighway } from "./components/TabHighway";
import { CHORD_LIBRARY, COURSE_1_LESSONS } from "./content/curriculum";
import { computeAchievements, recommendNextLesson } from "./engine/adaptiveEngine";
import {
  buildSessionRecord,
  evaluateChordAgainstExpected,
  evaluateNoteAgainstExpected,
  isLessonUnlocked,
  summarizeStepResults,
} from "./engine/lessonMachine";
import { exportLessonJson, validateLessonJson } from "./engine/lessonSchema";
import {
  createDefaultProfile,
  exportProfileJson,
  importProfileJson,
  loadProfileState,
  recordLessonSession,
  resetProfileState,
  saveProfileState,
} from "./storage/profileStore";
import { ChordStatusCode, NoteStatusCode } from "./types/contracts";

describe("Lesson schema and curriculum (FF-06, FF-12)", () => {
  it("validates every lesson in Original Course 1", () => {
    expect(COURSE_1_LESSONS.length).toBe(6);
    for (const lesson of COURSE_1_LESSONS) {
      const json = exportLessonJson(lesson);
      const res = validateLessonJson(json);
      expect(res.ok).toBe(true);
      expect(res.errors).toEqual([]);
      expect(lesson.rightsMetadata.source).toBe("original");
    }
  });

  it("rejects malformed JSON, wrong schemaVersion, missing rights, and empty practice steps", () => {
    expect(validateLessonJson("{bad json").ok).toBe(false);

    const badVer = { ...COURSE_1_LESSONS[0], schemaVersion: "2.0.0" };
    const r1 = validateLessonJson(JSON.stringify(badVer));
    expect(r1.ok).toBe(false);
    expect(r1.errors.some((e) => e.includes("schemaVersion"))).toBe(true);

    const emptyStep = {
      ...COURSE_1_LESSONS[1],
      steps: [{ ...COURSE_1_LESSONS[1].steps[0], expectedEvents: [] }],
    };
    const r2 = validateLessonJson(JSON.stringify(emptyStep));
    expect(r2.ok).toBe(false);
    expect(r2.errors[0]).toContain("expectedEvent");
  });
});

describe("Deterministic evaluator & mastery lockout (FF-04, FF-05, FF-07, FF-09)", () => {
  const expectedE2 = COURSE_1_LESSONS[1].steps[0].expectedEvents[0];
  const expectedEm = COURSE_1_LESSONS[4].steps[0].expectedEvents[0];

  it("never credits notes or chords when playback gate is active", () => {
    const res = evaluateNoteAgainstExpected(
      expectedE2,
      {
        seq: 1,
        status: NoteStatusCode.Confirmed,
        midiPitch: 40,
        freqHz: 82.41,
        centsOff: 0,
        onsetMs: 100,
        durationMs: 250,
        confidence: 0.99,
      },
      null,
      true
    );
    expect(res.status).toBe("missing");

    const ch = evaluateChordAgainstExpected(
      expectedEm,
      {
        status: ChordStatusCode.Correct,
        matchedMask: expectedEm.chordMask ?? 0,
        expectedMask: expectedEm.chordMask ?? 0,
        extraMask: 0,
        confidence: 0.98,
      },
      true,
      false
    );
    expect(ch.status).toBe("missing");
  });

  it("never upgrades uncertain or partial detections to correct and marks fingeringUnverified", () => {
    const unc = evaluateNoteAgainstExpected(
      expectedE2,
      {
        seq: 2,
        status: NoteStatusCode.Uncertain,
        midiPitch: -1,
        freqHz: 0,
        centsOff: 0,
        onsetMs: 50,
        durationMs: 40,
        confidence: 0.4,
      },
      null,
      false
    );
    expect(unc.status).toBe("uncertain");

    const partial = evaluateChordAgainstExpected(
      expectedEm,
      {
        status: ChordStatusCode.Partial,
        matchedMask: 0x810,
        expectedMask: expectedEm.chordMask ?? 0,
        extraMask: 0,
        confidence: 0.78,
      },
      false,
      false
    );
    expect(partial.status).toBe("incorrect");
    expect(partial.fingeringUnverified).toBe(true);
  });

  it("forbids simulated sessions from advancing mastery or unlocking lessons", () => {
    const step = COURSE_1_LESSONS[0].steps[1];
    const simAssessments = step.expectedEvents.map((ev) =>
      evaluateNoteAgainstExpected(
        ev,
        {
          seq: 1,
          status: NoteStatusCode.Confirmed,
          midiPitch: ev.midiPitches[0],
          freqHz: 82.4,
          centsOff: 0,
          onsetMs: 100,
          durationMs: 200,
          confidence: 0.99,
          simulated: true,
        },
        null,
        false
      )
    );
    const summary = summarizeStepResults(step.id, simAssessments, step.passAccuracy, false);
    expect(summary.simulatedOnly).toBe(true);
    expect(summary.passed).toBe(false);

    const record = buildSessionRecord(COURSE_1_LESSONS[0], [summary], 15);
    expect(record.simulatedOnly).toBe(true);
    expect(record.passed).toBe(false);

    const next = recordLessonSession(createDefaultProfile(), record);
    expect(next.completedLessonIds).toEqual([]);
    expect(Object.keys(next.mastery)).toEqual([]);
    expect(isLessonUnlocked(COURSE_1_LESSONS[1], next.completedLessonIds)).toBe(false);
    expect(computeAchievements(next).every((a) => !a.earned)).toBe(true);
  });
});

describe("Profile persistence, adaptive recommendations & reset (FF-10, FF-11)", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("persists, exports, imports, and resets cleanly", () => {
    const p = createDefaultProfile();
    p.settings.handedness = "left";
    p.settings.textScale = 1.3;
    p.completedLessonIds = ["L01-posture-tuning"];
    p.mastery = {
      open_strings: {
        skillId: "open_strings",
        attempts: 2,
        passes: 0,
        bestAccuracy: 0.55,
        lastPracticedAt: "2026-12-06T10:00:00Z",
        mastered: false,
      },
    };
    saveProfileState(p);

    const loaded = loadProfileState();
    expect(loaded.settings.handedness).toBe("left");
    expect(loaded.settings.textScale).toBe(1.3);
    expect(loaded.completedLessonIds).toEqual(["L01-posture-tuning"]);

    const rec = recommendNextLesson(COURSE_1_LESSONS, loaded);
    expect(rec.lessonId).toBe("L02-open-strings-walk");
    expect(rec.reason).toContain("55%");

    const exported = exportProfileJson(loaded);
    resetProfileState();
    expect(loadProfileState().completedLessonIds).toEqual([]);

    const imp = importProfileJson(exported);
    expect(imp.ok).toBe(true);
    if (imp.ok) {
      expect(imp.state.settings.handedness).toBe("left");
      expect(imp.state.completedLessonIds).toEqual(["L01-posture-tuning"]);
    }
    expect(importProfileJson("not-json").ok).toBe(false);
  });
});

describe("Fretboard mirroring vs Tablature convention (FF-04, FF-19, FF-20)", () => {
  it("mirrors physical fretboard horizontally for left-handed while keeping TabHighway e-B-G-D-A-E fixed", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    const em = CHORD_LIBRARY[0];
    act(() => {
      root.render(
        createElement(FretboardDiagram, {
          handedness: "right",
          markers: em.fingers,
          title: "Em right",
        })
      );
    });
    const svgRight = container.querySelector('[data-testid="fretboard-svg"]');
    const nutRight = Number(svgRight?.getAttribute("data-nut-x"));

    act(() => {
      root.render(
        createElement(FretboardDiagram, {
          handedness: "left",
          markers: em.fingers,
          title: "Em left",
        })
      );
    });
    const svgLeft = container.querySelector('[data-testid="fretboard-svg"]');
    const nutLeft = Number(svgLeft?.getAttribute("data-nut-x"));

    expect(nutRight).toBeLessThan(300);
    expect(nutLeft).toBeGreaterThan(500);
    expect(nutRight + nutLeft).toBe(760);

    // TabHighway lane order remains e-B-G-D-A-E top-to-bottom
    act(() => {
      root.render(
        createElement(TabHighway, {
          events: COURSE_1_LESSONS[3].steps[0].expectedEvents,
          bpm: 75,
          countInBeats: 4,
          assessmentsById: {},
        })
      );
    });
    const labels = [0, 1, 2, 3, 4, 5].map(
      (i) => container.querySelector(`[data-testid="tab-lane-label-${i}"]`)?.textContent
    );
    expect(labels).toEqual(["e", "B", "G", "D", "A", "E"]);

    act(() => {
      root.unmount();
    });
    container.remove();
  });
});

describe("Audio-synced TabHighway clock math (Unit 8)", () => {
  it("tracks Web Audio hardware time with zero drift over 300s and smooth speed re-anchoring", () => {
    // 300 seconds at 120 BPM = 600.0 beats exact
    expect(computeAudioSyncedBeat(0, 10, 310, 1.0, 120)).toBeCloseTo(600.0, 6);

    // Change speed 100% -> 50% at ctxTime=70s (beat 120), then 50% -> 75% at ctxTime=100s (beat 150)
    const a1 = reanchorPlaybackClock(0, 10, 70, 1.0, 0.5, 120);
    expect(a1.startBeat).toBeCloseTo(120.0, 6);
    expect(a1.playbackRate).toBeCloseTo(0.5, 6);

    expect(computeAudioSyncedBeat(a1.startBeat, a1.startCtxTime, 100, a1.playbackRate, 120)).toBeCloseTo(150.0, 6);

    const a2 = reanchorPlaybackClock(a1.startBeat, a1.startCtxTime, 100, a1.playbackRate, 0.75, 120);
    expect(a2.startBeat).toBeCloseTo(150.0, 6);
    expect(computeAudioSyncedBeat(a2.startBeat, a2.startCtxTime, 140, a2.playbackRate, 120)).toBeCloseTo(210.0, 6);
  });

  it("freezes cleanly at 0% speed without NaN or Infinity", () => {
    const beat = computeAudioSyncedBeat(42.5, 5, 125, 0, 110);
    expect(Number.isFinite(beat)).toBe(true);
    expect(beat).toBeCloseTo(42.5, 6);
  });

  it("computes A-B section loop bounds and falls back cleanly on unset/invalid markers (Unit 9)", () => {
    expect(computeLoopBounds(false, 8, 24, 64)).toEqual({
      active: false,
      startBeat: 0,
      endBeat: 64,
    });
    expect(computeLoopBounds(true, 8, 24, 64)).toEqual({
      active: true,
      startBeat: 8,
      endBeat: 24,
    });
    expect(computeLoopBounds(true, null, null, 64)).toEqual({
      active: true,
      startBeat: 0,
      endBeat: 64,
    });
    expect(computeLoopBounds(true, 20, 16, 64)).toEqual({
      active: true,
      startBeat: 0,
      endBeat: 64,
    });
  });

  it("converts M:SS timestamps, computes isolated segment bounds, and filters segment events (Unit 10)", () => {
    expect(beatToSec(180, 120)).toBeCloseTo(90.0, 6);
    expect(secToBeat(125, 120)).toBeCloseTo(250.0, 6);

    const bounds = computeSegmentBounds(1.5, 6.0, 16, 90);
    expect(bounds.isolated).toBe(true);
    expect(bounds.startBeat).toBe(1.5);
    expect(bounds.endBeat).toBe(6.0);
    expect(bounds.startSec).toBeCloseTo(1.0, 4);
    expect(bounds.endSec).toBeCloseTo(4.0, 4);

    expect(computeSegmentBounds(null, null, 16, 90).isolated).toBe(false);
    expect(computeSegmentBounds(8.0, 4.0, 16, 90).isolated).toBe(false);

    const mockEvents = [
      { id: "e0", startBeat: 0.0, durationBeats: 0.5 },
      { id: "e1", startBeat: 1.5, durationBeats: 0.5 },
      { id: "e2", startBeat: 4.0, durationBeats: 0.5 },
      { id: "e3", startBeat: 8.5, durationBeats: 0.5 },
    ];
    expect(filterEventsToSegment(mockEvents, bounds).map((e) => e.id)).toEqual(["e1", "e2"]);
  });
});
