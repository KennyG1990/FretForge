//! Deterministic Karplus-Strong plucked guitar synthesizer and adverse signal generators.

use core::f32::consts::PI;

pub struct Rng(u64);

impl Rng {
    pub fn new(seed: u64) -> Self {
        Self(seed.max(1))
    }

    pub fn next_u32(&mut self) -> u32 {
        // xorshift64*
        let mut x = self.0;
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        self.0 = x;
        ((x.wrapping_mul(0x2545_F491_4F6C_DD1D)) >> 32) as u32
    }

    pub fn next_f32(&mut self) -> f32 {
        (self.next_u32() as f32) / (u32::MAX as f32)
    }

    pub fn next_bipolar(&mut self) -> f32 {
        self.next_f32() * 2.0 - 1.0
    }
}

#[derive(Debug, Clone, Copy)]
pub struct PluckParams {
    pub freq_hz: f32,
    pub duration_sec: f32,
    pub amplitude: f32,
    pub brightness: f32, // 0.1..0.95 (low-pass weighting)
    pub decay: f32,      // 0.992..0.9992
    pub pick_pos: f32,   // 0.1..0.45 comb position
    pub seed: u64,
}

impl Default for PluckParams {
    fn default() -> Self {
        Self {
            freq_hz: 110.0,
            duration_sec: 1.5,
            amplitude: 0.42,
            brightness: 0.55,
            decay: 0.9975,
            pick_pos: 0.24,
            seed: 42,
        }
    }
}

/// Generates a physically-modeled Karplus-Strong plucked guitar note with exact fractional allpass tuning.
pub fn synth_karplus_strong(sample_rate: u32, p: PluckParams) -> Vec<f32> {
    let sr = sample_rate as f32;
    let total_samples = ((p.duration_sec * sr).round() as usize).max(1);
    let mut out = vec![0.0_f32; total_samples];

    // Weighted 2-tap loop lowpass: y_lp = (1 - b)*x[n] + b*x[n-1], phase delay at DC ~= b samples.
    // Keep b in [0.15, 0.55] so loop stays bright and stable.
    let b = (1.0 - p.brightness).clamp(0.15, 0.55);
    let period = (sr / p.freq_hz.max(40.0)).max(6.0);

    // Choose integer delay n_int so remaining fractional delay d lies in [0.5, 1.5)
    let target_delay = period - b;
    let n_int = (target_delay - 0.5).floor().max(2.0) as usize;
    let frac = (target_delay - n_int as f32).clamp(0.2, 1.8);
    let ap_c = (1.0 - frac) / (1.0 + frac);

    let mut ring = vec![0.0_f32; n_int];
    let mut rng = Rng::new(p.seed);

    // Pick excitation burst shaped with simple lowpass and pick-position comb
    let mut prev_exc = 0.0_f32;
    for s in &mut ring {
        let white = rng.next_bipolar();
        prev_exc = 0.55 * white + 0.45 * prev_exc;
        *s = prev_exc;
    }
    let comb_delay = ((n_int as f32) * p.pick_pos).round().max(1.0) as usize;
    let ring_copy = ring.clone();
    for i in 0..n_int {
        let delayed = ring_copy[(i + n_int - (comb_delay % n_int)) % n_int];
        ring[i] -= 0.72 * delayed;
    }
    // Remove DC from burst
    let mean = ring.iter().sum::<f32>() / (n_int as f32);
    for s in &mut ring {
        *s -= mean;
    }

    let mut idx = 0_usize;
    let mut prev_tap = 0.0_f32;
    let mut ap_x1 = 0.0_f32;
    let mut ap_y1 = 0.0_f32;
    let fade_samples = ((0.03 * sr) as usize).min(total_samples);

    // Frequency-independent physical string decay (~1.6s time constant scaled from p.decay)
    let tau_sec = (1.6 / ((1.0 - p.decay).max(0.0005) / 0.0025)).clamp(0.65, 3.2);
    let per_period_decay = (-1.0 / (tau_sec * p.freq_hz.max(60.0))).exp().clamp(0.975, 0.9994);

    for (n, dst) in out.iter_mut().enumerate() {
        let cur = ring[idx];
        let lp = (1.0 - b) * cur + b * prev_tap;
        prev_tap = cur;

        let ap_y = ap_c * lp + ap_x1 - ap_c * ap_y1;
        ap_x1 = lp;
        ap_y1 = ap_y;

        let next_val = ap_y * per_period_decay;
        ring[idx] = next_val;
        idx = (idx + 1) % n_int;

        let mut env = 1.0_f32;
        if n >= total_samples - fade_samples {
            env = (total_samples - n) as f32 / (fade_samples.max(1) as f32);
        }
        *dst = cur * env;
    }

    // Normalize by body RMS (after initial 20 ms pick burst) so note amplitude matches real guitar sustain
    let body_start = ((0.02 * sr) as usize).min(total_samples / 3);
    let body_end = ((0.35 * sr) as usize).min(total_samples).max(body_start + 1);
    let body_rms = (out[body_start..body_end].iter().map(|&s| s * s).sum::<f32>()
        / ((body_end - body_start) as f32))
        .sqrt()
        .max(1e-6);
    let target_rms = p.amplitude * 0.32;
    let scale = target_rms / body_rms;
    for s in &mut out {
        *s = (*s * scale).clamp(-0.92, 0.92);
    }
    out
}

/// Synthesizes a strummed guitar chord (list of `(freq_hz, string_idx)` with staggered onset).
pub fn synth_strum(
    sample_rate: u32,
    freqs: &[f32],
    duration_sec: f32,
    stagger_ms: f32,
    amplitude: f32,
    seed: u64,
) -> Vec<f32> {
    let total = ((duration_sec * sample_rate as f32).round() as usize).max(1);
    let mut mix = vec![0.0_f32; total];
    let stagger_samples = ((stagger_ms / 1000.0) * sample_rate as f32).round() as usize;

    for (i, &f) in freqs.iter().enumerate() {
        let offset = i * stagger_samples;
        if offset >= total {
            continue;
        }
        let rem_sec = (total - offset) as f32 / sample_rate as f32;
        let note = synth_karplus_strong(
            sample_rate,
            PluckParams {
                freq_hz: f,
                duration_sec: rem_sec,
                amplitude: 1.0,
                brightness: 0.62 - (i as f32) * 0.04,
                decay: 0.9982,
                pick_pos: 0.22,
                seed: seed + (i as u64) * 97,
            },
        );
        for (j, &s) in note.iter().enumerate() {
            mix[offset + j] += s;
        }
    }

    let max_abs = mix.iter().map(|s| s.abs()).fold(0.0_f32, f32::max);
    if max_abs > 1e-6 {
        let scale = amplitude / max_abs;
        for s in &mut mix {
            *s *= scale;
        }
    }
    mix
}

pub fn synth_white_noise(len: usize, rms_amp: f32, seed: u64) -> Vec<f32> {
    let mut rng = Rng::new(seed);
    // Uniform [-1, 1] has RMS 1/sqrt(3)
    let scale = rms_amp * 3.0_f32.sqrt();
    (0..len).map(|_| (rng.next_bipolar() * scale).clamp(-0.95, 0.95)).collect()
}

pub fn synth_pink_noise(len: usize, rms_amp: f32, seed: u64) -> Vec<f32> {
    let mut rng = Rng::new(seed);
    let mut b0 = 0.0_f32;
    let mut b1 = 0.0_f32;
    let mut b2 = 0.0_f32;
    let mut out = Vec::with_capacity(len);
    let mut sq = 0.0_f32;
    for _ in 0..len {
        let w = rng.next_bipolar();
        b0 = 0.99765 * b0 + w * 0.099046;
        b1 = 0.96300 * b1 + w * 0.2965164;
        b2 = 0.57000 * b2 + w * 1.0526913;
        let p = b0 + b1 + b2 + w * 0.1848;
        sq += p * p;
        out.push(p);
    }
    let cur_rms = (sq / (len.max(1) as f32)).sqrt().max(1e-6);
    let scale = rms_amp / cur_rms;
    for s in &mut out {
        *s = (*s * scale).clamp(-0.95, 0.95);
    }
    out
}

pub fn synth_sine(sample_rate: u32, freq_hz: f32, len: usize, amp: f32) -> Vec<f32> {
    let sr = sample_rate as f32;
    (0..len)
        .map(|i| amp * (2.0 * PI * freq_hz * (i as f32) / sr).sin())
        .collect()
}

pub fn synth_clipped_overload(sample_rate: u32, len: usize) -> Vec<f32> {
    // Hard-clipped broadband noise + 60 Hz hum burst (simulates mic overload clipping)
    let mut raw = synth_white_noise(len, 0.9, 999);
    let hum = synth_sine(sample_rate, 60.0, len, 1.5);
    for (a, b) in raw.iter_mut().zip(hum.iter()) {
        *a = (*a * 2.5 + *b).clamp(-1.0, 1.0);
    }
    raw
}

/// Generates a deterministic kick + snare + eighth-note hi-hat drum backing track.
pub fn synth_drum_loop(sample_rate: u32, total_samples: usize, bpm: f32, seed: u64) -> Vec<f32> {
    let mut out = vec![0.0_f32; total_samples];
    let sr = sample_rate as f32;
    let beat_samples = ((60.0 / bpm.max(40.0)) * sr).round() as usize;
    let eighth_samples = (beat_samples / 2).max(1);
    let mut rng = Rng::new(seed);

    let mut beat_idx = 0_usize;
    let mut pos = 0_usize;
    while pos < total_samples {
        // Kick on beats 0, 2 (mod 4)
        if beat_idx.is_multiple_of(2) {
            let k_len = ((0.16 * sr) as usize).min(total_samples - pos);
            let mut phase = 0.0_f32;
            for i in 0..k_len {
                let t = i as f32 / sr;
                let freq = 48.0 + 75.0 * (-t * 28.0).exp();
                phase += 2.0 * PI * freq / sr;
                out[pos + i] += 0.45 * phase.sin() * (-t * 14.0).exp();
            }
        } else {
            // Snare on beats 1, 3
            let s_len = ((0.14 * sr) as usize).min(total_samples - pos);
            for i in 0..s_len {
                let t = i as f32 / sr;
                let body = (2.0 * PI * 185.0 * t).sin() * (-t * 24.0).exp();
                let wire = rng.next_bipolar() * (-t * 18.0).exp();
                out[pos + i] += 0.24 * body + 0.16 * wire;
            }
        }
        pos += beat_samples;
        beat_idx += 1;
    }

    // Closed hi-hat every eighth note
    let mut e_pos = 0_usize;
    while e_pos < total_samples {
        let h_len = ((0.045 * sr) as usize).min(total_samples - e_pos);
        let mut prev = 0.0_f32;
        for i in 0..h_len {
            let t = i as f32 / sr;
            let w = rng.next_bipolar();
            let hp = w - prev; // 1st-order high-pass
            prev = w;
            out[e_pos + i] += 0.08 * hp * (-t * 75.0).exp();
        }
        e_pos += eighth_samples;
    }

    out
}
