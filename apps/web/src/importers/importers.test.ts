import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { createDefaultProfile, loadProfileState, saveProfileState } from "../storage/profileStore";
import { parseAsciiTab } from "./asciiTabParser";
import { transcribeMonoSamplesWithWasm } from "./audioTranscriber";
import { foldToGuitarRange, optimizeFingering } from "./fingeringOptimizer";
import { midiTrackToSong, parseMidiFile } from "./midiParser";
import { exportSongToMidiBytes } from "./midiExporter";
import { formatSecToMMSS, parseTimeToSec, validateClipRange } from "./clipRange";
import { parseMusicXml } from "./musicXmlParser";

function decodeWav16Mono(bytes: Uint8Array): { sampleRate: number; samples: Float32Array } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const sampleRate = view.getUint32(24, true);
  let pos = 12;
  while (pos + 8 <= bytes.length) {
    const id = String.fromCharCode(bytes[pos], bytes[pos + 1], bytes[pos + 2], bytes[pos + 3]);
    const size = view.getUint32(pos + 4, true);
    pos += 8;
    if (id === "data") {
      const count = Math.floor(size / 2);
      const samples = new Float32Array(count);
      for (let i = 0; i < count; i++) {
        samples[i] = view.getInt16(pos + i * 2, true) / 32768;
      }
      return { sampleRate, samples };
    }
    pos += size + (size & 1);
  }
  throw new Error("Missing data chunk");
}

function buildMinimalMidi(): ArrayBuffer {
  // Single-track SMF Format 0: tempo 100 BPM + E2 (40), G2 (43), B2 (47) quarter notes
  const trackEvents = [
    0x00, 0xff, 0x03, 0x04, 0x4c, 0x65, 0x61, 0x64, // Track name "Lead"
    0x00, 0xff, 0x51, 0x03, 0x09, 0x27, 0xc0,       // Tempo 600,000 us = 100 BPM
    0x00, 0x90, 40, 96,                             // E2 NoteOn
    0x83, 0x60, 0x80, 40, 0,                        // +480 ticks (0x83 0x60) E2 NoteOff
    0x00, 0x90, 43, 96,                             // G2 NoteOn
    0x83, 0x60, 0x80, 43, 0,                        // +480 ticks G2 NoteOff
    0x00, 0x90, 47, 96,                             // B2 NoteOn
    0x83, 0x60, 0x80, 47, 0,                        // +480 ticks B2 NoteOff
    0x00, 0xff, 0x2f, 0x00,                         // End of track
  ];
  const bytes = new Uint8Array(14 + 8 + trackEvents.length);
  const dv = new DataView(bytes.buffer);
  // MThd
  bytes.set([0x4d, 0x54, 0x68, 0x64], 0);
  dv.setUint32(4, 6, false);
  dv.setUint16(8, 0, false);   // Format 0
  dv.setUint16(10, 1, false);  // 1 track
  dv.setUint16(12, 480, false);// 480 PPQ
  // MTrk
  bytes.set([0x4d, 0x54, 0x72, 0x6b], 14);
  dv.setUint32(18, trackEvents.length, false);
  bytes.set(trackEvents, 22);
  return bytes.buffer;
}

describe("FF-15 Score Importers & Viterbi Fingering", () => {
  it("optimizes guitar neck fingerings smoothly", () => {
    expect(foldToGuitarRange(28)).toBe(40);
    expect(foldToGuitarRange(96)).toBe(84);
    const pos = optimizeFingering([40, 43, 45, 47, 50]);
    expect(pos[0]).toEqual({ stringIndex: 0, fret: 0 });
    expect(pos[1]).toEqual({ stringIndex: 0, fret: 3 });
    expect(pos[2]).toEqual({ stringIndex: 1, fret: 0 });
    expect(pos[3]).toEqual({ stringIndex: 1, fret: 2 });
    expect(pos[4]).toEqual({ stringIndex: 2, fret: 0 });
  });

  it("parses multi-block ASCII tab with chords and 2-digit frets, rejecting invalid blocks", () => {
    const tab = `
e|---0---12---|
B|---0--------|
G|---0--------|
D|---2--------|
A|---2--------|
E|---0--------|
`;
    const res = parseAsciiTab(tab, "Em + High E", 96);
    expect(res.ok).toBe(true);
    expect(res.song?.events.length).toBe(2);
    expect(res.song?.events[0].kind).toBe("chord");
    expect(res.song?.events[1].fret).toBe(12);
    expect(res.song?.events[1].stringIndex).toBe(5);

    expect(parseAsciiTab("hello world").ok).toBe(false);
    expect(parseAsciiTab("e|---0---|\nB|---0---|").ok).toBe(false);
  });

  it("parses valid binary SMF MIDI and rejects corrupt MIDI bytes", () => {
    const parsed = parseMidiFile(buildMinimalMidi());
    expect(parsed.ok).toBe(true);
    expect(parsed.bpm).toBe(100);
    expect(parsed.tracks.length).toBe(1);
    expect(parsed.tracks[0].name).toBe("Lead");
    expect(parsed.tracks[0].notes.map((n) => n.midi)).toEqual([40, 43, 47]);

    const song = midiTrackToSong(parsed, 0, "Test MIDI");
    expect(song.events.length).toBe(3);
    expect(song.events[0].midiPitches[0]).toBe(40);

    const bad = parseMidiFile(new Uint8Array([1, 2, 3, 4]).buffer);
    expect(bad.ok).toBe(false);
  });

  it("parses MusicXML with technical string/fret and fallback, rejecting invalid XML", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
    <score-partwise>
      <work><work-title>XML Walk</work-title></work>
      <part id="P1">
        <measure number="1">
          <attributes><divisions>1</divisions></attributes>
          <sound tempo="110"/>
          <note>
            <pitch><step>E</step><octave>2</octave></pitch>
            <duration>1</duration>
            <notations><technical><string>6</string><fret>0</fret></technical></notations>
          </note>
          <note>
            <pitch><step>G</step><octave>3</octave></pitch>
            <duration>1</duration>
          </note>
        </measure>
      </part>
    </score-partwise>`;

    const res = parseMusicXml(xml);
    expect(res.ok).toBe(true);
    expect(res.song?.title).toBe("XML Walk");
    expect(res.song?.bpm).toBe(110);
    expect(res.song?.events.length).toBe(2);
    expect(res.song?.events[0].stringIndex).toBe(0);
    expect(res.song?.events[0].fret).toBe(0);

    expect(parseMusicXml("<broken").ok).toBe(false);
  });

  it("transcribes first_riff.wav via real Rust WASM and emits 0 events on silence.wav", async () => {
    const wasmPath = resolve(process.cwd(), "public/wasm/fretforge_dsp.wasm");
    const riffPath = resolve(process.cwd(), "../../fixtures/v1/first_riff.wav");
    const silPath = resolve(process.cwd(), "../../fixtures/v1/silence.wav");

    const wasmBytes = readFileSync(wasmPath).buffer as ArrayBuffer;
    const riff = decodeWav16Mono(readFileSync(riffPath));
    const riffRes = await transcribeMonoSamplesWithWasm(
      wasmBytes,
      riff.samples,
      riff.sampleRate,
      440,
      "notes",
      "First Riff"
    );
    expect(riffRes.song.events.length).toBeGreaterThanOrEqual(7);
    expect(riffRes.song.events[0].midiPitches[0]).toBe(40);

    const sil = decodeWav16Mono(readFileSync(silPath));
    const silRes = await transcribeMonoSamplesWithWasm(
      readFileSync(wasmPath).buffer as ArrayBuffer,
      sil.samples,
      sil.sampleRate,
      440,
      "hybrid",
      "Silence"
    );
    expect(silRes.song.events.length).toBe(0);
  });

  it("extracts lead guitar solo, rhythm chords, and bass from full_band_solo.wav via Rust WASM", async () => {
    const wasmPath = resolve(process.cwd(), "public/wasm/fretforge_dsp.wasm");
    const fullBandPath = resolve(process.cwd(), "../../fixtures/v1/full_band_solo.wav");

    const wasmBytes = readFileSync(wasmPath).buffer as ArrayBuffer;
    const fullBand = decodeWav16Mono(readFileSync(fullBandPath));

    const leadRes = await transcribeMonoSamplesWithWasm(
      wasmBytes,
      fullBand.samples,
      fullBand.sampleRate,
      440,
      "notes",
      "Full Band Lead"
    );
    const soloPitches = leadRes.song.events.flatMap((e) => e.midiPitches);
    expect(leadRes.song.events.length).toBeGreaterThanOrEqual(6);
    expect(soloPitches.some((m) => m >= 62 && m <= 71)).toBe(true);

    const chordRes = await transcribeMonoSamplesWithWasm(
      wasmBytes,
      fullBand.samples,
      fullBand.sampleRate,
      440,
      "chords",
      "Full Band Chords"
    );
    expect(chordRes.song.events.length).toBeGreaterThanOrEqual(3);
    expect(chordRes.song.events.some((e) => e.kind === "chord")).toBe(true);

    const bassRes = await transcribeMonoSamplesWithWasm(
      wasmBytes,
      fullBand.samples,
      fullBand.sampleRate,
      440,
      "bass",
      "Full Band Bass"
    );
    expect(bassRes.song.events.length).toBeGreaterThan(0);
  });

  it("persists customSongs cleanly in profileStore", () => {
    window.localStorage.clear();
    const res = parseAsciiTab("e|--0--|\nB|--0--|\nG|--0--|\nD|--2--|\nA|--2--|\nE|--0--|", "Saved Em", 80);
    expect(res.ok).toBe(true);
    const p = createDefaultProfile();
    p.customSongs = [res.song!];
    saveProfileState(p);
    const loaded = loadProfileState();
    expect(loaded.customSongs.length).toBe(1);
    expect(loaded.customSongs[0].title).toBe("Saved Em");
  });

  it("parses and validates optional clip trim Start/End ranges cleanly (Unit 9)", () => {
    expect(parseTimeToSec("")).toBeNull();
    expect(parseTimeToSec("125")).toBe(125);
    expect(parseTimeToSec("2:05")).toBe(125);
    expect(parseTimeToSec("2:05.5")).toBeCloseTo(125.5, 4);
    expect(Number.isNaN(parseTimeToSec("abc"))).toBe(true);
    expect(Number.isNaN(parseTimeToSec("-5"))).toBe(true);
    expect(formatSecToMMSS(125)).toBe("2:05");

    expect(validateClipRange("", "", 293.5)).toEqual({ ok: true });
    expect(validateClipRange("2:05", "2:26", 293.5)).toEqual({
      ok: true,
      startSec: 125,
      endSec: 146,
    });
    expect(validateClipRange("5:00", "2:00", 293.5).ok).toBe(false);
    expect(validateClipRange("2:10", "2:05", 293.5).ok).toBe(false);
    expect(validateClipRange("abc", "2:26", 293.5).ok).toBe(false);
  });

  it("encodes multi-track SongDefinition to SMF MIDI and round-trips via parseMidiFile (Unit 9)", () => {
    const parsed = parseMidiFile(buildMinimalMidi());
    expect(parsed.ok).toBe(true);
    const baseSong = midiTrackToSong(parsed, 0, "Roundtrip Solo");
    baseSong.tracks = [
      {
        id: "lead",
        name: "Guitar Lead",
        role: "lead",
        events: baseSong.events,
      },
      {
        id: "bass",
        name: "Bass",
        role: "bass",
        events: [
          {
            ...baseSong.events[0],
            id: "b1",
            midiPitches: [40],
          },
        ],
      },
    ];

    const midiBytes = exportSongToMidiBytes(baseSong);
    const re = parseMidiFile(midiBytes.buffer as ArrayBuffer);
    expect(re.ok).toBe(true);
    expect(re.bpm).toBe(100);
    expect(re.tracks.length).toBe(2);
    expect(re.tracks[0].notes.map((n) => n.midi)).toEqual([40, 43, 47]);
    expect(re.tracks[1].notes.map((n) => n.midi)).toEqual([40]);
  });
});
