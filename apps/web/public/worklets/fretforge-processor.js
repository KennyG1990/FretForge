// Real-time AudioWorkletProcessor running fretforge_dsp.wasm in the audio thread.
// Zero network calls, zero external JS imports, empty WASM import object {}.

class FretForgeProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.ready = false;
    this.wasm = null;
    this.enginePtr = 0;
    this.inPtr = 0;
    this.inCap = 512;
    this.snapPtr = 0;
    this.snapLen = 36;
    this.lastSeq = 0;
    this.blocksSincePost = 0;
    this.destroyed = false;

    this.port.onmessage = (event) => {
      this.handleMessage(event.data);
    };

    const wasmBytes = options?.processorOptions?.wasmBytes;
    if (wasmBytes) {
      this.initWasm(wasmBytes, options?.processorOptions?.initialConfig || {});
    } else {
      this.port.postMessage({ type: "error", message: "Missing wasmBytes in AudioWorklet processorOptions." });
    }
  }

  async initWasm(wasmBytes, cfg) {
    try {
      const { instance } = await WebAssembly.instantiate(wasmBytes, {});
      const exp = instance.exports;
      this.wasm = exp;
      this.enginePtr = exp.ff_engine_create(sampleRate);
      this.inPtr = exp.ff_alloc_f32(this.inCap);
      this.snapPtr = exp.ff_engine_snapshot_ptr(this.enginePtr);
      this.snapLen = exp.ff_engine_snapshot_len();

      if (typeof cfg.a4Hz === "number") {
        exp.ff_engine_set_a4_hz(this.enginePtr, cfg.a4Hz);
      }
      if (typeof cfg.targetString === "number") {
        exp.ff_engine_set_target_string(this.enginePtr, cfg.targetString);
      }
      if (typeof cfg.expectedChordMask === "number") {
        exp.ff_engine_set_expected_chord_mask(this.enginePtr, cfg.expectedChordMask);
      }
      if (typeof cfg.noiseFloorDb === "number") {
        exp.ff_engine_set_noise_floor_db(this.enginePtr, cfg.noiseFloorDb);
      }

      this.ready = true;
      this.port.postMessage({ type: "ready", sampleRate });
    } catch (err) {
      this.port.postMessage({
        type: "error",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  handleMessage(msg) {
    if (!msg || typeof msg !== "object") return;
    if (msg.type === "dispose") {
      this.destroyed = true;
      if (this.wasm && this.enginePtr) {
        this.wasm.ff_free_f32(this.inPtr, this.inCap);
        this.wasm.ff_engine_destroy(this.enginePtr);
        this.enginePtr = 0;
        this.ready = false;
      }
      return;
    }
    if (!this.ready || !this.wasm || !this.enginePtr) return;

    switch (msg.type) {
      case "setA4":
        this.wasm.ff_engine_set_a4_hz(this.enginePtr, Number(msg.a4Hz) || 440);
        break;
      case "setTargetString":
        this.wasm.ff_engine_set_target_string(this.enginePtr, Number.isFinite(msg.index) ? msg.index : -1);
        break;
      case "setExpectedChordMask":
        this.wasm.ff_engine_set_expected_chord_mask(this.enginePtr, Number(msg.mask) | 0);
        break;
      case "setPlaybackGate":
        this.wasm.ff_engine_set_playback_gate(this.enginePtr, msg.active ? 1 : 0);
        break;
      case "startCalibration":
        this.wasm.ff_engine_start_calibration(this.enginePtr, Number(msg.durationMs) || 1500);
        break;
      case "setNoiseFloorDb":
        this.wasm.ff_engine_set_noise_floor_db(this.enginePtr, Number(msg.db) || -58);
        break;
      default:
        break;
    }
  }

  process(inputs) {
    if (this.destroyed) return false;
    if (!this.ready || !this.wasm || !this.enginePtr) return true;

    const input = inputs[0];
    if (!input || input.length === 0 || !input[0] || input[0].length === 0) {
      return true;
    }

    const ch0 = input[0];
    const len = ch0.length;
    if (len > this.inCap) {
      this.wasm.ff_free_f32(this.inPtr, this.inCap);
      this.inCap = len;
      this.inPtr = this.wasm.ff_alloc_f32(this.inCap);
    }

    // Re-view wasm linear memory safely on every call in case memory grew
    const memIn = new Float32Array(this.wasm.memory.buffer, this.inPtr, len);
    memIn.set(ch0);

    const seq = this.wasm.ff_engine_push_samples(this.enginePtr, this.inPtr, len) >>> 0;
    this.blocksSincePost += 1;

    const seqChanged = seq !== this.lastSeq;
    // Post ~25 Hz (every 15 blocks of 128 @ 48kHz = 40 ms) or immediately on new NoteEvent
    if (seqChanged || this.blocksSincePost >= 15) {
      this.blocksSincePost = 0;
      const snapPtr = this.wasm.ff_engine_snapshot_ptr(this.enginePtr);
      const snap = new Float32Array(this.wasm.memory.buffer, snapPtr, this.snapLen);
      const clockMs = this.wasm.ff_engine_clock_ms(this.enginePtr);
      const onsetMs = this.wasm.ff_engine_note_onset_ms(this.enginePtr);

      const payload = {
        type: "snapshot",
        seqChanged,
        clockMs,
        telemetry: {
          rmsDbfs: snap[0],
          peak: snap[1],
          clipping: snap[2] > 0.5,
          noiseFloorDbfs: snap[3],
          calibrating: snap[4] > 0.5,
          signalPresent: snap[5] > 0.5,
          calibrationProgress: snap[34],
        },
        pitch: {
          freqHz: snap[6],
          midiFloat: snap[7],
          nearestMidi: Math.round(snap[8]),
          cents: snap[9],
          confidence: snap[10],
          clarity: snap[35],
        },
        tuner: {
          detectedHz: snap[11],
          targetStringIndex: Math.round(snap[12]),
          targetMidi: Math.round(snap[13]),
          cents: snap[14],
          status: Math.round(snap[15]),
          wrongStringIndex: Math.round(snap[16]),
          stableMs: snap[17],
          confidence: snap[18],
        },
        noteEvent: {
          seq: Math.round(snap[19]),
          status: Math.round(snap[20]),
          midiPitch: Math.round(snap[21]),
          freqHz: snap[22],
          centsOff: snap[23],
          onsetMs,
          durationMs: snap[25],
          confidence: snap[26],
        },
        chord: {
          status: Math.round(snap[27]),
          matchedMask: Math.round(snap[28]),
          expectedMask: Math.round(snap[29]),
          extraMask: Math.round(snap[30]),
          confidence: snap[31],
        },
        playbackGateActive: snap[33] > 0.5,
      };
      this.lastSeq = seq;
      this.port.postMessage(payload);
    }

    return true;
  }
}

registerProcessor("fretforge-processor", FretForgeProcessor);
