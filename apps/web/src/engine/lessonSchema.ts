import { z } from "zod";
import type { Lesson } from "../types/contracts";

export const ExpectedEventSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  kind: z.enum(["note", "chord"]),
  midiPitches: z.array(z.number().int().min(36).max(96)).min(1),
  chordName: z.string().optional(),
  chordMask: z.number().int().min(0).max(4095).optional(),
  stringIndex: z.number().int().min(0).max(5),
  fret: z.number().int().min(0).max(24),
  finger: z.number().int().min(1).max(4).optional(),
  startBeat: z.number().min(0),
  durationBeats: z.number().positive(),
  pitchToleranceCents: z.number().min(10).max(120),
  timingWindowMs: z.number().min(40).max(600),
});

export const LessonStepSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  instruction: z.string().min(1),
  mode: z.enum(["explain", "tuner_check", "untimed", "timed_highway", "chord_static"]),
  displayMode: z
    .enum(["fretboard", "staff", "staff_and_fretboard", "tab", "notation", "both"])
    .optional(),
  bpm: z.number().min(30).max(220),
  countInBeats: z.number().int().min(0).max(8),
  targetChordId: z.string().optional(),
  expectedEvents: z.array(ExpectedEventSchema),
  passAccuracy: z.number().min(0).max(1),
});

export const RightsMetadataSchema = z.object({
  author: z.string().min(1),
  license: z.string().min(1),
  source: z.enum(["original", "public_domain", "user_imported"]),
  notes: z.string().min(1),
});

export const LessonSchema = z.object({
  schemaVersion: z.literal("1.0.0"),
  id: z.string().min(2).regex(/^[a-zA-Z0-9_-]+$/, "Lesson id must be alphanumeric/dash/underscore"),
  order: z.number().int().min(1),
  track: z.string().min(1),
  title: z.string().min(1),
  subtitle: z.string().min(1),
  objective: z.string().min(1),
  estimatedMinutes: z.number().min(1).max(120),
  prerequisites: z.array(z.string()),
  skills: z.array(z.string()).min(1),
  demonstrationSummary: z.string().min(1),
  steps: z.array(LessonStepSchema).min(1),
  rightsMetadata: RightsMetadataSchema,
});

export interface LessonValidationResult {
  ok: boolean;
  lesson?: Lesson;
  errors: string[];
}

export function validateLessonJson(rawText: string): LessonValidationResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    return {
      ok: false,
      errors: [`Invalid JSON syntax: ${err instanceof Error ? err.message : String(err)}`],
    };
  }

  const res = LessonSchema.safeParse(parsed);
  if (!res.success) {
    const errors = res.error.issues.map(
      (issue) => `${issue.path.join(".") || "root"}: ${issue.message}`
    );
    return { ok: false, errors };
  }

  // Domain consistency check: non-explain steps must declare expectedEvents (unless tuner_check)
  for (const step of res.data.steps) {
    if (
      (step.mode === "untimed" || step.mode === "timed_highway" || step.mode === "chord_static") &&
      step.expectedEvents.length === 0
    ) {
      return {
        ok: false,
        errors: [`steps.${step.id}: practice step requires at least 1 expectedEvent`],
      };
    }
  }

  return { ok: true, lesson: res.data, errors: [] };
}

export function exportLessonJson(lesson: Lesson): string {
  return JSON.stringify(lesson, null, 2);
}
