import {
  midiToNoteName,
  pitchClassMask,
  type ExpectedEvent,
  type SongDefinition,
  type SongTrack,
} from "../types/contracts";
import { foldToGuitarRange, optimizeFingering } from "./fingeringOptimizer";

export interface MidiNoteItem {
  tick: number;
  durationTicks: number;
  midi: number;
}

export interface MidiTrackSummary {
  index: number;
  name: string;
  notes: MidiNoteItem[];
}

export interface MidiParseResult {
  ok: boolean;
  bpm: number;
  ppq: number;
  tracks: MidiTrackSummary[];
  errors: string[];
}

function readUint32BE(bytes: Uint8Array, pos: number): number {
  return (
    ((bytes[pos] << 24) >>> 0) |
    (bytes[pos + 1] << 16) |
    (bytes[pos + 2] << 8) |
    bytes[pos + 3]
  );
}

function readUint16BE(bytes: Uint8Array, pos: number): number {
  return (bytes[pos] << 8) | bytes[pos + 1];
}

function readVarLen(bytes: Uint8Array, state: { pos: number }, end: number): number {
  let val = 0;
  for (let i = 0; i < 4; i++) {
    if (state.pos >= end) throw new Error("Unexpected EOF in MIDI VLQ");
    const b = bytes[state.pos++];
    val = (val << 7) | (b & 0x7f);
    if ((b & 0x80) === 0) return val;
  }
  return val;
}

export function parseMidiFile(buffer: ArrayBuffer): MidiParseResult {
  const bytes = new Uint8Array(buffer);
  if (
    bytes.length < 14 ||
    bytes[0] !== 0x4d ||
    bytes[1] !== 0x54 ||
    bytes[2] !== 0x68 ||
    bytes[3] !== 0x64
  ) {
    return { ok: false, bpm: 120, ppq: 480, tracks: [], errors: ["Not a valid Standard MIDI file (missing MThd)."] };
  }

  const hdrLen = readUint32BE(bytes, 4);
  if (hdrLen < 6 || 8 + hdrLen > bytes.length) {
    return { ok: false, bpm: 120, ppq: 480, tracks: [], errors: ["Corrupted MIDI header chunk."] };
  }
  const numTracks = readUint16BE(bytes, 10);
  const division = readUint16BE(bytes, 12);
  const ppq = division & 0x8000 ? 480 : Math.max(24, division);

  let pos = 8 + hdrLen;
  let bpm = 120;
  const tracks: MidiTrackSummary[] = [];

  try {
    for (let t = 0; t < numTracks && pos + 8 <= bytes.length; t++) {
      const id = String.fromCharCode(bytes[pos], bytes[pos + 1], bytes[pos + 2], bytes[pos + 3]);
      const trkLen = readUint32BE(bytes, pos + 4);
      pos += 8;
      const trkEnd = Math.min(bytes.length, pos + trkLen);
      if (id !== "MTrk") {
        pos = trkEnd;
        continue;
      }

      const st = { pos };
      let tick = 0;
      let runningStatus = 0;
      let trackName = `Track ${t + 1}`;
      const activeNotes = new Map<number, number>();
      const notes: MidiNoteItem[] = [];

      while (st.pos < trkEnd) {
        tick += readVarLen(bytes, st, trkEnd);
        if (st.pos >= trkEnd) break;
        let status = bytes[st.pos];
        if (status < 0x80) {
          status = runningStatus;
        } else {
          st.pos++;
          if (status < 0xf0) runningStatus = status;
        }

        if (status === 0xff) {
          if (st.pos >= trkEnd) break;
          const metaType = bytes[st.pos++];
          const len = readVarLen(bytes, st, trkEnd);
          const dataEnd = Math.min(trkEnd, st.pos + len);
          if (metaType === 0x03 && len > 0) {
            trackName = new TextDecoder().decode(bytes.slice(st.pos, dataEnd)).trim() || trackName;
          } else if (metaType === 0x51 && dataEnd - st.pos >= 3) {
            const usPerBeat =
              (bytes[st.pos] << 16) | (bytes[st.pos + 1] << 8) | bytes[st.pos + 2];
            if (usPerBeat > 0) {
              bpm = Math.max(40, Math.min(220, Math.round(60_000_000 / usPerBeat)));
            }
          }
          st.pos = dataEnd;
        } else if (status === 0xf0 || status === 0xf7) {
          const len = readVarLen(bytes, st, trkEnd);
          st.pos = Math.min(trkEnd, st.pos + len);
        } else {
          const cmd = status & 0xf0;
          const ch = status & 0x0f;
          const d1 = st.pos < trkEnd ? bytes[st.pos++] : 0;
          const needsTwo = cmd !== 0xc0 && cmd !== 0xd0;
          const d2 = needsTwo && st.pos < trkEnd ? bytes[st.pos++] : 0;

          if (ch === 9) continue; // Skip GM percussion channel 10

          const key = (ch << 8) | d1;
          if (cmd === 0x90 && d2 > 0) {
            activeNotes.set(key, tick);
          } else if (cmd === 0x80 || (cmd === 0x90 && d2 === 0)) {
            const startTick = activeNotes.get(key);
            if (startTick !== undefined) {
              activeNotes.delete(key);
              notes.push({
                tick: startTick,
                durationTicks: Math.max(Math.round(ppq / 4), tick - startTick),
                midi: d1,
              });
            }
          }
        }
      }

      if (notes.length > 0) {
        notes.sort((a, b) => a.tick - b.tick);
        tracks.push({ index: t, name: trackName, notes });
      }
      pos = trkEnd;
    }
  } catch (err) {
    return {
      ok: false,
      bpm,
      ppq,
      tracks: [],
      errors: [err instanceof Error ? err.message : "Failed to decode MIDI track data."],
    };
  }

  if (tracks.length === 0) {
    return { ok: false, bpm, ppq, tracks: [], errors: ["MIDI file contains no pitched note tracks."] };
  }
  return { ok: true, bpm, ppq, tracks, errors: [] };
}

export function pickBestMelodicTrackIndex(parsed: MidiParseResult): number {
  if (parsed.tracks.length === 0) return 0;
  let bestIdx = parsed.tracks[0].index;
  let bestScore = -1e9;
  for (const t of parsed.tracks) {
    const lowName = t.name.toLowerCase();
    let score = Math.min(200, t.notes.length) * 0.25;
    if (/guitar|lead|solo|melody/.test(lowName)) score += 100;
    if (/bass|drum|perc/.test(lowName)) score -= 60;
    const avgPitch =
      t.notes.reduce((s, n) => s + n.midi, 0) / Math.max(1, t.notes.length);
    if (avgPitch >= 52 && avgPitch <= 76) score += 25;
    if (score > bestScore) {
      bestScore = score;
      bestIdx = t.index;
    }
  }
  return bestIdx;
}

function buildMidiTrackEvents(
  parsed: MidiParseResult,
  track: MidiTrackSummary
): ExpectedEvent[] {
  const groups: Array<{ startBeat: number; durationBeats: number; midis: number[] }> = [];
  for (const n of track.notes) {
    const startBeat = Math.round((n.tick / parsed.ppq) * 4) / 4;
    const durBeats = Math.max(0.25, Math.round((n.durationTicks / parsed.ppq) * 4) / 4);
    const prev = groups[groups.length - 1];
    if (prev && Math.abs(prev.startBeat - startBeat) < 0.08) {
      if (!prev.midis.includes(n.midi)) prev.midis.push(n.midi);
    } else {
      groups.push({ startBeat, durationBeats: durBeats, midis: [n.midi] });
    }
  }

  const singleLead = groups.map((g) => foldToGuitarRange(g.midis[0]));
  const positions = optimizeFingering(singleLead);

  return groups.map((g, i) => {
    const folded = g.midis.map(foldToGuitarRange);
    if (folded.length === 1) {
      return {
        id: `midi-t${track.index}-${i + 1}`,
        label: midiToNoteName(folded[0]),
        kind: "note",
        midiPitches: [folded[0]],
        stringIndex: positions[i].stringIndex,
        fret: positions[i].fret,
        startBeat: g.startBeat,
        durationBeats: g.durationBeats,
        pitchToleranceCents: 50,
        timingWindowMs: 260,
      };
    }
    return {
      id: `midi-t${track.index}-${i + 1}`,
      label: folded.map(midiToNoteName).slice(0, 3).join("+"),
      kind: "chord",
      chordName: midiToNoteName(folded[0]),
      chordMask: pitchClassMask(folded),
      midiPitches: folded,
      stringIndex: positions[i].stringIndex,
      fret: positions[i].fret,
      startBeat: g.startBeat,
      durationBeats: g.durationBeats,
      pitchToleranceCents: 55,
      timingWindowMs: 320,
    };
  });
}

export function midiTrackToSong(
  parsed: MidiParseResult,
  trackIdx: number,
  title: string
): SongDefinition {
  const track = parsed.tracks.find((t) => t.index === trackIdx) ?? parsed.tracks[0];
  const songTracks: SongTrack[] = parsed.tracks.map((t) => {
    const evs = buildMidiTrackEvents(parsed, t);
    return {
      id: `midi-${t.index}`,
      name: `${t.name} (${evs.length})`,
      role: "midi",
      events: evs,
      uncertainCount: 0,
    };
  });
  const active = songTracks.find((st) => st.id === `midi-${track.index}`) ?? songTracks[0];
  const events = active?.events ?? [];

  return {
    id: `imported-midi-${Date.now()}`,
    title: title.trim() || `${track.name} (MIDI)`,
    artist: "User MIDI Import",
    difficulty: 2,
    bpm: parsed.bpm,
    styleTag: songTracks.length > 1 ? `MIDI · ${songTracks.length} tracks` : "MIDI Import",
    description: `Imported MIDI "${track.name}" (${events.length} events at ${parsed.bpm} BPM).`,
    chordNames: [],
    events,
    tracks: songTracks,
    activeTrackId: active?.id,
    rightsMetadata: {
      author: "User Imported",
      license: "User-owned / local MIDI import",
      source: "user_imported",
      notes: "Imported via FretForge SMF parser (FF-15).",
    },
  };
}
