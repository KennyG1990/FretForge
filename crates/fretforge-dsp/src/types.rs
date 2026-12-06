//! Core data contracts for FretForge DSP, matching docs/ARCHITECTURE.md.

pub const STANDARD_TUNING_MIDI: [i32; 6] = [40, 45, 50, 55, 59, 64]; // E2 A2 D3 G3 B3 E4
pub const STANDARD_TUNING_NAMES: [&str; 6] = ["E2", "A2", "D3", "G3", "B3", "E4"];

#[repr(u8)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TunerStatus {
    Silent = 0,
    Flat = 1,
    InTune = 2,
    Sharp = 3,
    WrongString = 4,
    Uncertain = 5,
}

#[repr(u8)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NoteEventStatus {
    None = 0,
    Confirmed = 1,
    Uncertain = 2,
    Released = 3,
}

#[repr(u8)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ChordStatus {
    Silent = 0,
    Correct = 1,
    Partial = 2,
    Incorrect = 3,
    Uncertain = 4,
}

#[repr(u8)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AssessmentStatus {
    Correct = 0,
    Incorrect = 1,
    Uncertain = 2,
    Missing = 3,
}

#[repr(u8)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReasonCode {
    None = 0,
    ExactMatch = 1,
    WrongPitch = 2,
    OutOfTimingWindow = 3,
    LowConfidence = 4,
    SilenceOrMissing = 5,
    PlaybackGateLocked = 6,
    PartialChord = 7,
    Clipping = 8,
}

#[derive(Debug, Clone, Copy, Default)]
pub struct PitchReading {
    pub freq_hz: f32,
    pub midi_float: f32,
    pub nearest_midi: i32,
    pub cents: f32,
    pub confidence: f32,
    pub clarity: f32,
}

#[derive(Debug, Clone, Copy)]
pub struct TunerReading {
    pub detected_hz: f32,
    pub target_string_index: i32,
    pub target_midi: i32,
    pub cents: f32,
    pub status: TunerStatus,
    pub wrong_string_index: i32,
    pub stable_ms: f32,
    pub confidence: f32,
}

impl Default for TunerReading {
    fn default() -> Self {
        Self {
            detected_hz: 0.0,
            target_string_index: -1,
            target_midi: -1,
            cents: 0.0,
            status: TunerStatus::Silent,
            wrong_string_index: -1,
            stable_ms: 0.0,
            confidence: 0.0,
        }
    }
}

#[derive(Debug, Clone, Copy)]
pub struct NoteEvent {
    pub seq: u32,
    pub midi_pitch: i32,
    pub freq_hz: f32,
    pub cents_off: f32,
    pub onset_ms: f64,
    pub duration_ms: f64,
    pub confidence: f32,
    pub status: NoteEventStatus,
}

impl Default for NoteEvent {
    fn default() -> Self {
        Self {
            seq: 0,
            midi_pitch: -1,
            freq_hz: 0.0,
            cents_off: 0.0,
            onset_ms: 0.0,
            duration_ms: 0.0,
            confidence: 0.0,
            status: NoteEventStatus::None,
        }
    }
}

#[derive(Debug, Clone, Copy)]
pub struct ChordReading {
    pub status: ChordStatus,
    pub matched_mask: u16,
    pub expected_mask: u16,
    pub extra_mask: u16,
    pub confidence: f32,
}

impl Default for ChordReading {
    fn default() -> Self {
        Self {
            status: ChordStatus::Silent,
            matched_mask: 0,
            expected_mask: 0,
            extra_mask: 0,
            confidence: 0.0,
        }
    }
}

#[derive(Debug, Clone, Copy)]
pub struct InputTelemetry {
    pub rms_dbfs: f32,
    pub peak: f32,
    pub clipping: bool,
    pub noise_floor_dbfs: f32,
    pub calibrating: bool,
    pub calibration_progress: f32,
    pub signal_present: bool,
}

impl Default for InputTelemetry {
    fn default() -> Self {
        Self {
            rms_dbfs: -96.0,
            peak: 0.0,
            clipping: false,
            noise_floor_dbfs: -52.0,
            calibrating: false,
            calibration_progress: 0.0,
            signal_present: false,
        }
    }
}

#[derive(Debug, Clone, Copy)]
pub struct Assessment {
    pub status: AssessmentStatus,
    pub timing_error_ms: f32,
    pub pitch_error_cents: f32,
    pub confidence: f32,
    pub fingering_unverified: bool,
    pub reason_code: ReasonCode,
}

#[inline]
pub fn midi_to_hz(midi: f32, a4_hz: f32) -> f32 {
    a4_hz * (2.0_f32).powf((midi - 69.0) / 12.0)
}

#[inline]
pub fn hz_to_midi(hz: f32, a4_hz: f32) -> f32 {
    if hz <= 0.0 || a4_hz <= 0.0 {
        return 0.0;
    }
    69.0 + 12.0 * (hz / a4_hz).log2()
}

#[inline]
pub fn round_midi_and_cents(hz: f32, a4_hz: f32) -> (i32, f32, f32) {
    let midi_float = hz_to_midi(hz, a4_hz);
    let nearest = midi_float.round() as i32;
    let cents = (midi_float - nearest as f32) * 100.0;
    (nearest, cents, midi_float)
}
