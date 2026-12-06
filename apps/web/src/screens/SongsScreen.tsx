import { useEffect, useMemo, useState } from "react";
import { TabHighway } from "../components/TabHighway";
import { ORIGINAL_SONGS } from "../content/curriculum";
import { decodeStemBlobsToBuffers } from "../importers/audioTranscriber";
import { downloadMidiFile, exportSongToMidiBytes } from "../importers/midiExporter";
import { downloadTextFile, exportSongToMusicXml } from "../music/notation";
import { loadAudioAsset } from "../storage/audioBlobStore";
import type { Lesson, SoloSection, SongDefinition } from "../types/contracts";

const STEM_LABELS: Record<string, string> = {
  full: "Original Full Song",
  lead_solo: "Isolated Lead Solo (Center-Extracted)",
  guitar: "Isolated Guitar Stem",
  guitar_plus_other: "Guitar + Lead Residual (Guitar + Other)",
  backing_no_guitar: "Backing Track (Guitar Muted)",
  piano: "Isolated Piano / Keys Stem",
  bass: "Isolated Bass Stem",
  vocals: "Isolated Vocals Stem",
};

interface SongsScreenProps {
  favoriteSongIds: string[];
  completedLessonIds: string[];
  customSongs: SongDefinition[];
  a4Hz: number;
  playbackVolume: number;
  onChangeVolume: (v: number) => void;
  onToggleFavorite: (songId: string) => void;
  onStartScoredSong: (lesson: Lesson) => void;
  onDeleteCustomSong: (songId: string) => void;
  onUpdateCustomSong?: (song: SongDefinition) => void;
  onOpenImport: () => void;
}

export function songToPracticeLesson(song: SongDefinition): Lesson {
  return {
    schemaVersion: "1.0.0",
    id: `song-${song.id}`,
    order: 99,
    track: "Song Practice",
    title: song.title,
    subtitle: `${song.styleTag} · ${song.bpm} BPM`,
    objective: song.description,
    estimatedMinutes: 3,
    prerequisites: [],
    skills: ["song_practice"],
    demonstrationSummary: `Original song arrangement by ${song.artist}.`,
    rightsMetadata: song.rightsMetadata,
    steps: [
      {
        id: `${song.id}-step1`,
        title: song.title,
        instruction: "Follow the scrolling tablature and play each note or chord on the teal PLAY LINE.",
        mode: "timed_highway",
        displayMode: "both",
        bpm: song.bpm,
        countInBeats: 4,
        expectedEvents: song.events,
        passAccuracy: 0.7,
      },
    ],
  };
}

export function SongsScreen({
  favoriteSongIds,
  completedLessonIds,
  customSongs,
  a4Hz,
  playbackVolume,
  onChangeVolume,
  onToggleFavorite,
  onStartScoredSong,
  onDeleteCustomSong,
  onUpdateCustomSong,
  onOpenImport,
}: SongsScreenProps) {
  const [query, setQuery] = useState("");
  const [difficulty, setDifficulty] = useState<number>(0);
  const [onlyFavs, setOnlyFavs] = useState(false);
  const [freePlaySong, setFreePlaySong] = useState<SongDefinition | null>(null);
  const [activeTrackId, setActiveTrackId] = useState<string | undefined>(undefined);
  const [stemBuffers, setStemBuffers] = useState<Record<string, AudioBuffer>>({});
  const [selectedStemKey, setSelectedStemKey] = useState<string>("full");

  useEffect(() => {
    let cancelled = false;
    setStemBuffers({});
    if (!freePlaySong?.audioAssetId) return;
    void (async () => {
      const blobs = await loadAudioAsset(freePlaySong.audioAssetId);
      if (!blobs || cancelled) return;
      const bufs = await decodeStemBlobsToBuffers(blobs);
      if (cancelled) return;
      setStemBuffers(bufs);
      const activeTrk =
        freePlaySong.tracks?.find((t) => t.id === freePlaySong.activeTrackId) ?? freePlaySong.tracks?.[0];
      const preferred =
        (activeTrk?.stemKey && bufs[activeTrk.stemKey] ? activeTrk.stemKey : undefined) ??
        (bufs.guitar ? "guitar" : bufs.full ? "full" : Object.keys(bufs)[0] ?? "full");
      setSelectedStemKey(preferred);
    })();
    return () => {
      cancelled = true;
    };
  }, [freePlaySong?.id, freePlaySong?.audioAssetId]);

  const allSongs = useMemo(() => [...customSongs, ...ORIGINAL_SONGS], [customSongs]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allSongs.filter((s) => {
      if (difficulty > 0 && s.difficulty !== difficulty) return false;
      if (onlyFavs && !favoriteSongIds.includes(s.id)) return false;
      if (!q) return true;
      return (
        s.title.toLowerCase().includes(q) ||
        s.styleTag.toLowerCase().includes(q) ||
        s.chordNames.some((c) => c.toLowerCase().includes(q))
      );
    });
  }, [allSongs, query, difficulty, onlyFavs, favoriteSongIds]);

  const handleExportSongXml = (song: SongDefinition, eventsToExport = song.events) => {
    const xml = exportSongToMusicXml({ ...song, events: eventsToExport });
    const safeName = song.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || song.id;
    downloadTextFile(`${safeName}.musicxml`, xml);
  };

  const handleExportSongMidi = (song: SongDefinition, eventsToExport = song.events) => {
    const bytes = exportSongToMidiBytes({ ...song, events: eventsToExport });
    const safeName = song.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || song.id;
    downloadMidiFile(`${safeName}.mid`, bytes);
  };

  const handleSaveSegment = (seg: SoloSection) => {
    setFreePlaySong((prev) => {
      if (!prev) return prev;
      const updated: SongDefinition = {
        ...prev,
        soloSections: [...(prev.soloSections ?? []), seg],
      };
      if (updated.rightsMetadata.source === "user_imported") {
        onUpdateCustomSong?.(updated);
      }
      return updated;
    });
  };

  const handleDeleteSegment = (segId: string) => {
    setFreePlaySong((prev) => {
      if (!prev) return prev;
      const updated: SongDefinition = {
        ...prev,
        soloSections: (prev.soloSections ?? []).filter((s) => s.id !== segId),
      };
      if (updated.rightsMetadata.source === "user_imported") {
        onUpdateCustomSong?.(updated);
      }
      return updated;
    });
  };

  if (freePlaySong) {
    const tracks = freePlaySong.tracks ?? [];
    const activeTrack =
      tracks.find((t) => t.id === (activeTrackId ?? freePlaySong.activeTrackId)) ?? tracks[0];
    const activeEvents = activeTrack ? activeTrack.events : freePlaySong.events;
    const activeBackingBuffer =
      stemBuffers[selectedStemKey] ?? stemBuffers.full ?? Object.values(stemBuffers)[0] ?? null;

    return (
      <section style={{ display: "flex", flexDirection: "column", gap: 14 }} data-testid="songs-freeplay-view">
        <div className="ff-panel">
          <div className="ff-between">
            <div>
              <span className="ff-tag">UNGRADED FREE PLAY · NEVER ADVANCES MASTERY</span>
              <h2>{freePlaySong.title}</h2>
            </div>
            <button type="button" onClick={() => setFreePlaySong(null)}>
              Back to Songs
            </button>
          </div>
          <p className="ff-notice">
            Ungraded play-along mode: Guide Sound plays every note/chord out loud (adjust Speed 0–100%, Volume 0–100%, switch tracks/stems, or view Standard Musical Notation).
          </p>
          {tracks.length > 0 && (
            <div className="ff-between" data-testid="songs-track-selector">
              <div className="ff-row" role="tablist" aria-label="Song tracks">
                <span className="ff-tag">TRACKS:</span>
                {tracks.map((tr) => {
                  const isAct = tr.id === activeTrack?.id;
                  return (
                    <button
                      key={tr.id}
                      type="button"
                      className={isAct ? "active" : ""}
                      onClick={() => {
                        setActiveTrackId(tr.id);
                        if (tr.stemKey && stemBuffers[tr.stemKey]) {
                          setSelectedStemKey(tr.stemKey);
                        }
                      }}
                      data-testid={`songs-track-btn-${tr.id}`}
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
                    data-testid="songs-stem-audio-select"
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
          {freePlaySong.youtubeReferenceUrl && (
            <p className="ff-muted">
              Reference link:{" "}
              <a href={freePlaySong.youtubeReferenceUrl} target="_blank" rel="noreferrer" style={{ color: "var(--ff-accent)" }}>
                {freePlaySong.youtubeReferenceUrl}
              </a>
            </p>
          )}
        </div>
        <TabHighway
          events={activeEvents}
          bpm={freePlaySong.bpm}
          countInBeats={4}
          assessmentsById={{}}
          backingAudioBuffer={activeBackingBuffer}
          soloSections={freePlaySong.soloSections}
          defaultGuideSound={true}
          defaultViewMode="both"
          volume={playbackVolume}
          a4Hz={a4Hz}
          onVolumeChange={onChangeVolume}
          onExportMusicXml={() => handleExportSongXml(freePlaySong, activeEvents)}
          onExportMidi={() => handleExportSongMidi(freePlaySong, activeEvents)}
          onSaveSegment={handleSaveSegment}
          onDeleteSegment={handleDeleteSegment}
        />
      </section>
    );
  }

  return (
    <section style={{ display: "flex", flexDirection: "column", gap: 14 }} data-testid="songs-screen">
      <div className="ff-panel">
        <div className="ff-between">
          <div>
            <span className="ff-tag">ORIGINAL & USER-IMPORTED PRACTICE LIBRARY</span>
            <h2>Songs & Play-Along</h2>
          </div>
          <button type="button" className="primary" onClick={onOpenImport}>
            + Import Song / Tab
          </button>
        </div>
        <div className="ff-row">
          <input
            type="search"
            aria-label="Search songs"
            placeholder="Search title, style, or chord (Em, G)..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            style={{ flex: "1 1 220px" }}
          />
          <select
            aria-label="Filter by difficulty"
            value={difficulty}
            onChange={(e) => setDifficulty(Number(e.target.value))}
          >
            <option value={0}>All levels</option>
            <option value={1}>★ Level 1</option>
            <option value={2}>★★ Level 2</option>
            <option value={3}>★★★ Level 3</option>
          </select>
          <button
            type="button"
            className={onlyFavs ? "active" : ""}
            aria-pressed={onlyFavs}
            onClick={() => setOnlyFavs((v) => !v)}
          >
            {onlyFavs ? "★ Favorites Only" : "☆ Favorites"}
          </button>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="ff-panel">
          <p className="ff-muted">No matching songs found. Clear your search or difficulty filter.</p>
        </div>
      ) : (
        <div className="ff-grid">
          {filtered.map((song) => {
            const isFav = favoriteSongIds.includes(song.id);
            const prereqMet =
              !song.prerequisiteLessonId ||
              completedLessonIds.includes(song.prerequisiteLessonId);
            return (
              <article key={song.id} className="ff-tile" data-testid={`song-card-${song.id}`}>
                <div className="ff-between">
                  <small className="ff-muted">
                    {"★".repeat(song.difficulty)} · {song.bpm} BPM · {song.styleTag}
                  </small>
                  <button
                    type="button"
                    aria-label={isFav ? `Remove ${song.title} from favorites` : `Favorite ${song.title}`}
                    aria-pressed={isFav}
                    onClick={() => onToggleFavorite(song.id)}
                  >
                    {isFav ? "★" : "☆"}
                  </button>
                </div>
                <h3>{song.title}</h3>
                <p className="ff-muted">{song.description}</p>
                <small className="ff-muted">
                  {song.tracks && song.tracks.length > 0
                    ? `Tracks: ${song.tracks.map((t) => t.name).join(" · ")}`
                    : `Chords: ${song.chordNames.join(", ") || "Single-note"}`}
                </small>
                <div className="ff-row" style={{ marginTop: "auto" }}>
                  <button
                    type="button"
                    className="primary"
                    onClick={() => onStartScoredSong(songToPracticeLesson(song))}
                  >
                    {prereqMet ? "Scored Practice" : "Try Scored Practice"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTrackId(song.activeTrackId);
                      setFreePlaySong(song);
                    }}
                    data-testid={`song-freeplay-${song.id}`}
                  >
                    Free Play (Audible)
                  </button>
                  {song.rightsMetadata.source === "user_imported" && (
                    <button
                      type="button"
                      className="danger"
                      onClick={() => onDeleteCustomSong(song.id)}
                    >
                      Delete
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
