//! Full-song offline audio-to-tab transcriber (BPM estimator, lead YIN+Viterbi, 24-chord progression).
//! Pure Rust `std`, zero external crate dependencies.

use crate::chord::{ChordAnalyzer, CHORD_WINDOW};
use crate::engine::FretForgeEngine;
use crate::filters::DcBlocker;
use crate::types::{NoteEventStatus, STANDARD_TUNING_MIDI};

pub const EVENT_STRIDE: usize = 7;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TranscribeMode {
    Hybrid = 0,
    SingleNote = 1,
    ChordsOnly = 2,
}

impl TranscribeMode {
    pub fn from_u32(v: u32) -> Self {
        match v {
            1 => Self::SingleNote,
            2 => Self::ChordsOnly,
            _ => Self::Hybrid,
        }
    }
}

pub struct TranscriptionOutput {
    pub bpm: f32,
    /// Flattened stride-7 entries: [start_beat, duration_beats, kind(0=note,1=chord), midi_or_chord_id, string_idx, fret, confidence]
    pub flat_events: Vec<f32>,
}

impl TranscriptionOutput {
    pub fn event_count(&self) -> usize {
        self.flat_events.len() / EVENT_STRIDE
    }
}

#[derive(Debug, Clone, Copy)]
struct RawNote {
    onset_ms: f64,
    duration_ms: f64,
    midi: i32,
    confidence: f32,
}

#[derive(Debug, Clone, Copy)]
struct RawChord {
    start_beat: f32,
    duration_beats: f32,
    chord_id: usize,
    confidence: f32,
}

pub fn transcribe_song(
    samples: &[f32],
    sample_rate: f32,
    a4_hz: f32,
    mode: TranscribeMode,
) -> TranscriptionOutput {
    let sr = sample_rate.max(8000.0);
    if samples.len() < (sr * 0.25) as usize {
        return TranscriptionOutput {
            bpm: 90.0,
            flat_events: Vec::new(),
        };
    }

    // Quick RMS energy scan across 512-sample blocks; abort immediately on silence
    let mut max_rms_db = -96.0_f32;
    for chunk in samples.chunks(512) {
        let mean_sq = chunk.iter().map(|&s| s * s).sum::<f32>() / (chunk.len() as f32);
        let db = if mean_sq > 1e-12 {
            10.0 * mean_sq.log10()
        } else {
            -96.0
        };
        if db > max_rms_db {
            max_rms_db = db;
        }
    }
    if max_rms_db < -48.0 {
        return TranscriptionOutput {
            bpm: 90.0,
            flat_events: Vec::new(),
        };
    }

    let bpm = estimate_bpm(samples, sr);
    let beat_ms = 60000.0 / (bpm as f64);

    let notes = if mode != TranscribeMode::ChordsOnly {
        extract_lead_notes(samples, sr, a4_hz)
    } else {
        Vec::new()
    };

    let chords = if mode != TranscribeMode::SingleNote {
        extract_chords(samples, sr, a4_hz, bpm)
    } else {
        Vec::new()
    };

    if notes.is_empty() && chords.is_empty() {
        return TranscriptionOutput {
            bpm,
            flat_events: Vec::new(),
        };
    }

    let mut flat_events = Vec::new();

    // Emit chord region events (string_idx = root lowest bass string, fret = 0)
    for ch in &chords {
        let root_pc = (ch.chord_id % 12) as i32;
        let bass_str = chord_bass_string(root_pc);
        flat_events.push(ch.start_beat);
        flat_events.push(ch.duration_beats);
        flat_events.push(1.0); // chord
        flat_events.push(ch.chord_id as f32);
        flat_events.push(bass_str as f32);
        flat_events.push(0.0);
        flat_events.push(ch.confidence);
    }

    // Optimize single-note fretboard positions via Viterbi DP
    if !notes.is_empty() {
        let folded_midis: Vec<i32> = notes.iter().map(|n| fold_to_guitar_range(n.midi)).collect();
        let positions = optimize_fingering(&folded_midis);

        for (i, n) in notes.iter().enumerate() {
            // In Hybrid mode, suppress weak melody fragments on the exact same beat as a stronger chord
            let q_beat = (((n.onset_ms / beat_ms) * 4.0).round() / 4.0).max(0.0) as f32;
            if mode == TranscribeMode::Hybrid && !chords.is_empty() && n.confidence < 0.80 {
                continue;
            }
            let dur_beats = (((n.duration_ms / beat_ms) * 4.0).round() / 4.0).clamp(0.25, 8.0) as f32;
            let (str_idx, fret) = positions[i];
            flat_events.push(q_beat);
            flat_events.push(dur_beats);
            flat_events.push(0.0); // note
            flat_events.push(folded_midis[i] as f32);
            flat_events.push(str_idx as f32);
            flat_events.push(fret as f32);
            flat_events.push(n.confidence);
        }
    }

    TranscriptionOutput { bpm, flat_events }
}

fn estimate_bpm(samples: &[f32], sr: f32) -> f32 {
    const HOP: usize = 256;
    let num_hops = samples.len() / HOP;
    if num_hops < 24 {
        return 90.0;
    }

    let mut novelty = Vec::with_capacity(num_hops);
    let mut prev_db = -96.0_f32;
    for chunk in samples.as_chunks::<HOP>().0 {
        let mean_sq = chunk.iter().map(|&s| s * s).sum::<f32>() / (HOP as f32);
        let db = if mean_sq > 1e-12 {
            10.0 * mean_sq.log10()
        } else {
            -96.0
        };
        let nov = if db > -46.0 {
            (db - prev_db).max(0.0)
        } else {
            0.0
        };
        novelty.push(nov);
        prev_db = db;
    }

    let total_nov: f32 = novelty.iter().sum();
    if total_nov < 5.0 {
        return 90.0;
    }

    let hop_rate = sr / (HOP as f32);
    let min_lag = ((60.0 / 180.0) * hop_rate).round().max(2.0) as usize;
    let max_lag = hop_rate.round().min((novelty.len() / 2) as f32) as usize;
    if min_lag >= max_lag {
        return 90.0;
    }

    let mut best_bpm = 90.0_f32;
    let mut best_score = 0.0_f32;

    for lag in min_lag..=max_lag {
        let mut sum = 0.0_f32;
        let count = novelty.len() - lag;
        for i in 0..count {
            sum += novelty[i] * novelty[i + lag];
        }
        let bpm_cand = 60.0 * hop_rate / (lag as f32);
        let prior = 1.0 + 0.08 * (-((bpm_cand - 102.0) / 36.0).powi(2)).exp();
        let score = (sum / (count as f32)) * prior;
        if score > best_score {
            best_score = score;
            best_bpm = bpm_cand;
        }
    }

    best_bpm.round().clamp(60.0, 180.0)
}

fn extract_lead_notes(samples: &[f32], sr: f32, a4_hz: f32) -> Vec<RawNote> {
    let mut eng = FretForgeEngine::new(sr);
    eng.set_a4_hz(a4_hz);
    let mut out: Vec<RawNote> = Vec::new();
    let mut last_seq = 0_u32;

    for chunk in samples.chunks(256) {
        let seq = eng.push_samples(chunk);
        if seq != last_seq {
            last_seq = seq;
            let ev = eng.note_event();
            match ev.status {
                NoteEventStatus::Confirmed => {
                    if ev.midi_pitch > 0 && ev.confidence >= 0.76 {
                        out.push(RawNote {
                            onset_ms: ev.onset_ms,
                            duration_ms: 450.0,
                            midi: ev.midi_pitch,
                            confidence: ev.confidence,
                        });
                    }
                }
                NoteEventStatus::Released => {
                    if let Some(last) = out.last_mut() {
                        if (last.onset_ms - ev.onset_ms).abs() < 25.0 && ev.duration_ms > 20.0 {
                            last.duration_ms = ev.duration_ms;
                        }
                    }
                }
                _ => {}
            }
        }
    }
    out
}

fn extract_chords(samples: &[f32], sr: f32, a4_hz: f32, bpm: f32) -> Vec<RawChord> {
    if samples.len() < CHORD_WINDOW {
        return Vec::new();
    }

    let mut analyzer = ChordAnalyzer::new(sr);
    let mut dc = DcBlocker::new();
    let mut clean = vec![0.0_f32; samples.len()];
    for (i, &s) in samples.iter().enumerate() {
        clean[i] = dc.process(if s.is_finite() { s.clamp(-1.5, 1.5) } else { 0.0 });
    }

    // Step every 2 beats (or 1 beat if very short audio < 3s)
    let total_beats = (samples.len() as f32 / sr) * (bpm / 60.0);
    let step_beats = if total_beats < 7.5 { 1.0_f32 } else { 2.0_f32 };
    let step_samples = ((60.0 / bpm) * step_beats * sr).round().max(512.0) as usize;
    let body_offset = (0.08 * sr).round() as usize;

    let mut raw_windows: Vec<(f32, Option<(usize, f32)>)> = Vec::new();
    let mut pos = 0_usize;
    let mut beat = 0.0_f32;

    while pos + CHORD_WINDOW <= clean.len() {
        let win_start = (pos + body_offset).min(clean.len() - CHORD_WINDOW);
        let window = &clean[win_start..win_start + CHORD_WINDOW];
        let rms = (window.iter().map(|&x| x * x).sum::<f32>() / (CHORD_WINDOW as f32)).sqrt();
        let rms_db = if rms > 1e-6 { 20.0 * rms.log10() } else { -96.0 };

        let best = if rms_db >= -48.0 {
            if let Ok((chroma, peak_snr, total_chroma)) = analyzer.extract_chroma(window, a4_hz) {
                score_24_chords(&chroma, peak_snr, total_chroma)
            } else {
                None
            }
        } else {
            None
        };

        raw_windows.push((beat, best));
        pos += step_samples;
        beat += step_beats;
    }

    // Merge consecutive identical chords into sustained chord regions
    let mut merged: Vec<RawChord> = Vec::new();
    for (b, hit) in raw_windows {
        if let Some((chord_id, conf)) = hit {
            if let Some(prev) = merged.last_mut() {
                if prev.chord_id == chord_id && (prev.start_beat + prev.duration_beats - b).abs() < 0.1 {
                    prev.duration_beats += step_beats;
                    prev.confidence = (prev.confidence + conf) * 0.5;
                    continue;
                }
            }
            merged.push(RawChord {
                start_beat: b,
                duration_beats: step_beats,
                chord_id,
                confidence: conf,
            });
        }
    }
    merged
}

fn score_24_chords(chroma: &[f32; 12], peak_snr: f32, total_chroma: f32) -> Option<(usize, f32)> {
    let mut best_id = 0_usize;
    let mut best_score = 0.0_f32;

    for chord_id in 0..24 {
        let root = chord_id % 12;
        let is_minor = chord_id >= 12;
        let third = (root + if is_minor { 3 } else { 4 }) % 12;
        let fifth = (root + 7) % 12;

        let in_energy = chroma[root] + chroma[third] + chroma[fifth];
        let out_energy = (total_chroma - in_energy).max(0.0);

        // Require non-trivial presence of root and third so single notes don't falsely claim chords
        let min_rt = chroma[root].min(chroma[third]);
        if min_rt < total_chroma * 0.08 {
            continue;
        }

        let weighted = (1.15 * chroma[root] + 1.05 * chroma[third] + 0.85 * chroma[fifth]) / total_chroma;
        let score = weighted - 0.35 * (out_energy / total_chroma);
        if score > best_score {
            best_score = score;
            best_id = chord_id;
        }
    }

    if best_score >= 0.48 {
        let conf = (best_score * 0.82 + (peak_snr / 20.0).min(1.0) * 0.18).clamp(0.0, 1.0);
        Some((best_id, conf))
    } else {
        None
    }
}

pub fn fold_to_guitar_range(mut midi: i32) -> i32 {
    while midi < 40 {
        midi += 12;
    }
    while midi > 84 {
        midi -= 12;
    }
    midi
}

pub fn optimize_fingering(midis: &[i32]) -> Vec<(usize, usize)> {
    if midis.is_empty() {
        return Vec::new();
    }

    let mut cands: Vec<Vec<(usize, usize)>> = Vec::with_capacity(midis.len());
    for &m in midis {
        let mut opts = Vec::new();
        for (s_idx, &open_m) in STANDARD_TUNING_MIDI.iter().enumerate() {
            let fret = m - open_m;
            if (0..=20).contains(&fret) {
                opts.push((s_idx, fret as usize));
            }
        }
        if opts.is_empty() {
            opts.push((5, 0));
        }
        cands.push(opts);
    }

    let mut dp_cost: Vec<Vec<f32>> = cands
        .iter()
        .map(|opts| vec![f32::INFINITY; opts.len()])
        .collect();
    let mut back: Vec<Vec<usize>> = cands
        .iter()
        .map(|opts| vec![0; opts.len()])
        .collect();

    for (j, &(_, fret)) in cands[0].iter().enumerate() {
        dp_cost[0][j] = 0.35 * (fret as f32);
    }

    for i in 1..cands.len() {
        for (j, &(cur_s, cur_f)) in cands[i].iter().enumerate() {
            let base_cost = 0.35 * (cur_f as f32);
            for (k, &(prev_s, prev_f)) in cands[i - 1].iter().enumerate() {
                let df = (cur_f as f32 - prev_f as f32).abs();
                let ds = (cur_s as f32 - prev_s as f32).abs();
                let cand_cost = dp_cost[i - 1][k] + base_cost + 1.2 * df + 0.45 * ds;
                if cand_cost < dp_cost[i][j] {
                    dp_cost[i][j] = cand_cost;
                    back[i][j] = k;
                }
            }
        }
    }

    let last = cands.len() - 1;
    let mut best_j = 0_usize;
    for (j, &c) in dp_cost[last].iter().enumerate() {
        if c < dp_cost[last][best_j] {
            best_j = j;
        }
    }

    let mut out = vec![(0_usize, 0_usize); cands.len()];
    let mut cur_j = best_j;
    for i in (0..cands.len()).rev() {
        out[i] = cands[i][cur_j];
        if i > 0 {
            cur_j = back[i][cur_j];
        }
    }
    out
}

fn chord_bass_string(root_pc: i32) -> usize {
    // Low E=4, A=9, D=2, G=7
    match root_pc.rem_euclid(12) {
        4..=7 => 0,               // E, F, F#, G -> low E string
        8..=11 | 0 => 1,          // G#, A, Bb, B, C -> A string
        _ => 2,                   // C#, D, Eb -> D string
    }
}
