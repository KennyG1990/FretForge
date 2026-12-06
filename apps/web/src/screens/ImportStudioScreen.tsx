import { useState } from "react";
import { TabHighway } from "../components/TabHighway";
import { downloadTextFile, exportSongToMusicXml } from "../music/notation";
import { parseAsciiTab } from "../importers/asciiTabParser";
import {
  transcribeAudioFile,
  type ChannelMixMode,
  type TranscribeModeSetting,
} from "../importers/audioTranscriber";
import { midiTrackToSong, parseMidiFile, type MidiParseResult } from "../importers/midiParser";
import { parseMusicXml } from "../importers/musicXmlParser";
import {
  midiToNoteName,
  STANDARD_OPEN_MIDI,
  STRING_NAMES_LOW_TO_HIGH,
  type ExpectedEvent,
  type SongDefinition,
} from "../types/contracts";

const EXAMPLE_ASCII_TAB = `e|----------------|
B|----------------|
G|----------------|
D|--------0---2---|
A|----0-2---------|
E|--0-------------|`;

interface ImportStudioScreenProps {
  a4Hz: number;
  playbackVolume: number;
  onChangeVolume: (v: number) => void;
  onSaveSong: (song: SongDefinition) => void;
  onGoToSongs: () => void;
}

type ImportSubTab = "audio" | "ascii" | "score" | "links";

export function ImportStudioScreen({
  a4Hz,
  playbackVolume,
  onChangeVolume,
  onSaveSong,
  onGoToSongs,
}: ImportStudioScreenProps) {
  const [subTab, setSubTab] = useState<ImportSubTab>("audio");
  const [draftSong, setDraftSong] = useState<SongDefinition | null>(null);
  const [backingBuffer, setBackingBuffer] = useState<AudioBuffer | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Audio-to-Tab state
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [channelMix, setChannelMix] = useState<ChannelMixMode>("mono");
  const [transcribeMode, setTranscribeMode] = useState<TranscribeModeSetting>("hybrid");
  const [uncertainCount, setUncertainCount] = useState(0);

  // ASCII Tab state
  const [asciiTitle, setAsciiTitle] = useState("My Practice Riff");
  const [asciiBpm, setAsciiBpm] = useState(88);
  const [asciiText, setAsciiText] = useState("");

  // MIDI / MusicXML state
  const [midiParsed, setMidiParsed] = useState<MidiParseResult | null>(null);
  const [midiFileName, setMidiFileName] = useState("");
  const [selectedTrackIdx, setSelectedTrackIdx] = useState(0);

  // YouTube reference URL (optional side-by-side reference)
  const [youtubeUrl, setYoutubeUrl] = useState("");

  const handleRunAudioTranscribe = async () => {
    if (!audioFile) {
      setErrorMessage("Choose an MP3, WAV, OGG, M4A, or FLAC audio file first.");
      return;
    }
    setBusy(true);
    setErrorMessage(null);
    setStatusMessage("Decoding and transcribing full audio offline in Rust WASM...");
    try {
      const res = await transcribeAudioFile(audioFile, channelMix, transcribeMode, a4Hz);
      setBackingBuffer(res.audioBuffer);
      setUncertainCount(res.uncertainCount);
      if (res.song.events.length === 0) {
        setDraftSong(null);
        setStatusMessage(
          `Analyzed ${res.durationSec.toFixed(1)}s — no confident pitched guitar notes or chords detected (silence/noise rejected).`
        );
      } else {
        setDraftSong(res.song);
        setStatusMessage(
          `Transcribed full ${res.durationSec.toFixed(1)}s track at ~${res.song.bpm} BPM: ${res.song.events.length} events (${res.uncertainCount} uncertain marked with ?).`
        );
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to decode or transcribe audio file.");
      setStatusMessage(null);
    } finally {
      setBusy(false);
    }
  };

  const handleConvertAscii = () => {
    setErrorMessage(null);
    setBackingBuffer(null);
    setUncertainCount(0);
    const res = parseAsciiTab(asciiText, asciiTitle, asciiBpm);
    if (!res.ok || !res.song) {
      setDraftSong(null);
      setErrorMessage(res.errors.join(" "));
      setStatusMessage(null);
      return;
    }
    setDraftSong(res.song);
    setStatusMessage(
      `Converted "${res.song.title}" (${res.song.events.length} playable events). Press Start with Guide Sound On to hear it.`
    );
  };

  const handleScoreFileChange = async (file: File | null) => {
    if (!file) return;
    setErrorMessage(null);
    setStatusMessage(null);
    setBackingBuffer(null);
    setUncertainCount(0);
    const lower = file.name.toLowerCase();

    if (lower.endsWith(".mid") || lower.endsWith(".midi")) {
      const buf = await file.arrayBuffer();
      const parsed = parseMidiFile(buf);
      if (!parsed.ok) {
        setMidiParsed(null);
        setDraftSong(null);
        setErrorMessage(parsed.errors.join(" "));
        return;
      }
      setMidiParsed(parsed);
      setMidiFileName(file.name.replace(/\.[^.]+$/, ""));
      const firstIdx = parsed.tracks[0].index;
      setSelectedTrackIdx(firstIdx);
      const song = midiTrackToSong(parsed, firstIdx, file.name.replace(/\.[^.]+$/, ""));
      setDraftSong(song);
      setStatusMessage(
        `Loaded MIDI "${file.name}" (${parsed.tracks.length} track(s), ${song.events.length} events at ${song.bpm} BPM).`
      );
      return;
    }

    if (lower.endsWith(".xml") || lower.endsWith(".musicxml")) {
      setMidiParsed(null);
      const text = await file.text();
      const res = parseMusicXml(text, file.name.replace(/\.[^.]+$/, ""));
      if (!res.ok || !res.song) {
        setDraftSong(null);
        setErrorMessage(res.errors.join(" "));
        return;
      }
      setDraftSong(res.song);
      setStatusMessage(
        `Loaded MusicXML "${res.song.title}" (${res.song.events.length} events at ${res.song.bpm} BPM).`
      );
      return;
    }

    setErrorMessage("Unsupported file type. Upload .mid/.midi or .xml/.musicxml (or paste ASCII tab).");
  };

  const handleTrackSwitch = (idx: number) => {
    setSelectedTrackIdx(idx);
    if (!midiParsed) return;
    const song = midiTrackToSong(midiParsed, idx, midiFileName);
    setDraftSong(song);
    setStatusMessage(`Switched to track ${idx + 1} (${song.events.length} events).`);
  };

  const updateEvent = (idx: number, patch: Partial<ExpectedEvent>) => {
    setDraftSong((prev) => {
      if (!prev) return prev;
      const nextEvents = prev.events.map((ev, i) => {
        if (i !== idx) return ev;
        const merged = { ...ev, ...patch, uncertain: false };
        if (merged.kind === "note") {
          const midi = STANDARD_OPEN_MIDI[merged.stringIndex] + merged.fret;
          merged.midiPitches = [midi];
          merged.label = midiToNoteName(midi);
        }
        return merged;
      });
      nextEvents.sort((a, b) => a.startBeat - b.startBeat);
      return { ...prev, events: nextEvents };
    });
  };

  const removeEvent = (idx: number) => {
    setDraftSong((prev) => {
      if (!prev) return prev;
      return { ...prev, events: prev.events.filter((_, i) => i !== idx) };
    });
  };

  const addNoteEvent = () => {
    setDraftSong((prev) => {
      if (!prev) return prev;
      const lastBeat =
        prev.events.length > 0
          ? prev.events[prev.events.length - 1].startBeat + 1
          : 0;
      const next: ExpectedEvent = {
        id: `ed-${Date.now()}`,
        label: "E2",
        kind: "note",
        midiPitches: [40],
        stringIndex: 0,
        fret: 0,
        startBeat: Number(lastBeat.toFixed(2)),
        durationBeats: 1,
        pitchToleranceCents: 50,
        timingWindowMs: 260,
      };
      return { ...prev, events: [...prev.events, next] };
    });
  };

  const handleExportMusicXml = () => {
    if (!draftSong || draftSong.events.length === 0) return;
    try {
      const xml = exportSongToMusicXml(draftSong);
      const slug =
        draftSong.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") ||
        "fretforge-export";
      downloadTextFile(`${slug}.musicxml`, xml);
      setStatusMessage(`Exported "${draftSong.title}" to MusicXML (.musicxml) sheet notation.`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to export MusicXML.");
    }
  };

  const handleSaveSong = () => {
    if (!draftSong || draftSong.events.length === 0) return;
    const cleanYt = youtubeUrl.trim();
    const toSave: SongDefinition = {
      ...draftSong,
      youtubeReferenceUrl: cleanYt || draftSong.youtubeReferenceUrl,
    };
    onSaveSong(toSave);
    setStatusMessage(`Saved "${toSave.title}" to My Songs! Redirecting to Songs library...`);
    onGoToSongs();
  };

  return (
    <section style={{ display: "flex", flexDirection: "column", gap: 14 }} data-testid="import-studio-screen">
      <div className="ff-panel">
        <span className="ff-tag">FF-15 SONG & TAB IMPORT STUDIO · 100% OFFLINE & FREE</span>
        <h2>Turn Any Song or Tab Into Audible Practice</h2>
        <p className="ff-muted">
          Upload full-length local audio (MP3, WAV, OGG, M4A, FLAC — ideal for Suno songs with zero length limits), paste ASCII guitar tabs, or import MIDI / MusicXML.
        </p>

        <div className="ff-row" role="tablist" aria-label="Import source">
          <button
            type="button"
            className={subTab === "audio" ? "active" : ""}
            onClick={() => setSubTab("audio")}
            data-testid="import-tab-audio"
          >
            Audio Song → Tab
          </button>
          <button
            type="button"
            className={subTab === "ascii" ? "active" : ""}
            onClick={() => setSubTab("ascii")}
            data-testid="import-tab-ascii"
          >
            ASCII Tab Paste
          </button>
          <button
            type="button"
            className={subTab === "score" ? "active" : ""}
            onClick={() => setSubTab("score")}
            data-testid="import-tab-score"
          >
            MIDI / MusicXML
          </button>
          <button
            type="button"
            className={subTab === "links" ? "active" : ""}
            onClick={() => setSubTab("links")}
            data-testid="import-tab-links"
          >
            YouTube / Spotify Policy
          </button>
        </div>
      </div>

      {/* Sub-tab 1: Local Audio Upload -> Full-Song Rust WASM Transcriber */}
      {subTab === "audio" && (
        <div className="ff-panel" data-testid="import-audio-panel">
          <span className="ff-tag">FULL-LENGTH AUDIO TRANSCRIPTION (NO PAYWALL CAP)</span>
          <div className="ff-grid">
            <div className="ff-tile">
              <label htmlFor="audio-file-input">Song File (.mp3, .wav, .ogg, .flac, .m4a)</label>
              <input
                id="audio-file-input"
                type="file"
                accept=".mp3,.wav,.ogg,.flac,.m4a,audio/*"
                data-testid="import-audio-input"
                onChange={(e) => {
                  const f = e.target.files?.[0] ?? null;
                  setAudioFile(f);
                  setErrorMessage(null);
                  setStatusMessage(f ? `Ready to transcribe "${f.name}".` : null);
                }}
              />
            </div>

            <div className="ff-tile">
              <label htmlFor="audio-mix-select">Channel Isolation</label>
              <select
                id="audio-mix-select"
                value={channelMix}
                onChange={(e) => setChannelMix(e.target.value as ChannelMixMode)}
              >
                <option value="mono">Full Mono Mix (Guitar / Simple)</option>
                <option value="sides">Stereo Sides (L - R · reduces center vocals/kick in Suno mixes)</option>
              </select>
            </div>

            <div className="ff-tile">
              <label htmlFor="audio-mode-select">Transcription Mode</label>
              <select
                id="audio-mode-select"
                value={transcribeMode}
                onChange={(e) => setTranscribeMode(e.target.value as TranscribeModeSetting)}
                data-testid="import-audio-mode-select"
              >
                <option value="hybrid">Hybrid (Chords + Lead)</option>
                <option value="notes">Single-Note Riff / Lead</option>
                <option value="chords">Chords Only</option>
              </select>
            </div>
          </div>

          <div className="ff-row">
            <button
              type="button"
              className="primary"
              disabled={busy || !audioFile}
              onClick={() => void handleRunAudioTranscribe()}
              data-testid="import-audio-run-btn"
            >
              {busy ? "Transcribing..." : "Transcribe Full Song (Free Offline)"}
            </button>
            <small className="ff-muted">
              Runs locally via Rust WASM; ambiguous notes/chords are tagged `?` for manual verification.
            </small>
          </div>
        </div>
      )}

      {/* Sub-tab 2: ASCII Tab Paste */}
      {subTab === "ascii" && (
        <div className="ff-panel" data-testid="import-ascii-panel">
          <span className="ff-tag">STATIC PAPER TAB → AUDIBLE MOVING PRACTICE</span>
          <div className="ff-row">
            <label className="ff-row" style={{ flex: "1 1 220px" }}>
              <span>Title</span>
              <input
                type="text"
                value={asciiTitle}
                onChange={(e) => setAsciiTitle(e.target.value)}
                data-testid="import-ascii-title"
              />
            </label>
            <label className="ff-row">
              <span>BPM</span>
              <input
                type="number"
                min={40}
                max={220}
                value={asciiBpm}
                onChange={(e) => setAsciiBpm(Number(e.target.value) || 88)}
              />
            </label>
            <button
              type="button"
              onClick={() => setAsciiText(EXAMPLE_ASCII_TAB)}
              data-testid="import-ascii-example-btn"
            >
              Load Example Riff
            </button>
          </div>
          <textarea
            aria-label="Paste 6-line ASCII guitar tab"
            placeholder={EXAMPLE_ASCII_TAB}
            value={asciiText}
            onChange={(e) => setAsciiText(e.target.value)}
            data-testid="import-ascii-textarea"
          />
          <div className="ff-row">
            <button
              type="button"
              className="primary"
              onClick={handleConvertAscii}
              data-testid="import-ascii-convert-btn"
            >
              Convert to Audible Playable Tab
            </button>
          </div>
        </div>
      )}

      {/* Sub-tab 3: MIDI / MusicXML Upload */}
      {subTab === "score" && (
        <div className="ff-panel" data-testid="import-score-panel">
          <span className="ff-tag">STRUCTURED NOTATION IMPORTER (.MID / .XML / .MUSICXML)</span>
          <div className="ff-row">
            <input
              type="file"
              accept=".mid,.midi,.xml,.musicxml"
              aria-label="Upload MIDI or MusicXML file"
              data-testid="import-score-input"
              onChange={(e) => void handleScoreFileChange(e.target.files?.[0] ?? null)}
            />
            {midiParsed && midiParsed.tracks.length > 1 && (
              <label className="ff-row">
                <span>MIDI Track</span>
                <select
                  value={selectedTrackIdx}
                  onChange={(e) => handleTrackSwitch(Number(e.target.value))}
                >
                  {midiParsed.tracks.map((t) => (
                    <option key={t.index} value={t.index}>
                      {t.name} ({t.notes.length} notes)
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          <p className="ff-muted">
            MIDI and MusicXML scores parse directly into guitar strings and frets via dynamic-programming neck optimization (or exact MusicXML &lt;technical&gt; tags when present).
          </p>
        </div>
      )}

      {/* Sub-tab 4: Honest YouTube / Spotify Reference Boundaries */}
      {subTab === "links" && (
        <div className="ff-panel" data-testid="import-links-panel">
          <span className="ff-tag">YOUTUBE & SPOTIFY STREAMING BOUNDARIES</span>
          <h3>Why Audio Scraping Is Excluded & How To Use Links Safely</h3>
          <p className="ff-notice">
            <strong>Spotify</strong> uses Widevine DRM encryption, and automated <strong>YouTube</strong> stream extraction violates Terms of Service and breaks offline reliability. For songs you created (like Suno) or own locally, export/save the MP3 or WAV and drop it into <strong>Audio Song → Tab</strong> above — zero length limits and zero cost.
          </p>
          <label className="ff-row">
            <span>Optional YouTube Reference URL (stored locally with your saved song)</span>
            <input
              type="url"
              placeholder="https://www.youtube.com/watch?v=..."
              value={youtubeUrl}
              onChange={(e) => setYoutubeUrl(e.target.value)}
              style={{ flex: "1 1 320px" }}
            />
          </label>
        </div>
      )}

      {errorMessage && (
        <p className="ff-notice err" role="alert" data-testid="import-error-msg">
          {errorMessage}
        </p>
      )}
      {statusMessage && (
        <p className="ff-notice" role="status" data-testid="import-status-msg">
          {statusMessage}
        </p>
      )}

      {/* Audible Live Preview + Interactive Editor */}
      {draftSong && (
        <>
          <div className="ff-panel">
            <div className="ff-between">
              <div className="ff-row" style={{ flex: "1 1 320px" }}>
                <input
                  type="text"
                  aria-label="Imported song title"
                  value={draftSong.title}
                  onChange={(e) =>
                    setDraftSong((prev) => (prev ? { ...prev, title: e.target.value } : prev))
                  }
                  data-testid="import-draft-title"
                />
                <label className="ff-row">
                  <span>BPM</span>
                  <input
                    type="number"
                    min={40}
                    max={220}
                    value={draftSong.bpm}
                    onChange={(e) =>
                      setDraftSong((prev) =>
                        prev ? { ...prev, bpm: Math.max(40, Math.min(220, Number(e.target.value) || 90)) } : prev
                      )
                    }
                    style={{ width: 92 }}
                  />
                </label>
              </div>
              <div className="ff-row">
                <button
                  type="button"
                  disabled={draftSong.events.length === 0}
                  onClick={handleExportMusicXml}
                  data-testid="import-export-musicxml-btn"
                >
                  Convert / Export MusicXML
                </button>
                <button
                  type="button"
                  className="primary"
                  disabled={draftSong.events.length === 0}
                  onClick={handleSaveSong}
                  data-testid="import-save-song-btn"
                >
                  Save to My Songs
                </button>
              </div>
            </div>
            {uncertainCount > 0 && (
              <small className="ff-muted">
                {uncertainCount} event(s) marked with amber ? had lower transcription confidence — click any note below to fix string/fret/beat.
              </small>
            )}
          </div>

          <TabHighway
            events={draftSong.events}
            bpm={draftSong.bpm}
            countInBeats={2}
            assessmentsById={{}}
            backingAudioBuffer={backingBuffer}
            defaultGuideSound={true}
            defaultViewMode="both"
            volume={playbackVolume}
            a4Hz={a4Hz}
            onVolumeChange={onChangeVolume}
            onExportMusicXml={handleExportMusicXml}
          />

          <div className="ff-panel" data-testid="tab-event-editor">
            <div className="ff-between">
              <div>
                <span className="ff-tag">EDITABLE TAB EVENTS ({draftSong.events.length})</span>
                <h3>Adjust Notes, Strings, Frets & Beats</h3>
              </div>
              <button type="button" onClick={addNoteEvent} data-testid="editor-add-note-btn">
                + Add Note
              </button>
            </div>

            <div style={{ maxHeight: 320, overflowY: "auto", display: "flex", flexDirection: "column", gap: 8 }}>
              {draftSong.events.slice(0, 120).map((ev, idx) => (
                <div
                  key={ev.id}
                  className="ff-tile"
                  style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", padding: 10 }}
                >
                  <span className={`ff-badge ${ev.uncertain ? "warn" : "ok"}`}>
                    {ev.uncertain ? "? " : ""}
                    {ev.label}
                  </span>
                  <label className="ff-row">
                    <span>Beat</span>
                    <input
                      type="number"
                      step={0.25}
                      min={0}
                      value={ev.startBeat}
                      onChange={(e) =>
                        updateEvent(idx, { startBeat: Math.max(0, Number(e.target.value) || 0) })
                      }
                      style={{ width: 82 }}
                    />
                  </label>
                  <label className="ff-row">
                    <span>String</span>
                    <select
                      value={ev.stringIndex}
                      onChange={(e) =>
                        updateEvent(idx, { stringIndex: Number(e.target.value) })
                      }
                      style={{ width: 82 }}
                    >
                      {STRING_NAMES_LOW_TO_HIGH.map((name, sIdx) => (
                        <option key={name} value={sIdx}>
                          {name}
                        </option>
                      ))}
                    </select>
                  </label>
                  {ev.kind === "note" && (
                    <label className="ff-row">
                      <span>Fret</span>
                      <input
                        type="number"
                        min={0}
                        max={24}
                        value={ev.fret}
                        onChange={(e) =>
                          updateEvent(idx, {
                            fret: Math.max(0, Math.min(24, Number(e.target.value) || 0)),
                          })
                        }
                        style={{ width: 76 }}
                      />
                    </label>
                  )}
                  <button
                    type="button"
                    className="danger"
                    onClick={() => removeEvent(idx)}
                    aria-label={`Delete ${ev.label} at beat ${ev.startBeat}`}
                  >
                    Remove
                  </button>
                </div>
              ))}
              {draftSong.events.length > 120 && (
                <p className="ff-muted">
                  Showing first 120 of {draftSong.events.length} events in the inline editor; all {draftSong.events.length} play on the Tab Highway.
                </p>
              )}
            </div>
          </div>
        </>
      )}
    </section>
  );
}
