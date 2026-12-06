//! Expected-chord spectral matcher using zero-padded 8192-point FFT + harmonic-suppressed pitch-class chroma.
//! Pure Rust, zero external crate dependencies.

use core::f32::consts::PI;

use crate::types::{hz_to_midi, ChordReading, ChordStatus};

pub const CHORD_WINDOW: usize = 4096;
pub const FFT_SIZE: usize = 8192; // Zero-padded 2x for 5.86 Hz/bin resolution at 48 kHz

pub struct ChordAnalyzer {
    sample_rate: f32,
    hann: [f32; CHORD_WINDOW],
    re: Vec<f32>,
    im: Vec<f32>,
    mag: Vec<f32>,
    cos_table: Vec<f32>,
    sin_table: Vec<f32>,
    bitrev: Vec<usize>,
    expected_mask: u16,
    last_reading: ChordReading,
}

impl ChordAnalyzer {
    pub fn new(sample_rate: f32) -> Self {
        let sr = sample_rate.max(8000.0);
        let mut hann = [0.0_f32; CHORD_WINDOW];
        let denom = (CHORD_WINDOW - 1) as f32;
        for (i, w) in hann.iter_mut().enumerate() {
            *w = 0.5 * (1.0 - (2.0 * PI * i as f32 / denom).cos());
        }

        let half = FFT_SIZE / 2;
        let mut cos_table = Vec::with_capacity(half);
        let mut sin_table = Vec::with_capacity(half);
        for k in 0..half {
            let angle = -2.0 * PI * (k as f32) / (FFT_SIZE as f32);
            cos_table.push(angle.cos());
            sin_table.push(angle.sin());
        }

        let bits = FFT_SIZE.trailing_zeros();
        let mut bitrev = Vec::with_capacity(FFT_SIZE);
        for i in 0..FFT_SIZE {
            bitrev.push(i.reverse_bits() >> (usize::BITS - bits));
        }

        Self {
            sample_rate: sr,
            hann,
            re: vec![0.0; FFT_SIZE],
            im: vec![0.0; FFT_SIZE],
            mag: vec![0.0; FFT_SIZE / 2],
            cos_table,
            sin_table,
            bitrev,
            expected_mask: 0,
            last_reading: ChordReading::default(),
        }
    }

    pub fn set_expected_mask(&mut self, mask: u16) {
        self.expected_mask = mask & 0x0FFF;
    }

    pub fn expected_mask(&self) -> u16 {
        self.expected_mask
    }

    pub fn reading(&self) -> ChordReading {
        self.last_reading
    }

    pub fn analyze(
        &mut self,
        clean_window: &[f32], // len == CHORD_WINDOW
        a4_hz: f32,
        signal_present: bool,
        clipping: bool,
        playback_gate_active: bool,
    ) -> ChordReading {
        if !signal_present || playback_gate_active || self.expected_mask == 0 {
            self.last_reading = ChordReading {
                status: ChordStatus::Silent,
                matched_mask: 0,
                expected_mask: self.expected_mask,
                extra_mask: 0,
                confidence: 0.0,
            };
            return self.last_reading;
        }

        if clipping {
            self.last_reading = ChordReading {
                status: ChordStatus::Uncertain,
                matched_mask: 0,
                expected_mask: self.expected_mask,
                extra_mask: 0,
                confidence: 0.1,
            };
            return self.last_reading;
        }

        let (chroma, peak_snr, total_chroma) = match self.extract_chroma(clean_window, a4_hz) {
            Ok(v) => v,
            Err(early) => {
                self.last_reading = early;
                return self.last_reading;
            }
        };

        let max_pc = chroma.iter().copied().fold(0.0_f32, f32::max);
        let active_thresh = (max_pc * 0.13).max(total_chroma * 0.04);
        let extra_thresh = (max_pc * 0.21).max(total_chroma * 0.065);

        let mut matched_mask = 0_u16;
        let mut extra_mask = 0_u16;
        let mut extra_energy = 0.0_f32;
        let mut expected_energy = 0.0_f32;

        for (pc, &val) in chroma.iter().enumerate() {
            let bit = 1_u16 << pc;
            let is_expected = (self.expected_mask & bit) != 0;
            if is_expected {
                expected_energy += val;
                if val >= active_thresh {
                    matched_mask |= bit;
                }
            } else if val >= extra_thresh {
                extra_mask |= bit;
                extra_energy += val;
            } else {
                extra_energy += val * 0.35;
            }
        }

        let extra_ratio = extra_energy / total_chroma;
        let expected_count = self.expected_mask.count_ones();
        let matched_count = matched_mask.count_ones();
        let purity = (expected_energy / total_chroma).clamp(0.0, 1.0);
        let confidence = (purity * 0.7 + (peak_snr / 20.0).min(1.0) * 0.3).clamp(0.0, 1.0);

        let status = if matched_count == expected_count && extra_ratio < 0.28 {
            ChordStatus::Correct
        } else if matched_count >= 1 && extra_ratio < 0.32 {
            ChordStatus::Partial
        } else {
            ChordStatus::Incorrect
        };

        self.last_reading = ChordReading {
            status,
            matched_mask,
            expected_mask: self.expected_mask,
            extra_mask,
            confidence,
        };
        self.last_reading
    }

    /// Computes Hann-windowed 8192-pt FFT magnitude bins over `[min_bin..=max_bin]`,
    /// returning `(max_mag, mag_sum)` inside `self.mag`.
    pub(crate) fn compute_spectrum_range(
        &mut self,
        clean_window: &[f32],
        min_bin: usize,
        max_bin: usize,
    ) -> (f32, f32) {
        let copy_len = clean_window.len().min(CHORD_WINDOW);
        for i in 0..copy_len {
            self.re[i] = clean_window[i] * self.hann[i];
            self.im[i] = 0.0;
        }
        for i in copy_len..FFT_SIZE {
            self.re[i] = 0.0;
            self.im[i] = 0.0;
        }

        self.fft_in_place();

        let lo = min_bin.min(self.mag.len().saturating_sub(1));
        let hi = max_bin.min(self.mag.len().saturating_sub(1));
        let mut max_mag = 0.0_f32;
        let mut mag_sum = 0.0_f32;
        for k in lo..=hi {
            let m = (self.re[k] * self.re[k] + self.im[k] * self.im[k]).sqrt();
            self.mag[k] = m;
            if m > max_mag {
                max_mag = m;
            }
            mag_sum += m;
        }
        (max_mag, mag_sum)
    }

    pub(crate) fn spectrum_slice(&self, max_bin: usize) -> &[f32] {
        let hi = (max_bin + 1).min(self.mag.len());
        &self.mag[..hi]
    }

    /// Computes harmonic-suppressed 12-bin pitch-class chroma, peak SNR, and total chroma energy.
    pub fn extract_chroma(
        &mut self,
        clean_window: &[f32],
        a4_hz: f32,
    ) -> Result<([f32; 12], f32, f32), ChordReading> {
        let min_bin = ((74.0 * FFT_SIZE as f32) / self.sample_rate).floor().max(2.0) as usize;
        let max_bin = ((1350.0 * FFT_SIZE as f32) / self.sample_rate)
            .ceil()
            .min((FFT_SIZE / 2 - 2) as f32) as usize;

        let (max_mag, mag_sum) = self.compute_spectrum_range(clean_window, min_bin, max_bin);

        if max_mag < 1e-4 {
            return Err(ChordReading {
                status: ChordStatus::Silent,
                matched_mask: 0,
                expected_mask: self.expected_mask,
                extra_mask: 0,
                confidence: 0.0,
            });
        }

        let avg_mag = mag_sum / ((max_bin - min_bin + 1) as f32);
        let peak_snr = max_mag / (avg_mag + 1e-9);
        if peak_snr < 3.6 {
            return Err(ChordReading {
                status: ChordStatus::Uncertain,
                matched_mask: 0,
                expected_mask: self.expected_mask,
                extra_mask: 0,
                confidence: (peak_snr / 8.0).clamp(0.0, 0.45),
            });
        }

        let mut chroma = [0.0_f32; 12];
        let peak_floor = max_mag * 0.06;

        for k in (min_bin + 1)..max_bin {
            let m = self.mag[k];
            if m < peak_floor || m < self.mag[k - 1] || m < self.mag[k + 1] {
                continue;
            }
            let denom = self.mag[k - 1] - 2.0 * m + self.mag[k + 1];
            let delta = if denom.abs() > 1e-9 {
                (0.5 * (self.mag[k - 1] - self.mag[k + 1]) / denom).clamp(-0.5, 0.5)
            } else {
                0.0
            };
            let freq = (k as f32 + delta) * self.sample_rate / (FFT_SIZE as f32);
            let midi_f = hz_to_midi(freq, a4_hz);
            let nearest = midi_f.round() as i32;
            let err = (midi_f - nearest as f32).abs();
            if err <= 0.36 {
                let pc = nearest.rem_euclid(12) as usize;
                let band_w = if freq <= 680.0 { 1.0 } else { 0.40 };
                let e = (m / max_mag).powf(1.35) * band_w;
                chroma[pc] += e;
            }
        }

        let raw_chroma = chroma;
        for (pc, &raw_val) in raw_chroma.iter().enumerate() {
            let fifth = (pc + 7) % 12;
            let bleed = raw_val * 0.34;
            chroma[fifth] = (chroma[fifth] - bleed.min(chroma[fifth] * 0.62)).max(0.0);
        }

        let total_chroma: f32 = chroma.iter().sum();
        if total_chroma < 1e-5 {
            return Err(ChordReading {
                status: ChordStatus::Uncertain,
                matched_mask: 0,
                expected_mask: self.expected_mask,
                extra_mask: 0,
                confidence: 0.2,
            });
        }

        Ok((chroma, peak_snr, total_chroma))
    }

    fn fft_in_place(&mut self) {
        for i in 0..FFT_SIZE {
            let j = self.bitrev[i];
            if i < j {
                self.re.swap(i, j);
                self.im.swap(i, j);
            }
        }

        let mut len = 2;
        while len <= FFT_SIZE {
            let half = len / 2;
            let step = FFT_SIZE / len;
            let mut start = 0;
            while start < FFT_SIZE {
                for offset in 0..half {
                    let tw_idx = offset * step;
                    let cos_v = self.cos_table[tw_idx];
                    let sin_v = self.sin_table[tw_idx];

                    let a = start + offset;
                    let b = a + half;
                    let tre = self.re[b] * cos_v - self.im[b] * sin_v;
                    let tim = self.re[b] * sin_v + self.im[b] * cos_v;

                    self.re[b] = self.re[a] - tre;
                    self.im[b] = self.im[a] - tim;
                    self.re[a] += tre;
                    self.im[a] += tim;
                }
                start += len;
            }
            len *= 2;
        }
    }
}
