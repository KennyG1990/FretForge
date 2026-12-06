//! Deterministic confidence-aware evaluator (outside any LLM or UI animation loop).

use crate::types::{
    Assessment, AssessmentStatus, ChordReading, ChordStatus, NoteEvent, NoteEventStatus,
    ReasonCode,
};

pub fn evaluate_note(
    expected_midi: i32,
    pitch_tolerance_cents: f32,
    expected_time_ms: Option<f64>,
    timing_window_ms: f32,
    event: &NoteEvent,
    playback_gate_active: bool,
) -> Assessment {
    if playback_gate_active {
        return Assessment {
            status: AssessmentStatus::Missing,
            timing_error_ms: 0.0,
            pitch_error_cents: 0.0,
            confidence: 0.0,
            fingering_unverified: true,
            reason_code: ReasonCode::PlaybackGateLocked,
        };
    }

    match event.status {
        NoteEventStatus::None | NoteEventStatus::Released => Assessment {
            status: AssessmentStatus::Missing,
            timing_error_ms: 0.0,
            pitch_error_cents: 0.0,
            confidence: 0.0,
            fingering_unverified: true,
            reason_code: ReasonCode::SilenceOrMissing,
        },
        NoteEventStatus::Uncertain => Assessment {
            status: AssessmentStatus::Uncertain,
            timing_error_ms: expected_time_ms
                .map(|t| (event.onset_ms - t) as f32)
                .unwrap_or(0.0),
            pitch_error_cents: 0.0,
            confidence: event.confidence,
            fingering_unverified: true,
            reason_code: ReasonCode::LowConfidence,
        },
        NoteEventStatus::Confirmed => {
            if event.confidence < 0.75 || event.midi_pitch < 0 {
                return Assessment {
                    status: AssessmentStatus::Uncertain,
                    timing_error_ms: 0.0,
                    pitch_error_cents: 0.0,
                    confidence: event.confidence,
                    fingering_unverified: true,
                    reason_code: ReasonCode::LowConfidence,
                };
            }

            let semitone_diff_cents = ((event.midi_pitch - expected_midi) as f32) * 100.0;
            let pitch_err = semitone_diff_cents + event.cents_off;
            let timing_err = expected_time_ms
                .map(|t| (event.onset_ms - t) as f32)
                .unwrap_or(0.0);

            if pitch_err.abs() > pitch_tolerance_cents.max(15.0) {
                return Assessment {
                    status: AssessmentStatus::Incorrect,
                    timing_error_ms: timing_err,
                    pitch_error_cents: pitch_err,
                    confidence: event.confidence,
                    fingering_unverified: true,
                    reason_code: ReasonCode::WrongPitch,
                };
            }

            if let Some(_target_ms) = expected_time_ms {
                if timing_err.abs() > timing_window_ms.max(40.0) {
                    return Assessment {
                        status: AssessmentStatus::Incorrect,
                        timing_error_ms: timing_err,
                        pitch_error_cents: pitch_err,
                        confidence: event.confidence,
                        fingering_unverified: true,
                        reason_code: ReasonCode::OutOfTimingWindow,
                    };
                }
            }

            Assessment {
                status: AssessmentStatus::Correct,
                timing_error_ms: timing_err,
                pitch_error_cents: pitch_err,
                confidence: event.confidence,
                // Pitch alone cannot prove which fret/string produced identical MIDI pitch (FF-04).
                fingering_unverified: true,
                reason_code: ReasonCode::ExactMatch,
            }
        }
    }
}

pub fn evaluate_chord(
    reading: &ChordReading,
    playback_gate_active: bool,
    clipping: bool,
) -> Assessment {
    if playback_gate_active {
        return Assessment {
            status: AssessmentStatus::Missing,
            timing_error_ms: 0.0,
            pitch_error_cents: 0.0,
            confidence: 0.0,
            fingering_unverified: true,
            reason_code: ReasonCode::PlaybackGateLocked,
        };
    }

    if clipping {
        return Assessment {
            status: AssessmentStatus::Uncertain,
            timing_error_ms: 0.0,
            pitch_error_cents: 0.0,
            confidence: 0.1,
            fingering_unverified: true,
            reason_code: ReasonCode::Clipping,
        };
    }

    match reading.status {
        ChordStatus::Silent => Assessment {
            status: AssessmentStatus::Missing,
            timing_error_ms: 0.0,
            pitch_error_cents: 0.0,
            confidence: 0.0,
            fingering_unverified: true,
            reason_code: ReasonCode::SilenceOrMissing,
        },
        ChordStatus::Uncertain => Assessment {
            status: AssessmentStatus::Uncertain,
            timing_error_ms: 0.0,
            pitch_error_cents: 0.0,
            confidence: reading.confidence,
            fingering_unverified: true,
            reason_code: ReasonCode::LowConfidence,
        },
        ChordStatus::Partial => Assessment {
            status: AssessmentStatus::Incorrect,
            timing_error_ms: 0.0,
            pitch_error_cents: 0.0,
            confidence: reading.confidence,
            fingering_unverified: true,
            reason_code: ReasonCode::PartialChord,
        },
        ChordStatus::Incorrect => Assessment {
            status: AssessmentStatus::Incorrect,
            timing_error_ms: 0.0,
            pitch_error_cents: 0.0,
            confidence: reading.confidence,
            fingering_unverified: true,
            reason_code: ReasonCode::WrongPitch,
        },
        ChordStatus::Correct => Assessment {
            status: AssessmentStatus::Correct,
            timing_error_ms: 0.0,
            pitch_error_cents: 0.0,
            confidence: reading.confidence,
            fingering_unverified: true,
            reason_code: ReasonCode::ExactMatch,
        },
    }
}
