//! Unified FretForge DSP engine coordinating ring buffers, hop cadence, tuner, pitch, onset, and chord matching.

use crate::chord::{ChordAnalyzer, CHORD_WINDOW};
use crate::filters::PitchFilterChain;
use crate::onset::{OnsetTracker, HOP_SIZE};
use crate::pitch::{YinDetector, PITCH_WINDOW};
use crate::tuner::GuitarTuner;
use crate::types::{ChordReading, InputTelemetry, NoteEvent, PitchReading, TunerReading};

pub const SNAPSHOT_LEN: usize = 36;

pub struct FretForgeEngine {
    sample_rate: f32,
    samples_processed: u64,
    hop_acc: usize,
    hop_buf: [f32; HOP_SIZE],

    filters: PitchFilterChain,
    clean_ring: Vec<f32>,
    filt_ring: Vec<f32>,
    ring_pos: usize,
    clean_scratch: Vec<f32>,
    filt_scratch: Vec<f32>,

    yin: YinDetector,
    onset: OnsetTracker,
    tuner: GuitarTuner,
    chord: ChordAnalyzer,

    last_pitch: PitchReading,
    playback_gate_active: bool,
    snapshot: [f32; SNAPSHOT_LEN],
}

impl FretForgeEngine {
    pub fn new(sample_rate: f32) -> Self {
        let sr = sample_rate.max(8000.0);
        let mut engine = Self {
            sample_rate: sr,
            samples_processed: 0,
            hop_acc: 0,
            hop_buf: [0.0; HOP_SIZE],
            filters: PitchFilterChain::new(sr),
            clean_ring: vec![0.0; CHORD_WINDOW],
            filt_ring: vec![0.0; PITCH_WINDOW],
            ring_pos: 0,
            clean_scratch: vec![0.0; CHORD_WINDOW],
            filt_scratch: vec![0.0; PITCH_WINDOW],
            yin: YinDetector::new(sr),
            onset: OnsetTracker::new(sr),
            tuner: GuitarTuner::new(),
            chord: ChordAnalyzer::new(sr),
            last_pitch: PitchReading::default(),
            playback_gate_active: false,
            snapshot: [0.0; SNAPSHOT_LEN],
        };
        engine.sync_snapshot();
        engine
    }

    pub fn sample_rate(&self) -> f32 {
        self.sample_rate
    }

    pub fn clock_ms(&self) -> f64 {
        (self.samples_processed as f64) * 1000.0 / (self.sample_rate as f64)
    }

    pub fn set_a4_hz(&mut self, a4_hz: f32) {
        self.tuner.set_a4_hz(a4_hz);
        self.sync_snapshot();
    }

    pub fn set_target_string(&mut self, idx: i32) {
        self.tuner.set_target_string(idx);
        self.sync_snapshot();
    }

    pub fn set_expected_chord_mask(&mut self, mask: u16) {
        self.chord.set_expected_mask(mask);
        self.sync_snapshot();
    }

    pub fn set_playback_gate(&mut self, active: bool) {
        self.playback_gate_active = active;
        self.sync_snapshot();
    }

    pub fn start_calibration(&mut self, duration_ms: f32) {
        self.onset.start_calibration(duration_ms);
        self.sync_snapshot();
    }

    pub fn set_noise_floor_db(&mut self, db: f32) {
        self.onset.set_noise_floor_db(db);
        self.sync_snapshot();
    }

    pub fn pitch(&self) -> PitchReading {
        self.last_pitch
    }

    pub fn tuner(&self) -> TunerReading {
        self.tuner.reading()
    }

    pub fn note_event(&self) -> NoteEvent {
        self.onset.last_event()
    }

    pub fn chord(&self) -> ChordReading {
        self.chord.reading()
    }

    pub fn telemetry(&self) -> InputTelemetry {
        self.onset.telemetry()
    }

    pub fn snapshot(&self) -> &[f32; SNAPSHOT_LEN] {
        &self.snapshot
    }

    /// Processes incoming samples and returns the current NoteEvent sequence counter.
    pub fn push_samples(&mut self, samples: &[f32]) -> u32 {
        for &raw in samples {
            let safe = if raw.is_finite() {
                raw.clamp(-1.5, 1.5)
            } else {
                0.0
            };
            let (clean, filt) = self.filters.process(safe);
            self.clean_ring[self.ring_pos % CHORD_WINDOW] = clean;
            self.filt_ring[self.ring_pos % PITCH_WINDOW] = filt;
            self.ring_pos = self.ring_pos.wrapping_add(1);

            self.hop_buf[self.hop_acc] = clean;
            self.hop_acc += 1;
            self.samples_processed += 1;

            if self.hop_acc == HOP_SIZE {
                self.hop_acc = 0;
                self.process_hop();
            }
        }
        self.sync_snapshot();
        self.onset.last_event().seq
    }

    fn process_hop(&mut self) {
        let now_ms = self.clock_ms();

        // Linearize filtered + clean windows for YIN (oldest -> newest)
        let f_start = self.ring_pos % PITCH_WINDOW;
        let (f_tail, f_head) = self.filt_ring.split_at(f_start);
        self.filt_scratch[..f_head.len()].copy_from_slice(f_head);
        self.filt_scratch[f_head.len()..].copy_from_slice(f_tail);

        let c_start = self.ring_pos % CHORD_WINDOW;
        let (c_tail, c_head) = self.clean_ring.split_at(c_start);
        self.clean_scratch[..c_head.len()].copy_from_slice(c_head);
        self.clean_scratch[c_head.len()..].copy_from_slice(c_tail);

        // Most recent PITCH_WINDOW slice of clean_scratch
        let clean_tail = &self.clean_scratch[(CHORD_WINDOW - PITCH_WINDOW)..CHORD_WINDOW];
        let a4_hz = self.tuner.a4_hz();

        let pitch = self.yin.detect(&self.filt_scratch, clean_tail, a4_hz);
        self.last_pitch = pitch;

        let hop_copy = self.hop_buf;
        self.onset
            .process_hop(&hop_copy, &pitch, now_ms, self.playback_gate_active);

        let telem = self.onset.telemetry();
        let hop_ms = (HOP_SIZE as f32) * 1000.0 / self.sample_rate;

        self.tuner.update(
            &pitch,
            telem.signal_present,
            telem.clipping,
            hop_ms,
            self.playback_gate_active,
        );

        // Run chord analyzer every 2 hops (~10.7 ms) when an expected chord mask is configured
        if self.chord.expected_mask() != 0 && (self.samples_processed / HOP_SIZE as u64).is_multiple_of(2)
        {
            self.chord.analyze(
                &self.clean_scratch,
                a4_hz,
                telem.signal_present,
                telem.clipping,
                self.playback_gate_active,
            );
        }
    }

    fn sync_snapshot(&mut self) {
        let t = self.onset.telemetry();
        let p = self.last_pitch;
        let tu = self.tuner.reading();
        let ne = self.onset.last_event();
        let ch = self.chord.reading();

        self.snapshot[0] = t.rms_dbfs;
        self.snapshot[1] = t.peak;
        self.snapshot[2] = if t.clipping { 1.0 } else { 0.0 };
        self.snapshot[3] = t.noise_floor_dbfs;
        self.snapshot[4] = if t.calibrating { 1.0 } else { 0.0 };
        self.snapshot[5] = if t.signal_present { 1.0 } else { 0.0 };

        self.snapshot[6] = p.freq_hz;
        self.snapshot[7] = p.midi_float;
        self.snapshot[8] = p.nearest_midi as f32;
        self.snapshot[9] = p.cents;
        self.snapshot[10] = p.confidence;

        self.snapshot[11] = tu.detected_hz;
        self.snapshot[12] = tu.target_string_index as f32;
        self.snapshot[13] = tu.target_midi as f32;
        self.snapshot[14] = tu.cents;
        self.snapshot[15] = (tu.status as u8) as f32;
        self.snapshot[16] = tu.wrong_string_index as f32;
        self.snapshot[17] = tu.stable_ms;
        self.snapshot[18] = tu.confidence;

        self.snapshot[19] = ne.seq as f32;
        self.snapshot[20] = (ne.status as u8) as f32;
        self.snapshot[21] = ne.midi_pitch as f32;
        self.snapshot[22] = ne.freq_hz;
        self.snapshot[23] = ne.cents_off;
        self.snapshot[24] = ne.onset_ms as f32;
        self.snapshot[25] = ne.duration_ms as f32;
        self.snapshot[26] = ne.confidence;

        self.snapshot[27] = (ch.status as u8) as f32;
        self.snapshot[28] = ch.matched_mask as f32;
        self.snapshot[29] = ch.expected_mask as f32;
        self.snapshot[30] = ch.extra_mask as f32;
        self.snapshot[31] = ch.confidence;

        self.snapshot[32] = self.clock_ms() as f32;
        self.snapshot[33] = if self.playback_gate_active { 1.0 } else { 0.0 };
        self.snapshot[34] = t.calibration_progress;
        self.snapshot[35] = p.clarity;
    }
}
