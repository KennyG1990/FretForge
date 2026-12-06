//! YIN pitch detector with parabolic interpolation and guitar octave-up Goertzel guard.

use core::f32::consts::PI;

use crate::types::{round_midi_and_cents, PitchReading};

pub const PITCH_WINDOW: usize = 2048;
pub const YIN_W: usize = 1024;
const MIN_GUITAR_HZ: f32 = 73.0; // Below E2 (82.41 Hz) to allow flat tuning, rejects <=60 Hz hum
const MAX_GUITAR_HZ: f32 = 1350.0; // Above E6 (1318.5 Hz)
const YIN_THRESHOLD: f32 = 0.24;

pub struct YinDetector {
    sample_rate: f32,
    diff: [f32; YIN_W],
    cmndf: [f32; YIN_W],
    hann: [f32; PITCH_WINDOW],
}

impl YinDetector {
    pub fn new(sample_rate: f32) -> Self {
        let mut hann = [0.0_f32; PITCH_WINDOW];
        let denom = (PITCH_WINDOW - 1) as f32;
        for (i, w) in hann.iter_mut().enumerate() {
            *w = 0.5 * (1.0 - (2.0 * PI * i as f32 / denom).cos());
        }
        Self {
            sample_rate: sample_rate.max(8000.0),
            diff: [0.0; YIN_W],
            cmndf: [0.0; YIN_W],
            hann,
        }
    }

    /// Detects fundamental frequency from a filtered frame and raw DC-blocked frame (both length 2048).
    pub fn detect(&mut self, filtered: &[f32], clean: &[f32], a4_hz: f32) -> PitchReading {
        debug_assert!(filtered.len() >= PITCH_WINDOW && clean.len() >= PITCH_WINDOW);

        let energy: f32 = filtered[..PITCH_WINDOW].iter().map(|&s| s * s).sum();
        if energy < 1e-7 {
            return PitchReading::default();
        }

        let min_tau = ((self.sample_rate / MAX_GUITAR_HZ).floor() as usize).max(4);
        let max_tau = ((self.sample_rate / MIN_GUITAR_HZ).ceil() as usize).min(YIN_W - 2);
        if min_tau >= max_tau {
            return PitchReading::default();
        }

        self.diff[0] = 0.0;
        self.cmndf[0] = 1.0;
        let mut running_sum = 0.0_f32;

        let latest = &filtered[YIN_W..PITCH_WINDOW];
        for tau in 1..=max_tau + 1 {
            let shifted = &filtered[(YIN_W - tau)..(PITCH_WINDOW - tau)];
            let mut sum = 0.0_f32;
            for j in 0..YIN_W {
                let d = latest[j] - shifted[j];
                sum += d * d;
            }
            self.diff[tau] = sum;
            running_sum += sum;
            self.cmndf[tau] = if running_sum > 1e-12 {
                sum * (tau as f32) / running_sum
            } else {
                1.0
            };
        }

        // 1. Find first local minimum below YIN_THRESHOLD
        let mut selected_tau = None;
        let mut tau = min_tau;
        while tau <= max_tau {
            if self.cmndf[tau] < YIN_THRESHOLD {
                while tau < max_tau && self.cmndf[tau + 1] < self.cmndf[tau] {
                    tau += 1;
                }
                selected_tau = Some(tau);
                break;
            }
            tau += 1;
        }

        // Fallback to global minimum in range to compute honest low clarity
        let mut tau_pick = match selected_tau {
            Some(t) => t,
            None => {
                let mut best_t = min_tau;
                let mut best_val = self.cmndf[min_tau];
                for (t, &val) in self.cmndf.iter().enumerate().take(max_tau + 1).skip(min_tau + 1) {
                    if val < best_val {
                        best_val = val;
                        best_t = t;
                    }
                }
                best_t
            }
        };

        let mut clarity = (1.0 - self.cmndf[tau_pick]).clamp(0.0, 1.0);
        if self.cmndf[tau_pick] > 0.32 {
            return PitchReading {
                clarity,
                confidence: (clarity * 0.6).min(0.45),
                ..PitchReading::default()
            };
        }

        // 2. Octave-up guard: plucked bass strings (E2/A2) can have stronger 2nd harmonic than f0.
        // Only drop an octave when BOTH CMNDF at 2*tau is low AND the raw frame genuinely contains
        // energy at f/2 (Goertzel check prevents false drops on clean E3/A3 notes!).
        let double_center = tau_pick * 2;
        if double_center + 2 <= max_tau {
            let search_lo = double_center.saturating_sub(3).max(min_tau);
            let search_hi = (double_center + 3).min(max_tau);
            let mut best_double = search_lo;
            for (t, &val) in self.cmndf.iter().enumerate().take(search_hi + 1).skip(search_lo + 1) {
                if val < self.cmndf[best_double] {
                    best_double = t;
                }
            }
            let f_cand = self.sample_rate / (tau_pick as f32);
            let f_half = self.sample_rate / (best_double as f32);
            if f_half >= MIN_GUITAR_HZ && self.cmndf[best_double] < 0.24 {
                let mag_cand = self.goertzel_mag(clean, f_cand);
                let mag_half = self.goertzel_mag(clean, f_half);
                let mag_third = self.goertzel_mag(clean, f_half * 3.0);
                let strong_sub = mag_half > mag_cand * 0.16;
                let odd_harmonics_present =
                    mag_third > mag_cand * 0.10 && mag_half > mag_cand * 0.08;
                if strong_sub
                    || (odd_harmonics_present && self.cmndf[best_double] <= self.cmndf[tau_pick] + 0.06)
                {
                    tau_pick = best_double;
                    clarity = (1.0 - self.cmndf[tau_pick]).clamp(0.0, 1.0);
                }
            }
        }

        // 3. Parabolic interpolation around tau_pick
        let better_tau = if tau_pick > min_tau && tau_pick < max_tau {
            let s0 = self.cmndf[tau_pick - 1];
            let s1 = self.cmndf[tau_pick];
            let s2 = self.cmndf[tau_pick + 1];
            let denom = 2.0 * (s0 - 2.0 * s1 + s2);
            if denom.abs() > 1e-12 {
                let delta = ((s0 - s2) / denom).clamp(-0.5, 0.5);
                tau_pick as f32 + delta
            } else {
                tau_pick as f32
            }
        } else {
            tau_pick as f32
        };

        let freq_hz = self.sample_rate / better_tau;
        if !(MIN_GUITAR_HZ..=MAX_GUITAR_HZ).contains(&freq_hz) {
            return PitchReading::default();
        }

        // Check harmonic-to-noise support via Parseval-normalized Goertzel power on filtered band
        let n = PITCH_WINDOW as f32;
        let mut harm_sq = 0.0_f32;
        for k in 1..=6 {
            let fk = freq_hz * (k as f32);
            if fk > MAX_GUITAR_HZ {
                break;
            }
            let hk = self.goertzel_mag(filtered, fk);
            harm_sq += hk * hk;
        }
        let harm_power = 8.0 * harm_sq / (n * n);
        let filt_power =
            (filtered[..PITCH_WINDOW].iter().map(|&x| x * x).sum::<f32>() / n).max(1e-12);
        let tonal_ratio = (harm_power / filt_power).sqrt().clamp(0.0, 1.0);

        let confidence = if selected_tau.is_some() {
            (0.72 * clarity + 0.28 * tonal_ratio).clamp(0.0, 1.0)
        } else {
            (0.50 * clarity + 0.20 * tonal_ratio).clamp(0.0, 0.65)
        };

        let (nearest_midi, cents, midi_float) = round_midi_and_cents(freq_hz, a4_hz);
        PitchReading {
            freq_hz,
            midi_float,
            nearest_midi,
            cents,
            confidence,
            clarity,
        }
    }

    fn goertzel_mag(&self, samples: &[f32], target_hz: f32) -> f32 {
        if target_hz <= 0.0 || target_hz >= self.sample_rate * 0.48 {
            return 0.0;
        }
        let w = 2.0 * PI * target_hz / self.sample_rate;
        let coeff = 2.0 * w.cos();
        let mut s1 = 0.0_f32;
        let mut s2 = 0.0_f32;
        for i in 0..PITCH_WINDOW {
            let s0 = samples[i] * self.hann[i] + coeff * s1 - s2;
            s2 = s1;
            s1 = s0;
        }
        let power = (s1 * s1 + s2 * s2 - coeff * s1 * s2).max(0.0);
        power.sqrt()
    }
}
