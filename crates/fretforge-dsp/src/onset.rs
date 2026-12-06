//! Onset detection, RMS/clipping telemetry, noise-floor calibration, and pitch-confirmed NoteEvent stream.

use crate::types::{InputTelemetry, NoteEvent, NoteEventStatus, PitchReading};

pub const HOP_SIZE: usize = 256;
const DEFAULT_NOISE_FLOOR_DB: f32 = -58.0;
const GATE_MARGIN_DB: f32 = 9.0;
const MIN_GATE_DB: f32 = -50.0;
const ONSET_FLUX_DB: f32 = 5.5;
const REFRACTORY_MS: f64 = 60.0;
const SETTLE_MS: f64 = 25.0; // Allow fresh attack to fill YIN window before confirming pitch
const MAX_WAIT_AFTER_ONSET_MS: f64 = 110.0;
const RELEASE_DROP_DB: f32 = 20.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum TrackState {
    Idle,
    Settling,
    Active,
}

pub struct OnsetTracker {
    sample_rate: f32,
    hop_ms: f64,
    noise_floor_db: f32,
    prev_rms_db: f32,
    smooth_rms_db: f32,
    calibrating: bool,
    cal_target_hops: usize,
    cal_samples: Vec<f32>,

    state: TrackState,
    onset_time_ms: f64,
    last_onset_ms: f64,
    active_peak_db: f32,
    active_midi: i32,
    active_freq_hz: f32,
    active_cents: f32,
    active_conf: f32,

    confirm_midi: i32,
    confirm_streak: u8,
    uncertain_streak: u8,
    legato_midi: i32,
    legato_streak: u8,

    clip_hops: u32,
    seq: u32,
    last_event: NoteEvent,
    telemetry: InputTelemetry,
}

impl OnsetTracker {
    pub fn new(sample_rate: f32) -> Self {
        let sr = sample_rate.max(8000.0);
        let hop_ms = (HOP_SIZE as f64) * 1000.0 / (sr as f64);
        Self {
            sample_rate: sr,
            hop_ms,
            noise_floor_db: DEFAULT_NOISE_FLOOR_DB,
            prev_rms_db: -96.0,
            smooth_rms_db: -96.0,
            calibrating: false,
            cal_target_hops: 0,
            cal_samples: Vec::new(),
            state: TrackState::Idle,
            onset_time_ms: 0.0,
            last_onset_ms: -1000.0,
            active_peak_db: -96.0,
            active_midi: -1,
            active_freq_hz: 0.0,
            active_cents: 0.0,
            active_conf: 0.0,
            confirm_midi: -1,
            confirm_streak: 0,
            uncertain_streak: 0,
            legato_midi: -1,
            legato_streak: 0,
            clip_hops: 0,
            seq: 0,
            last_event: NoteEvent::default(),
            telemetry: InputTelemetry {
                noise_floor_dbfs: DEFAULT_NOISE_FLOOR_DB,
                ..InputTelemetry::default()
            },
        }
    }

    pub fn set_noise_floor_db(&mut self, db: f32) {
        self.noise_floor_db = db.clamp(-70.0, -25.0);
        self.telemetry.noise_floor_dbfs = self.noise_floor_db;
    }

    pub fn start_calibration(&mut self, duration_ms: f32) {
        let hops = ((duration_ms.max(200.0) as f64) / self.hop_ms).round() as usize;
        self.cal_target_hops = hops.max(4);
        self.cal_samples.clear();
        self.calibrating = true;
        self.state = TrackState::Idle;
        self.telemetry.calibrating = true;
        self.telemetry.calibration_progress = 0.0;
    }

    #[inline]
    pub fn gate_db(&self) -> f32 {
        (self.noise_floor_db + GATE_MARGIN_DB).max(MIN_GATE_DB)
    }

    pub fn telemetry(&self) -> InputTelemetry {
        self.telemetry
    }

    pub fn last_event(&self) -> NoteEvent {
        self.last_event
    }

    pub fn process_hop(
        &mut self,
        hop: &[f32],
        pitch: &PitchReading,
        clock_ms: f64,
        playback_gate_active: bool,
    ) {
        let mut sum_sq = 0.0_f32;
        let mut peak = 0.0_f32;
        let mut clipped_count = 0_usize;
        for &s in hop {
            let a = s.abs();
            sum_sq += s * s;
            if a > peak {
                peak = a;
            }
            if a >= 0.985 {
                clipped_count += 1;
            }
        }
        let rms = (sum_sq / (hop.len().max(1) as f32)).sqrt();
        let rms_db = if rms > 1e-6 {
            20.0 * rms.log10()
        } else {
            -96.0
        };

        let hop_clipping = peak >= 0.985 || clipped_count >= 2;
        if hop_clipping {
            self.clip_hops = (self.clip_hops + 2).min(12);
        } else {
            self.clip_hops = self.clip_hops.saturating_sub(1);
        }
        let severe_clipping = clipped_count >= (hop.len() / 16).max(4);

        if self.calibrating {
            self.cal_samples.push(rms_db);
            let done = self.cal_samples.len();
            self.telemetry.rms_dbfs = rms_db;
            self.telemetry.peak = peak;
            self.telemetry.clipping = self.clip_hops > 0;
            self.telemetry.calibrating = true;
            self.telemetry.calibration_progress =
                (done as f32 / self.cal_target_hops as f32).clamp(0.0, 1.0);
            self.telemetry.signal_present = false;

            if done >= self.cal_target_hops {
                self.cal_samples.sort_by(|a, b| a.total_cmp(b));
                let median = self.cal_samples[done / 2];
                // Add slight floor margin for room peaks
                self.noise_floor_db = (median + 3.0).clamp(-65.0, -28.0);
                self.calibrating = false;
                self.telemetry.calibrating = false;
                self.telemetry.calibration_progress = 1.0;
                self.telemetry.noise_floor_dbfs = self.noise_floor_db;
            }
            self.prev_rms_db = rms_db;
            self.smooth_rms_db = rms_db;
            return;
        }

        let gate = self.gate_db();
        let signal_present = rms_db >= gate;

        self.telemetry = InputTelemetry {
            rms_dbfs: rms_db,
            peak,
            clipping: self.clip_hops > 0,
            noise_floor_dbfs: self.noise_floor_db,
            calibrating: false,
            calibration_progress: 1.0,
            signal_present,
        };

        if playback_gate_active {
            // Do not emit learner note events while app playback is sounding
            self.prev_rms_db = rms_db;
            self.smooth_rms_db = 0.7 * self.smooth_rms_db + 0.3 * rms_db;
            return;
        }

        let rise_vs_smooth = rms_db - self.smooth_rms_db;
        let rise_vs_prev = rms_db - self.prev_rms_db;
        let onset_spike = signal_present
            && (clock_ms - self.last_onset_ms) >= REFRACTORY_MS
            && ((rise_vs_smooth >= ONSET_FLUX_DB && rise_vs_prev >= 3.0)
                || (self.state == TrackState::Idle && rms_db >= gate + 2.0));

        if onset_spike {
            // If an earlier note was active, emit its release first
            if self.state == TrackState::Active && self.active_midi >= 0 {
                self.emit_release(clock_ms);
            }
            self.state = TrackState::Settling;
            self.onset_time_ms = clock_ms;
            self.last_onset_ms = clock_ms;
            self.active_peak_db = rms_db;
            self.confirm_midi = -1;
            self.confirm_streak = 0;
            self.uncertain_streak = 0;
            self.legato_midi = -1;
            self.legato_streak = 0;
        } else {
            match self.state {
                TrackState::Idle => {
                    // Fallback: sustained tonal entry without sharp transient
                    if signal_present && !severe_clipping && pitch.confidence >= 0.84 && pitch.nearest_midi > 0
                    {
                        self.state = TrackState::Settling;
                        self.onset_time_ms = (clock_ms - self.hop_ms).max(0.0);
                        self.last_onset_ms = self.onset_time_ms;
                        self.active_peak_db = rms_db;
                        self.confirm_midi = pitch.nearest_midi;
                        self.confirm_streak = 1;
                        self.uncertain_streak = 0;
                    }
                }
                TrackState::Settling => {
                    if rms_db > self.active_peak_db {
                        self.active_peak_db = rms_db;
                    }
                    let elapsed = clock_ms - self.onset_time_ms;
                    if !signal_present && elapsed > 25.0 {
                        self.state = TrackState::Idle;
                    } else if elapsed >= SETTLE_MS {
                        if !severe_clipping && pitch.confidence >= 0.76 && pitch.nearest_midi > 0 {
                            if pitch.nearest_midi == self.confirm_midi {
                                self.confirm_streak += 1;
                            } else {
                                self.confirm_midi = pitch.nearest_midi;
                                self.confirm_streak = 1;
                            }
                            self.uncertain_streak = 0;

                            if self.confirm_streak >= 2 {
                                self.seq = self.seq.wrapping_add(1);
                                self.active_midi = pitch.nearest_midi;
                                self.active_freq_hz = pitch.freq_hz;
                                self.active_cents = pitch.cents;
                                self.active_conf = pitch.confidence;
                                self.state = TrackState::Active;
                                self.last_event = NoteEvent {
                                    seq: self.seq,
                                    midi_pitch: pitch.nearest_midi,
                                    freq_hz: pitch.freq_hz,
                                    cents_off: pitch.cents,
                                    onset_ms: self.onset_time_ms,
                                    duration_ms: clock_ms - self.onset_time_ms,
                                    confidence: pitch.confidence,
                                    status: NoteEventStatus::Confirmed,
                                };
                            }
                        } else {
                            self.uncertain_streak += 1;
                            if elapsed >= MAX_WAIT_AFTER_ONSET_MS || self.uncertain_streak >= 15 {
                                self.seq = self.seq.wrapping_add(1);
                                self.active_midi = -1;
                                self.state = TrackState::Active;
                                self.last_event = NoteEvent {
                                    seq: self.seq,
                                    midi_pitch: -1,
                                    freq_hz: 0.0,
                                    cents_off: 0.0,
                                    onset_ms: self.onset_time_ms,
                                    duration_ms: clock_ms - self.onset_time_ms,
                                    confidence: pitch.confidence.min(0.49),
                                    status: NoteEventStatus::Uncertain,
                                };
                            }
                        }
                    }
                }
                TrackState::Active => {
                    if rms_db > self.active_peak_db {
                        self.active_peak_db = rms_db;
                    }
                    let decayed = !signal_present || (self.active_peak_db - rms_db) >= RELEASE_DROP_DB;
                    if decayed {
                        if self.active_midi >= 0 {
                            self.emit_release(clock_ms);
                        }
                        self.state = TrackState::Idle;
                        self.active_midi = -1;
                    } else if !severe_clipping
                        && self.active_midi >= 0
                        && pitch.confidence >= 0.85
                        && pitch.nearest_midi > 0
                        && pitch.nearest_midi != self.active_midi
                        && (clock_ms - self.last_onset_ms) >= REFRACTORY_MS
                    {
                        // Legato / hammer-on / new note on same ring
                        if pitch.nearest_midi == self.legato_midi {
                            self.legato_streak += 1;
                        } else {
                            self.legato_midi = pitch.nearest_midi;
                            self.legato_streak = 1;
                        }
                        if self.legato_streak >= 4 {
                            self.emit_release(clock_ms);
                            self.onset_time_ms = clock_ms - (3.0 * self.hop_ms);
                            self.last_onset_ms = self.onset_time_ms;
                            self.active_peak_db = rms_db;
                            self.active_midi = pitch.nearest_midi;
                            self.active_freq_hz = pitch.freq_hz;
                            self.active_cents = pitch.cents;
                            self.active_conf = pitch.confidence;
                            self.legato_streak = 0;
                            self.seq = self.seq.wrapping_add(1);
                            self.last_event = NoteEvent {
                                seq: self.seq,
                                midi_pitch: pitch.nearest_midi,
                                freq_hz: pitch.freq_hz,
                                cents_off: pitch.cents,
                                onset_ms: self.onset_time_ms,
                                duration_ms: clock_ms - self.onset_time_ms,
                                confidence: pitch.confidence,
                                status: NoteEventStatus::Confirmed,
                            };
                        }
                    } else {
                        self.legato_streak = 0;
                    }
                }
            }
        }

        self.prev_rms_db = rms_db;
        self.smooth_rms_db = 0.82 * self.smooth_rms_db + 0.18 * rms_db;
    }

    fn emit_release(&mut self, clock_ms: f64) {
        self.seq = self.seq.wrapping_add(1);
        self.last_event = NoteEvent {
            seq: self.seq,
            midi_pitch: self.active_midi,
            freq_hz: self.active_freq_hz,
            cents_off: self.active_cents,
            onset_ms: self.onset_time_ms,
            duration_ms: (clock_ms - self.onset_time_ms).max(0.0),
            confidence: self.active_conf,
            status: NoteEventStatus::Released,
        };
    }

    pub fn sample_rate(&self) -> f32 {
        self.sample_rate
    }
}
