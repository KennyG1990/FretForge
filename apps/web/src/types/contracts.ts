export type ScreenId = "learn" | "songs" | "import" | "chords" | "tools" | "settings";

export type GuitarType = "acoustic" | "electric";
export type Handedness = "right" | "left";
export type ExperienceLevel = "brand_new" | "returning" | "basics";
export type TextScale = 1 | 1.15 | 1.3;

export const TunerStatusCode = {
  Silent: 0,
  Flat: 1,
  InTune: 2,
  Sharp: 3,
  WrongString: 4,
  Uncertain: 5,
} as const;

export const NoteStatusCode = {
  None: 0,
  Confirmed: 1,
  Uncertain: 2,
  Released: 3,
} as const;

export const ChordStatusCode = {
  Silent: 0,
  Correct: 1,
  Partial: 2,
  Incorrect: 3,
  Uncertain: 4,
} as const;

export interface InputTelemetry {
  rmsDbfs: number;
  peak: number;
  clipping: boolean;
  noiseFloorDbfs: number;
  calibrating: boolean;
  signalPresent: boolean;
  calibrationProgress: number;
}

export interface PitchReading {
  freqHz: number;
  midiFloat: number;
  nearestMidi: number;
  cents: number;
  confidence: number;
  clarity: number;
}

export interface TunerReading {
  detectedHz: number;
  targetStringIndex: number; // -1 = none/auto, 0..5 = E2..E4
  targetMidi: number;
  cents: number;
  status: number;
  wrongStringIndex: number;
  stableMs: number;
  confidence: number;
}

export interface NoteEvent {
  seq: number;
  status: number; // 0=None, 1=Confirmed, 2=Uncertain, 3=Released
  midiPitch: number;
  freqHz: number;
  centsOff: number;
  onsetMs: number;
  durationMs: number;
  confidence: number;
  simulated?: boolean;
}

export interface ChordReading {
  status: number; // 0=Silent, 1=Correct, 2=Partial, 3=Incorrect, 4=Uncertain
  matchedMask: number;
  expectedMask: number;
  extraMask: number;
  confidence: number;
  simulated?: boolean;
}

export interface EngineSnapshot {
  seqChanged: boolean;
  clockMs: number;
  telemetry: InputTelemetry;
  pitch: PitchReading;
  tuner: TunerReading;
  noteEvent: NoteEvent;
  chord: ChordReading;
  playbackGateActive: boolean;
}

export type AssessmentStatus = "correct" | "incorrect" | "uncertain" | "missing";

export interface Assessment {
  eventId: string;
  status: AssessmentStatus;
  timingErrorMs: number;
  pitchErrorCents: number;
  confidence: number;
  fingeringUnverified: boolean;
  reason: string;
  simulated: boolean;
}

export interface ExpectedEvent {
  id: string;
  label: string;
  kind: "note" | "chord";
  midiPitches: number[];
  chordName?: string;
  chordMask?: number;
  stringIndex: number; // 0=low E2 .. 5=high e4 (physical diagram / tab lane mapping)
  fret: number;
  finger?: number; // 1..4
  startBeat: number;
  durationBeats: number;
  pitchToleranceCents: number;
  timingWindowMs: number;
  confidence?: number;
  uncertain?: boolean;
}

export type StepMode = "explain" | "tuner_check" | "untimed" | "timed_highway" | "chord_static";
export type StepDisplayMode =
  | "fretboard"
  | "staff"
  | "staff_and_fretboard"
  | "tab"
  | "notation"
  | "both";

export interface LessonStep {
  id: string;
  title: string;
  instruction: string;
  mode: StepMode;
  displayMode?: StepDisplayMode;
  bpm: number;
  countInBeats: number;
  targetChordId?: string;
  expectedEvents: ExpectedEvent[];
  passAccuracy: number; // 0..1
}

export interface RightsMetadata {
  author: string;
  license: string;
  source: "original" | "public_domain" | "user_imported";
  notes: string;
}

export interface Lesson {
  schemaVersion: "1.0.0";
  id: string;
  order: number;
  track: string;
  title: string;
  subtitle: string;
  objective: string;
  estimatedMinutes: number;
  prerequisites: string[];
  skills: string[];
  demonstrationSummary: string;
  steps: LessonStep[];
  rightsMetadata: RightsMetadata;
}

export interface ChordFinger {
  stringIndex: number; // 0 = low E2 .. 5 = high e4
  fret: number; // 0 = open, -1 = muted, >=1 = fretted
  finger?: number; // 1..4
}

export interface ChordDefinition {
  id: string;
  name: string;
  fullName: string;
  difficulty: "beginner" | "intermediate";
  pitchClassMask: number;
  midiPitches: number[];
  fingers: ChordFinger[];
  strumStartString: number;
  tips: string;
}

export type TrackRole =
  | "lead"
  | "solo_only"
  | "poly_guitar"
  | "chords"
  | "bass"
  | "vocals"
  | "piano"
  | "other"
  | "midi";

export interface SoloSection {
  id: string;
  label: string;
  startSec: number;
  endSec: number;
  startBeat: number;
  endBeat: number;
  noteCount: number;
}

export interface SongTrack {
  id: string;
  name: string;
  role: TrackRole;
  events: ExpectedEvent[];
  uncertainCount?: number;
  stemKey?: string;
}

export interface SongDefinition {
  id: string;
  title: string;
  artist: string;
  difficulty: 1 | 2 | 3;
  bpm: number;
  prerequisiteLessonId?: string;
  styleTag: string;
  description: string;
  chordNames: string[];
  events: ExpectedEvent[];
  tracks?: SongTrack[];
  activeTrackId?: string;
  soloSections?: SoloSection[];
  audioAssetId?: string;
  availableStems?: string[];
  rightsMetadata: RightsMetadata;
  youtubeReferenceUrl?: string;
}

export interface SessionCheckpoint {
  lessonId: string;
  stepIndex: number;
  phase: LessonPhase;
  completedStepIds: string[];
  updatedAt: string;
}

export type LessonPhase =
  | "explain"
  | "demonstrate"
  | "practice"
  | "results";

export interface SkillMastery {
  skillId: string;
  attempts: number;
  passes: number;
  bestAccuracy: number;
  lastPracticedAt: string;
  mastered: boolean;
}

export interface SessionRecord {
  id: string;
  lessonId: string;
  lessonTitle: string;
  completedAt: string;
  durationSec: number;
  pitchAccuracy: number;
  timingAccuracy: number | null;
  passed: boolean;
  missedLabels: string[];
  simulatedOnly: boolean;
  skillsTargeted: string[];
}

export interface AppSettings {
  handedness: Handedness;
  guitarType: GuitarType;
  experience: ExperienceLevel;
  a4Hz: number;
  noiseFloorDb: number;
  playbackVolume: number; // 0..1
  textScale: TextScale;
  highContrast: boolean;
  reducedMotion: boolean;
  preferredDeviceId: string;
  onboardingComplete: boolean;
}

export interface ProfileState {
  schemaVersion: number;
  profileId: string;
  displayName: string;
  settings: AppSettings;
  completedLessonIds: string[];
  mastery: Record<string, SkillMastery>;
  history: SessionRecord[];
  favoriteSongIds: string[];
  checkpoint: SessionCheckpoint | null;
  customLessons: Lesson[];
  customSongs: SongDefinition[];
}

export type MicPermissionState = "idle" | "requesting" | "granted" | "denied" | "error";

export const STRING_NAMES_LOW_TO_HIGH = ["E", "A", "D", "G", "B", "e"] as const;
export const STRING_FULL_NAMES = ["E2", "A2", "D3", "G3", "B3", "E4"] as const;
export const STANDARD_OPEN_MIDI = [40, 45, 50, 55, 59, 64] as const;

export function midiToNoteName(midi: number): string {
  if (midi < 0 || !Number.isFinite(midi)) return "—";
  const names = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  const oct = Math.floor(midi / 12) - 1;
  return `${names[((midi % 12) + 12) % 12]}${oct}`;
}

export function pitchClassMask(midis: number[]): number {
  let mask = 0;
  for (const m of midis) {
    mask |= 1 << (((m % 12) + 12) % 12);
  }
  return mask;
}
