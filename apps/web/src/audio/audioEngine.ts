import type { EngineSnapshot, MicPermissionState } from "../types/contracts";

export type SnapshotListener = (snapshot: EngineSnapshot) => void;
export type StatusListener = (state: {
  permission: MicPermissionState;
  running: boolean;
  errorMessage: string | null;
  sampleRate: number;
  devices: MediaDeviceInfo[];
}) => void;

export class FretForgeAudioEngine {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private worklet: AudioWorkletNode | null = null;
  private silentSink: GainNode | null = null;

  private permission: MicPermissionState = "idle";
  private running = false;
  private errorMessage: string | null = null;
  private devices: MediaDeviceInfo[] = [];
  private snapshotListeners = new Set<SnapshotListener>();
  private statusListeners = new Set<StatusListener>();
  private playbackGateCount = 0;
  private cachedWasmBytes: ArrayBuffer | null = null;

  private config = {
    a4Hz: 440,
    targetString: -1,
    expectedChordMask: 0,
    noiseFloorDb: -58,
  };

  onSnapshot(listener: SnapshotListener): () => void {
    this.snapshotListeners.add(listener);
    return () => this.snapshotListeners.delete(listener);
  }

  onStatus(listener: StatusListener): () => void {
    this.statusListeners.add(listener);
    listener(this.getStatus());
    return () => this.statusListeners.delete(listener);
  }

  getStatus() {
    return {
      permission: this.permission,
      running: this.running,
      errorMessage: this.errorMessage,
      sampleRate: this.ctx?.sampleRate ?? 48000,
      devices: this.devices,
    };
  }

  getAudioContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx({ latencyHint: "interactive" });
    }
    return this.ctx;
  }

  async refreshDevices(): Promise<MediaDeviceInfo[]> {
    if (!navigator.mediaDevices?.enumerateDevices) return [];
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      this.devices = list.filter((d) => d.kind === "audioinput");
      this.emitStatus();
      return this.devices;
    } catch {
      return [];
    }
  }

  async start(deviceId?: string): Promise<boolean> {
    if (this.running && !deviceId) {
      if (this.ctx && this.ctx.state === "suspended") {
        await this.ctx.resume();
      }
      return true;
    }
    await this.stop();

    if (!navigator.mediaDevices?.getUserMedia) {
      this.permission = "error";
      this.errorMessage = "Browser microphone capture (getUserMedia) is unavailable in this environment.";
      this.emitStatus();
      return false;
    }

    this.permission = "requesting";
    this.errorMessage = null;
    this.emitStatus();

    try {
      const audioConstraint: MediaTrackConstraints = {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      };
      if (deviceId) {
        audioConstraint.deviceId = { exact: deviceId };
      }

      const stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraint, video: false });
      const ctx = this.getAudioContext();
      if (ctx.state === "suspended") {
        await ctx.resume();
      }

      if (!this.cachedWasmBytes) {
        const res = await fetch("/wasm/fretforge_dsp.wasm");
        if (!res.ok) {
          throw new Error(`Failed to fetch DSP WASM (${res.status})`);
        }
        this.cachedWasmBytes = await res.arrayBuffer();
      }

      await ctx.audioWorklet.addModule("/worklets/fretforge-processor.js");

      // Clone ArrayBuffer because postMessage to worklet transfers/clones it
      const wasmCopy = this.cachedWasmBytes.slice(0);
      const node = new AudioWorkletNode(ctx, "fretforge-processor", {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [1],
        processorOptions: {
          wasmBytes: wasmCopy,
          initialConfig: this.config,
        },
      });

      node.port.onmessage = (ev) => {
        const data = ev.data;
        if (!data) return;
        if (data.type === "snapshot") {
          for (const fn of this.snapshotListeners) {
            fn(data as EngineSnapshot);
          }
        } else if (data.type === "error") {
          this.errorMessage = data.message || "Audio DSP worklet error";
          this.emitStatus();
        }
      };

      const source = ctx.createMediaStreamSource(stream);
      // Connect through zero-gain sink so Chromium keeps the AudioWorklet graph active without speaker feedback
      const sink = ctx.createGain();
      sink.gain.value = 0;
      source.connect(node);
      node.connect(sink);
      sink.connect(ctx.destination);

      stream.getAudioTracks().forEach((track) => {
        track.onended = () => {
          this.running = false;
          this.errorMessage = "Microphone input interrupted or disconnected.";
          this.emitStatus();
        };
      });

      this.stream = stream;
      this.source = source;
      this.worklet = node;
      this.silentSink = sink;
      this.permission = "granted";
      this.running = true;
      this.errorMessage = null;
      this.emitStatus();
      void this.refreshDevices();
      return true;
    } catch (err) {
      const name = err instanceof DOMException ? err.name : "";
      if (name === "NotAllowedError" || name === "PermissionDeniedError") {
        this.permission = "denied";
        this.errorMessage =
          "Microphone permission was denied. You can still browse lessons, diagrams, and preview audio in non-scored mode.";
      } else {
        this.permission = "error";
        this.errorMessage = err instanceof Error ? err.message : "Could not start microphone input.";
      }
      this.running = false;
      this.emitStatus();
      return false;
    }
  }

  async stop(): Promise<void> {
    if (this.worklet) {
      try {
        this.worklet.port.postMessage({ type: "dispose" });
        this.worklet.disconnect();
      } catch {
        // Ignore cleanup errors
      }
      this.worklet = null;
    }
    if (this.source) {
      try {
        this.source.disconnect();
      } catch {
        // Ignore
      }
      this.source = null;
    }
    if (this.silentSink) {
      try {
        this.silentSink.disconnect();
      } catch {
        // Ignore
      }
      this.silentSink = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    this.running = false;
    this.emitStatus();
  }

  setA4Hz(a4Hz: number) {
    this.config.a4Hz = a4Hz;
    this.worklet?.port.postMessage({ type: "setA4", a4Hz });
  }

  setTargetString(index: number) {
    this.config.targetString = index;
    this.worklet?.port.postMessage({ type: "setTargetString", index });
  }

  setExpectedChordMask(mask: number) {
    this.config.expectedChordMask = mask;
    this.worklet?.port.postMessage({ type: "setExpectedChordMask", mask });
  }

  setNoiseFloorDb(db: number) {
    this.config.noiseFloorDb = db;
    this.worklet?.port.postMessage({ type: "setNoiseFloorDb", db });
  }

  startCalibration(durationMs = 1500) {
    this.worklet?.port.postMessage({ type: "startCalibration", durationMs });
  }

  pushPlaybackGate(active: boolean) {
    this.playbackGateCount = Math.max(0, this.playbackGateCount + (active ? 1 : -1));
    this.worklet?.port.postMessage({
      type: "setPlaybackGate",
      active: this.playbackGateCount > 0,
    });
  }

  isPlaybackGateActive(): boolean {
    return this.playbackGateCount > 0;
  }

  private emitStatus() {
    const s = this.getStatus();
    for (const fn of this.statusListeners) {
      fn(s);
    }
  }
}

export const sharedAudioEngine = new FretForgeAudioEngine();
