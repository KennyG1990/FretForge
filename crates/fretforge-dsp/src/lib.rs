//! FretForge DSP core library + C/WASM ABI (zero external crate dependencies).

pub mod chord;
pub mod engine;
pub mod evaluator;
pub mod filters;
pub mod onset;
pub mod pitch;
pub mod transcribe;
pub mod tuner;
pub mod types;

pub use engine::{FretForgeEngine, SNAPSHOT_LEN};
pub use transcribe::{transcribe_song, TranscribeMode, TranscriptionOutput};

#[no_mangle]
pub extern "C" fn ff_engine_create(sample_rate: f32) -> *mut FretForgeEngine {
    Box::into_raw(Box::new(FretForgeEngine::new(sample_rate)))
}

#[no_mangle]
/// # Safety
/// `ptr` must have been returned by `ff_engine_create` and not previously freed.
pub unsafe extern "C" fn ff_engine_destroy(ptr: *mut FretForgeEngine) {
    if !ptr.is_null() {
        drop(Box::from_raw(ptr));
    }
}

#[no_mangle]
pub extern "C" fn ff_alloc_f32(len: usize) -> *mut f32 {
    let mut buf = vec![0.0_f32; len.max(1)];
    let ptr = buf.as_mut_ptr();
    core::mem::forget(buf);
    ptr
}

#[no_mangle]
/// # Safety
/// `ptr` must have been returned by `ff_alloc_f32(len)` with matching `len`.
pub unsafe extern "C" fn ff_free_f32(ptr: *mut f32, len: usize) {
    if !ptr.is_null() && len > 0 {
        drop(Vec::from_raw_parts(ptr, len, len));
    }
}

#[no_mangle]
/// # Safety
/// `engine` must be valid; `samples` must point to `len` readable `f32` elements.
pub unsafe extern "C" fn ff_engine_push_samples(
    engine: *mut FretForgeEngine,
    samples: *const f32,
    len: usize,
) -> u32 {
    if engine.is_null() || samples.is_null() || len == 0 {
        return 0;
    }
    let slice = core::slice::from_raw_parts(samples, len);
    (*engine).push_samples(slice)
}

#[no_mangle]
/// # Safety
/// `engine` must be valid.
pub unsafe extern "C" fn ff_engine_snapshot_ptr(engine: *const FretForgeEngine) -> *const f32 {
    if engine.is_null() {
        return core::ptr::null();
    }
    (*engine).snapshot().as_ptr()
}

#[no_mangle]
pub extern "C" fn ff_engine_snapshot_len() -> usize {
    SNAPSHOT_LEN
}

#[no_mangle]
/// # Safety
/// `engine` must be valid.
pub unsafe extern "C" fn ff_engine_clock_ms(engine: *const FretForgeEngine) -> f64 {
    if engine.is_null() {
        return 0.0;
    }
    (*engine).clock_ms()
}

#[no_mangle]
/// # Safety
/// `engine` must be valid.
pub unsafe extern "C" fn ff_engine_note_onset_ms(engine: *const FretForgeEngine) -> f64 {
    if engine.is_null() {
        return 0.0;
    }
    (*engine).note_event().onset_ms
}

#[no_mangle]
/// # Safety
/// `engine` must be valid.
pub unsafe extern "C" fn ff_engine_set_a4_hz(engine: *mut FretForgeEngine, a4_hz: f32) {
    if !engine.is_null() {
        (*engine).set_a4_hz(a4_hz);
    }
}

#[no_mangle]
/// # Safety
/// `engine` must be valid.
pub unsafe extern "C" fn ff_engine_set_target_string(engine: *mut FretForgeEngine, idx: i32) {
    if !engine.is_null() {
        (*engine).set_target_string(idx);
    }
}

#[no_mangle]
/// # Safety
/// `engine` must be valid.
pub unsafe extern "C" fn ff_engine_set_expected_chord_mask(
    engine: *mut FretForgeEngine,
    mask: u32,
) {
    if !engine.is_null() {
        (*engine).set_expected_chord_mask((mask & 0x0FFF) as u16);
    }
}

#[no_mangle]
/// # Safety
/// `engine` must be valid.
pub unsafe extern "C" fn ff_engine_set_playback_gate(engine: *mut FretForgeEngine, active: u32) {
    if !engine.is_null() {
        (*engine).set_playback_gate(active != 0);
    }
}

#[no_mangle]
/// # Safety
/// `engine` must be valid.
pub unsafe extern "C" fn ff_engine_start_calibration(
    engine: *mut FretForgeEngine,
    duration_ms: f32,
) {
    if !engine.is_null() {
        (*engine).start_calibration(duration_ms);
    }
}

#[no_mangle]
/// # Safety
/// `engine` must be valid.
pub unsafe extern "C" fn ff_engine_set_noise_floor_db(engine: *mut FretForgeEngine, db: f32) {
    if !engine.is_null() {
        (*engine).set_noise_floor_db(db);
    }
}

#[no_mangle]
/// # Safety
/// `samples` must point to `len` readable `f32` samples.
pub unsafe extern "C" fn ff_transcribe_run(
    samples: *const f32,
    len: usize,
    sample_rate: f32,
    a4_hz: f32,
    mode: u32,
) -> *mut TranscriptionOutput {
    let slice = if samples.is_null() || len == 0 {
        &[]
    } else {
        core::slice::from_raw_parts(samples, len)
    };
    let out = transcribe_song(slice, sample_rate, a4_hz, TranscribeMode::from_u32(mode));
    Box::into_raw(Box::new(out))
}

#[no_mangle]
/// # Safety
/// `ptr` must have been returned by `ff_transcribe_run`.
pub unsafe extern "C" fn ff_transcribe_bpm(ptr: *const TranscriptionOutput) -> f32 {
    if ptr.is_null() {
        90.0
    } else {
        (*ptr).bpm
    }
}

#[no_mangle]
/// # Safety
/// `ptr` must have been returned by `ff_transcribe_run`.
pub unsafe extern "C" fn ff_transcribe_event_count(ptr: *const TranscriptionOutput) -> usize {
    if ptr.is_null() {
        0
    } else {
        (*ptr).event_count()
    }
}

#[no_mangle]
/// # Safety
/// `ptr` must have been returned by `ff_transcribe_run`.
pub unsafe extern "C" fn ff_transcribe_events_ptr(ptr: *const TranscriptionOutput) -> *const f32 {
    if ptr.is_null() {
        core::ptr::null()
    } else {
        (*ptr).flat_events.as_ptr()
    }
}

#[no_mangle]
/// # Safety
/// `ptr` must have been returned by `ff_transcribe_run` and not previously freed.
pub unsafe extern "C" fn ff_transcribe_destroy(ptr: *mut TranscriptionOutput) {
    if !ptr.is_null() {
        drop(Box::from_raw(ptr));
    }
}

#[cfg(test)]
mod tests {
    use core::f32::consts::PI;

    use crate::evaluator::{evaluate_chord, evaluate_note};
    use crate::types::{
        midi_to_hz, AssessmentStatus, ChordStatus, NoteEvent, NoteEventStatus, ReasonCode,
        TunerStatus,
    };
    use crate::FretForgeEngine;

    fn sine_guitar_like(freq: f32, sr: f32, len: usize, amp: f32) -> Vec<f32> {
        (0..len)
            .map(|i| {
                let t = i as f32 / sr;
                let env = (-t * 2.2).exp();
                amp * env
                    * (0.65 * (2.0 * PI * freq * t).sin()
                        + 0.30 * (2.0 * PI * freq * 2.0 * t).sin()
                        + 0.15 * (2.0 * PI * freq * 3.0 * t).sin())
            })
            .collect()
    }

    #[test]
    fn silence_never_emits_events() {
        let mut eng = FretForgeEngine::new(48000.0);
        let silence = vec![0.0_f32; 48000];
        let seq = eng.push_samples(&silence);
        assert_eq!(seq, 0);
        assert_eq!(eng.tuner().status, TunerStatus::Silent);
        assert_eq!(eng.note_event().status, NoteEventStatus::None);
    }

    #[test]
    fn open_strings_detected_within_5_cents() {
        for (idx, &midi) in crate::types::STANDARD_TUNING_MIDI.iter().enumerate() {
            let mut eng = FretForgeEngine::new(48000.0);
            let hz = midi_to_hz(midi as f32, 440.0);
            let audio = sine_guitar_like(hz, 48000.0, 24000, 0.35);
            eng.push_samples(&audio);
            let tu = eng.tuner();
            assert_eq!(tu.target_string_index, idx as i32);
            assert!(
                tu.cents.abs() <= 5.0,
                "String {idx} cents error too large: {}",
                tu.cents
            );
            assert_eq!(tu.status, TunerStatus::InTune);
        }
    }

    #[test]
    fn wrong_string_identified_when_locked() {
        let mut eng = FretForgeEngine::new(48000.0);
        eng.set_target_string(0); // Locked on E2
        let a2_hz = midi_to_hz(45.0, 440.0);
        let audio = sine_guitar_like(a2_hz, 48000.0, 24000, 0.35);
        eng.push_samples(&audio);
        let tu = eng.tuner();
        assert_eq!(tu.status, TunerStatus::WrongString);
        assert_eq!(tu.wrong_string_index, 1); // A2 string
    }

    #[test]
    fn octave_up_dominant_second_harmonic_resolves_to_e2() {
        // E2 where 2nd harmonic (164.81 Hz) is stronger than fundamental (82.41 Hz)
        let mut eng = FretForgeEngine::new(48000.0);
        let f0 = 82.40689_f32;
        let audio: Vec<f32> = (0..24000)
            .map(|i| {
                let t = i as f32 / 48000.0;
                0.28 * (0.45 * (2.0 * PI * f0 * t).sin()
                    + 0.70 * (2.0 * PI * f0 * 2.0 * t).sin()
                    + 0.35 * (2.0 * PI * f0 * 3.0 * t).sin())
            })
            .collect();
        eng.push_samples(&audio);
        let tu = eng.tuner();
        assert_eq!(tu.target_midi, 40, "Expected E2 (40), got {} ({} Hz)", tu.target_midi, tu.detected_hz);
        assert!(tu.cents.abs() <= 5.0);
    }

    #[test]
    fn playback_gate_blocks_self_audio_credit() {
        let mut eng = FretForgeEngine::new(48000.0);
        eng.set_playback_gate(true);
        let audio = sine_guitar_like(196.0, 48000.0, 24000, 0.4);
        let seq = eng.push_samples(&audio);
        assert_eq!(seq, 0);
        assert_eq!(eng.tuner().status, TunerStatus::Silent);

        let fake_evt = NoteEvent {
            seq: 1,
            midi_pitch: 55,
            freq_hz: 196.0,
            cents_off: 0.0,
            onset_ms: 100.0,
            duration_ms: 300.0,
            confidence: 0.99,
            status: NoteEventStatus::Confirmed,
        };
        let assess = evaluate_note(55, 50.0, Some(100.0), 150.0, &fake_evt, true);
        assert_eq!(assess.status, AssessmentStatus::Missing);
        assert_eq!(assess.reason_code, ReasonCode::PlaybackGateLocked);
    }

    #[test]
    fn uncertain_event_never_credits_and_fingering_unverified() {
        let uncertain = NoteEvent {
            seq: 1,
            midi_pitch: 55,
            freq_hz: 196.0,
            cents_off: 0.0,
            onset_ms: 100.0,
            duration_ms: 50.0,
            confidence: 0.40,
            status: NoteEventStatus::Uncertain,
        };
        let res = evaluate_note(55, 50.0, None, 150.0, &uncertain, false);
        assert_eq!(res.status, AssessmentStatus::Uncertain);

        let confirmed = NoteEvent {
            status: NoteEventStatus::Confirmed,
            confidence: 0.92,
            ..uncertain
        };
        let ok = evaluate_note(55, 50.0, None, 150.0, &confirmed, false);
        assert_eq!(ok.status, AssessmentStatus::Correct);
        assert!(ok.fingering_unverified);

        let ch = evaluate_chord(
            &crate::types::ChordReading {
                status: ChordStatus::Partial,
                matched_mask: 0b1000_1001_0000,
                expected_mask: 0b1000_1001_0000,
                extra_mask: 0,
                confidence: 0.8,
            },
            false,
            false,
        );
        assert_eq!(ch.status, AssessmentStatus::Incorrect);
        assert_eq!(ch.reason_code, ReasonCode::PartialChord);
    }

    #[test]
    fn transcribe_silence_returns_zero_events_and_viterbi_optimizes_positions() {
        let silence = vec![0.0_f32; 48000];
        let out = crate::transcribe_song(&silence, 48000.0, 440.0, crate::TranscribeMode::Hybrid);
        assert_eq!(out.event_count(), 0);

        let pos = crate::transcribe::optimize_fingering(&[40, 45, 50, 55, 59, 64]);
        assert_eq!(pos, vec![(0, 0), (1, 0), (2, 0), (3, 0), (4, 0), (5, 0)]);
    }
}
