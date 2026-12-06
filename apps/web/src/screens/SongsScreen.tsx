import { useMemo, useState } from "react";
import { TabHighway } from "../components/TabHighway";
import { ORIGINAL_SONGS } from "../content/curriculum";
import { downloadTextFile, exportSongToMusicXml } from "../music/notation";
import type { Lesson, SongDefinition } from "../types/contracts";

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
  onOpenImport,
}: SongsScreenProps) {
  const [query, setQuery] = useState("");
  const [difficulty, setDifficulty] = useState<number>(0);
  const [onlyFavs, setOnlyFavs] = useState(false);
  const [freePlaySong, setFreePlaySong] = useState<SongDefinition | null>(null);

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

  const handleExportSongXml = (song: SongDefinition) => {
    const xml = exportSongToMusicXml(song);
    const safeName = song.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || song.id;
    downloadTextFile(`${safeName}.musicxml`, xml);
  };

  if (freePlaySong) {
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
            Ungraded play-along mode: Guide Sound plays every note/chord out loud (adjust Speed 0–100%, Volume 0–100%, or switch between Tab and Standard Musical Notation).
          </p>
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
          events={freePlaySong.events}
          bpm={freePlaySong.bpm}
          countInBeats={4}
          assessmentsById={{}}
          defaultGuideSound={true}
          defaultViewMode="both"
          volume={playbackVolume}
          a4Hz={a4Hz}
          onVolumeChange={onChangeVolume}
          onExportMusicXml={() => handleExportSongXml(freePlaySong)}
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
                <small className="ff-muted">Chords: {song.chordNames.join(", ")}</small>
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
                    onClick={() => setFreePlaySong(song)}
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
