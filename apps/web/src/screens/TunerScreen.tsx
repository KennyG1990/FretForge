import { useState } from "react";
import { sharedAudioEngine } from "../audio/audioEngine";
import { playSynthPluck } from "../audio/guitarSynth";
import { TunerGauge } from "../components/TunerGauge";
import {
  STANDARD_OPEN_MIDI,
  STRING_FULL_NAMES,
  type EngineSnapshot,
  type MicPermissionState,
} from "../types/contracts";

interface TunerScreenProps {
  snapshot: EngineSnapshot | null;
  a4Hz: number;
  onChangeA4: (hz: number) => void;
  micRunning: boolean;
  micPermission: MicPermissionState;
  micError: string | null;
  onStartMic: () => Promise<boolean>;
}

export function TunerScreen({
  snapshot,
  a4Hz,
  onChangeA4,
  micRunning,
  micPermission,
  micError,
  onStartMic,
}: TunerScreenProps) {
  const [selectedString, setSelectedString] = useState<number>(-1); // -1 = Auto

  const handleSelectString = (idx: number) => {
    setSelectedString(idx);
    sharedAudioEngine.setTargetString(idx);
  };

  const reading = snapshot?.tuner ?? {
    detectedHz: 0,
    targetStringIndex: selectedString,
    targetMidi: selectedString >= 0 ? STANDARD_OPEN_MIDI[selectedString] : -1,
    cents: 0,
    status: 0,
    wrongStringIndex: -1,
    stableMs: 0,
    confidence: 0,
  };

  const telem = snapshot?.telemetry ?? {
    rmsDbfs: -96,
    peak: 0,
    clipping: false,
    noiseFloorDbfs: -58,
    calibrating: false,
    signalPresent: false,
    calibrationProgress: 0,
  };

  return (
    <section style={{ display: "flex", flexDirection: "column", gap: 14 }} data-testid="tuner-screen">
      <div className="ff-panel">
        <div className="ff-between">
          <div>
            <span className="ff-tag">STANDARD EADGBE TUNER · REAL-TIME WASM</span>
            <h2>Precision Guitar Tuner</h2>
          </div>
          <div className="ff-row">
            {!micRunning && (
              <button type="button" className="primary" onClick={() => void onStartMic()} data-testid="tuner-start-mic">
                Start Microphone
              </button>
            )}
            <button
              type="button"
              disabled={!micRunning}
              onClick={() => sharedAudioEngine.startCalibration(1500)}
              data-testid="tuner-calibrate-btn"
            >
              Calibrate Room Noise
            </button>
          </div>
        </div>

        {micError && (
          <p className={`ff-notice ${micPermission === "denied" ? "err" : ""}`} data-testid="tuner-mic-error">
            {micError}
          </p>
        )}

        <div className="ff-row" role="group" aria-label="Select string to tune">
          <button
            type="button"
            className={selectedString === -1 ? "active" : ""}
            onClick={() => handleSelectString(-1)}
          >
            Auto-Detect
          </button>
          {STRING_FULL_NAMES.map((name, idx) => (
            <button
              key={name}
              type="button"
              className={selectedString === idx ? "active" : ""}
              onClick={() => handleSelectString(idx)}
              data-testid={`tuner-str-${idx}`}
            >
              {name}
            </button>
          ))}
        </div>
      </div>

      <TunerGauge
        reading={reading}
        signalPresent={telem.signalPresent}
        calibrating={telem.calibrating}
        calibrationProgress={telem.calibrationProgress}
      />

      <div className="ff-panel">
        <div className="ff-between">
          <label className="ff-row">
            <span>Reference Pitch A4 (Hz)</span>
            <input
              type="number"
              min={415}
              max={466}
              step={1}
              value={a4Hz}
              onChange={(e) => {
                const v = Math.min(466, Math.max(415, Number(e.target.value) || 440));
                onChangeA4(v);
              }}
            />
          </label>
          <div className="ff-row">
            <span className="ff-muted">
              Level: {telem.rmsDbfs.toFixed(1)} dBFS (Gate {(telem.noiseFloorDbfs + 9).toFixed(0)} dBFS)
            </span>
            {telem.clipping && <span className="ff-badge err">! Clipping</span>}
          </div>
        </div>

        <div className="ff-row">
          <span className="ff-muted">Reference tones (playback-gated):</span>
          {STRING_FULL_NAMES.map((name, idx) => (
            <button
              key={`ref-${name}`}
              type="button"
              onClick={() => void playSynthPluck(STANDARD_OPEN_MIDI[idx], 1.3, a4Hz)}
            >
              ♪ Play {name}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
