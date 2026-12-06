import { useState } from "react";
import type { AppSettings, ExperienceLevel, GuitarType, Handedness } from "../types/contracts";

interface OnboardingViewProps {
  settings: AppSettings;
  micPermissionError: string | null;
  onEnableMicAndCalibrate: () => Promise<boolean>;
  onComplete: (updates: Partial<AppSettings>) => void;
}

export function OnboardingView({
  settings,
  micPermissionError,
  onEnableMicAndCalibrate,
  onComplete,
}: OnboardingViewProps) {
  const [experience, setExperience] = useState<ExperienceLevel>(settings.experience);
  const [guitarType, setGuitarType] = useState<GuitarType>(settings.guitarType);
  const [handedness, setHandedness] = useState<Handedness>(settings.handedness);
  const [micNote, setMicNote] = useState<string | null>(micPermissionError);

  const handleRequestMic = async () => {
    const ok = await onEnableMicAndCalibrate();
    if (ok) {
      setMicNote("Microphone connected & room noise calibration started.");
    } else {
      setMicNote("Microphone denied or unavailable — you can still enter in non-scored preview mode.");
    }
  };

  return (
    <section className="ff-panel ff-hero" data-testid="onboarding-view">
      <span className="ff-tag">FIRST-RUN SETUP</span>
      <h2>Welcome to FretForge</h2>
      <p className="ff-muted">
        100% offline-first guitar coaching. Audio is analyzed locally on your device — never uploaded or saved by default.
      </p>

      <div className="ff-grid">
        <div className="ff-tile">
          <label htmlFor="ob-exp">Experience</label>
          <select
            id="ob-exp"
            value={experience}
            onChange={(e) => setExperience(e.target.value as ExperienceLevel)}
          >
            <option value="brand_new">Brand new to guitar</option>
            <option value="returning">Returning after a break</option>
            <option value="basics">Know a few open chords</option>
          </select>
        </div>

        <div className="ff-tile">
          <label htmlFor="ob-guitar">Guitar Type</label>
          <select
            id="ob-guitar"
            value={guitarType}
            onChange={(e) => setGuitarType(e.target.value as GuitarType)}
          >
            <option value="acoustic">Acoustic (mic)</option>
            <option value="electric">Electric (clean amp / USB interface)</option>
          </select>
        </div>

        <div className="ff-tile">
          <label htmlFor="ob-hand">Handedness</label>
          <select
            id="ob-hand"
            value={handedness}
            onChange={(e) => setHandedness(e.target.value as Handedness)}
          >
            <option value="right">Right-handed</option>
            <option value="left">Left-handed (mirrored fretboard)</option>
          </select>
        </div>
      </div>

      <div className="ff-row">
        <button type="button" onClick={handleRequestMic} data-testid="onboarding-mic-btn">
          Enable Mic & Calibrate Noise Floor
        </button>
        <button
          type="button"
          className="primary"
          onClick={() =>
            onComplete({
              experience,
              guitarType,
              handedness,
              onboardingComplete: true,
            })
          }
          data-testid="onboarding-continue-btn"
        >
          Start Learning →
        </button>
      </div>

      {(micNote || micPermissionError) && (
        <p className="ff-notice" role="status" data-testid="onboarding-mic-note">
          {micNote ?? micPermissionError}
        </p>
      )}
    </section>
  );
}
