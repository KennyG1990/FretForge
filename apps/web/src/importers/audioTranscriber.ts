import { sharedAudioEngine } from "../audio/audioEngine";
import { midiToNoteName, type ExpectedEvent, type SongDefinition } from "../types/contracts";
import { CHORD_CATALOG_24 } from "./fingeringOptimizer";

export type TranscribeModeSetting = "hybrid" | "notes" | "chords";
export type ChannelMixMode = "mono" | "sides";

interface WasmTranscribeExports {
  memory: WebAssembly.Memory;
  ff_alloc_f32: (len: number) => number;
  ff_free_f32: (ptr: number, len: number) => void;
  ff_transcribe_run: (
    samplesPtr: number,
    len: number,
    sampleRate: number,
    a4Hz: number,
    mode: number
  ) => number;
  ff_transcribe_bpm: (ptr: number) => number;
  ff_transcribe_event_count: (ptr: number) => number;
  ff_transcribe_events_ptr: (ptr: number) => number;
  ff_transcribe_destroy: (ptr: number) => void;
}

export interface TranscribeResult {
  song: SongDefinition;
  uncertainCount: number;
  durationSec: number;
}

export function mixBufferToChannelMode(
  buffer: AudioBuffer,
  channelMode: ChannelMixMode
): Float32Array {
  const len = buffer.length;
  const ch0 = buffer.getChannelData(0);
  if (buffer.numberOfChannels < 2) {
    return new Float32Array(ch0);
  }
  const ch1 = buffer.getChannelData(1);
  const out = new Float32Array(len);
  if (channelMode === "sides") {
    // Stereo sides (L - R) attenuates center-panned vocals, kick, snare, and bass in Suno/studio mixes
    for (let i = 0; i < len; i++) {
      out[i] = 0.5 * (ch0[i] - ch1[i]);
    }
  } else {
    for (let i = 0; i < len; i++) {
      out[i] = 0.5 * (ch0[i] + ch1[i]);
    }
  }
  return out;
}

export async function transcribeMonoSamplesWithWasm(
  wasmBytes: ArrayBuffer,
  samples: Float32Array,
  sampleRate: number,
  a4Hz: number,
  mode: TranscribeModeSetting,
  title: string
): Promise<TranscribeResult> {
  const { instance } = await WebAssembly.instantiate(wasmBytes, {});
  const exp = instance.exports as unknown as WasmTranscribeExports;

  const modeCode = mode === "notes" ? 1 : mode === "chords" ? 2 : 0;
  const inPtr = exp.ff_alloc_f32(samples.length);
  new Float32Array(exp.memory.buffer, inPtr, samples.length).set(samples);

  const outPtr = exp.ff_transcribe_run(inPtr, samples.length, sampleRate, a4Hz, modeCode);
  const bpm = Math.round(exp.ff_transcribe_bpm(outPtr)) || 90;
  const count = exp.ff_transcribe_event_count(outPtr);
  const evPtr = exp.ff_transcribe_events_ptr(outPtr);

  const stride = 7;
  const rawView =
    count > 0 ? new Float32Array(exp.memory.buffer, evPtr, count * stride) : new Float32Array(0);

  const events: ExpectedEvent[] = [];
  const chordNamesSet = new Set<string>();
  let uncertainCount = 0;

  for (let i = 0; i < count; i++) {
    const base = i * stride;
    const startBeat = Number(rawView[base].toFixed(2));
    const durationBeats = Number(Math.max(0.25, rawView[base + 1]).toFixed(2));
    const isChord = rawView[base + 2] >= 0.5;
    const valueId = Math.round(rawView[base + 3]);
    const stringIndex = Math.max(0, Math.min(5, Math.round(rawView[base + 4])));
    const fret = Math.max(0, Math.min(24, Math.round(rawView[base + 5])));
    const confidence = Number(rawView[base + 6].toFixed(2));
    const uncertain = confidence < 0.72;
    if (uncertain) uncertainCount += 1;

    if (isChord) {
      const ch = CHORD_CATALOG_24[valueId] ?? CHORD_CATALOG_24[0];
      chordNamesSet.add(ch.name);
      events.push({
        id: `aud-${i + 1}`,
        label: ch.name,
        kind: "chord",
        chordName: ch.name,
        chordMask: ch.mask,
        midiPitches: ch.midiPitches,
        stringIndex,
        fret: 0,
        startBeat,
        durationBeats,
        pitchToleranceCents: 55,
        timingWindowMs: 320,
        confidence,
        uncertain,
      });
    } else {
      events.push({
        id: `aud-${i + 1}`,
        label: midiToNoteName(valueId),
        kind: "note",
        midiPitches: [valueId],
        stringIndex,
        fret,
        startBeat,
        durationBeats,
        pitchToleranceCents: 50,
        timingWindowMs: 260,
        confidence,
        uncertain,
      });
    }
  }

  events.sort((a, b) => a.startBeat - b.startBeat);

  exp.ff_transcribe_destroy(outPtr);
  exp.ff_free_f32(inPtr, samples.length);

  const durationSec = samples.length / Math.max(8000, sampleRate);
  return {
    uncertainCount,
    durationSec,
    song: {
      id: `imported-audio-${Date.now()}`,
      title: title.trim() || "Transcribed Audio Track",
      artist: "User Audio Transcription",
      difficulty: 2,
      bpm,
      styleTag: "Audio-to-Tab (WASM)",
      description: `Offline full-song transcription (${events.length} events, ${uncertainCount} uncertain, ${Math.round(durationSec)}s).`,
      chordNames: Array.from(chordNamesSet),
      events,
      rightsMetadata: {
        author: "User Imported",
        license: "User-owned audio transcription",
        source: "user_imported",
        notes: "Transcribed offline via fretforge_dsp.wasm (FF-15); uncertain events marked.",
      },
    },
  };
}

let cachedWasmBytes: ArrayBuffer | null = null;

export async function transcribeAudioFile(
  file: File,
  channelMode: ChannelMixMode,
  mode: TranscribeModeSetting,
  a4Hz: number
): Promise<TranscribeResult & { audioBuffer: AudioBuffer }> {
  const arr = await file.arrayBuffer();
  const ctx = sharedAudioEngine.getAudioContext();
  const audioBuffer = await ctx.decodeAudioData(arr);

  if (!cachedWasmBytes) {
    const res = await fetch("/wasm/fretforge_dsp.wasm");
    if (!res.ok) throw new Error(`Failed to fetch fretforge_dsp.wasm (${res.status})`);
    cachedWasmBytes = await res.arrayBuffer();
  }

  const mono = mixBufferToChannelMode(audioBuffer, channelMode);
  const title = file.name.replace(/\.[^.]+$/, "");
  const result = await transcribeMonoSamplesWithWasm(
    cachedWasmBytes.slice(0),
    mono,
    audioBuffer.sampleRate,
    a4Hz,
    mode,
    title
  );

  return {
    ...result,
    audioBuffer,
  };
}
