import { useEffect, useMemo, useRef, useState } from "react";
import { playSynthPluck, setMasterVolume } from "../audio/guitarSynth";
import { guitarPositionsForMidi, midiToStaffNote } from "../music/notation";
import {
  midiToNoteName,
  NoteStatusCode,
  STRING_NAMES_LOW_TO_HIGH,
  type EngineSnapshot,
  type Handedness,
} from "../types/contracts";
import { FretboardDiagram } from "./FretboardDiagram";
import { StaffNotation } from "./StaffNotation";

interface NotationTrainerProps {
  handedness: Handedness;
  a4Hz: number;
  playbackVolume: number;
  snapshot: EngineSnapshot | null;
  micRunning: boolean;
  onChangeVolume: (v: number) => void;
  onStartMic: () => Promise<boolean>;
}

interface TrainerNote {
  midi: number;
  label: string;
  isSharp: boolean;
  openString: boolean;
  defaultPos: { stringIndex: number; fret: number };
}

const NOTE_PALETTE: TrainerNote[] = (() => {
  const openSet = new Set([40, 45, 50, 55, 59, 64]);
  const naturalSet = new Set([0, 2, 4, 5, 7, 9, 11]);
  const items: TrainerNote[] = [];
  for (let midi = 40; midi <= 67; midi++) {
    const pc = ((midi % 12) + 12) % 12;
    const positions = guitarPositionsForMidi(midi, 4);
    const defaultPos = positions[0] ?? guitarPositionsForMidi(midi, 12)[0] ?? { stringIndex: 0, fret: 0 };
    items.push({
      midi,
      label: midiToNoteName(midi),
      isSharp: !naturalSet.has(pc),
      openString: openSet.has(midi),
      defaultPos,
    });
  }
  return items;
})();

const PITCH_CLASS_BUTTONS = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"] as const;

type TrainerMode = "explore" | "drill";
type DrillScope = "open" | "natural" | "all";

export function NotationTrainer({
  handedness,
  a4Hz,
  playbackVolume,
  snapshot,
  micRunning,
  onChangeVolume,
  onStartMic,
}: NotationTrainerProps) {
  const [mode, setMode] = useState<TrainerMode>("explore");
  const [selectedMidi, setSelectedMidi] = useState(40); // E2 open string
  const [scope, setScope] = useState<DrillScope>("open");
  const [drillIdx, setDrillIdx] = useState(0);
  const [drillFeedback, setDrillFeedback] = useState<{
    status: "correct" | "incorrect" | "none";
    message: string;
  }>({ status: "none", message: "Identify the note on the staff — click its name below or play it on your guitar." });
  const [stats, setStats] = useState({ correct: 0, attempts: 0, streak: 0 });
  const lastSeqRef = useRef<number>(snapshot?.noteEvent.seq ?? 0);

  const selectedInfo = useMemo(() => midiToStaffNote(selectedMidi), [selectedMidi]);
  const selectedPositions = useMemo(() => guitarPositionsForMidi(selectedMidi, 12), [selectedMidi]);
  const selectedFretPos = selectedPositions[0] ?? { stringIndex: 0, fret: 0 };

  const drillPool = useMemo(() => {
    if (scope === "open") return NOTE_PALETTE.filter((n) => n.openString);
    if (scope === "natural") return NOTE_PALETTE.filter((n) => !n.isSharp);
    return NOTE_PALETTE;
  }, [scope]);

  const currentDrillTarget = drillPool[drillIdx % drillPool.length] ?? drillPool[0];
  const currentDrillInfo = useMemo(
    () => midiToStaffNote(currentDrillTarget.midi),
    [currentDrillTarget.midi]
  );

  const volPercent = Math.round(Math.max(0, Math.min(1, playbackVolume)) * 100);

  const handleAuditionMidi = (midi: number) => {
    if (playbackVolume > 0.001) {
      void playSynthPluck(midi, 1.0, a4Hz, 0, playbackVolume);
    }
  };

  const handleSelectExplore = (midi: number) => {
    setSelectedMidi(midi);
    handleAuditionMidi(midi);
  };

  const handleAnswerPitchClass = (letterLabel: string) => {
    const targetName = currentDrillTarget.label.replace(/\d+$/, "");
    const ok = letterLabel === targetName;
    handleAuditionMidi(currentDrillTarget.midi);
    setStats((s) => ({
      correct: s.correct + (ok ? 1 : 0),
      attempts: s.attempts + 1,
      streak: ok ? s.streak + 1 : 0,
    }));
    const sName = STRING_NAMES_LOW_TO_HIGH[currentDrillTarget.defaultPos.stringIndex];
    setDrillFeedback({
      status: ok ? "correct" : "incorrect",
      message: ok
        ? `✓ Correct! ${currentDrillTarget.label} (${sName} string, fret ${currentDrillTarget.defaultPos.fret}) — ${currentDrillInfo.positionDescription}.`
        : `✕ Selected ${letterLabel} — this staff note is ${currentDrillTarget.label} (${sName} string, fret ${currentDrillTarget.defaultPos.fret}).`,
    });
  };

  // Evaluate live microphone pitch when drilling
  useEffect(() => {
    if (mode !== "drill" || !micRunning || !snapshot) return;
    if (snapshot.noteEvent.seq === lastSeqRef.current) return;
    lastSeqRef.current = snapshot.noteEvent.seq;
    if (snapshot.playbackGateActive) return;
    if (snapshot.noteEvent.status !== NoteStatusCode.Confirmed) return;

    const heardMidi = snapshot.noteEvent.midiPitch;
    const ok = heardMidi === currentDrillTarget.midi;
    const heardName = midiToNoteName(heardMidi);
    setStats((s) => ({
      correct: s.correct + (ok ? 1 : 0),
      attempts: s.attempts + 1,
      streak: ok ? s.streak + 1 : 0,
    }));
    const sName = STRING_NAMES_LOW_TO_HIGH[currentDrillTarget.defaultPos.stringIndex];
    setDrillFeedback({
      status: ok ? "correct" : "incorrect",
      message: ok
        ? `✓ Matched live guitar note ${heardName}! (${sName} string, fret ${currentDrillTarget.defaultPos.fret})`
        : `✕ Heard ${heardName} — target on staff is ${currentDrillTarget.label} (${sName} string, fret ${currentDrillTarget.defaultPos.fret}).`,
    });
  }, [mode, micRunning, snapshot, currentDrillTarget]);

  const handleNextQuestion = () => {
    const nextIdx = (drillIdx + 1 + ((drillIdx * 3) % Math.max(1, drillPool.length - 1))) % drillPool.length;
    setDrillIdx(nextIdx);
    setDrillFeedback({
      status: "none",
      message: "Identify the new note on the staff — click its name or play it on your guitar.",
    });
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }} data-testid="notation-trainer">
      {/* Reference Cheat Sheet & Shared Volume Control */}
      <div className="ff-panel">
        <div className="ff-between">
          <div>
            <span className="ff-tag">LEARN STANDARD MUSICAL NOTATION · TREBLE CLEF 8VB</span>
            <h2>Staff ↔ Fretboard & Sight-Reading Trainer</h2>
          </div>
          <div className="ff-row">
            <button
              type="button"
              className={mode === "explore" ? "active" : ""}
              aria-pressed={mode === "explore"}
              onClick={() => setMode("explore")}
              data-testid="notation-mode-explore"
            >
              Explore Staff ↔ Fretboard
            </button>
            <button
              type="button"
              className={mode === "drill" ? "active" : ""}
              aria-pressed={mode === "drill"}
              onClick={() => {
                setMode("drill");
                setDrillFeedback({
                  status: "none",
                  message: "Identify the note on the staff — click its name or play it on your guitar.",
                });
              }}
              data-testid="notation-mode-drill"
            >
              Sight-Reading Quiz
            </button>
          </div>
        </div>

        <div className="ff-grid">
          <div className="ff-tile">
            <strong>5 Staff Lines (Bottom → Top)</strong>
            <span className="ff-muted">E – G – B – D – F (&ldquo;Every Good Boy Does Fine&rdquo;)</span>
          </div>
          <div className="ff-tile">
            <strong>4 Staff Spaces (Bottom → Top)</strong>
            <span className="ff-muted">F – A – C – E (&ldquo;FACE in the space&rdquo;)</span>
          </div>
          <div className="ff-tile">
            <strong>Guitar 8vb Rule + Volume</strong>
            <span className="ff-muted">Guitar notation reads 1 octave above concert pitch (click notes to hear).</span>
            <label className="ff-row">
              <span>Vol</span>
              <input
                type="range"
                aria-label="Notation trainer volume"
                min={0}
                max={100}
                step={1}
                value={volPercent}
                onChange={(e) => {
                  const v = Number(e.target.value) / 100;
                  setMasterVolume(v);
                  onChangeVolume(v);
                }}
                style={{ flex: "1 1 110px" }}
                data-testid="trainer-volume-slider"
              />
              <small>{volPercent}%</small>
            </label>
          </div>
        </div>
      </div>

      {/* Mode 1: Interactive Explore */}
      {mode === "explore" && (
        <div className="ff-panel" data-testid="notation-explore-panel">
          <div className="ff-between">
            <div>
              <span className="ff-tag">INTERACTIVE EXPLORER</span>
              <h3>
                {selectedInfo.noteName} · {selectedInfo.positionDescription}
              </h3>
              <p className="ff-muted">
                Written Treble: {selectedInfo.letter}
                {selectedInfo.isSharp ? "#" : ""}
                {selectedInfo.writtenOctave} · Guitar:{" "}
                {selectedPositions
                  .slice(0, 3)
                  .map((p) => `${STRING_NAMES_LOW_TO_HIGH[p.stringIndex]} f${p.fret}`)
                  .join(" or ")}
              </p>
            </div>
            <button
              type="button"
              className="primary"
              onClick={() => handleAuditionMidi(selectedMidi)}
              data-testid="trainer-hear-btn"
            >
              ♪ Hear {selectedInfo.noteName}
            </button>
          </div>

          <div className="ff-grid">
            <div className="ff-tile">
              <StaffNotation
                mode="static"
                midiPitches={[selectedMidi]}
                showNoteLabel={true}
                onAudition={() => handleAuditionMidi(selectedMidi)}
              />
            </div>
            <div className="ff-tile">
              <FretboardDiagram
                handedness={handedness}
                title={`Guitar: ${STRING_NAMES_LOW_TO_HIGH[selectedFretPos.stringIndex]} string · Fret ${selectedFretPos.fret}`}
                highlightTarget={selectedFretPos}
              />
            </div>
          </div>

          <span className="ff-tag">FIRST-POSITION GUITAR NOTES (OPEN STRINGS HIGHLIGHTED)</span>
          <div className="ff-row">
            {NOTE_PALETTE.map((n) => (
              <button
                key={n.midi}
                type="button"
                className={selectedMidi === n.midi ? "active" : n.openString ? "amber" : ""}
                onClick={() => handleSelectExplore(n.midi)}
                data-testid={`explore-note-${n.label}`}
                style={{ minWidth: 58, padding: "8px 10px", fontSize: "0.86rem" }}
              >
                {n.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Mode 2: Ungraded Sight-Reading Drill */}
      {mode === "drill" && (
        <div className="ff-panel" data-testid="notation-drill-panel">
          <div className="ff-between">
            <div>
              <span className="ff-tag">UNGRADED SIGHT-READING DRILL</span>
              <h3>Score: {stats.correct} / {stats.attempts} · Streak: {stats.streak}</h3>
            </div>
            <div className="ff-row">
              <select
                aria-label="Notation drill note pool"
                value={scope}
                onChange={(e) => {
                  setScope(e.target.value as DrillScope);
                  setDrillIdx(0);
                  setDrillFeedback({ status: "none", message: "New note pool selected — identify the staff note." });
                }}
              >
                <option value="open">Open Strings (E-A-D-G-B-e)</option>
                <option value="natural">First-Position Naturals (Frets 0–3)</option>
                <option value="all">All First Position (with # Sharps)</option>
              </select>
              {!micRunning && (
                <button type="button" onClick={() => void onStartMic()}>
                  Enable Guitar Mic
                </button>
              )}
              <button type="button" onClick={() => handleAuditionMidi(currentDrillTarget.midi)}>
                ♪ Hear Target
              </button>
              <button type="button" className="primary" onClick={handleNextQuestion} data-testid="drill-next-btn">
                Next Note →
              </button>
            </div>
          </div>

          <div className="ff-grid">
            <div className="ff-tile">
              <StaffNotation
                mode="static"
                midiPitches={[currentDrillTarget.midi]}
                showNoteLabel={drillFeedback.status !== "none"}
                feedbackState={drillFeedback.status}
                onAudition={() => handleAuditionMidi(currentDrillTarget.midi)}
              />
            </div>
            {drillFeedback.status !== "none" && (
              <div className="ff-tile">
                <FretboardDiagram
                  handedness={handedness}
                  title={`${currentDrillTarget.label}: ${STRING_NAMES_LOW_TO_HIGH[currentDrillTarget.defaultPos.stringIndex]} string · Fret ${currentDrillTarget.defaultPos.fret}`}
                  highlightTarget={currentDrillTarget.defaultPos}
                  feedbackState={drillFeedback.status}
                />
              </div>
            )}
          </div>

          <p
            className={`ff-notice ${drillFeedback.status === "incorrect" ? "err" : ""}`}
            data-testid="drill-feedback"
          >
            {drillFeedback.message}
          </p>

          <div className="ff-row">
            {PITCH_CLASS_BUTTONS.map((pc) => (
              <button
                key={pc}
                type="button"
                onClick={() => handleAnswerPitchClass(pc)}
                data-testid={`drill-note-btn-${pc}`}
                style={{ minWidth: 54 }}
              >
                {pc}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
