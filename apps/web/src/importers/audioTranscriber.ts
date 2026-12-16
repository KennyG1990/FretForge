import { sharedAudioEngine } from "../audio/audioEngine";
import {
  midiToNoteName,
  type ExpectedEvent,
  type SoloSection,
  type SongDefinition,
  type SongTrack,
} from "../types/contracts";
import { formatSecToMMSS } from "./clipRange";
import { CHORD_CATALOG_24 } from "./fingeringOptimizer";

export type TranscribeModeSetting = "hybrid" | "notes" | "chords" | "bass";
export type ChannelMixMode = "mono" | "sides";
export type SplitterChoice = "auto" | "roformer" | "demucs";
export type AudioInputType = "full_mix" | "guitar_stem";

export interface ClipTrimOptions {
  clipStartSec?: number;
  clipEndSec?: number;
  splitter?: SplitterChoice;
  inputType?: AudioInputType;
  hybrid?: boolean;
  a4Hz?: number;
}

export function inferAudioInputTypeFromFilename(filename: string): AudioInputType {
  if (/(?:no[-_\s]?guitar|guitar[-_\s]?muted)/i.test(filename)) {
    return "full_mix";
  }
  return /(?:^|[^a-z0-9])(?:guitar(?:[-_\s]?stem)?|stem[-_\s]?guitar|gtr)(?:$|[^a-z0-9])/i.test(
    filename
  )
    ? "guitar_stem"
    : "full_mix";
}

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
  detectedKey?: string | null;
  passes?: number;
  recoveredGapNotes?: number;
  coveragePct?: number;
  stemBuffers?: Record<string, AudioBuffer>;
  stemBlobs?: Record<string, Blob>;
  rawMidiUrl?: string;
}

export function sliceAudioBuffer(
  ctx: AudioContext,
  buffer: AudioBuffer,
  startSec?: number,
  endSec?: number
): AudioBuffer {
  const sr = buffer.sampleRate;
  const s0 = Math.max(0, Math.min(buffer.length - 1, Math.round((startSec ?? 0) * sr)));
  const s1 =
    endSec !== undefined
      ? Math.max(s0 + Math.round(sr * 0.5), Math.min(buffer.length, Math.round(endSec * sr)))
      : buffer.length;
  const len = Math.max(1, s1 - s0);
  const out = ctx.createBuffer(buffer.numberOfChannels, len, sr);
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    out.getChannelData(ch).set(buffer.getChannelData(ch).subarray(s0, s0 + len));
  }
  return out;
}

export function audioBufferToWavBlob(buffer: AudioBuffer): Blob {
  const chCount = buffer.numberOfChannels;
  const len = buffer.length;
  const sr = buffer.sampleRate;
  const dataBytes = len * chCount * 2;
  const ab = new ArrayBuffer(44 + dataBytes);
  const dv = new DataView(ab);
  const writeStr = (off: number, str: string) => {
    for (let i = 0; i < str.length; i++) dv.setUint8(off + i, str.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  dv.setUint32(4, 36 + dataBytes, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true);
  dv.setUint16(22, chCount, true);
  dv.setUint32(24, sr, true);
  dv.setUint32(28, sr * chCount * 2, true);
  dv.setUint16(32, chCount * 2, true);
  dv.setUint16(34, 16, true);
  writeStr(36, "data");
  dv.setUint32(40, dataBytes, true);

  let pos = 44;
  const chans = Array.from({ length: chCount }, (_, ch) => buffer.getChannelData(ch));
  for (let i = 0; i < len; i++) {
    for (let ch = 0; ch < chCount; ch++) {
      const clamped = Math.max(-1, Math.min(1, chans[ch][i]));
      dv.setInt16(pos, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
      pos += 2;
    }
  }
  return new Blob([ab], { type: "audio/wav" });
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

function computeActiveWindowCoveragePct(
  mono: Float32Array,
  sampleRate: number,
  bpm: number,
  events: ExpectedEvent[]
): number {
  const step = Math.max(1, Math.floor(sampleRate * 0.5));
  const beatSec = 60 / Math.max(30, bpm);
  const ranges = events.map((ev) => ({
    s: ev.startBeat * beatSec,
    e: (ev.startBeat + ev.durationBeats) * beatSec,
  }));
  let active = 0;
  let covered = 0;
  for (let pos = 0; pos + step <= mono.length; pos += step) {
    let sumSq = 0;
    for (let i = pos; i < pos + step; i++) {
      sumSq += mono[i] * mono[i];
    }
    const rms = Math.sqrt(sumSq / step);
    if (rms >= 0.015) {
      active += 1;
      const t0 = pos / sampleRate;
      const t1 = (pos + step) / sampleRate;
      if (ranges.some((r) => r.e >= t0 && r.s <= t1)) {
        covered += 1;
      }
    }
  }
  return active > 0 ? Number(((100 * covered) / active).toFixed(1)) : 100;
}

export async function transcribeAudioFileMultiTrackWasm(
  file: File,
  channelMode: ChannelMixMode,
  primaryMode: TranscribeModeSetting,
  a4Hz: number,
  passes = 1,
  options?: ClipTrimOptions
): Promise<TranscribeResult & { audioBuffer: AudioBuffer }> {
  const clampedPasses = Math.max(1, Math.min(5, Math.round(passes)));
  const arr = await file.arrayBuffer();
  const ctx = sharedAudioEngine.getAudioContext();
  const decodedBuffer = await ctx.decodeAudioData(arr);
  const hasClipTrim = options?.clipStartSec !== undefined || options?.clipEndSec !== undefined;
  const audioBuffer = hasClipTrim
    ? sliceAudioBuffer(ctx, decodedBuffer, options?.clipStartSec, options?.clipEndSec)
    : decodedBuffer;
  const savedBlob = hasClipTrim ? audioBufferToWavBlob(audioBuffer) : file;
  const wasmBytes = await ensureWasmBytes();

  const mono = mixBufferToChannelMode(audioBuffer, channelMode);
  const baseTitle = file.name.replace(/\.[^.]+$/, "");
  const clipEndLabel = options?.clipEndSec ?? decodedBuffer.duration;
  const title = hasClipTrim
    ? `${baseTitle} (${formatSecToMMSS(options?.clipStartSec ?? 0)}–${formatSecToMMSS(clipEndLabel)})`
    : baseTitle;

  const [leadRes, chordRes, bassRes] = await Promise.all([
    transcribeMonoSamplesWithWasm(wasmBytes.slice(0), mono, audioBuffer.sampleRate, a4Hz, "notes", title),
    transcribeMonoSamplesWithWasm(wasmBytes.slice(0), mono, audioBuffer.sampleRate, a4Hz, "chords", title),
    transcribeMonoSamplesWithWasm(wasmBytes.slice(0), mono, audioBuffer.sampleRate, a4Hz, "bass", title),
  ]);

  let leadEvents = [...leadRes.song.events];
  let leadUncertain = leadRes.uncertainCount;
  let recoveredGapNotes = 0;

  if (clampedPasses >= 2 && audioBuffer.numberOfChannels >= 2) {
    const altMode: ChannelMixMode = channelMode === "mono" ? "sides" : "mono";
    const altSamples = mixBufferToChannelMode(audioBuffer, altMode);
    const pass2Res = await transcribeMonoSamplesWithWasm(
      wasmBytes.slice(0),
      altSamples,
      audioBuffer.sampleRate,
      a4Hz,
      "notes",
      title
    );
    const existingBeats = leadEvents.map((e) => e.startBeat);
    for (const ev of pass2Res.song.events) {
      if (!existingBeats.some((b) => Math.abs(b - ev.startBeat) < 0.75)) {
        recoveredGapNotes += 1;
        leadUncertain += 1;
        leadEvents.push({
          ...ev,
          id: `aud-p2-${recoveredGapNotes}-${ev.id}`,
          confidence: Math.min(0.7, ev.confidence ?? 0.68),
          uncertain: true,
        });
      }
    }
    leadEvents.sort((a, b) => a.startBeat - b.startBeat);
  }

  const tracks: SongTrack[] = [];
  if (leadEvents.length > 0) {
    tracks.push({
      id: "lead",
      name: `Lead Guitar / Solo (${leadEvents.length})`,
      role: "lead",
      events: leadEvents,
      uncertainCount: leadUncertain,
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
  const coveragePct = computeActiveWindowCoveragePct(
    mono,
    audioBuffer.sampleRate,
    bpm,
    leadEvents.length > 0 ? leadEvents : activeEvents
  );

  return {
    uncertainCount: activeUncertain,
    durationSec: leadRes.durationSec,
    engineLabel:
      clampedPasses >= 2
        ? `Offline Rust WASM (HPSS Multi-Pass ×${clampedPasses})`
        : "Offline Rust WASM (HPSS Multi-Track)",
    passes: clampedPasses,
    recoveredGapNotes,
    coveragePct,
    audioBuffer,
    stemBuffers: { full: audioBuffer },
    stemBlobs: { full: savedBlob },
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
  splitter?: string;
  splitters?: string[];
  inputTypes?: string[];
  roformerReady?: boolean;
}> {
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 1600);
  try {
    const res = await fetch(`${AI_STUDIO_BASE_URL}/health`, { signal: ctrl.signal });
    if (!res.ok) return { ok: false };
    return (await res.json()) as {
      ok: boolean;
      engine?: string;
      device?: string;
      splitter?: string;
      splitters?: string[];
      inputTypes?: string[];
      roformerReady?: boolean;
    };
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
  detectedKey?: string | null;
  durationSec: number;
  elapsedSec?: number;
  passes?: number;
  inputType?: AudioInputType | "hybrid";
  splitter?: string;
  recoveredGapNotes?: number;
  guitarCoveragePct?: number;
  engine: string;
  soloSections?: SoloSection[];
  midiUrl?: string | null;
  stems: Record<string, string>;
  tracks: SongTrack[];
  error?: string;
}

// Both passes use clip-relative seconds. Keep one beat clock in the saved song.
export function alignChordEvents(events: ExpectedEvent[], sourceBpm: number, songBpm: number): ExpectedEvent[] {
  if (!(sourceBpm > 0 && songBpm > 0 && Number.isFinite(songBpm / sourceBpm))) {
    throw new Error("Invalid chord or song tempo.");
  }
  const scale = songBpm / sourceBpm;
  return events.map((event) => ({
    ...event,
    startBeat: event.startBeat * scale,
    durationBeats: event.durationBeats * scale,
  }));
}

export async function transcribeAudioFileWithAiStudio(
  file: File,
  passes = 1,
  options?: ClipTrimOptions
): Promise<TranscribeResult & { audioBuffer: AudioBuffer }> {
  const clampedPasses = Math.max(1, Math.min(5, Math.round(passes)));
  const raw = await file.arrayBuffer();
  const headers: Record<string, string> = {
    "Content-Type": "application/octet-stream",
    "X-Filename": encodeURIComponent(file.name),
    "X-Passes": String(clampedPasses),
  };
  if (options?.clipStartSec !== undefined && Number.isFinite(options.clipStartSec)) {
    headers["X-Clip-Start"] = String(options.clipStartSec);
  }
  if (options?.clipEndSec !== undefined && Number.isFinite(options.clipEndSec)) {
    headers["X-Clip-End"] = String(options.clipEndSec);
  }
  if (options?.splitter) {
    headers["X-Splitter"] = options.splitter;
  }
  const hybrid = options?.hybrid && options.inputType !== "guitar_stem";
  if (hybrid) {
    headers["X-Input-Type"] = "hybrid";
  } else if (options?.inputType) {
    headers["X-Input-Type"] = options.inputType;
  }

  const res = await fetch(`${AI_STUDIO_BASE_URL}/api/separate-and-transcribe`, {
    method: "POST",
    headers,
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
  if (hybrid && data.inputType !== "hybrid") {
    throw new Error("This server cannot run Hybrid. Restart FretForge with the updated local AI Studio.");
  }
  let mixBuffer: AudioBuffer | undefined;
  let mixBlob: Blob | undefined;
  if (hybrid) {
    try {
      const ctx = sharedAudioEngine.getAudioContext();
      const decoded = await ctx.decodeAudioData(raw.slice(0));
      const trim = options.clipStartSec !== undefined || options.clipEndSec !== undefined;
      mixBuffer = trim ? sliceAudioBuffer(ctx, decoded, options.clipStartSec, options.clipEndSec) : decoded;
      mixBlob = trim ? audioBufferToWavBlob(mixBuffer) : file;
      if (data.tracks.length) {
        const result = await transcribeMonoSamplesWithWasm(
          await ensureWasmBytes(), mixBufferToChannelMode(mixBuffer, "mono"),
          mixBuffer.sampleRate, options.a4Hz ?? 440, "chords", file.name
        );
        if (result.song.events.length) {
          const events = alignChordEvents(result.song.events, result.song.bpm, data.bpm);
          data.tracks = data.tracks.filter((t) => t.role !== "chords");
          data.tracks.push({
            id: "chords", name: `Rhythm Chords (WASM · ${events.length})`, role: "chords", events,
            uncertainCount: result.uncertainCount, stemKey: "full",
          });
          data.engine += " + WASM chords";
        }
      }
    } catch {
      // FFmpeg may decode a format the browser cannot. The sidecar already
      // returned a clip-relative full WAV and its own independent chords.
      data.engine += " · browser pass unavailable, using local server chords";
    }
  }
  const stemBlobs: Record<string, Blob> = {};
  for (const [key, relUrl] of Object.entries(data.stems ?? {})) {
    if (key === "full" && mixBlob) continue;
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
  if (mixBuffer && mixBlob) {
    stemBuffers.full = mixBuffer;
    stemBlobs.full = mixBlob;
  }
  const fullBuf = stemBuffers.full ?? stemBuffers.guitar ?? Object.values(stemBuffers)[0];
  if (hybrid && data.tracks.length && !stemBuffers.full) {
    throw new Error("The full-mix audio could not be restored. Check the local server and retry.");
  }
  if (!fullBuf) {
    const decodedFallback = await sharedAudioEngine.getAudioContext().decodeAudioData(raw.slice(0));
    stemBuffers.full = decodedFallback;
    stemBlobs.full = file;
  }

  const tracks = data.tracks ?? [];
  const active =
    (hybrid ? tracks.find((t) => t.role === "solo_only") : undefined) ??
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
    detectedKey: data.detectedKey ?? null,
    passes: data.passes ?? clampedPasses,
    recoveredGapNotes: data.recoveredGapNotes ?? 0,
    coveragePct: data.guitarCoveragePct,
    audioBuffer: stemBuffers.lead_solo ?? stemBuffers.guitar ?? stemBuffers.full ?? Object.values(stemBuffers)[0],
    stemBuffers,
    stemBlobs,
    rawMidiUrl: !hybrid && data.midiUrl ? `${AI_STUDIO_BASE_URL}${data.midiUrl}` : undefined,
    song: {
      id: `imported-ai-${Date.now()}`,
      title: data.title || file.name.replace(/\.[^.]+$/, ""),
      artist: hybrid ? "Hybrid Guitar Studio" :
        data.inputType === "guitar_stem"
          ? `Direct Guitar Stem (${data.engine})`
          : `Local AI 6-Stem Studio (${data.engine})`,
      difficulty: 2,
      bpm: data.bpm || 90,
      styleTag: hybrid ? "Hybrid · Guitar + rhythm" :
        data.inputType === "guitar_stem"
          ? `Direct Guitar Stem · ${tracks.length} track(s)`
          : `AI 6-Stem · ${tracks.length} track(s)`,
      description: `Separated locally with ${data.engine} (${tracks.map((t) => t.name).join(" · ")}).`,
      chordNames,
      events: active?.events ?? [],
      tracks,
      activeTrackId: active?.id,
      soloSections: data.soloSections ?? [],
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
