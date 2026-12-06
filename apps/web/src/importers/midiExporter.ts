import type { ExpectedEvent, SongDefinition, SongTrack, TrackRole } from "../types/contracts";

function writeVarLen(val: number): number[] {
  let v = Math.max(0, Math.floor(val));
  const out = [v & 0x7f];
  v >>= 7;
  while (v > 0) {
    out.unshift((v & 0x7f) | 0x80);
    v >>= 7;
  }
  return out;
}

function pushUint32BE(buf: number[], v: number): void {
  buf.push((v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff);
}

function pushUint16BE(buf: number[], v: number): void {
  buf.push((v >>> 8) & 0xff, v & 0xff);
}

function asciiBytes(str: string, maxLen = 48): number[] {
  const clean = str.replace(/[^\x20-\x7e]/g, "?").slice(0, maxLen);
  return Array.from(clean, (c) => c.charCodeAt(0));
}

function makeTrackChunk(body: number[]): number[] {
  const out = [0x4d, 0x54, 0x72, 0x6b]; // "MTrk"
  pushUint32BE(out, body.length);
  for (const b of body) out.push(b);
  return out;
}

const ROLE_PROGRAM: Record<TrackRole, [number, number]> = {
  lead: [0, 29],
  solo_only: [1, 30],
  poly_guitar: [2, 27],
  chords: [3, 27],
  bass: [4, 33],
  vocals: [5, 52],
  piano: [6, 0],
  other: [7, 27],
  midi: [0, 27],
};

function encodeTrackEvents(
  name: string,
  role: TrackRole,
  events: ExpectedEvent[],
  ppq: number
): number[] {
  const [ch, prog] = ROLE_PROGRAM[role] ?? [0, 27];
  const body: number[] = [];

  // Meta Track Name (delta 0)
  const nameBytes = asciiBytes(name || "Guitar Track");
  body.push(0x00, 0xff, 0x03, nameBytes.length, ...nameBytes);
  // Program Change (delta 0)
  body.push(0x00, 0xc0 | ch, prog);

  interface RawMidiMsg {
    tick: number;
    kindOrder: number; // 0=NoteOff, 1=NoteOn
    status: number;
    pitch: number;
    vel: number;
  }

  const msgs: RawMidiMsg[] = [];
  for (const ev of events) {
    const startTick = Math.max(0, Math.round(ev.startBeat * ppq));
    const endTick = Math.max(
      startTick + 24,
      Math.round((ev.startBeat + Math.max(0.125, ev.durationBeats)) * ppq)
    );
    for (const rawPitch of ev.midiPitches) {
      const pitch = Math.max(21, Math.min(108, Math.round(rawPitch)));
      msgs.push({ tick: startTick, kindOrder: 1, status: 0x90 | ch, pitch, vel: 96 });
      msgs.push({ tick: endTick, kindOrder: 0, status: 0x80 | ch, pitch, vel: 0 });
    }
  }

  msgs.sort((a, b) => a.tick - b.tick || a.kindOrder - b.kindOrder || a.pitch - b.pitch);
  let prevTick = 0;
  for (const m of msgs) {
    const dt = Math.max(0, m.tick - prevTick);
    prevTick = m.tick;
    body.push(...writeVarLen(dt), m.status, m.pitch, m.vel);
  }

  // End of Track
  body.push(0x00, 0xff, 0x2f, 0x00);
  return makeTrackChunk(body);
}

/**
 * Encodes all tracks of a SongDefinition into a playable Standard MIDI File (SMF Format 1, 480 PPQ).
 */
export function exportSongToMidiBytes(song: SongDefinition): Uint8Array {
  const ppq = 480;
  const bpm = Math.max(40, Math.min(220, Math.round(song.bpm || 90)));
  const usPerQuarter = Math.round(60000000 / bpm);

  const tempoBody: number[] = [];
  const titleBytes = asciiBytes(song.title || "FretForge Song");
  tempoBody.push(0x00, 0xff, 0x03, titleBytes.length, ...titleBytes);
  tempoBody.push(
    0x00,
    0xff,
    0x51,
    0x03,
    (usPerQuarter >>> 16) & 0xff,
    (usPerQuarter >>> 8) & 0xff,
    usPerQuarter & 0xff
  );
  tempoBody.push(0x00, 0xff, 0x2f, 0x00);

  const sourceTracks: SongTrack[] =
    song.tracks && song.tracks.length > 0
      ? song.tracks.filter((t) => t.events.length > 0)
      : [{ id: "main", name: song.title || "Guitar", role: "lead", events: song.events }];

  const chunks: number[][] = [makeTrackChunk(tempoBody)];
  for (const tr of sourceTracks) {
    if (tr.events.length > 0) {
      chunks.push(encodeTrackEvents(tr.name, tr.role, tr.events, ppq));
    }
  }

  const out: number[] = [0x4d, 0x54, 0x68, 0x64]; // "MThd"
  pushUint32BE(out, 6);
  pushUint16BE(out, 1); // Format 1
  pushUint16BE(out, chunks.length);
  pushUint16BE(out, ppq);
  for (const ch of chunks) {
    for (const b of ch) out.push(b);
  }
  return new Uint8Array(out);
}

export function downloadMidiFile(filename: string, bytes: Uint8Array): void {
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], { type: "audio/midi" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename.endsWith(".mid") ? filename : `${filename}.mid`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
