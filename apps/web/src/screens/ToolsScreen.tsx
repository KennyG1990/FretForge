import { useEffect, useRef, useState } from "react";
import { playMetronomeClick, playSynthChord } from "../audio/guitarSynth";
import { NotationTrainer } from "../components/NotationTrainer";
import { CHORD_LIBRARY, COURSE_1_LESSONS } from "../content/curriculum";
import { exportLessonJson, validateLessonJson } from "../engine/lessonSchema";
import type { EngineSnapshot, Handedness, Lesson, MicPermissionState } from "../types/contracts";
import { TunerScreen } from "./TunerScreen";

export type ToolsSubTab = "tuner" | "notation" | "metronome" | "freeplay" | "authoring";

interface ToolsScreenProps {
  snapshot: EngineSnapshot | null;
  handedness: Handedness;
  a4Hz: number;
  playbackVolume: number;
  onChangeA4: (hz: number) => void;
  onChangeVolume: (v: number) => void;
  micRunning: boolean;
  micPermission: MicPermissionState;
  micError: string | null;
  onStartMic: () => Promise<boolean>;
  customLessons: Lesson[];
  onImportLesson: (lesson: Lesson) => void;
  initialSubTab?: ToolsSubTab;
}

export function ToolsScreen({
  snapshot,
  handedness,
  a4Hz,
  playbackVolume,
  onChangeA4,
  onChangeVolume,
  micRunning,
  micPermission,
  micError,
  onStartMic,
  customLessons,
  onImportLesson,
  initialSubTab = "tuner",
}: ToolsScreenProps) {
  const [subTab, setSubTab] = useState<ToolsSubTab>(initialSubTab);

  // Metronome state
  const [bpm, setBpm] = useState(84);
  const [beatsPerBar, setBeatsPerBar] = useState<3 | 4>(4);
  const [metroRunning, setMetroRunning] = useState(false);
  const [beatIdx, setBeatIdx] = useState(0);
  const tapTimesRef = useRef<number[]>([]);

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);

  useEffect(() => {
    if (!metroRunning) return;
    const ms = Math.round(60000 / bpm);
    let b = 0;
    setBeatIdx(0);
    void playMetronomeClick(true);
    const id = window.setInterval(() => {
      b = (b + 1) % beatsPerBar;
      setBeatIdx(b);
      void playMetronomeClick(b === 0);
    }, ms);
    return () => window.clearInterval(id);
  }, [metroRunning, bpm, beatsPerBar]);

  const handleTapTempo = () => {
    const now = performance.now();
    const list = tapTimesRef.current.filter((t) => now - t < 2500);
    list.push(now);
    tapTimesRef.current = list.slice(-5);
    if (list.length >= 2) {
      let sum = 0;
      for (let i = 1; i < list.length; i++) sum += list[i] - list[i - 1];
      const avgMs = sum / (list.length - 1);
      const calc = Math.round(60000 / avgMs);
      setBpm(Math.max(40, Math.min(200, calc)));
    }
  };

  // Free play chord timeline
  const [freeProgression, setFreeProgression] = useState<string[]>(["Em", "Am", "C", "G"]);
  const [freeStep, setFreeStep] = useState(0);
  const [freePlaying, setFreePlaying] = useState(false);

  useEffect(() => {
    if (!freePlaying || freeProgression.length === 0) return;
    const id = window.setInterval(() => {
      setFreeStep((s) => {
        const next = (s + 1) % freeProgression.length;
        const chord = CHORD_LIBRARY.find((c) => c.id === freeProgression[next]);
        if (chord) void playSynthChord(chord.midiPitches, a4Hz);
        return next;
      });
    }, Math.round((60000 / bpm) * 4));
    return () => window.clearInterval(id);
  }, [freePlaying, freeProgression, bpm, a4Hz]);

  // Lesson Authoring (FF-12)
  const [lessonJson, setLessonJson] = useState<string>(() =>
    exportLessonJson({
      ...COURSE_1_LESSONS[0],
      id: "custom-open-e-drill",
      order: 7,
      title: "Custom Open String Warmup",
      prerequisites: [],
    })
  );
  const [authoringStatus, setAuthoringStatus] = useState<{
    ok: boolean;
    messages: string[];
  } | null>(null);

  const handleValidateAndImport = () => {
    const res = validateLessonJson(lessonJson);
    if (!res.ok || !res.lesson) {
      setAuthoringStatus({ ok: false, messages: res.errors });
      return;
    }
    onImportLesson(res.lesson);
    setAuthoringStatus({
      ok: true,
      messages: [
        `Validated & imported "${res.lesson.title}" (${res.lesson.steps.length} step(s)). Available in Learn!`,
      ],
    });
  };

  return (
    <section style={{ display: "flex", flexDirection: "column", gap: 14 }} data-testid="tools-screen">
      <div className="ff-panel">
        <div className="ff-row" role="tablist" aria-label="Practice tools">
          <button
            type="button"
            className={subTab === "tuner" ? "active" : ""}
            onClick={() => setSubTab("tuner")}
            data-testid="tools-tab-tuner"
          >
            Tuner
          </button>
          <button
            type="button"
            className={subTab === "notation" ? "active" : ""}
            onClick={() => setSubTab("notation")}
            data-testid="tools-tab-notation"
          >
            Notation Trainer
          </button>
          <button
            type="button"
            className={subTab === "metronome" ? "active" : ""}
            onClick={() => setSubTab("metronome")}
            data-testid="tools-tab-metronome"
          >
            Metronome
          </button>
          <button
            type="button"
            className={subTab === "freeplay" ? "active" : ""}
            onClick={() => setSubTab("freeplay")}
            data-testid="tools-tab-freeplay"
          >
            Ungraded Free Play
          </button>
          <button
            type="button"
            className={subTab === "authoring" ? "active" : ""}
            onClick={() => setSubTab("authoring")}
            data-testid="tools-tab-authoring"
          >
            Lesson Schema & Authoring
          </button>
        </div>
      </div>

      {subTab === "tuner" && (
        <TunerScreen
          snapshot={snapshot}
          a4Hz={a4Hz}
          onChangeA4={onChangeA4}
          micRunning={micRunning}
          micPermission={micPermission}
          micError={micError}
          onStartMic={onStartMic}
        />
      )}

      {subTab === "notation" && (
        <NotationTrainer
          handedness={handedness}
          a4Hz={a4Hz}
          playbackVolume={playbackVolume}
          snapshot={snapshot}
          micRunning={micRunning}
          onChangeVolume={onChangeVolume}
          onStartMic={onStartMic}
        />
      )}

      {subTab === "metronome" && (
        <div className="ff-panel" data-testid="metronome-panel">
          <span className="ff-tag">STEADY BEAT METRONOME</span>
          <h2>{bpm} BPM</h2>
          <div className="ff-row">
            {Array.from({ length: beatsPerBar }, (_, i) => (
              <span
                key={i}
                className={`ff-badge ${metroRunning && beatIdx === i ? (i === 0 ? "ok" : "warn") : ""}`}
                style={{ minWidth: 56, justifyContent: "center" }}
              >
                {i + 1}
              </span>
            ))}
          </div>
          <label className="ff-row">
            <span>Tempo</span>
            <input
              type="range"
              aria-label="Metronome BPM"
              min={40}
              max={200}
              value={bpm}
              onChange={(e) => setBpm(Number(e.target.value))}
              style={{ flex: "1 1 220px" }}
            />
          </label>
          <div className="ff-row">
            <button
              type="button"
              className={metroRunning ? "amber" : "primary"}
              onClick={() => setMetroRunning((v) => !v)}
            >
              {metroRunning ? "Stop Metronome" : "Start Metronome"}
            </button>
            <button type="button" onClick={handleTapTempo}>
              Tap Tempo
            </button>
            <button
              type="button"
              onClick={() => setBeatsPerBar((b) => (b === 4 ? 3 : 4))}
            >
              Meter: {beatsPerBar}/4
            </button>
          </div>
        </div>
      )}

      {subTab === "freeplay" && (
        <div className="ff-panel" data-testid="freeplay-panel">
          <span className="ff-tag">UNGRADED JAM TIMELINE · NEVER UPDATES MASTERY</span>
          <h2>Chord Progression Free Play</h2>
          <p className="ff-notice">
            Jam along to a steady chord progression without grading or altering skill mastery.
          </p>
          <div className="ff-row">
            {freeProgression.map((c, idx) => (
              <span
                key={`${c}-${idx}`}
                className={`ff-badge ${freePlaying && freeStep === idx ? "ok" : ""}`}
                style={{ fontSize: "1.1rem", padding: "10px 18px" }}
              >
                {c}
              </span>
            ))}
          </div>
          <div className="ff-row">
            <button
              type="button"
              className={freePlaying ? "amber" : "primary"}
              onClick={() => setFreePlaying((p) => !p)}
            >
              {freePlaying ? "Stop Loop" : "Play Chord Loop"}
            </button>
            <button
              type="button"
              onClick={() => setFreeProgression(["G", "Em", "C", "D"])}
            >
              Load G - Em - C - D
            </button>
            <button
              type="button"
              onClick={() => setFreeProgression(["Em", "Am", "Em", "Am"])}
            >
              Load Em - Am
            </button>
          </div>
        </div>
      )}

      {subTab === "authoring" && (
        <div className="ff-panel" data-testid="authoring-panel">
          <span className="ff-tag">VERSIONED LESSON SCHEMA 1.0.0 (FF-12)</span>
          <h2>Import & Validate Custom Lesson JSON</h2>
          <p className="ff-muted">
            Validates schemaVersion, prerequisites, rightsMetadata, and step constraints before adding to your offline library ({customLessons.length} custom lesson(s) loaded).
          </p>
          <textarea
            aria-label="Lesson JSON editor"
            value={lessonJson}
            onChange={(e) => setLessonJson(e.target.value)}
            data-testid="authoring-textarea"
          />
          <div className="ff-row">
            <button
              type="button"
              className="primary"
              onClick={handleValidateAndImport}
              data-testid="authoring-validate-btn"
            >
              Validate & Import Lesson
            </button>
          </div>
          {authoringStatus && (
            <div
              className={`ff-notice ${authoringStatus.ok ? "" : "err"}`}
              data-testid="authoring-result"
            >
              {authoringStatus.messages.map((m, idx) => (
                <div key={idx}>{m}</div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
