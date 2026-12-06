//! Full-song offline audio-to-tab transcriber:
//! - Autocorrelation BPM estimator
//! - STFT Spectral HPSS + Locally-Whitened Harmonic Comb Lead/Solo & Bass extractor
//! - 8192-point FFT Harmonic-Suppressed 24-Chord progression matcher
//! - Viterbi DP fretboard placement
//!
//! Pure Rust `std`, zero external crate dependencies.

use crate::chord::{ChordAnalyzer, CHORD_WINDOW, FFT_SIZE};
use crate::filters::DcBlocker;
use crate::types::{hz_to_midi, midi_to_hz, STANDARD_TUNING_MIDI};

pub const EVENT_STRIDE: usize = 7;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TranscribeMode {
    Hybrid = 0,
    SingleNote = 1,
    ChordsOnly = 2,
    BassLine = 3,
}

impl TranscribeMode {
    pub fn from_u32(v: u32) -> Self {
        match v {
            1 => Self::SingleNote,
            2 => Self::ChordsOnly,
            3 => Self::BassLine,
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

    let notes = match mode {
        TranscribeMode::ChordsOnly => Vec::new(),
        TranscribeMode::BassLine => extract_spectral_melody(samples, sr, a4_hz, 28, 58, false),
        TranscribeMode::SingleNote | TranscribeMode::Hybrid => {
            extract_spectral_melody(samples, sr, a4_hz, 40, 88, true)
        }
    };

    let chords = match mode {
        TranscribeMode::Hybrid | TranscribeMode::ChordsOnly => extract_chords(samples, sr, a4_hz, bpm),
        TranscribeMode::SingleNote | TranscribeMode::BassLine => Vec::new(),
    };

    if notes.is_empty() && chords.is_empty() {
        return TranscriptionOutput {
            bpm,
            flat_events: Vec::new(),
        };
    }

    let mut flat_events = Vec::new();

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

    if !notes.is_empty() {
        let folded_midis: Vec<i32> = notes.iter().map(|n| fold_to_guitar_range(n.midi)).collect();
        let positions = optimize_fingering(&folded_midis);
        let mut last_emitted: Option<(f32, i32)> = None;

        for (i, n) in notes.iter().enumerate() {
            let q_beat = (((n.onset_ms / beat_ms) * 4.0).round() / 4.0).max(0.0) as f32;
            let midi_v = folded_midis[i];
            if last_emitted.is_some_and(|(lb, lm)| lm == midi_v && (q_beat - lb).abs() < 0.30) {
                continue;
            }
            last_emitted = Some((q_beat, midi_v));
            let dur_beats = (((n.duration_ms / beat_ms) * 4.0).round() / 4.0).clamp(0.25, 8.0) as f32;
            let (str_idx, fret) = positions[i];
            flat_events.push(q_beat);
            flat_events.push(dur_beats);
            flat_events.push(0.0); // note
            flat_events.push(midi_v as f32);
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

fn small_median(buf: &mut [f32]) -> f32 {
    let n = buf.len();
    if n == 0 {
        return 0.0;
    }
    buf.sort_by(|a, b| a.total_cmp(b));
    buf[n / 2]
}

/// STFT Spectral HPSS + Locally-Whitened Harmonic Comb melody/solo/bass extractor.
/// Cuts through kick/snare/hi-hat transients and polyphonic backing chords to recover
/// lead riffs, upper-register guitar solos, and bass lines offline inside WASM.
fn extract_spectral_melody(
    samples: &[f32],
    sr: f32,
    a4_hz: f32,
    min_midi: i32,
    max_midi: i32,
    prefer_high_voice: bool,
) -> Vec<RawNote> {
    let mut dc = DcBlocker::new();
    let clean: Vec<f32> = samples
        .iter()
        .map(|&s| dc.process(if s.is_finite() { s.clamp(-1.5, 1.5) } else { 0.0 }))
        .collect();

    if clean.len() < CHORD_WINDOW {
        return Vec::new();
    }

    const HOP: usize = 1024;
    let mut analyzer = ChordAnalyzer::new(sr);
    let max_bin = ((4200.0 * FFT_SIZE as f32) / sr)
        .ceil()
        .min((FFT_SIZE / 2 - 2) as f32) as usize;
    let min_hz = midi_to_hz(min_midi as f32, a4_hz) * 0.85;
    let min_bin = ((min_hz * FFT_SIZE as f32) / sr).floor().max(2.0) as usize;

    let n_frames = (clean.len() - CHORD_WINDOW) / HOP + 1;
    let n_bins = max_bin + 1;
    let mut spec: Vec<Vec<f32>> = Vec::with_capacity(n_frames);
    let mut frame_rms_db: Vec<f32> = Vec::with_capacity(n_frames);

    for t in 0..n_frames {
        let start = t * HOP;
        let win = &clean[start..start + CHORD_WINDOW];
        let rms = (win.iter().map(|&x| x * x).sum::<f32>() / (CHORD_WINDOW as f32)).sqrt();
        let center = &win[CHORD_WINDOW / 4..(3 * CHORD_WINDOW) / 4];
        let c_rms = (center.iter().map(|&x| x * x).sum::<f32>() / (center.len() as f32)).sqrt();
        // Require signal inside center half of Hann window so leading-edge onset tapers don't emit phantom partials
        let eff_rms = rms.min(c_rms * 1.45);
        frame_rms_db.push(if eff_rms > 1e-6 { 20.0 * eff_rms.log10() } else { -96.0 });
        analyzer.compute_spectrum_range(win, 0, max_bin);
        spec.push(analyzer.spectrum_slice(max_bin).to_vec());
    }

    // 1. STFT HPSS Wiener harmonic mask: temporal median (H) vs frequency median (P)
    let mut harm: Vec<Vec<f32>> = vec![vec![0.0_f32; n_bins]; n_frames];
    let mut t_win = [0.0_f32; 7];
    let mut f_win = [0.0_f32; 9];

    for t in 0..n_frames {
        if frame_rms_db[t] < -46.0 {
            continue;
        }
        // Check RAW FFT flatness/SNR before HPSS so white/pink noise is rejected with 0 events
        let s_row = &spec[t][min_bin..=max_bin];
        let s_max = s_row.iter().copied().fold(0.0_f32, f32::max);
        let s_mean = s_row.iter().sum::<f32>() / (s_row.len().max(1) as f32);
        if s_max < 1e-4 || (s_max / (s_mean + 1e-9)) < 4.2 {
            continue;
        }

        let t0 = t.saturating_sub(3);
        let t1 = (t + 3).min(n_frames - 1);
        let t_cnt = t1 - t0 + 1;

        for k in min_bin..=max_bin {
            for (i, tt) in (t0..=t1).enumerate() {
                t_win[i] = spec[tt][k];
            }
            let h_val = small_median(&mut t_win[..t_cnt]);

            let k0 = k.saturating_sub(4).max(min_bin);
            let k1 = (k + 4).min(max_bin);
            let k_cnt = k1 - k0 + 1;
            f_win[..k_cnt].copy_from_slice(&spec[t][k0..=k1]);
            let p_val = small_median(&mut f_win[..k_cnt]);

            let h2 = h_val * h_val;
            let p2 = p_val * p_val;
            let mask = h2 / (h2 + p2 + 1e-12);
            harm[t][k] = spec[t][k] * mask;
        }
    }

    // 2. Per-frame whitened harmonic comb pitch detection
    let harm_weights = [1.0_f32, 0.72, 0.50, 0.34, 0.22];
    let cents_tol_ratio_lo = 2.0_f32.powf(-28.0 / 1200.0);
    let cents_tol_ratio_hi = 2.0_f32.powf(28.0 / 1200.0);
    let cents_hi_delta = cents_tol_ratio_hi - 1.0;
    const MAX_HALF_HZ: f32 = 22.0;
    let midi_freqs: Vec<f32> = (min_midi..=max_midi)
        .map(|m| midi_to_hz(m as f32, a4_hz))
        .collect();
    let mut frame_midi: Vec<Option<(i32, f32, f32)>> = vec![None; n_frames]; // (midi, conf, peak_energy)
    let mut bg_buf = Vec::with_capacity(n_bins);
    let mut local_floor = vec![0.0_f32; n_bins];
    let mut whiten = vec![0.0_f32; n_bins];

    let span = (max_midi - min_midi + 1).max(1) as usize;
    let mut comb_scores: Vec<(f32, f32, u32)> = vec![(0.0, 0.0, 0); span];
    let mut raw_scores: Vec<f32> = vec![0.0; span];

    for t in 0..n_frames {
        if frame_rms_db[t] < -46.0 {
            continue;
        }
        let s_row = &spec[t][min_bin..=max_bin];
        let s_max = s_row.iter().copied().fold(0.0_f32, f32::max);
        let s_mean = s_row.iter().sum::<f32>() / (s_row.len().max(1) as f32);
        if s_max < 1e-4 || (s_max / (s_mean + 1e-9)) < 4.2 {
            continue;
        }

        let h_row = &harm[t];
        bg_buf.clear();
        bg_buf.extend_from_slice(&h_row[min_bin..=max_bin]);
        let frame_med = small_median(&mut bg_buf);
        let frame_max = h_row[min_bin..=max_bin].iter().copied().fold(0.0_f32, f32::max);
        let snr = frame_max / (frame_med + 1e-9);
        if frame_max < 1e-4 || snr < 3.8 {
            continue;
        }

        // Local spectral whitening uses median excluding [k-3..k+3] and < 1.7*k so low E2 never hits its 2nd harmonic
        let mut win_buf = [0.0_f32; 33];
        for k in min_bin..=max_bin {
            let lo = k.saturating_sub(16).max(min_bin);
            let hi = (k + 16).min(max_bin).min(((k * 17) / 10).max(k + 5));
            let excl_lo = k.saturating_sub(3);
            let excl_hi = k + 3;
            let mut cnt = 0_usize;
            for (idx_b, &v) in h_row[lo..=hi].iter().enumerate() {
                let b = lo + idx_b;
                if (b < excl_lo || b > excl_hi) && cnt < win_buf.len() {
                    win_buf[cnt] = v;
                    cnt += 1;
                }
            }
            let floor_k = if cnt > 0 {
                small_median(&mut win_buf[..cnt]).max(frame_med)
            } else {
                frame_med
            };
            local_floor[k] = floor_k;
            whiten[k] = (h_row[k] - 0.72 * floor_k).max(0.0);
        }

        let peak_bin_energy = |freq_hz: f32| -> f32 {
            let df = (freq_hz * cents_hi_delta).min(MAX_HALF_HZ);
            let b0 = (((freq_hz - df).max(1.0) * FFT_SIZE as f32) / sr)
                .floor()
                .max(1.0) as usize;
            let b1 = (((freq_hz + df) * FFT_SIZE as f32) / sr).ceil() as usize;
            if b0 > max_bin {
                return 0.0;
            }
            let hi = b1.min(max_bin);
            let mut best = 0.0_f32;
            for &v in &whiten[b0..=hi] {
                if v > best {
                    best = v;
                }
            }
            best
        };

        let raw_bin_energy = |freq_hz: f32| -> (f32, f32) {
            let df = (freq_hz * cents_hi_delta).min(MAX_HALF_HZ);
            let b0 = (((freq_hz - df).max(1.0) * FFT_SIZE as f32) / sr)
                .floor()
                .max(1.0) as usize;
            let b1 = (((freq_hz + df) * FFT_SIZE as f32) / sr).ceil() as usize;
            if b0 > max_bin {
                return (0.0, 1.0);
            }
            let hi = b1.min(max_bin);
            let mut best = 0.0_f32;
            let mut fl = local_floor[b0];
            for k in b0..=hi {
                if h_row[k] > best {
                    best = h_row[k];
                    fl = local_floor[k];
                }
            }
            (best, fl)
        };

        // Pass 1: score every MIDI candidate in range
        for m in min_midi..=max_midi {
            let idx = (m - min_midi) as usize;
            comb_scores[idx] = (0.0, 0.0, 0);
            raw_scores[idx] = 0.0;

            let f0 = midi_freqs[idx];
            let (raw_f0, floor_f0) = raw_bin_energy(f0);
            if raw_f0 < floor_f0 * 1.8 {
                continue;
            }

            let h1 = peak_bin_energy(f0);
            if h1 <= 0.0 {
                continue;
            }

            let mut comb = 0.0_f32;
            let mut max_h = h1;
            let mut active_h = 0_u32;
            for (h_idx, &w) in harm_weights.iter().enumerate() {
                let hf = f0 * ((h_idx + 1) as f32);
                if hf * cents_tol_ratio_lo * FFT_SIZE as f32 / sr > max_bin as f32 {
                    break;
                }
                let e = peak_bin_energy(hf);
                if e > h1 * 0.12 {
                    active_h += 1;
                }
                if e > max_h {
                    max_h = e;
                }
                comb += w * e;
            }

            if h1 < 0.15 * max_h {
                continue;
            }

            let score = comb * (1.0 + 0.08 * (active_h as f32));
            let prom = (raw_f0 / (floor_f0 * 5.0)).min(1.0);
            comb_scores[idx] = (score, prom, active_h);
            raw_scores[idx] = score;
        }

        // Pass 2: suppress harmonic ghosts (integer harmonics k = 2..=16 of lower active fundamentals)
        let mut best_global: Option<(i32, f32, f32)> = None;
        let mut best_high: Option<(i32, f32, f32, u32)> = None;

        for m in min_midi..=max_midi {
            let idx = (m - min_midi) as usize;
            let (sc, prom, active_h) = comb_scores[idx];
            if sc <= 0.0 {
                continue;
            }
            let f_m = midi_freqs[idx];
            let mut is_harmonic_ghost = false;
            if m - min_midi >= 12 {
                for low_m in min_midi..=(m - 12) {
                    let low_idx = (low_m - min_midi) as usize;
                    if raw_scores[low_idx] < sc * 0.72 {
                        continue;
                    }
                    let ratio = f_m / midi_freqs[low_idx];
                    let k = ratio.round();
                    if (2.0..=16.0).contains(&k) && (ratio - k).abs() / k <= 0.042 {
                        is_harmonic_ghost = true;
                        break;
                    }
                }
            }
            if is_harmonic_ghost {
                continue;
            }

            if best_global.is_none_or(|b| sc > b.1) {
                best_global = Some((m, sc, prom));
            }
            if prefer_high_voice && m >= 55 && active_h >= 2 && best_high.is_none_or(|b| sc > b.1) {
                best_high = Some((m, sc, prom, active_h));
            }
        }

        if let Some((gm, gscore, gprom)) = best_global {
            let chosen = if let Some((hm, hscore, hprom, h_act)) = best_high {
                // Only elevate upper-register voice over a stronger lower fundamental when it has real harmonic support
                if h_act >= 2 && hscore >= gscore * 0.72 {
                    (hm, hscore, (0.72 + 0.25 * hprom).clamp(0.55, 0.98))
                } else {
                    (gm, gscore, (0.68 + 0.28 * gprom).clamp(0.55, 0.98))
                }
            } else {
                (gm, gscore, (0.68 + 0.28 * gprom).clamp(0.55, 0.98))
            };
            frame_midi[t] = Some(chosen);
        }
    }

    // 3. 3-frame temporal smoothing (eliminates 1-frame glitches)
    let mut smoothed: Vec<Option<(i32, f32, f32)>> = vec![None; n_frames];
    for t in 0..n_frames {
        let mut cands: [Option<(i32, f32, f32)>; 3] = [
            if t > 0 { frame_midi[t - 1] } else { None },
            frame_midi[t],
            if t + 1 < n_frames { frame_midi[t + 1] } else { None },
        ];
        if let Some(cur) = cands[1] {
            let mut votes = 1;
            if cands[0].is_some_and(|x| x.0 == cur.0) {
                votes += 1;
            }
            if cands[2].is_some_and(|x| x.0 == cur.0) {
                votes += 1;
            }
            if votes >= 2 {
                smoothed[t] = Some(cur);
            } else if let (Some(a), Some(b)) = (cands[0], cands[2]) {
                if a.0 == b.0 {
                    cands[1] = Some(a);
                    smoothed[t] = cands[1];
                }
            }
        } else if let (Some(a), Some(b)) = (cands[0], cands[2]) {
            if a.0 == b.0 {
                smoothed[t] = Some(a);
            }
        }
    }

    // 4. Segment contiguous regions into notes, splitting repeated same-pitch notes on spectral re-attack
    let hop_ms = (HOP as f64 * 1000.0) / (sr as f64);
    let mut out: Vec<RawNote> = Vec::new();
    let mut t = 0_usize;
    while t < n_frames {
        let Some((midi, _, _)) = smoothed[t] else {
            t += 1;
            continue;
        };
        let start_t = t;
        let mut conf_sum = 0.0_f32;
        let mut count = 0_usize;
        let mut min_energy = smoothed[t].map(|x| x.1).unwrap_or(0.0);

        while t < n_frames {
            let Some((m, energy, conf)) = smoothed[t] else {
                break;
            };
            if m != midi {
                break;
            }
            // Re-attack split if same pitch sustains >= 4 frames, dips, then jumps > 2.0x in energy
            if t - start_t >= 4 && energy > min_energy * 2.1 {
                break;
            }
            if energy < min_energy {
                min_energy = energy;
            }
            conf_sum += conf;
            count += 1;
            t += 1;
        }

        if count >= 3 {
            out.push(RawNote {
                onset_ms: (start_t as f64) * hop_ms,
                duration_ms: (count as f64) * hop_ms,
                midi,
                confidence: (conf_sum / (count as f32)).clamp(0.55, 0.98),
            });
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

    let total_beats = (samples.len() as f32 / sr) * (bpm / 60.0);
    let step_beats = if total_beats < 7.5 { 1.0_f32 } else { 2.0_f32 };
    let step_samples = ((60.0 / bpm) * step_beats * sr).round().max(512.0) as usize;
    let body_offset = (0.08 * sr).round() as usize;
    let min_bin = ((74.0 * FFT_SIZE as f32) / sr).floor().max(2.0) as usize;
    let max_bin = ((900.0 * FFT_SIZE as f32) / sr)
        .ceil()
        .min((FFT_SIZE / 2 - 2) as f32) as usize;

    let mut raw_windows: Vec<(f32, Option<(usize, f32)>)> = Vec::new();
    let mut pos = 0_usize;
    let mut beat = 0.0_f32;
    let sub_offsets = [
        body_offset,
        body_offset + (step_samples * 42) / 100,
        body_offset + (step_samples * 72) / 100,
    ];

    while pos + CHORD_WINDOW <= clean.len() {
        let mut accum_chroma = [0.0_f32; 12];
        let mut snr_sum = 0.0_f32;
        let mut valid_sub = 0_usize;

        for &off in &sub_offsets {
            let win_start = (pos + off).min(clean.len() - CHORD_WINDOW);
            let window = &clean[win_start..win_start + CHORD_WINDOW];
            let rms = (window.iter().map(|&x| x * x).sum::<f32>() / (CHORD_WINDOW as f32)).sqrt();
            let rms_db = if rms > 1e-6 { 20.0 * rms.log10() } else { -96.0 };
            if rms_db < -48.0 {
                continue;
            }

            let (max_mag, mag_sum) = analyzer.compute_spectrum_range(window, min_bin, max_bin);
            let avg_mag = mag_sum / ((max_bin - min_bin + 1).max(1) as f32);
            let peak_snr = max_mag / (avg_mag + 1e-9);
            if max_mag < 1e-4 || peak_snr < 3.6 {
                continue;
            }

            let mag = analyzer.spectrum_slice(max_bin);
            let mut ch = [0.0_f32; 12];
            let peak_floor = max_mag * 0.04;
            for k in (min_bin + 1)..max_bin {
                let m = mag[k];
                if m < peak_floor || m < mag[k - 1] || m < mag[k + 1] {
                    continue;
                }
                let denom = mag[k - 1] - 2.0 * m + mag[k + 1];
                let delta = if denom.abs() > 1e-9 {
                    (0.5 * (mag[k - 1] - mag[k + 1]) / denom).clamp(-0.5, 0.5)
                } else {
                    0.0
                };
                let freq = (k as f32 + delta) * sr / (FFT_SIZE as f32);
                let midi_f = hz_to_midi(freq, a4_hz);
                let nearest = midi_f.round() as i32;
                if (midi_f - nearest as f32).abs() <= 0.36 {
                    let pc = nearest.rem_euclid(12) as usize;
                    // Logarithmic magnitude compression keeps loud lead solos from crushing chord triads
                    let band_w = if freq <= 380.0 { 1.15 } else { 0.75 };
                    let e = (1.0 + 28.0 * (m / max_mag)).ln() * band_w;
                    ch[pc] += e;
                }
            }

            let raw_ch = ch;
            for (pc, &rv) in raw_ch.iter().enumerate() {
                let fifth = (pc + 7) % 12;
                let bleed = rv * 0.28;
                ch[fifth] = (ch[fifth] - bleed.min(ch[fifth] * 0.55)).max(0.0);
            }

            for (dst, &v) in accum_chroma.iter_mut().zip(ch.iter()) {
                *dst += v;
            }
            snr_sum += peak_snr;
            valid_sub += 1;
        }

        let best = if valid_sub > 0 {
            let total_chroma: f32 = accum_chroma.iter().sum();
            if total_chroma > 1e-5 {
                score_24_chords(&accum_chroma, snr_sum / (valid_sub as f32), total_chroma)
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

        let min_rt = chroma[root].min(chroma[third]);
        if min_rt < total_chroma * 0.05 {
            continue;
        }

        let weighted = (1.15 * chroma[root] + 1.05 * chroma[third] + 0.85 * chroma[fifth]) / total_chroma;
        let score = weighted - 0.28 * (out_energy / total_chroma);
        if score > best_score {
            best_score = score;
            best_id = chord_id;
        }
    }

    if best_score >= 0.34 {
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
    match root_pc.rem_euclid(12) {
        4..=7 => 0,
        8..=11 | 0 => 1,
        _ => 2,
    }
}
