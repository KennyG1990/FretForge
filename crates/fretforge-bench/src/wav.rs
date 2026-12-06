//! Minimal PCM 16-bit mono WAV reader & writer (compatible with Chromium fake-audio-capture).

use std::fs::File;
use std::io::{BufWriter, Read, Write};
use std::path::Path;

pub fn write_wav_mono_i16(path: &Path, sample_rate: u32, samples: &[f32]) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let file = File::create(path)?;
    let mut w = BufWriter::new(file);

    let data_bytes = (samples.len() * 2) as u32;
    let riff_size = 36 + data_bytes;

    w.write_all(b"RIFF")?;
    w.write_all(&riff_size.to_le_bytes())?;
    w.write_all(b"WAVE")?;

    // fmt chunk
    w.write_all(b"fmt ")?;
    w.write_all(&16_u32.to_le_bytes())?; // PCM chunk size
    w.write_all(&1_u16.to_le_bytes())?; // PCM format = 1
    w.write_all(&1_u16.to_le_bytes())?; // channels = 1
    w.write_all(&sample_rate.to_le_bytes())?;
    let byte_rate = sample_rate * 2;
    w.write_all(&byte_rate.to_le_bytes())?;
    w.write_all(&2_u16.to_le_bytes())?; // block align
    w.write_all(&16_u16.to_le_bytes())?; // bits per sample

    // data chunk
    w.write_all(b"data")?;
    w.write_all(&data_bytes.to_le_bytes())?;
    for &s in samples {
        let clamped = s.clamp(-1.0, 1.0);
        let q = (clamped * 32767.0).round() as i16;
        w.write_all(&q.to_le_bytes())?;
    }
    w.flush()
}

pub fn read_wav_mono_f32(path: &Path) -> std::io::Result<(u32, Vec<f32>)> {
    let mut bytes = Vec::new();
    File::open(path)?.read_to_end(&mut bytes)?;
    if bytes.len() < 44 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WAVE" {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "Not a RIFF/WAVE file",
        ));
    }

    let mut pos = 12;
    let mut sample_rate = 0_u32;
    let mut channels = 0_u16;
    let mut bits = 0_u16;
    let mut samples = Vec::new();

    while pos + 8 <= bytes.len() {
        let id = &bytes[pos..pos + 4];
        let size = u32::from_le_bytes(bytes[pos + 4..pos + 8].try_into().unwrap()) as usize;
        pos += 8;
        if pos + size > bytes.len() {
            break;
        }
        let chunk = &bytes[pos..pos + size];
        if id == b"fmt " && chunk.len() >= 16 {
            channels = u16::from_le_bytes(chunk[2..4].try_into().unwrap());
            sample_rate = u32::from_le_bytes(chunk[4..8].try_into().unwrap());
            bits = u16::from_le_bytes(chunk[14..16].try_into().unwrap());
        } else if id == b"data" && bits == 16 && channels >= 1 {
            let frame_bytes = (channels as usize) * 2;
            for frame in chunk.chunks_exact(frame_bytes) {
                let s = i16::from_le_bytes([frame[0], frame[1]]) as f32 / 32768.0;
                samples.push(s);
            }
        }
        pos += size + (size & 1);
    }

    if sample_rate == 0 || samples.is_empty() {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "Invalid or empty WAV payload",
        ));
    }
    Ok((sample_rate, samples))
}
