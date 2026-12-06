import { useState } from "react";
import { sharedAudioEngine } from "../audio/audioEngine";
import {
  exportProfileJson,
  importProfileJson,
} from "../storage/profileStore";
import type {
  AppSettings,
  EngineSnapshot,
  GuitarType,
  Handedness,
  ProfileState,
  TextScale,
} from "../types/contracts";

interface SettingsScreenProps {
  profile: ProfileState;
  devices: MediaDeviceInfo[];
  snapshot: EngineSnapshot | null;
  micRunning: boolean;
  onUpdateSettings: (updates: Partial<AppSettings>) => void;
  onSelectDeviceAndStart: (deviceId: string) => Promise<void>;
  onImportProfile: (next: ProfileState) => void;
  onResetAll: () => void;
}

export function SettingsScreen({
  profile,
  devices,
  snapshot,
  micRunning,
  onUpdateSettings,
  onSelectDeviceAndStart,
  onImportProfile,
  onResetAll,
}: SettingsScreenProps) {
  const { settings } = profile;
  const [backupJson, setBackupJson] = useState("");
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  const handleExport = () => {
    const json = exportProfileJson(profile);
    setBackupJson(json);
    setStatusMsg("Profile JSON exported below — copy or save locally.");
  };

  const handleImport = () => {
    const res = importProfileJson(backupJson);
    if (!res.ok) {
      setStatusMsg(`Import failed: ${res.error}`);
      return;
    }
    onImportProfile(res.state);
    setStatusMsg("Profile imported and restored cleanly.");
  };

  return (
    <section style={{ display: "flex", flexDirection: "column", gap: 14 }} data-testid="settings-screen">
      <div className="ff-panel">
        <span className="ff-tag">AUDIO & INSTRUMENT</span>
        <h2>Guitar, Microphone & Calibration</h2>

        <div className="ff-grid">
          <div className="ff-tile">
            <label htmlFor="set-device">Audio Input Device</label>
            <select
              id="set-device"
              value={settings.preferredDeviceId}
              onChange={(e) => {
                const id = e.target.value;
                onUpdateSettings({ preferredDeviceId: id });
                void onSelectDeviceAndStart(id);
              }}
            >
              <option value="">System Default Microphone</option>
              {devices.map((d, idx) => (
                <option key={d.deviceId || idx} value={d.deviceId}>
                  {d.label || `Microphone ${idx + 1}`}
                </option>
              ))}
            </select>
            <button type="button" onClick={() => void sharedAudioEngine.refreshDevices()}>
              Refresh Input Devices
            </button>
          </div>

          <div className="ff-tile">
            <label htmlFor="set-a4">Reference Pitch A4 (Hz)</label>
            <input
              id="set-a4"
              type="number"
              min={415}
              max={466}
              value={settings.a4Hz}
              onChange={(e) =>
                onUpdateSettings({
                  a4Hz: Math.min(466, Math.max(415, Number(e.target.value) || 440)),
                })
              }
            />
            <button
              type="button"
              disabled={!micRunning}
              onClick={() => sharedAudioEngine.startCalibration(1500)}
            >
              Calibrate Room Noise ({(snapshot?.telemetry.noiseFloorDbfs ?? settings.noiseFloorDb).toFixed(0)} dBFS)
            </button>
          </div>

          <div className="ff-tile">
            <label htmlFor="set-guitar">Guitar Type</label>
            <select
              id="set-guitar"
              value={settings.guitarType}
              onChange={(e) => onUpdateSettings({ guitarType: e.target.value as GuitarType })}
            >
              <option value="acoustic">Acoustic Guitar</option>
              <option value="electric">Electric Guitar</option>
            </select>
          </div>

          <div className="ff-tile">
            <label htmlFor="set-volume">
              Playback Volume ({Math.round((settings.playbackVolume ?? 0.75) * 100)}%)
            </label>
            <input
              id="set-volume"
              type="range"
              min={0}
              max={100}
              step={1}
              value={Math.round((settings.playbackVolume ?? 0.75) * 100)}
              onChange={(e) =>
                onUpdateSettings({
                  playbackVolume: Math.max(0, Math.min(1, Number(e.target.value) / 100)),
                })
              }
              data-testid="settings-volume-slider"
            />
            <small className="ff-muted">
              Controls Guide Sound, Demo playback, Notation Trainer, and Song Audio (0% mutes completely).
            </small>
          </div>
        </div>
      </div>

      <div className="ff-panel">
        <span className="ff-tag">ACCESSIBILITY & PRESENTATION (FF-10)</span>
        <h2>Handedness, Text Scale & Motion</h2>
        <div className="ff-grid">
          <div className="ff-tile">
            <label htmlFor="set-hand">Handedness (mirrors fretboard only)</label>
            <select
              id="set-hand"
              value={settings.handedness}
              onChange={(e) => onUpdateSettings({ handedness: e.target.value as Handedness })}
              data-testid="settings-handedness-select"
            >
              <option value="right">Right-handed</option>
              <option value="left">Left-handed (mirrored)</option>
            </select>
          </div>

          <div className="ff-tile">
            <label htmlFor="set-scale">Text Scale</label>
            <select
              id="set-scale"
              value={settings.textScale}
              onChange={(e) => onUpdateSettings({ textScale: Number(e.target.value) as TextScale })}
              data-testid="settings-textscale-select"
            >
              <option value={1}>100% (Default)</option>
              <option value={1.15}>115% (Large)</option>
              <option value={1.3}>130% (Extra Large)</option>
            </select>
          </div>

          <div className="ff-tile">
            <span>Visual Contrast & Motion</span>
            <button
              type="button"
              className={settings.highContrast ? "active" : ""}
              aria-pressed={settings.highContrast}
              onClick={() => onUpdateSettings({ highContrast: !settings.highContrast })}
              data-testid="settings-contrast-toggle"
            >
              High Contrast: {settings.highContrast ? "On" : "Off"}
            </button>
            <button
              type="button"
              className={settings.reducedMotion ? "active" : ""}
              aria-pressed={settings.reducedMotion}
              onClick={() => onUpdateSettings({ reducedMotion: !settings.reducedMotion })}
            >
              Reduced Motion: {settings.reducedMotion ? "On" : "Off"}
            </button>
          </div>
        </div>
      </div>

      <div className="ff-panel">
        <span className="ff-tag">PRIVACY & LOCAL DATA (FF-10 / FF-16)</span>
        <h2>Export, Import & Reset Local Progress</h2>
        <p className="ff-notice" data-testid="privacy-audit-box">
          Privacy status: 100% offline execution · 0 external network calls · 0 raw audio samples stored or uploaded.
        </p>

        <div className="ff-row">
          <button type="button" className="primary" onClick={handleExport} data-testid="settings-export-btn">
            Export Progress JSON
          </button>
          <button type="button" onClick={handleImport} disabled={!backupJson.trim()} data-testid="settings-import-btn">
            Import JSON
          </button>
          {!confirmReset ? (
            <button
              type="button"
              className="danger"
              onClick={() => setConfirmReset(true)}
              data-testid="settings-reset-btn"
            >
              Reset Local Data
            </button>
          ) : (
            <div className="ff-row">
              <button
                type="button"
                className="danger"
                onClick={() => {
                  onResetAll();
                  setConfirmReset(false);
                  setStatusMsg("All local progress and settings reset.");
                }}
                data-testid="settings-reset-confirm-btn"
              >
                Confirm Erase All Progress
              </button>
              <button type="button" onClick={() => setConfirmReset(false)}>
                Cancel
              </button>
            </div>
          )}
        </div>

        <textarea
          aria-label="Profile backup JSON"
          placeholder="Exported profile JSON appears here, or paste JSON to restore..."
          value={backupJson}
          onChange={(e) => setBackupJson(e.target.value)}
          data-testid="settings-backup-textarea"
        />

        {statusMsg && (
          <p className="ff-muted" role="status" data-testid="settings-status-msg">
            {statusMsg}
          </p>
        )}
      </div>
    </section>
  );
}
