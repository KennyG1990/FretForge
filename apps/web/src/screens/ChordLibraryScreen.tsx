import { useEffect, useMemo, useState } from "react";
import { sharedAudioEngine } from "../audio/audioEngine";
import { playSynthChord } from "../audio/guitarSynth";
import { FeedbackOverlay } from "../components/FeedbackOverlay";
import { FretboardDiagram } from "../components/FretboardDiagram";
import { CHORD_LIBRARY } from "../content/curriculum";
import { evaluateChordAgainstExpected } from "../engine/lessonMachine";
import {
  ChordStatusCode,
  type Assessment,
  type ChordDefinition,
  type EngineSnapshot,
  type Handedness,
} from "../types/contracts";

interface ChordLibraryScreenProps {
  handedness: Handedness;
  a4Hz: number;
  snapshot: EngineSnapshot | null;
  micRunning: boolean;
  onStartMic: () => Promise<boolean>;
}

export function ChordLibraryScreen({
  handedness,
  a4Hz,
  snapshot,
  micRunning,
  onStartMic,
}: ChordLibraryScreenProps) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<ChordDefinition>(CHORD_LIBRARY[0]);
  const [drillActive, setDrillActive] = useState(false);
  const [drillFeedback, setDrillFeedback] = useState<Assessment | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return CHORD_LIBRARY;
    return CHORD_LIBRARY.filter(
      (c) => c.name.toLowerCase().includes(q) || c.fullName.toLowerCase().includes(q)
    );
  }, [query]);

  useEffect(() => {
    if (drillActive) {
      sharedAudioEngine.setExpectedChordMask(selected.pitchClassMask);
    } else {
      sharedAudioEngine.setExpectedChordMask(0);
    }
    return () => {
      sharedAudioEngine.setExpectedChordMask(0);
    };
  }, [drillActive, selected]);

  useEffect(() => {
    if (!drillActive || !snapshot || snapshot.chord.status === ChordStatusCode.Silent) return;
    const res = evaluateChordAgainstExpected(
      {
        id: `drill-${selected.id}`,
        label: selected.name,
        kind: "chord",
        chordName: selected.name,
        chordMask: selected.pitchClassMask,
        midiPitches: selected.midiPitches,
        stringIndex: selected.strumStartString,
        fret: 0,
        startBeat: 0,
        durationBeats: 4,
        pitchToleranceCents: 50,
        timingWindowMs: 400,
      },
      snapshot.chord,
      snapshot.playbackGateActive,
      snapshot.telemetry.clipping
    );
    setDrillFeedback(res);
  }, [drillActive, snapshot, selected]);

  return (
    <section style={{ display: "flex", flexDirection: "column", gap: 14 }} data-testid="chords-screen">
      <div className="ff-panel">
        <div className="ff-between">
          <div>
            <span className="ff-tag">CHORD REFERENCE & INSTANT CHECK</span>
            <h2>
              {selected.name} — {selected.fullName}
            </h2>
          </div>
          <input
            type="search"
            aria-label="Search chords"
            placeholder="Filter chords (Em, Am, C, G...)"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        <div className="ff-row">
          {filtered.map((chord) => (
            <button
              key={chord.id}
              type="button"
              className={selected.id === chord.id ? "active" : ""}
              onClick={() => {
                setSelected(chord);
                setDrillFeedback(null);
              }}
              data-testid={`chord-btn-${chord.id}`}
            >
              {chord.name}
            </button>
          ))}
        </div>
      </div>

      <div className="ff-panel">
        <p className="ff-muted">{selected.tips}</p>
        <FretboardDiagram
          handedness={handedness}
          title={`${selected.fullName} chord diagram`}
          markers={selected.fingers}
          strumFromString={selected.strumStartString}
          feedbackState={
            drillFeedback?.status === "correct"
              ? "correct"
              : drillFeedback?.status === "incorrect"
              ? "incorrect"
              : drillFeedback?.status === "uncertain"
              ? "uncertain"
              : "none"
          }
        />

        <div className="ff-between">
          <div className="ff-row">
            <button type="button" onClick={() => void playSynthChord(selected.midiPitches, a4Hz)}>
              ♪ Play Reference
            </button>
            <button
              type="button"
              className={drillActive ? "amber" : "primary"}
              onClick={async () => {
                if (!drillActive && !micRunning) {
                  await onStartMic();
                }
                setDrillFeedback(null);
                setDrillActive((v) => !v);
              }}
            >
              {drillActive ? "Stop Live Chord Check" : "Start Live Chord Check"}
            </button>
          </div>
          {drillActive && (
            <FeedbackOverlay
              latest={drillFeedback}
              playbackGateActive={snapshot?.playbackGateActive ?? false}
              clipping={snapshot?.telemetry.clipping ?? false}
            />
          )}
        </div>
      </div>
    </section>
  );
}
