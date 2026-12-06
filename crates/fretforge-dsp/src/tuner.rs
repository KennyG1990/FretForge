//! Guitar tuner state machine: standard EADGBE, A4 reference, cents smoothing, wrong-string detection.

use crate::types::{hz_to_midi, midi_to_hz, PitchReading, TunerReading, TunerStatus, STANDARD_TUNING_MIDI};

const MEDIAN_LEN: usize = 5;
const IN_TUNE_CENTS: f32 = 5.0;
const WRONG_STRING_CENTS: f32 = 45.0;

pub struct GuitarTuner {
    a4_hz: f32,
    locked_string: i32, // -1 = Auto, 0..=5 = E2..E4
    history: [f32; MEDIAN_LEN],
    history_count: usize,
    history_idx: usize,
    stable_ms: f32,
    last_reading: TunerReading,
}

impl GuitarTuner {
    pub fn new() -> Self {
        Self {
            a4_hz: 440.0,
            locked_string: -1,
            history: [0.0; MEDIAN_LEN],
            history_count: 0,
            history_idx: 0,
            stable_ms: 0.0,
            last_reading: TunerReading::default(),
        }
    }

    pub fn set_a4_hz(&mut self, a4_hz: f32) {
        self.a4_hz = a4_hz.clamp(415.0, 466.0);
    }

    pub fn a4_hz(&self) -> f32 {
        self.a4_hz
    }

    pub fn set_target_string(&mut self, idx: i32) {
        let next = if (0..6).contains(&idx) { idx } else { -1 };
        if next != self.locked_string {
            self.locked_string = next;
            self.reset_smoothing();
        }
    }

    pub fn reset_smoothing(&mut self) {
        self.history_count = 0;
        self.history_idx = 0;
        self.stable_ms = 0.0;
    }

    pub fn reading(&self) -> TunerReading {
        self.last_reading
    }

    pub fn update(
        &mut self,
        pitch: &PitchReading,
        signal_present: bool,
        clipping: bool,
        hop_ms: f32,
        playback_gate_active: bool,
    ) -> TunerReading {
        if !signal_present || playback_gate_active {
            self.reset_smoothing();
            self.last_reading = TunerReading {
                target_string_index: self.locked_string,
                target_midi: if (0..6).contains(&self.locked_string) {
                    STANDARD_TUNING_MIDI[self.locked_string as usize]
                } else {
                    -1
                },
                status: TunerStatus::Silent,
                ..TunerReading::default()
            };
            return self.last_reading;
        }

        if clipping || pitch.confidence < 0.72 || pitch.freq_hz <= 0.0 {
            self.stable_ms = 0.0;
            self.last_reading = TunerReading {
                detected_hz: pitch.freq_hz,
                target_string_index: self.locked_string,
                target_midi: if (0..6).contains(&self.locked_string) {
                    STANDARD_TUNING_MIDI[self.locked_string as usize]
                } else {
                    -1
                },
                status: TunerStatus::Uncertain,
                wrong_string_index: -1,
                confidence: pitch.confidence,
                ..TunerReading::default()
            };
            return self.last_reading;
        }

        // Push to median-of-5 buffer (reset if jump > 2 semitones)
        if self.history_count > 0 {
            let prev_med = self.median_hz();
            let ratio = (pitch.freq_hz / prev_med).max(prev_med / pitch.freq_hz);
            if ratio > 1.12 {
                self.reset_smoothing();
            }
        }
        self.history[self.history_idx] = pitch.freq_hz;
        self.history_idx = (self.history_idx + 1) % MEDIAN_LEN;
        self.history_count = (self.history_count + 1).min(MEDIAN_LEN);

        let smooth_hz = self.median_hz();
        let midi_f = hz_to_midi(smooth_hz, self.a4_hz);

        // Find nearest open string
        let mut nearest_idx = 0_usize;
        let mut nearest_diff_cents = f32::MAX;
        for (i, &m) in STANDARD_TUNING_MIDI.iter().enumerate() {
            let diff = (midi_f - (m as f32)) * 100.0;
            if diff.abs() < nearest_diff_cents.abs() {
                nearest_diff_cents = diff;
                nearest_idx = i;
            }
        }

        let (target_idx, cents, wrong_idx) = if (0..6).contains(&self.locked_string) {
            let locked = self.locked_string as usize;
            let locked_midi = STANDARD_TUNING_MIDI[locked] as f32;
            let locked_cents = (midi_f - locked_midi) * 100.0;
            if locked != nearest_idx && nearest_diff_cents.abs() <= WRONG_STRING_CENTS && pitch.confidence >= 0.80
            {
                (locked, locked_cents, nearest_idx as i32)
            } else {
                (locked, locked_cents, -1)
            }
        } else {
            (nearest_idx, nearest_diff_cents, -1)
        };

        let target_midi = STANDARD_TUNING_MIDI[target_idx];
        let _target_hz = midi_to_hz(target_midi as f32, self.a4_hz);

        let status = if wrong_idx >= 0 {
            self.stable_ms = 0.0;
            TunerStatus::WrongString
        } else if cents.abs() <= IN_TUNE_CENTS {
            self.stable_ms += hop_ms;
            TunerStatus::InTune
        } else if cents < 0.0 {
            self.stable_ms = 0.0;
            TunerStatus::Flat
        } else {
            self.stable_ms = 0.0;
            TunerStatus::Sharp
        };

        self.last_reading = TunerReading {
            detected_hz: smooth_hz,
            target_string_index: target_idx as i32,
            target_midi,
            cents,
            status,
            wrong_string_index: wrong_idx,
            stable_ms: self.stable_ms,
            confidence: pitch.confidence,
        };
        self.last_reading
    }

    fn median_hz(&self) -> f32 {
        let mut buf = [0.0_f32; MEDIAN_LEN];
        let n = self.history_count;
        buf[..n].copy_from_slice(&self.history[..n]);
        buf[..n].sort_by(|a, b| a.total_cmp(b));
        buf[n / 2]
    }
}

impl Default for GuitarTuner {
    fn default() -> Self {
        Self::new()
    }
}
