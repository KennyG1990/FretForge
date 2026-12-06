import { sharedAudioEngine } from "../audio/audioEngine";
import {
  midiToNoteName,
  type ExpectedEvent,
  type SongDefinition,
  type SongTrack,
} from "../types/contracts";
import { CHORD_CATALOG_24 } from "./fingeringOptimizer";

export type TranscribeModeSetting = "hybrid" | "notes" | "chords" | "bass";
export type ChannelMixMode = "mono" | "sides";

export const AI_STUDIO_BASE_URL = "http://127.0.0.1:4174";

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
  engineLabel?: string;
  stemBuffers?: Record<string, AudioBuffer>;
  stemBlobs?: Record<string, Blob>;
}

export async function decodeStemBlobsToBuffers(
  blobs: Record<string, Blob>
): Promise<Record<string, AudioBuffer>> {
  const ctx = sharedAudioEngine.getAudioContext();
  const out: Record<string, AudioBuffer> = {};
  for (const [key, blob] of Object.entries(blobs)) {
    try {
      const arr = await blob.arrayBuffer();
      out[key] = await ctx.decodeAudioData(arr);
    } catch {
      // Skip corrupted/unsupported stem blob gracefully
    }
  }
  return out;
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

  const modeCode =
    mode === "notes" ? 1 : mode === "chords" ? 2 : mode === "bass" ? 3 : 0;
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
        id: `aud-${mode}-${i + 1}`,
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
        id: `aud-${mode}-${i + 1}`,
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
    engineLabel: "Offline Rust WASM (HPSS)",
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

async function ensureWasmBytes(): Promise<ArrayBuffer> {
  if (!cachedWasmBytes) {
    const res = await fetch("/wasm/fretforge_dsp.wasm");
    if (!res.ok) throw new Error(`Failed to fetch fretforge_dsp.wasm (${res.status})`);
    cachedWasmBytes = await res.arrayBuffer();
  }
  return cachedWasmBytes;
}

export async function transcribeAudioFileMultiTrackWasm(
  file: File,
  channelMode: ChannelMixMode,
  primaryMode: TranscribeModeSetting,
  a4Hz: number
): Promise<TranscribeResult & { audioBuffer: AudioBuffer }> {
  const arr = await file.arrayBuffer();
  const ctx = sharedAudioEngine.getAudioContext();
  const audioBuffer = await ctx.decodeAudioData(arr);
  const wasmBytes = await ensureWasmBytes();

  const mono = mixBufferToChannelMode(audioBuffer, channelMode);
  const title = file.name.replace(/\.[^.]+$/, "");

  const [leadRes, chordRes, bassRes] = await Promise.all([
    transcribeMonoSamplesWithWasm(wasmBytes.slice(0), mono, audioBuffer.sampleRate, a4Hz, "notes", title),
    transcribeMonoSamplesWithWasm(wasmBytes.slice(0), mono, audioBuffer.sampleRate, a4Hz, "chords", title),
    transcribeMonoSamplesWithWasm(wasmBytes.slice(0), mono, audioBuffer.sampleRate, a4Hz, "bass", title),
  ]);

  const tracks: SongTrack[] = [];
  if (leadRes.song.events.length > 0) {
    tracks.push({
      id: "lead",
      name: `Lead Guitar / Solo (${leadRes.song.events.length})`,
      role: "lead",
      events: leadRes.song.events,
      uncertainCount: leadRes.uncertainCount,
      stemKey: "full",
    });
  }
  if (chordRes.song.events.length > 0) {
    tracks.push({
      id: "chords",
      name: `Rhythm Chords (${chordRes.song.events.length})`,
      role: "chords",
      events: chordRes.song.events,
      uncertainCount: chordRes.uncertainCount,
      stemKey: "full",
    });
  }
  if (bassRes.song.events.length > 0) {
    tracks.push({
      id: "bass",
      name: `Bass Line (${bassRes.song.events.length})`,
      role: "bass",
      events: bassRes.song.events,
      uncertainCount: bassRes.uncertainCount,
      stemKey: "full",
    });
  }

  let active = tracks[0] ?? null;
  if (primaryMode === "chords") {
    active = tracks.find((t) => t.id === "chords") ?? active;
  } else if (primaryMode === "bass") {
    active = tracks.find((t) => t.id === "bass") ?? active;
  } else {
    active = tracks.find((t) => t.id === "lead") ?? active;
  }

  const bpm = leadRes.song.bpm || chordRes.song.bpm || 90;
  const activeEvents = active ? active.events : [];
  const activeUncertain = active?.uncertainCount ?? 0;

  return {
    uncertainCount: activeUncertain,
    durationSec: leadRes.durationSec,
    engineLabel: "Offline Rust WASM (HPSS Multi-Track)",
    audioBuffer,
    stemBuffers: { full: audioBuffer },
    stemBlobs: { full: file },
    song: {
      id: `imported-audio-${Date.now()}`,
      title: title || "Transcribed Song",
      artist: "Offline Multi-Track WASM",
      difficulty: 2,
      bpm,
      styleTag: `WASM HPSS · ${tracks.length} track(s)`,
      description: `Offline HPSS multi-track transcription (${tracks.map((t) => t.name).join(" · ")}).`,
      chordNames: chordRes.song.chordNames,
      events: activeEvents,
      tracks,
      activeTrackId: active?.id,
      availableStems: ["full"],
      rightsMetadata: {
        author: "User Imported",
        license: "User-owned audio transcription",
        source: "user_imported",
        notes: "Separated offline in Rust WASM (STFT HPSS + harmonic comb + 24-chord chroma).",
      },
    },
  };
}

export async function transcribeAudioFile(
  file: File,
  channelMode: ChannelMixMode,
  mode: TranscribeModeSetting,
  a4Hz: number
): Promise<TranscribeResult & { audioBuffer: AudioBuffer }> {
  return transcribeAudioFileMultiTrackWasm(file, channelMode, mode, a4Hz);
}

export async function checkAiStudioHealth(): Promise<{
  ok: boolean;
  engine?: string;
  device?: string;
}> {
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 1600);
  try {
    const res = await fetch(`${AI_STUDIO_BASE_URL}/health`, { signal: ctrl.signal });
    if (!res.ok) return { ok: false };
    return (await res.json()) as { ok: boolean; engine?: string; device?: string };
  } catch {
    return { ok: false };
  } finally {
    window.clearTimeout(timer);
  }
}

interface AiServerResponse {
  jobId: string;
  title: string;
  bpm: number;
  durationSec: number;
  elapsedSec?: number;
  engine: string;
  stems: Record<string, string>;
  tracks: SongTrack[];
  error?: string;
}

export async function transcribeAudioFileWithAiStudio(
  file: File
): Promise<TranscribeResult & { audioBuffer: AudioBuffer }> {
  const raw = await file.arrayBuffer();
  const res = await fetch(`${AI_STUDIO_BASE_URL}/api/separate-and-transcribe`, {
    method: "POST",
    headers: {
      "Content-Type": "application/octet-stream",
      "X-Filename": encodeURIComponent(file.name),
    },
    body: raw,
  });

  if (!res.ok) {
    let detail = `AI Studio returned HTTP ${res.status}`;
    try {
      const errJson = (await res.json()) as { error?: string };
      if (errJson.error) detail = errJson.error;
    } catch {
      // Keep status message
    }
    throw new Error(detail);
  }

  const data = (await res.json()) as AiServerResponse;
  const stemBlobs: Record<string, Blob> = {};
  for (const [key, relUrl] of Object.entries(data.stems ?? {})) {
    try {
      const sRes = await fetch(`${AI_STUDIO_BASE_URL}${relUrl}`);
      if (sRes.ok) {
        stemBlobs[key] = await sRes.blob();
      }
    } catch {
      // Skip unreachable stem
    }
  }

  const stemBuffers = await decodeStemBlobsToBuffers(stemBlobs);
  const fullBuf = stemBuffers.full ?? stemBuffers.guitar ?? Object.values(stemBuffers)[0];
  if (!fullBuf) {
    const decodedFallback = await sharedAudioEngine.getAudioContext().decodeAudioData(raw.slice(0));
    stemBuffers.full = decodedFallback;
    stemBlobs.full = file;
  }

  const tracks = data.tracks ?? [];
  const active =
    tracks.find((t) => t.role === "lead") ??
    tracks.find((t) => t.role === "poly_guitar") ??
    tracks[0];
  const chordsTrack = tracks.find((t) => t.role === "chords");
  const chordNames = chordsTrack
    ? Array.from(
        new Set(chordsTrack.events.map((e) => e.chordName || e.label).filter(Boolean))
      )
    : [];

  return {
    uncertainCount: active?.uncertainCount ?? 0,
    durationSec: data.durationSec,
    engineLabel: data.engine,
    audioBuffer: stemBuffers.guitar ?? stemBuffers.full ?? Object.values(stemBuffers)[0],
    stemBuffers,
    stemBlobs,
    song: {
      id: `imported-ai-${Date.now()}`,
      title: data.title || file.name.replace(/\.[^.]+$/, ""),
      artist: "Local AI 6-Stem Studio (Demucs + Basic Pitch)",
      difficulty: 2,
      bpm: data.bpm || 90,
      styleTag: `AI 6-Stem · ${tracks.length} track(s)`,
      description: `Separated locally with htdemucs_6s + Basic Pitch (${tracks.map((t) => t.name).join(" · ")}).`,
      chordNames,
      events: active?.events ?? [],
      tracks,
      activeTrackId: active?.id,
      availableStems: Object.keys(stemBlobs),
      rightsMetadata: {
        author: "User Imported",
        license: "User-owned local AI stem transcription",
        source: "user_imported",
        notes: `Separated locally via ${data.engine}.`,
      },
    },
  };
}
