import { useState } from "react";
import { TabHighway } from "../components/TabHighway";
import { downloadTextFile, exportSongToMusicXml } from "../music/notation";
import { parseAsciiTab } from "../importers/asciiTabParser";
import {
  checkAiStudioHealth,
  inferAudioInputTypeFromFilename,
  transcribeAudioFileMultiTrackWasm,
  transcribeAudioFileWithAiStudio,
  type AudioInputType,
  type ChannelMixMode,
  type SplitterChoice,
  type TranscribeModeSetting,
} from "../importers/audioTranscriber";
import { formatSecToMMSS, validateClipRange } from "../importers/clipRange";
import { downloadMidiFile, exportSongToMidiBytes } from "../importers/midiExporter";
import {
  midiTrackToSong,
  parseMidiFile,
  pickBestMelodicTrackIndex,
  type MidiParseResult,
} from "../importers/midiParser";
import { parseMusicXml } from "../importers/musicXmlParser";
import { saveAudioAsset } from "../storage/audioBlobStore";
import {
  midiToNoteName,
  STANDARD_OPEN_MIDI,
  STRING_NAMES_LOW_TO_HIGH,
  type ExpectedEvent,
  type SoloSection,
  type SongDefinition,
} from "../types/contracts";

const EXAMPLE_ASCII_TAB = `e|----------------|
B|----------------|
G|----------------|
D|--------0---2---|
A|----0-2---------|
E|--0-------------|`;

const STEM_LABELS: Record<string, string> = {
  full: "Original Full Song",
  lead_solo: "Isolated Lead Solo (Center-Extracted)",
  guitar: "Isolated Guitar Stem (Full)",
  guitar_plus_other: "Guitar + Lead Residual (Guitar + Other)",
  backing_no_guitar: "Backing Track (Guitar Muted)",
  piano: "Isolated Piano / Keys Stem",
  bass: "Isolated Bass Stem",
  vocals: "Isolated Vocals Stem",
};

interface ImportStudioScreenProps {
  a4Hz: number;
  playbackVolume: number;
  onChangeVolume: (v: number) => void;
  onSaveSong: (song: SongDefinition) => void;
  onGoToSongs: () => void;
}

type ImportSubTab = "audio" | "ascii" | "score" | "links";
type AudioEngineChoice = "wasm" | "ai" | "hybrid";

export function ImportStudioScreen({
  a4Hz,
  playbackVolume,
  onChangeVolume,
  onSaveSong,
  onGoToSongs,
}: ImportStudioScreenProps) {
  const [subTab, setSubTab] = useState<ImportSubTab>("audio");
  const [draftSong, setDraftSong] = useState<SongDefinition | null>(null);
  const [stemBuffers, setStemBuffers] = useState<Record<string, AudioBuffer>>({});
  const [stemBlobs, setStemBlobs] = useState<Record<string, Blob>>({});
  const [selectedStemKey, setSelectedStemKey] = useState<string>("full");
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Audio-to-Tab state
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [audioDurationSec, setAudioDurationSec] = useState<number | null>(null);
  const [clipStartRaw, setClipStartRaw] = useState<string>("");
  const [clipEndRaw, setClipEndRaw] = useState<string>("");
  const [engineChoice, setEngineChoice] = useState<AudioEngineChoice>("wasm");
  const [inputType, setInputType] = useState<AudioInputType>("full_mix");
  const [splitterChoice, setSplitterChoice] = useState<SplitterChoice>("auto");
  const [passes, setPasses] = useState<number>(1);
  const [aiHealthNote, setAiHealthNote] = useState<string | null>(null);
  const [channelMix, setChannelMix] = useState<ChannelMixMode>("mono");
  const [transcribeMode, setTranscribeMode] = useState<TranscribeModeSetting>("hybrid");
  const [uncertainCount, setUncertainCount] = useState(0);
  const [rawMidiUrl, setRawMidiUrl] = useState<string | null>(null);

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

  const handleCheckAiStudio = async () => {
    setAiHealthNote("Checking local AI 6-Stem Studio on 127.0.0.1:4174...");
    const res = await checkAiStudioHealth();
    if (res.ok) {
      setEngineChoice(res.inputTypes?.includes("hybrid") ? "hybrid" : "ai");
      setPasses((p) => (p === 1 ? 2 : p));
      setAiHealthNote(
        res.inputTypes?.includes("hybrid")
        ? "Hybrid ready. Use a full mix for solos and chords, or an isolated guitar file for Direct."
        : `AI 6-Stem Studio Ready (${res.engine ?? "BS-RoFormer-SW + YourMT3+"}). Ready to isolate & transcribe!`
      );
    } else {
      setAiHealthNote(
        "AI 6-Stem Studio (127.0.0.1:4174) is not running — use launch_fretforge.bat or run Fast Multi-Track Browser WASM below."
      );
    }
  };

  const handleRunAudioTranscribe = async () => {
    if (!audioFile) {
      setErrorMessage("Choose an MP3, WAV, OGG, M4A, or FLAC audio file first.");
      return;
    }
    const clipCheck = validateClipRange(clipStartRaw, clipEndRaw, audioDurationSec ?? undefined);
    if (!clipCheck.ok) {
      setErrorMessage(clipCheck.error ?? "Invalid clip trim range.");
      return;
    }
    const trimOpts = {
      clipStartSec: clipCheck.startSec,
      clipEndSec: clipCheck.endSec,
      splitter: splitterChoice,
      hybrid: engineChoice === "hybrid",
      a4Hz,
      inputType,
    };
    setBusy(true);
    setErrorMessage(null);
    setRawMidiUrl(null);
    setStatusMessage(
      engineChoice !== "wasm"
        ? inputType === "guitar_stem"
          ? "Transcribing isolated guitar stem (Mid/Side center-solo pYIN + Basic Pitch) — please wait..."
          : engineChoice === "hybrid"
          ? "Isolating guitar and combining lead pitches, pick timing and full-mix chords locally…"
          : `Running ${passes} accuracy pass(es): ${splitterChoice === "demucs" ? "Demucs" : "RoFormer / Demucs"} 6-stem isolation + YourMT3+ transcription — please wait...`
        : `Running ${passes} pass(es): extracting Lead Solo, Rhythm Chords & Bass offline in Rust WASM...`
    );
    try {
      const res =
        engineChoice !== "wasm"
          ? await transcribeAudioFileWithAiStudio(audioFile, passes, trimOpts)
          : await transcribeAudioFileMultiTrackWasm(
              audioFile,
              inputType === "guitar_stem" ? "mono" : channelMix,
              transcribeMode,
              a4Hz,
              passes,
              trimOpts
            );

      const nextBuffers = res.stemBuffers ?? (res.audioBuffer ? { full: res.audioBuffer } : {});
      const nextBlobs = res.stemBlobs ?? {};
      setStemBuffers(nextBuffers);
      setStemBlobs(nextBlobs);
      setRawMidiUrl(res.rawMidiUrl ?? null);

      const activeTrk = res.song.tracks?.find((t) => t.id === res.song.activeTrackId);
      const defaultStem =
        (activeTrk?.stemKey && nextBuffers[activeTrk.stemKey] ? activeTrk.stemKey : undefined) ??
        (nextBuffers.guitar ? "guitar" : nextBuffers.full ? "full" : Object.keys(nextBuffers)[0] ?? "full");
      setSelectedStemKey(defaultStem);
      setUncertainCount(res.uncertainCount);

      const totalEvents = res.song.events.length;
      if (totalEvents === 0 && (res.song.tracks?.length ?? 0) === 0) {
        setDraftSong(null);
        setStatusMessage(
          `Analyzed ${res.durationSec.toFixed(1)}s — no confident pitched guitar notes or chords detected (silence/noise rejected).`
        );
      } else {
        setDraftSong(res.song);
        const trackSummary = res.song.tracks?.map((t) => t.name).join(" · ") || `${totalEvents} events`;
        const usedPasses = res.passes ?? passes;
        const recovered = res.recoveredGapNotes ?? 0;
        const keyNote = res.detectedKey ? ` · Key: ${res.detectedKey}` : "";
        const covNote = res.coveragePct !== undefined ? ` · Guitar audio coverage ${res.coveragePct}%` : "";
        setStatusMessage(
          `Transcribed full ${res.durationSec.toFixed(1)}s track at ~${res.song.bpm} BPM${keyNote} (${res.engineLabel ?? engineChoice} · Passes: ${usedPasses}${recovered > 0 ? ` · Recovered gap notes: +${recovered}` : ""}${covNote}): ${res.song.events.length} events (${res.uncertainCount} uncertain marked with ?). Tracks: ${trackSummary}.`
        );
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to decode or transcribe audio file.");
      setStatusMessage(null);
    } finally {
      setBusy(false);
    }
  };

  const handleSelectTrack = (trackId: string) => {
    setDraftSong((prev) => {
      if (!prev || !prev.tracks) return prev;
      const target = prev.tracks.find((t) => t.id === trackId);
      if (!target) return prev;
      setUncertainCount(target.uncertainCount ?? 0);
      if (target.stemKey && stemBuffers[target.stemKey]) {
        setSelectedStemKey(target.stemKey);
      }
      return {
        ...prev,
        activeTrackId: target.id,
        events: target.events,
      };
    });
  };

  const handleConvertAscii = () => {
    setErrorMessage(null);
    setStemBuffers({});
    setStemBlobs({});
    setRawMidiUrl(null);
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
    setStemBuffers({});
    setStemBlobs({});
    setRawMidiUrl(null);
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
      const bestIdx = pickBestMelodicTrackIndex(parsed);
      setSelectedTrackIdx(bestIdx);
      const song = midiTrackToSong(parsed, bestIdx, file.name.replace(/\.[^.]+$/, ""));
      setDraftSong(song);
      setStatusMessage(
        `Loaded MIDI "${file.name}" (${parsed.tracks.length} pitched track(s), defaulted to melodic track: ${song.events.length} events at ${song.bpm} BPM). Switch tracks below anytime!`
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

  const syncTracksAfterEdit = (prev: SongDefinition, nextEvents: ExpectedEvent[]): SongDefinition => {
    const nextTracks = prev.tracks?.map((t) =>
      t.id === (prev.activeTrackId ?? prev.tracks?.[0]?.id)
        ? { ...t, events: nextEvents }
        : t
    );
    return { ...prev, events: nextEvents, tracks: nextTracks };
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
      return syncTracksAfterEdit(prev, nextEvents);
    });
  };

  const removeEvent = (idx: number) => {
    setDraftSong((prev) => {
      if (!prev) return prev;
      return syncTracksAfterEdit(
        prev,
        prev.events.filter((_, i) => i !== idx)
      );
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
      return syncTracksAfterEdit(prev, [...prev.events, next]);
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

  const handleExportMidi = (soloOnly = false) => {
    if (!draftSong || draftSong.events.length === 0) return;
    try {
      const solos = draftSong.tracks?.find((t) => t.role === "solo_only");
      if (soloOnly && !solos) throw new Error("No solo track available.");
      const bytes = exportSongToMidiBytes(
        soloOnly && solos ? { ...draftSong, events: solos.events, tracks: [solos] } : draftSong
      );
      const slug =
        draftSong.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") ||
        "fretforge-export";
      downloadMidiFile(`${slug}${soloOnly ? "-solos" : ""}.mid`, bytes);
      setStatusMessage(`Exported "${draftSong.title}" to Standard MIDI (.mid).`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to export MIDI.");
    }
  };

  const handleSaveDraftSegment = (seg: SoloSection) => {
    setDraftSong((prev) =>
      prev ? { ...prev, soloSections: [...(prev.soloSections ?? []), seg] } : prev
    );
  };

  const handleDeleteDraftSegment = (segId: string) => {
    setDraftSong((prev) =>
      prev
        ? { ...prev, soloSections: (prev.soloSections ?? []).filter((s) => s.id !== segId) }
        : prev
    );
  };

  const handleSaveSong = async () => {
    if (!draftSong || draftSong.events.length === 0) return;
    let audioAssetId = draftSong.audioAssetId;
    if (Object.keys(stemBlobs).length > 0) {
      audioAssetId = `audio-${Date.now()}`;
      await saveAudioAsset(audioAssetId, stemBlobs);
    }
    const cleanYt = youtubeUrl.trim();
    const toSave: SongDefinition = {
      ...draftSong,
      audioAssetId,
      availableStems: Object.keys(stemBlobs).length > 0 ? Object.keys(stemBlobs) : draftSong.availableStems,
      youtubeReferenceUrl: cleanYt || draftSong.youtubeReferenceUrl,
    };
    onSaveSong(toSave);
    setStatusMessage(`Saved "${toSave.title}" (tracks + local audio) to My Songs!`);
    onGoToSongs();
  };

  const activeBackingBuffer =
    stemBuffers[selectedStemKey] ?? stemBuffers.full ?? Object.values(stemBuffers)[0] ?? null;

  return (
    <section style={{ display: "flex", flexDirection: "column", gap: 14 }} data-testid="import-studio-screen">
      <div className="ff-panel">
        <span className="ff-tag">FF-15 MULTI-TRACK SONG & TAB IMPORT STUDIO · 100% LOCAL & FREE</span>
        <h2>Separate Stems & Turn Any Song Into Playable Multi-Track Tab</h2>
        <p className="ff-muted">
          Upload full-length local audio (MP3, WAV, OGG, M4A, FLAC — ideal for Suno tracks), extract Lead Guitar / Solo, Rhythm Chords, and Bass separately, or import ASCII Tab / MIDI / MusicXML.
        </p>

        <div className="ff-row" role="tablist" aria-label="Import source">
          <button
            type="button"
            className={subTab === "audio" ? "active" : ""}
            onClick={() => setSubTab("audio")}
            data-testid="import-tab-audio"
          >
            Audio Song → Multi-Track Tab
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

      {/* Sub-tab 1: Local Audio Upload -> Multi-Track Transcriber */}
      {subTab === "audio" && (
        <div className="ff-panel" data-testid="import-audio-panel">
          <div className="ff-between">
            <span className="ff-tag">FULL-LENGTH AUDIO SEPARATION & TAB EXTRACTION</span>
            <button
              type="button"
              onClick={() => void handleCheckAiStudio()}
              data-testid="import-check-ai-btn"
            >
              Check Local AI 6-Stem Studio (:4174)
            </button>
          </div>

          {aiHealthNote && <p className="ff-notice">{aiHealthNote}</p>}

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
                  setAudioDurationSec(null);
                  setClipStartRaw("");
                  setClipEndRaw("");
                  setErrorMessage(null);
                  if (f) {
                    const inferredInput = inferAudioInputTypeFromFilename(f.name);
                    setInputType(inferredInput);
                    setStatusMessage(
                      inferredInput === "guitar_stem"
                        ? `Ready to transcribe isolated guitar stem "${f.name}" (auto-selected Direct Guitar Stem mode).`
                        : `Ready to separate and transcribe "${f.name}".`
                    );
                    const objUrl = URL.createObjectURL(f);
                    const aud = new Audio();
                    aud.onloadedmetadata = () => {
                      if (Number.isFinite(aud.duration) && aud.duration > 0) {
                        setAudioDurationSec(aud.duration);
                      }
                      URL.revokeObjectURL(objUrl);
                    };
                    aud.onerror = () => URL.revokeObjectURL(objUrl);
                    aud.src = objUrl;
                  }
                }}
              />
              {audioDurationSec !== null && (
                <small className="ff-muted" data-testid="import-audio-duration">
                  Song length: {formatSecToMMSS(audioDurationSec)}
                </small>
              )}
            </div>

            <div className="ff-tile">
              <label htmlFor="audio-engine-select">Separation Engine</label>
              <select
                id="audio-engine-select"
                value={engineChoice}
                onChange={(e) => {
                  const next = e.target.value as AudioEngineChoice;
                  setEngineChoice(next);
                  if (next !== "wasm" && passes === 1) {
                    setPasses(2);
                  }
                }}
                data-testid="import-engine-select"
              >
                <option value="wasm">Fast Multi-Track WASM (Instant Offline · Lead Solo + Chords + Bass)</option>
                <option value="hybrid">Hybrid Solos + Chords</option>
                <option value="ai">Local AI 6-Stem Studio (BS-RoFormer-SW / Demucs + YourMT3+ GPU)</option>
              </select>
            </div>

            <div className="ff-tile">
              <label htmlFor="audio-input-type-select">Audio Input Type</label>
              <select
                id="audio-input-type-select"
                value={inputType}
                onChange={(e) => setInputType(e.target.value as AudioInputType)}
                data-testid="import-input-type-select"
              >
                <option value="full_mix">Full Song Mix (Auto 6-Stem Split)</option>
                <option value="guitar_stem">Already-Isolated Guitar Stem (Suno / DAW · Fast Direct)</option>
              </select>
            </div>

            <div className="ff-tile">
              <label htmlFor="audio-clip-start">Solo / Clip Trim (Optional Start–End, e.g. 2:05 – 2:26)</label>
              <div className="ff-row">
                <input
                  id="audio-clip-start"
                  type="text"
                  aria-label="Clip start time"
                  placeholder="0:00"
                  value={clipStartRaw}
                  onChange={(e) => setClipStartRaw(e.target.value)}
                  data-testid="import-clip-start"
                  style={{ width: 96 }}
                />
                <span>–</span>
                <input
                  id="audio-clip-end"
                  type="text"
                  aria-label="Clip end time"
                  placeholder={audioDurationSec ? formatSecToMMSS(audioDurationSec) : "Full song"}
                  value={clipEndRaw}
                  onChange={(e) => setClipEndRaw(e.target.value)}
                  data-testid="import-clip-end"
                  style={{ width: 108 }}
                />
              </div>
            </div>

            <div className="ff-tile">
              <label htmlFor="audio-passes-select">Accuracy Passes</label>
              <select
                id="audio-passes-select"
                value={passes}
                onChange={(e) => setPasses(Number(e.target.value))}
                data-testid="import-passes-select"
              >
                <option value={1}>1 Pass — Fast (1× speed)</option>
                <option value={2}>2 Passes — Balanced (Recommended · dual-offset consensus)</option>
                <option value={3}>3 Passes — Deep (3× overlap + dual-offset consensus)</option>
                <option value={5}>5 Passes — Studio Max (5× shifts + dual-offset consensus)</option>
              </select>
            </div>

            {engineChoice !== "wasm" && inputType === "full_mix" && (
              <div className="ff-tile">
                <label htmlFor="audio-splitter-select">Stem Splitter Model</label>
                <select
                  id="audio-splitter-select"
                  value={splitterChoice}
                  onChange={(e) => setSplitterChoice(e.target.value as SplitterChoice)}
                  data-testid="import-splitter-select"
                >
                  <option value="auto">Auto (BS-RoFormer-SW GPU if ready, else Demucs v4)</option>
                  <option value="roformer">BS-RoFormer-SW (Cleaner GPU Guitar Isolation)</option>
                  <option value="demucs">Demucs v4 (htdemucs_6s Classic)</option>
                </select>
              </div>
            )}

            {engineChoice === "wasm" && (
              <>
                <div className="ff-tile">
                  <label htmlFor="audio-mix-select">Channel Isolation</label>
                  <select
                    id="audio-mix-select"
                    value={channelMix}
                    onChange={(e) => setChannelMix(e.target.value as ChannelMixMode)}
                  >
                    <option value="mono">Full Stereo Mix</option>
                    <option value="sides">Stereo Sides (L - R · cuts center drums/vocals)</option>
                  </select>
                </div>

                <div className="ff-tile">
                  <label htmlFor="audio-mode-select">Default Track Focus</label>
                  <select
                    id="audio-mode-select"
                    value={transcribeMode}
                    onChange={(e) => setTranscribeMode(e.target.value as TranscribeModeSetting)}
                    data-testid="import-audio-mode-select"
                  >
                    <option value="hybrid">All Tracks (Default Lead Guitar / Solo)</option>
                    <option value="notes">Lead Guitar / Solo Only</option>
                    <option value="chords">Rhythm Chords</option>
                    <option value="bass">Bass Line</option>
                  </select>
                </div>
              </>
            )}
          </div>

          <p className="ff-muted">
            Tip: For dense full-band Suno mixes (drums + vocals + guitar solo), select <strong>Local AI 6-Stem Studio</strong> + <strong>Full Song Mix</strong>. If you already exported a pure guitar stem from Suno / your DAW, choose <strong>Already-Isolated Guitar Stem</strong> to skip stem splitting and run fast direct Mid/Side solo pYIN + Basic Pitch transcription (~15s).
          </p>

          <div className="ff-row">
            <button
              type="button"
              className="primary"
              disabled={busy || !audioFile}
              onClick={() => void handleRunAudioTranscribe()}
              data-testid="import-audio-run-btn"
            >
              {busy
                ? engineChoice !== "wasm"
                  ? inputType === "guitar_stem"
                    ? "Transcribing Guitar Stem (Direct)..."
                    : "Separating 6 Stems Locally..."
                  : "Transcribing Multi-Track..."
                : engineChoice !== "wasm"
                ? inputType === "guitar_stem"
                  ? "Transcribe Isolated Guitar Stem (Direct AI)"
                  : engineChoice === "hybrid"
                  ? "Transcribe Guitar Solos + Chords (Hybrid)"
                  : "Separate Stems & Transcribe (Local AI)"
                : "Transcribe Multi-Track (Free Offline)"}
            </button>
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
            MIDI and MusicXML scores parse every pitched track into selectable guitar strings and frets via dynamic-programming neck optimization.
          </p>
        </div>
      )}

      {/* Sub-tab 4: Honest YouTube / Spotify Reference Boundaries */}
      {subTab === "links" && (
        <div className="ff-panel" data-testid="import-links-panel">
          <span className="ff-tag">YOUTUBE & SPOTIFY STREAMING BOUNDARIES</span>
          <h3>Why Audio Scraping Is Excluded & How To Use Links Safely</h3>
          <p className="ff-notice">
            <strong>Spotify</strong> uses Widevine DRM encryption, and automated <strong>YouTube</strong> stream extraction violates Terms of Service and breaks offline reliability. For songs you created (like Suno) or own locally, export/save the MP3 or WAV and drop it into <strong>Audio Song → Multi-Track Tab</strong> above — zero length limits and zero cost.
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

      {/* Multi-Track Selector + Stem Audio Selector + Audible Live Preview + Editor */}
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
                  onClick={() => handleExportMidi()}
                  data-testid="import-export-midi-btn"
                >
                  Export MIDI (.mid)
                </button>
                {draftSong.tracks?.some((t) => t.role === "solo_only" && t.events.length) && (
                  <button
                    type="button"
                    onClick={() => handleExportMidi(true)}
                    data-testid="import-export-solos-btn"
                  >
                    Export Solos Only (.mid)
                  </button>
                )}
                {rawMidiUrl && (
                  <a
                    href={rawMidiUrl}
                    download="transcription.mid"
                    className="ff-badge"
                    style={{ textDecoration: "none", padding: "8px 12px" }}
                    data-testid="import-download-raw-midi-btn"
                  >
                    Download Raw AI MIDI
                  </a>
                )}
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
                  onClick={() => void handleSaveSong()}
                  data-testid="import-save-song-btn"
                >
                  Save to My Songs
                </button>
              </div>
            </div>

            {draftSong.tracks && draftSong.tracks.length > 0 && (
              <div className="ff-between" data-testid="track-selector">
                <div className="ff-row" role="tablist" aria-label="Separated instrument tracks">
                  <span className="ff-tag">TRACKS:</span>
                  {draftSong.tracks.map((tr) => {
                    const isActive = (draftSong.activeTrackId ?? draftSong.tracks?.[0]?.id) === tr.id;
                    return (
                      <button
                        key={tr.id}
                        type="button"
                        className={isActive ? "active" : ""}
                        onClick={() => handleSelectTrack(tr.id)}
                        data-testid={`track-btn-${tr.id}`}
                      >
                        {tr.name}
                      </button>
                    );
                  })}
                </div>

                {Object.keys(stemBuffers).length > 1 && (
                  <label className="ff-row">
                    <span>Play Audio Stem</span>
                    <select
                      value={selectedStemKey}
                      onChange={(e) => setSelectedStemKey(e.target.value)}
                      data-testid="stem-audio-select"
                    >
                      {Object.keys(stemBuffers).map((k) => (
                        <option key={k} value={k}>
                          {STEM_LABELS[k] ?? k}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
            )}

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
            backingAudioBuffer={activeBackingBuffer}
            soloSections={draftSong.soloSections}
            defaultGuideSound={true}
            defaultViewMode="both"
            volume={playbackVolume}
            a4Hz={a4Hz}
            onVolumeChange={onChangeVolume}
            onExportMusicXml={handleExportMusicXml}
            onExportMidi={() => handleExportMidi()}
            onSaveSegment={handleSaveDraftSegment}
            onDeleteSegment={handleDeleteDraftSegment}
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
