//! Independent offline DSP benchmark & fixture generator (FF-16).

mod synth;
mod wav;

use std::env;
use std::fs;
use std::path::{Path, PathBuf};

use fretforge_dsp::evaluator::{evaluate_chord, evaluate_note};
use fretforge_dsp::transcribe::{transcribe_song, TranscribeMode, EVENT_STRIDE};
use fretforge_dsp::types::{
    midi_to_hz, AssessmentStatus, ChordStatus, NoteEventStatus, TunerStatus, STANDARD_TUNING_MIDI,
};
use fretforge_dsp::FretForgeEngine;

use synth::{
    synth_clipped_overload, synth_drum_loop, synth_karplus_strong, synth_pink_noise, synth_sine,
    synth_strum, synth_white_noise, PluckParams,
};
use wav::{read_wav_mono_f32, write_wav_mono_i16};

fn pc_mask(pcs: &[i32]) -> u16 {
    let mut m = 0_u16;
    for &p in pcs {
        m |= 1_u16 << p.rem_euclid(12);
    }
    m
}

fn generate_fixtures(dir: &Path) -> std::io::Result<()> {
    let sr = 48000_u32;

    // 1. Open string tuning fixtures (repeated 3x over 3.6 s for Chrome fake mic streaming)
    let names = ["e2_open", "a2_open", "d3_open", "g3_open", "b3_open", "e4_open"];
    for (idx, &midi) in STANDARD_TUNING_MIDI.iter().enumerate() {
        let freq = midi_to_hz(midi as f32, 440.0);
        let mut buf = Vec::with_capacity(sr as usize * 4);
        for rep in 0..3 {
            let note = synth_karplus_strong(
                sr,
                PluckParams {
                    freq_hz: freq,
                    duration_sec: 1.25,
                    amplitude: 0.48,
                    brightness: 0.58,
                    decay: 0.9984,
                    pick_pos: 0.24,
                    seed: 100 + idx as u64 * 10 + rep,
                },
            );
            buf.extend_from_slice(&note);
        }
        write_wav_mono_i16(&dir.join(format!("{}.wav", names[idx])), sr, &buf)?;
    }

    // 2. First riff (8 original notes at 90 BPM -> 666.7 ms/beat)
    let riff_midis = [40, 45, 50, 55, 59, 64, 59, 50];
    let mut riff = vec![0.0_f32; (sr as f32 * 0.35) as usize];
    for (i, &m) in riff_midis.iter().enumerate() {
        let freq = midi_to_hz(m as f32, 440.0);
        let note = synth_karplus_strong(
            sr,
            PluckParams {
                freq_hz: freq,
                duration_sec: 0.56,
                amplitude: 0.45,
                brightness: 0.60,
                decay: 0.997,
                pick_pos: 0.25,
                seed: 500 + i as u64,
            },
        );
        riff.extend_from_slice(&note);
        riff.extend(vec![0.0_f32; (sr as f32 * 0.106) as usize]);
    }
    write_wav_mono_i16(&dir.join("first_riff.wav"), sr, &riff)?;

    // 3. Chord fixtures
    let em_freqs = [82.41, 123.47, 164.81, 196.00, 246.94, 329.63];
    let am_freqs = [110.00, 164.81, 220.00, 261.63, 329.63];
    let em_partial_freqs = [82.41, 123.47, 164.81, 246.94]; // Missing G!

    write_wav_mono_i16(
        &dir.join("em_chord.wav"),
        sr,
        &synth_strum(sr, &em_freqs, 2.0, 16.0, 0.5, 701),
    )?;
    write_wav_mono_i16(
        &dir.join("am_chord.wav"),
        sr,
        &synth_strum(sr, &am_freqs, 2.0, 16.0, 0.5, 702),
    )?;
    write_wav_mono_i16(
        &dir.join("em_partial.wav"),
        sr,
        &synth_strum(sr, &em_partial_freqs, 2.0, 16.0, 0.5, 703),
    )?;

    // 4. Adverse / negative fixtures
    write_wav_mono_i16(&dir.join("silence.wav"), sr, &vec![0.0_f32; sr as usize * 3])?;
    write_wav_mono_i16(
        &dir.join("white_noise.wav"),
        sr,
        &synth_white_noise(sr as usize * 2, 0.04, 801),
    )?;
    write_wav_mono_i16(
        &dir.join("pink_noise.wav"),
        sr,
        &synth_pink_noise(sr as usize * 2, 0.04, 802),
    )?;
    write_wav_mono_i16(
        &dir.join("hum_60hz.wav"),
        sr,
        &synth_sine(sr, 60.0, sr as usize * 2, 0.12),
    )?;
    write_wav_mono_i16(
        &dir.join("clipped.wav"),
        sr,
        &synth_clipped_overload(sr, sr as usize * 2),
    )?;

    Ok(())
}

struct TunerMetrics {
    mae_cents: f32,
    max_abs_cents: f32,
    cases_passed: usize,
    cases_total: usize,
    wrong_string_ok: bool,
    a4_432_ok: bool,
}

fn run_tuner_suite(sr: u32) -> TunerMetrics {
    let mut abs_errors = Vec::new();
    let mut cases_total = 0_usize;
    let mut cases_passed = 0_usize;

    let detune_offsets = [0.0_f32, -35.0, -12.0, -4.0, 4.0, 15.0, 40.0];
    for (str_idx, &midi) in STANDARD_TUNING_MIDI.iter().enumerate() {
        for (d_idx, &offset_c) in detune_offsets.iter().enumerate() {
            cases_total += 1;
            let mut eng = FretForgeEngine::new(sr as f32);
            eng.set_target_string(str_idx as i32);
            let hz = midi_to_hz((midi as f32) + offset_c / 100.0, 440.0);
            let audio = synth_karplus_strong(
                sr,
                PluckParams {
                    freq_hz: hz,
                    duration_sec: 0.75,
                    amplitude: 0.45,
                    brightness: 0.58,
                    decay: 0.9982,
                    pick_pos: 0.24,
                    seed: 1000 + (str_idx * 20 + d_idx) as u64,
                },
            );
            for chunk in audio.chunks(128) {
                eng.push_samples(chunk);
            }
            let tu = eng.tuner();
            let err = (tu.cents - offset_c).abs();
            abs_errors.push(err);

            let status_ok = if offset_c.abs() <= 5.0 {
                tu.status == TunerStatus::InTune
            } else if offset_c < 0.0 {
                tu.status == TunerStatus::Flat
            } else {
                tu.status == TunerStatus::Sharp
            };
            if err <= 5.0 && status_ok {
                cases_passed += 1;
            } else {
                eprintln!(
                    "tuner_fail sr={sr} str={str_idx} offset={offset_c} got_cents={:.2} status={:?} hz={:.2} pitch_conf={:.3} clarity={:.3} rms={:.1} clip={}",
                    tu.cents, tu.status, tu.detected_hz, eng.pitch().confidence, eng.pitch().clarity, eng.telemetry().rms_dbfs, eng.telemetry().clipping
                );
            }
        }
    }

    // Wrong-string check: lock string 0 (E2), play string 2 (D3)
    let mut ws_eng = FretForgeEngine::new(sr as f32);
    ws_eng.set_target_string(0);
    let d3_hz = midi_to_hz(50.0, 440.0);
    let d3_audio = synth_karplus_strong(
        sr,
        PluckParams {
            freq_hz: d3_hz,
            duration_sec: 0.7,
            seed: 2222,
            ..PluckParams::default()
        },
    );
    ws_eng.push_samples(&d3_audio);
    let wrong_string_ok =
        ws_eng.tuner().status == TunerStatus::WrongString && ws_eng.tuner().wrong_string_index == 2;

    // A4 = 432 Hz check
    let mut a4_eng = FretForgeEngine::new(sr as f32);
    a4_eng.set_a4_hz(432.0);
    a4_eng.set_target_string(1); // A2
    let a2_432_hz = midi_to_hz(45.0, 432.0);
    let a2_audio = synth_karplus_strong(
        sr,
        PluckParams {
            freq_hz: a2_432_hz,
            duration_sec: 0.7,
            seed: 3333,
            ..PluckParams::default()
        },
    );
    a4_eng.push_samples(&a2_audio);
    let a4_432_ok = a4_eng.tuner().status == TunerStatus::InTune && a4_eng.tuner().cents.abs() <= 5.0;

    let mae = abs_errors.iter().sum::<f32>() / (abs_errors.len().max(1) as f32);
    let max_abs = abs_errors.iter().copied().fold(0.0_f32, f32::max);
    TunerMetrics {
        mae_cents: mae,
        max_abs_cents: max_abs,
        cases_passed,
        cases_total,
        wrong_string_ok,
        a4_432_ok,
    }
}

struct MonoMetrics {
    total_expected: usize,
    true_positives: usize,
    false_positives: usize,
    precision: f32,
    recall: f32,
    p50_latency_ms: f64,
    p95_latency_ms: f64,
}

fn run_held_out_mono_suite(sr: u32) -> MonoMetrics {
    // Held-out 36 notes across all 6 strings (frets 0, 2, 3, 5, 7, 10) with varied synth params
    let frets = [0, 2, 3, 5, 7, 10];
    let mut total_expected = 0_usize;
    let mut tp = 0_usize;
    let mut fp = 0_usize;
    let mut latencies_ms = Vec::new();

    let mut eng = FretForgeEngine::new(sr as f32);
    let gap = vec![0.0_f32; (sr as f32 * 0.28) as usize];
    eng.push_samples(&gap);

    for (s_idx, &open_midi) in STANDARD_TUNING_MIDI.iter().enumerate() {
        for (f_idx, &fret) in frets.iter().enumerate() {
            total_expected += 1;
            let expected_midi = open_midi + fret;
            let freq = midi_to_hz(expected_midi as f32, 440.0);
            let brightness = 0.42 + 0.08 * ((s_idx + f_idx) % 5) as f32;
            let amp = 0.24 + 0.06 * (f_idx as f32);
            let audio = synth_karplus_strong(
                sr,
                PluckParams {
                    freq_hz: freq,
                    duration_sec: 0.48,
                    amplitude: amp,
                    brightness,
                    decay: 0.9968,
                    pick_pos: 0.18 + 0.04 * (f_idx as f32),
                    seed: 4000 + (s_idx * 17 + f_idx) as u64,
                },
            );

            let true_onset_ms = eng.clock_ms();
            let mut last_seq = eng.note_event().seq;
            let mut confirmed_for_note = false;

            for chunk in audio.chunks(128) {
                let seq = eng.push_samples(chunk);
                if seq != last_seq {
                    last_seq = seq;
                    let ev = eng.note_event();
                    if ev.status == NoteEventStatus::Confirmed {
                        let lat = eng.clock_ms() - true_onset_ms;
                        let assess = evaluate_note(expected_midi, 50.0, None, 150.0, &ev, false);
                        if assess.status == AssessmentStatus::Correct && !confirmed_for_note {
                            confirmed_for_note = true;
                            tp += 1;
                            latencies_ms.push(lat);
                        } else {
                            fp += 1;
                        }
                    }
                }
            }

            // Silence gap between notes (check no false events during gap)
            if !confirmed_for_note {
                eprintln!(
                    "mono_miss sr={sr} s={s_idx} f={f_idx} midi={expected_midi} last_ev={:?} p_conf={:.3} p_hz={:.1} rms={:.1}",
                    eng.note_event(),
                    eng.pitch().confidence,
                    eng.pitch().freq_hz,
                    eng.telemetry().rms_dbfs
                );
            }
            for chunk in gap.chunks(128) {
                let seq = eng.push_samples(chunk);
                if seq != last_seq {
                    last_seq = seq;
                    let ev = eng.note_event();
                    if ev.status == NoteEventStatus::Confirmed {
                        fp += 1;
                    }
                }
            }
        }
    }

    latencies_ms.sort_by(|a, b| a.total_cmp(b));
    let p50 = if latencies_ms.is_empty() {
        0.0
    } else {
        latencies_ms[latencies_ms.len() / 2]
    };
    let p95 = if latencies_ms.is_empty() {
        0.0
    } else {
        let idx = ((latencies_ms.len() as f32 * 0.95).ceil() as usize).saturating_sub(1);
        latencies_ms[idx.min(latencies_ms.len() - 1)]
    };

    let precision = if tp + fp > 0 {
        tp as f32 / (tp + fp) as f32
    } else {
        0.0
    };
    let recall = tp as f32 / total_expected.max(1) as f32;

    MonoMetrics {
        total_expected,
        true_positives: tp,
        false_positives: fp,
        precision,
        recall,
        p50_latency_ms: p50,
        p95_latency_ms: p95,
    }
}

struct NegativeMetrics {
    credited_events: usize,
    clipped_detected: bool,
    playback_gate_blocked: bool,
    octave_mismatch_rejected: bool,
    wrong_note_rejected: bool,
}

fn run_negative_suite(fixtures_dir: &Path) -> NegativeMetrics {
    let mut credited = 0_usize;

    for name in ["silence.wav", "white_noise.wav", "pink_noise.wav", "hum_60hz.wav"] {
        let (sr, samples) = read_wav_mono_f32(&fixtures_dir.join(name)).expect("fixture wav");
        let mut eng = FretForgeEngine::new(sr as f32);
        let mut last_seq = 0_u32;
        for chunk in samples.chunks(128) {
            let seq = eng.push_samples(chunk);
            if seq != last_seq {
                last_seq = seq;
                if eng.note_event().status == NoteEventStatus::Confirmed {
                    credited += 1;
                }
            }
        }
        if eng.tuner().status == TunerStatus::InTune {
            credited += 1;
        }
    }

    // Clipped overload check
    let (sr_c, samples_c) = read_wav_mono_f32(&fixtures_dir.join("clipped.wav")).expect("clipped wav");
    let mut eng_c = FretForgeEngine::new(sr_c as f32);
    let mut saw_clip = false;
    let mut last_seq_c = 0_u32;
    for chunk in samples_c.chunks(128) {
        let seq = eng_c.push_samples(chunk);
        if eng_c.telemetry().clipping {
            saw_clip = true;
        }
        if seq != last_seq_c {
            last_seq_c = seq;
            if eng_c.note_event().status == NoteEventStatus::Confirmed {
                credited += 1;
            }
        }
    }

    // Playback gate check using real E2 audio
    let (sr_e, samples_e) = read_wav_mono_f32(&fixtures_dir.join("e2_open.wav")).expect("e2 wav");
    let mut eng_pg = FretForgeEngine::new(sr_e as f32);
    eng_pg.set_playback_gate(true);
    let seq_pg = eng_pg.push_samples(&samples_e);
    let playback_gate_blocked = seq_pg == 0 && eng_pg.tuner().status == TunerStatus::Silent;
    if !playback_gate_blocked {
        credited += 1;
    }

    // Wrong note & octave mismatch check
    let mut eng_wn = FretForgeEngine::new(48000.0);
    let audio_e3 = synth_karplus_strong(
        48000,
        PluckParams {
            freq_hz: midi_to_hz(52.0, 440.0), // E3
            duration_sec: 0.5,
            seed: 901,
            ..PluckParams::default()
        },
    );
    let mut captured_ev = None;
    let mut last_wn_seq = 0_u32;
    for chunk in audio_e3.chunks(128) {
        let seq = eng_wn.push_samples(chunk);
        if seq != last_wn_seq {
            last_wn_seq = seq;
            let ev = eng_wn.note_event();
            if ev.status == NoteEventStatus::Confirmed {
                captured_ev = Some(ev);
            }
        }
    }
    let (octave_mismatch_rejected, wrong_note_rejected) = if let Some(ev) = captured_ev {
        (
            evaluate_note(40, 50.0, None, 150.0, &ev, false).status == AssessmentStatus::Incorrect,
            evaluate_note(55, 50.0, None, 150.0, &ev, false).status == AssessmentStatus::Incorrect,
        )
    } else {
        eprintln!(
            "neg_e3_miss last_ev={:?} p_conf={:.3} p_hz={:.1} rms={:.1}",
            eng_wn.note_event(),
            eng_wn.pitch().confidence,
            eng_wn.pitch().freq_hz,
            eng_wn.telemetry().rms_dbfs
        );
        (false, false)
    };
    if !octave_mismatch_rejected || !wrong_note_rejected {
        credited += 1;
    }

    NegativeMetrics {
        credited_events: credited,
        clipped_detected: saw_clip,
        playback_gate_blocked,
        octave_mismatch_rejected,
        wrong_note_rejected,
    }
}

struct ChordMetrics {
    total: usize,
    passed: usize,
    noise_false_positives: usize,
    details: Vec<String>,
}

fn run_chord_suite(sr: u32) -> ChordMetrics {
    let chords: [(&str, &[f32], u16); 7] = [
        ("Em", &[82.41, 123.47, 164.81, 196.00, 246.94, 329.63], pc_mask(&[4, 7, 11])),
        ("Am", &[110.00, 164.81, 220.00, 261.63, 329.63], pc_mask(&[9, 0, 4])),
        ("C", &[130.81, 164.81, 196.00, 261.63, 329.63], pc_mask(&[0, 4, 7])),
        ("G", &[98.00, 123.47, 146.83, 196.00, 246.94, 392.00], pc_mask(&[7, 11, 2])),
        ("D", &[146.83, 220.00, 293.66, 369.99], pc_mask(&[2, 6, 9])),
        ("E", &[82.41, 123.47, 164.81, 207.65, 246.94, 329.63], pc_mask(&[4, 8, 11])),
        ("A", &[110.00, 164.81, 220.00, 277.18, 329.63], pc_mask(&[9, 1, 4])),
    ];

    let mut total = 0_usize;
    let mut passed = 0_usize;
    let mut details = Vec::new();

    // Helper to stream chord audio and read steady-state chord evaluation around ~220-350ms
    let eval_strum = |freqs: &[f32], mask: u16, seed: u64| {
        let mut eng = FretForgeEngine::new(sr as f32);
        eng.set_expected_chord_mask(mask);
        let audio = synth_strum(sr, freqs, 0.42, 14.0, 0.5, seed);
        let mut best = eng.chord();
        for (idx, chunk) in audio.chunks(128).enumerate() {
            eng.push_samples(chunk);
            if idx * 128 >= (sr as usize / 6) {
                let c = eng.chord();
                if c.status != ChordStatus::Silent {
                    best = c;
                }
            }
        }
        best
    };

    // 1. Correct chord matches
    for (idx, (name, freqs, mask)) in chords.iter().enumerate() {
        total += 1;
        let ch = eval_strum(freqs, *mask, 6000 + idx as u64);
        let ok = ch.status == ChordStatus::Correct;
        if ok {
            passed += 1;
        }
        details.push(format!(
            "match:{name} expected={mask:#05x} matched={:#05x} extra={:#05x} status={:?} ok={ok}",
            ch.matched_mask, ch.extra_mask, ch.status
        ));
    }

    // 2. Partial chord check (Em missing G -> Partial, NOT Correct)
    total += 1;
    let ch_p = eval_strum(&[82.41, 123.47, 164.81, 246.94], chords[0].2, 6100);
    let ok_p = ch_p.status == ChordStatus::Partial
        && evaluate_chord(&ch_p, false, false).status == AssessmentStatus::Incorrect;
    if ok_p {
        passed += 1;
    }
    details.push(format!(
        "partial:Em matched={:#05x} extra={:#05x} status={:?} ok={ok_p}",
        ch_p.matched_mask, ch_p.extra_mask, ch_p.status
    ));

    // 3. Wrong chord checks (play Am when Em expected, play C when G expected)
    for (label, played_freqs, expected_mask, seed) in [
        ("Am_vs_Em", chords[1].1, chords[0].2, 6201_u64),
        ("C_vs_G", chords[2].1, chords[3].2, 6202_u64),
        ("D_vs_A", chords[4].1, chords[6].2, 6203_u64),
    ] {
        total += 1;
        let ch_w = eval_strum(played_freqs, expected_mask, seed);
        let ok_w = ch_w.status == ChordStatus::Incorrect;
        if ok_w {
            passed += 1;
        }
        details.push(format!(
            "wrong:{label} matched={:#05x} extra={:#05x} status={:?} ok={ok_w}",
            ch_w.matched_mask, ch_w.extra_mask, ch_w.status
        ));
    }

    // 4. Noise check against expected Em mask
    let mut eng_n = FretForgeEngine::new(sr as f32);
    eng_n.set_expected_chord_mask(chords[0].2);
    eng_n.push_samples(&synth_white_noise(sr as usize, 0.04, 6300));
    let ch_n = eng_n.chord();
    let noise_fp = if ch_n.status == ChordStatus::Correct { 1 } else { 0 };

    ChordMetrics {
        total,
        passed,
        noise_false_positives: noise_fp,
        details,
    }
}

struct TranscribeMetrics {
    riff_notes_matched: usize,
    riff_notes_expected: usize,
    chords_matched: usize,
    chords_expected: usize,
    full_band_solo_matched: usize,
    full_band_solo_expected: usize,
    full_band_chords_matched: usize,
    silence_events: usize,
    noise_events: usize,
}

fn run_transcribe_suite(fixtures_dir: &Path) -> TranscribeMetrics {
    // 1. Positive single-note riff transcription (first_riff.wav)
    let (sr_r, riff_samples) =
        read_wav_mono_f32(&fixtures_dir.join("first_riff.wav")).expect("first_riff wav");
    let riff_out = transcribe_song(&riff_samples, sr_r as f32, 440.0, TranscribeMode::SingleNote);
    let expected_riff = [40_i32, 45, 50, 55, 59, 64, 59, 50];
    let mut cursor = 0_usize;
    for chunk in riff_out.flat_events.as_chunks::<EVENT_STRIDE>().0 {
        let midi = chunk[3].round() as i32;
        if cursor < expected_riff.len() && (midi - expected_riff[cursor]).abs() == 0 {
            cursor += 1;
        }
    }

    // 2. Positive 4-chord progression (Em=16, Am=21, C=0, G=7) at ~90 BPM (1.33s each)
    let sr = 48000_u32;
    let prog_specs: [(usize, &[f32]); 4] = [
        (16, &[82.41, 123.47, 164.81, 196.00, 246.94, 329.63]),
        (21, &[110.00, 164.81, 220.00, 261.63, 329.63]),
        (0, &[130.81, 164.81, 196.00, 261.63, 329.63]),
        (7, &[98.00, 123.47, 146.83, 196.00, 246.94, 392.00]),
    ];
    let mut prog_audio = Vec::new();
    for (idx, (_, freqs)) in prog_specs.iter().enumerate() {
        prog_audio.extend_from_slice(&synth_strum(sr, freqs, 1.333, 14.0, 0.5, 7100 + idx as u64));
    }
    let chord_out = transcribe_song(&prog_audio, sr as f32, 440.0, TranscribeMode::ChordsOnly);
    let mut ch_cursor = 0_usize;
    for chunk in chord_out.flat_events.as_chunks::<EVENT_STRIDE>().0 {
        let cid = chunk[3].round() as usize;
        if ch_cursor < prog_specs.len() && cid == prog_specs[ch_cursor].0 {
            ch_cursor += 1;
        }
    }

    // 3. Full-band stress mix (drums + Em->Am->C->G rhythm chords + guitar solo on top -> full_band_solo.wav)
    let solo_midis = [64_i32, 67, 69, 71, 69, 67, 64, 62];
    let beat_len = ((60.0 / 90.0) * sr as f32).round() as usize; // 90 BPM = 32,000 samples/beat
    let solo_step = beat_len * 2;
    let total_fb = solo_midis.len() * solo_step;
    let mut fb_chords = Vec::with_capacity(total_fb);
    for (idx, (_, freqs)) in prog_specs.iter().enumerate() {
        fb_chords.extend_from_slice(&synth_strum(
            sr,
            freqs,
            (beat_len * 4) as f32 / sr as f32,
            16.0,
            0.34,
            7400 + idx as u64,
        ));
    }
    fb_chords.resize(total_fb, 0.0);
    let fb_drums = synth_drum_loop(sr, total_fb, 90.0, 7500);
    let mut fb_solo = vec![0.0_f32; total_fb];
    for (i, &m) in solo_midis.iter().enumerate() {
        let note = synth_karplus_strong(
            sr,
            PluckParams {
                freq_hz: midi_to_hz(m as f32, 440.0),
                duration_sec: 1.25,
                amplitude: 0.65,
                brightness: 0.64,
                decay: 0.998,
                pick_pos: 0.22,
                seed: 7600 + i as u64,
            },
        );
        let offset = i * solo_step;
        for (j, &v) in note.iter().enumerate() {
            if offset + j < total_fb {
                fb_solo[offset + j] = v;
            }
        }
    }
    let fb_mix: Vec<f32> = (0..total_fb)
        .map(|i| (fb_chords[i] + fb_drums[i] * 0.55 + fb_solo[i]).clamp(-0.95, 0.95))
        .collect();
    write_wav_mono_i16(&fixtures_dir.join("full_band_solo.wav"), sr, &fb_mix)
        .expect("write full_band_solo.wav");

    let fb_lead_out = transcribe_song(&fb_mix, sr as f32, 440.0, TranscribeMode::SingleNote);
    let mut fb_solo_cursor = 0_usize;
    for chunk in fb_lead_out.flat_events.as_chunks::<EVENT_STRIDE>().0 {
        let midi = chunk[3].round() as i32;
        if fb_solo_cursor < solo_midis.len() && midi == solo_midis[fb_solo_cursor] {
            fb_solo_cursor += 1;
        }
    }

    let fb_chords_out = transcribe_song(&fb_mix, sr as f32, 440.0, TranscribeMode::ChordsOnly);
    let mut fb_ch_cursor = 0_usize;
    for chunk in fb_chords_out.flat_events.as_chunks::<EVENT_STRIDE>().0 {
        let cid = chunk[3].round() as usize;
        if fb_ch_cursor < prog_specs.len() && cid == prog_specs[fb_ch_cursor].0 {
            fb_ch_cursor += 1;
        }
    }

    // 4. Negative silence + white noise must emit 0 events
    let (sr_s, sil) = read_wav_mono_f32(&fixtures_dir.join("silence.wav")).expect("silence wav");
    let sil_out = transcribe_song(&sil, sr_s as f32, 440.0, TranscribeMode::Hybrid);

    let (sr_n, noi) =
        read_wav_mono_f32(&fixtures_dir.join("white_noise.wav")).expect("white_noise wav");
    let noi_out = transcribe_song(&noi, sr_n as f32, 440.0, TranscribeMode::Hybrid);

    TranscribeMetrics {
        riff_notes_matched: cursor,
        riff_notes_expected: expected_riff.len(),
        chords_matched: ch_cursor,
        chords_expected: prog_specs.len(),
        full_band_solo_matched: fb_solo_cursor,
        full_band_solo_expected: solo_midis.len(),
        full_band_chords_matched: fb_ch_cursor,
        silence_events: sil_out.event_count(),
        noise_events: noi_out.event_count(),
    }
}

fn main() {
    let args: Vec<String> = env::args().collect();
    let mut fixtures_dir = PathBuf::from("fixtures/v1");
    let mut out_path = PathBuf::from("evidence/m0-dsp-benchmark.json");
    let mut i = 1;
    while i + 1 < args.len() {
        match args[i].as_str() {
            "--fixtures" => {
                fixtures_dir = PathBuf::from(&args[i + 1]);
                i += 2;
            }
            "--out" => {
                out_path = PathBuf::from(&args[i + 1]);
                i += 2;
            }
            _ => i += 1,
        }
    }

    generate_fixtures(&fixtures_dir).expect("failed to generate fixtures");

    let tuner_48 = run_tuner_suite(48000);
    let tuner_44 = run_tuner_suite(44100);
    let mono_48 = run_held_out_mono_suite(48000);
    let mono_44 = run_held_out_mono_suite(44100);
    let negative = run_negative_suite(&fixtures_dir);
    let chord_48 = run_chord_suite(48000);
    let transcribe = run_transcribe_suite(&fixtures_dir);

    let tuner_gate = tuner_48.mae_cents <= 5.0
        && tuner_44.mae_cents <= 5.0
        && tuner_48.wrong_string_ok
        && tuner_48.a4_432_ok;
    let mono_gate = mono_48.precision >= 0.95
        && mono_48.recall >= 0.95
        && mono_44.precision >= 0.95
        && mono_44.recall >= 0.95
        && mono_48.p95_latency_ms <= 150.0;
    let negative_gate = negative.credited_events == 0
        && negative.clipped_detected
        && negative.playback_gate_blocked
        && negative.octave_mismatch_rejected
        && negative.wrong_note_rejected;
    let chord_acc = chord_48.passed as f32 / chord_48.total.max(1) as f32;
    let chord_gate = chord_acc >= 0.85 && chord_48.noise_false_positives == 0;
    let transcribe_gate = transcribe.riff_notes_matched >= 7
        && transcribe.chords_matched >= 3
        && transcribe.full_band_solo_matched >= 6
        && transcribe.full_band_chords_matched >= 3
        && transcribe.silence_events == 0
        && transcribe.noise_events == 0;

    let all_pass = tuner_gate && mono_gate && negative_gate && chord_gate && transcribe_gate;

    let report = format!(
        r#"{{
  "suite": "fretforge-dsp-m0-m2-offline-benchmark",
  "all_gates_passed": {all_pass},
  "gates": {{
    "tuner_mae_le_5c": {tuner_gate},
    "mono_precision_recall_ge_95_and_p95_le_150ms": {mono_gate},
    "negative_zero_credited_events": {negative_gate},
    "chord_discrimination_ge_85_and_zero_noise_fp": {chord_gate},
    "transcribe_riff_chords_and_zero_noise": {transcribe_gate}
  }},
  "tuner_48k": {{
    "mae_cents": {:.3},
    "max_abs_cents": {:.3},
    "cases_passed": {},
    "cases_total": {},
    "wrong_string_ok": {},
    "a4_432_ok": {}
  }},
  "tuner_44k": {{
    "mae_cents": {:.3},
    "max_abs_cents": {:.3},
    "cases_passed": {},
    "cases_total": {},
    "wrong_string_ok": {},
    "a4_432_ok": {}
  }},
  "mono_48k": {{
    "expected": {},
    "true_positives": {},
    "false_positives": {},
    "precision": {:.4},
    "recall": {:.4},
    "p50_latency_ms": {:.2},
    "p95_latency_ms": {:.2}
  }},
  "mono_44k": {{
    "expected": {},
    "true_positives": {},
    "false_positives": {},
    "precision": {:.4},
    "recall": {:.4},
    "p50_latency_ms": {:.2},
    "p95_latency_ms": {:.2}
  }},
  "negative": {{
    "credited_events": {},
    "clipped_detected": {},
    "playback_gate_blocked": {},
    "octave_mismatch_rejected": {},
    "wrong_note_rejected": {}
  }},
  "chord_48k": {{
    "passed": {},
    "total": {},
    "accuracy": {:.4},
    "noise_false_positives": {},
    "details": {:?}
  }},
  "transcribe_suite": {{
    "riff_notes_matched": {},
    "riff_notes_expected": {},
    "chords_matched": {},
    "chords_expected": {},
    "full_band_solo_matched": {},
    "full_band_solo_expected": {},
    "full_band_chords_matched": {},
    "silence_events": {},
    "noise_events": {}
  }}
}}"#,
        tuner_48.mae_cents,
        tuner_48.max_abs_cents,
        tuner_48.cases_passed,
        tuner_48.cases_total,
        tuner_48.wrong_string_ok,
        tuner_48.a4_432_ok,
        tuner_44.mae_cents,
        tuner_44.max_abs_cents,
        tuner_44.cases_passed,
        tuner_44.cases_total,
        tuner_44.wrong_string_ok,
        tuner_44.a4_432_ok,
        mono_48.total_expected,
        mono_48.true_positives,
        mono_48.false_positives,
        mono_48.precision,
        mono_48.recall,
        mono_48.p50_latency_ms,
        mono_48.p95_latency_ms,
        mono_44.total_expected,
        mono_44.true_positives,
        mono_44.false_positives,
        mono_44.precision,
        mono_44.recall,
        mono_44.p50_latency_ms,
        mono_44.p95_latency_ms,
        negative.credited_events,
        negative.clipped_detected,
        negative.playback_gate_blocked,
        negative.octave_mismatch_rejected,
        negative.wrong_note_rejected,
        chord_48.passed,
        chord_48.total,
        chord_acc,
        chord_48.noise_false_positives,
        chord_48.details,
        transcribe.riff_notes_matched,
        transcribe.riff_notes_expected,
        transcribe.chords_matched,
        transcribe.chords_expected,
        transcribe.full_band_solo_matched,
        transcribe.full_band_solo_expected,
        transcribe.full_band_chords_matched,
        transcribe.silence_events,
        transcribe.noise_events,
    );

    if let Some(parent) = out_path.parent() {
        fs::create_dir_all(parent).expect("create evidence dir");
    }
    fs::write(&out_path, &report).expect("write report");
    println!("{report}");

    if !all_pass {
        std::process::exit(1);
    }
}
