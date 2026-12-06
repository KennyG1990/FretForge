import {
  ChordStatusCode,
  NoteStatusCode,
  type Assessment,
  type ChordReading,
  type ExpectedEvent,
  type Lesson,
  type LessonPhase,
  type NoteEvent,
  type SessionRecord,
} from "../types/contracts";

export interface StepAssessmentSummary {
  stepId: string;
  assessments: Assessment[];
  pitchAccuracy: number;
  timingAccuracy: number | null;
  passed: boolean;
  simulatedOnly: boolean;
}

export function evaluateNoteAgainstExpected(
  expected: ExpectedEvent,
  event: NoteEvent,
  expectedTimeMs: number | null,
  playbackGateActive: boolean
): Assessment {
  const simulated = Boolean(event.simulated);
  if (playbackGateActive) {
    return {
      eventId: expected.id,
      status: "missing",
      timingErrorMs: 0,
      pitchErrorCents: 0,
      confidence: 0,
      fingeringUnverified: true,
      reason: "App playback active — audio gated so self-sound never credits.",
      simulated,
    };
  }

  if (event.status === NoteStatusCode.None || event.status === NoteStatusCode.Released) {
    return {
      eventId: expected.id,
      status: "missing",
      timingErrorMs: 0,
      pitchErrorCents: 0,
      confidence: 0,
      fingeringUnverified: true,
      reason: "No confirmed note onset detected.",
      simulated,
    };
  }

  if (event.status === NoteStatusCode.Uncertain || event.confidence < 0.75 || event.midiPitch < 0) {
    return {
      eventId: expected.id,
      status: "uncertain",
      timingErrorMs: expectedTimeMs !== null ? event.onsetMs - expectedTimeMs : 0,
      pitchErrorCents: 0,
      confidence: event.confidence,
      fingeringUnverified: true,
      reason: "Signal unclear — pluck cleanly and let the string ring.",
      simulated,
    };
  }

  const targetMidi = expected.midiPitches[0];
  const pitchErrorCents = (event.midiPitch - targetMidi) * 100 + event.centsOff;
  const timingErrorMs = expectedTimeMs !== null ? event.onsetMs - expectedTimeMs : 0;

  if (Math.abs(pitchErrorCents) > expected.pitchToleranceCents) {
    const dir = pitchErrorCents > 0 ? "higher" : "lower";
    return {
      eventId: expected.id,
      status: "incorrect",
      timingErrorMs,
      pitchErrorCents,
      confidence: event.confidence,
      fingeringUnverified: true,
      reason: `Wrong pitch (${Math.round(pitchErrorCents)}c ${dir} than ${expected.label}).`,
      simulated,
    };
  }

  if (expectedTimeMs !== null && Math.abs(timingErrorMs) > expected.timingWindowMs) {
    const timingDir = timingErrorMs < 0 ? "early" : "late";
    return {
      eventId: expected.id,
      status: "incorrect",
      timingErrorMs,
      pitchErrorCents,
      confidence: event.confidence,
      fingeringUnverified: true,
      reason: `Good pitch, ${Math.abs(Math.round(timingErrorMs))} ms ${timingDir}.`,
      simulated,
    };
  }

  return {
    eventId: expected.id,
    status: "correct",
    timingErrorMs,
    pitchErrorCents,
    confidence: event.confidence,
    // Audio pitch cannot verify physical finger position on identical-pitch strings/frets (FF-04).
    fingeringUnverified: true,
    reason: "Matched expected pitch.",
    simulated,
  };
}

export function evaluateChordAgainstExpected(
  expected: ExpectedEvent,
  reading: ChordReading,
  playbackGateActive: boolean,
  clipping: boolean
): Assessment {
  const simulated = Boolean(reading.simulated);
  if (playbackGateActive) {
    return {
      eventId: expected.id,
      status: "missing",
      timingErrorMs: 0,
      pitchErrorCents: 0,
      confidence: 0,
      fingeringUnverified: true,
      reason: "App playback active — waiting for your guitar.",
      simulated,
    };
  }

  if (clipping || reading.status === ChordStatusCode.Uncertain) {
    return {
      eventId: expected.id,
      status: "uncertain",
      timingErrorMs: 0,
      pitchErrorCents: 0,
      confidence: reading.confidence,
      fingeringUnverified: true,
      reason: clipping
        ? "Input clipping — lower volume or pull mic back."
        : "Signal unclear — strum evenly without background noise.",
      simulated,
    };
  }

  if (reading.status === ChordStatusCode.Silent) {
    return {
      eventId: expected.id,
      status: "missing",
      timingErrorMs: 0,
      pitchErrorCents: 0,
      confidence: 0,
      fingeringUnverified: true,
      reason: "Waiting for strum.",
      simulated,
    };
  }

  if (reading.status === ChordStatusCode.Partial) {
    return {
      eventId: expected.id,
      status: "incorrect",
      timingErrorMs: 0,
      pitchErrorCents: 0,
      confidence: reading.confidence,
      fingeringUnverified: true,
      reason: `Partial ${expected.label} — some strings muted or missing.`,
      simulated,
    };
  }

  if (reading.status === ChordStatusCode.Incorrect) {
    return {
      eventId: expected.id,
      status: "incorrect",
      timingErrorMs: 0,
      pitchErrorCents: 0,
      confidence: reading.confidence,
      fingeringUnverified: true,
      reason: `Wrong notes for ${expected.label} — check finger placement.`,
      simulated,
    };
  }

  return {
    eventId: expected.id,
    status: "correct",
    timingErrorMs: 0,
    pitchErrorCents: 0,
    confidence: reading.confidence,
    fingeringUnverified: true,
    reason: `${expected.label} chord matched (pitch set verified; fingering visual only).`,
    simulated,
  };
}

export function summarizeStepResults(
  stepId: string,
  assessments: Assessment[],
  passAccuracy: number,
  isTimed: boolean
): StepAssessmentSummary {
  if (assessments.length === 0) {
    return {
      stepId,
      assessments: [],
      pitchAccuracy: 1,
      timingAccuracy: isTimed ? 1 : null,
      passed: true,
      simulatedOnly: false,
    };
  }

  const simulatedOnly = assessments.some((a) => a.simulated);
  const correctPitchCount = assessments.filter(
    (a) =>
      a.status === "correct" ||
      (a.status === "incorrect" && a.reason.includes("early") || a.reason.includes("late"))
  ).length;
  const fullCorrectCount = assessments.filter((a) => a.status === "correct").length;

  const pitchAccuracy = correctPitchCount / assessments.length;
  const timingAccuracy = isTimed ? fullCorrectCount / assessments.length : null;
  const overall = fullCorrectCount / assessments.length;

  return {
    stepId,
    assessments,
    pitchAccuracy,
    timingAccuracy,
    // Simulated inputs NEVER count as genuine mastery pass (FF-05, FF-19).
    passed: !simulatedOnly && overall >= passAccuracy,
    simulatedOnly,
  };
}

export function buildSessionRecord(
  lesson: Lesson,
  summaries: StepAssessmentSummary[],
  durationSec: number
): SessionRecord {
  const graded = summaries.filter((s) => s.assessments.length > 0);
  const simulatedOnly = summaries.some((s) => s.simulatedOnly);
  const pitchAccuracy =
    graded.length > 0
      ? graded.reduce((acc, s) => acc + s.pitchAccuracy, 0) / graded.length
      : 1;
  const timed = graded.filter((s) => s.timingAccuracy !== null);
  const timingAccuracy =
    timed.length > 0
      ? timed.reduce((acc, s) => acc + (s.timingAccuracy ?? 0), 0) / timed.length
      : null;

  const missedLabels = Array.from(
    new Set(
      graded
        .flatMap((s) => s.assessments)
        .filter((a) => a.status !== "correct")
        .map((a) => a.eventId)
    )
  );

  const passed =
    !simulatedOnly &&
    graded.every((s) => s.passed) &&
    graded.length > 0;

  return {
    id: `sess-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    lessonId: lesson.id,
    lessonTitle: lesson.title,
    completedAt: new Date().toISOString(),
    durationSec: Math.max(1, Math.round(durationSec)),
    pitchAccuracy,
    timingAccuracy,
    passed,
    missedLabels,
    simulatedOnly,
    skillsTargeted: lesson.skills,
  };
}

export function nextPhaseAfter(current: LessonPhase, hasDemo: boolean): LessonPhase {
  if (current === "explain") return hasDemo ? "demonstrate" : "practice";
  if (current === "demonstrate") return "practice";
  if (current === "practice") return "results";
  return "results";
}

export function isLessonUnlocked(lesson: Lesson, completedLessonIds: string[]): boolean {
  return lesson.prerequisites.every((req) => completedLessonIds.includes(req));
}
