"""Offline hybrid checks use generated signals, without a model or a user recording."""

import unittest

import numpy as np

from hybrid import refine


class HybridTests(unittest.TestCase):
    def setUp(self):
        self.sr = 22050
        self.bpm = 120
        self.pattern = [60, 60, 62, 67, 60, 65, 63, 60, 60, 67, 65, 60, 60, 62, 60, 63]
        self.region = [{"startSec": 0, "endSec": 4.2}]

    def synth(self, pitches):
        step = 30 / self.bpm
        wave = np.zeros(round(self.sr * 4.2))
        ticks = np.zeros_like(wave)
        notes = []
        for i, midi in enumerate(pitches):
            start = 0.12 + i * step
            t = np.arange(round(self.sr * 0.21)) / self.sr
            offset = round(start * self.sr)
            angle = 2 * np.pi * 440 * 2 ** ((midi - 69) / 12) * t
            wave[offset : offset + len(t)] = 0.2 * np.exp(-9 * t) * (np.sin(angle) + 0.5 * np.sin(angle * 2))
            ticks[offset : offset + 16] = 0.6
            notes.append(dict(start_sec=start, dur_sec=0.21, midi=midi, confidence=0.91))
        return wave, ticks + wave, notes

    def test_repeated_picks_and_transposition(self):
        for shift in (-5, 0, 7):
            pitches = [n + shift for n in self.pattern]
            wave, mix, notes = self.synth(pitches)
            result = refine(wave, mix, self.sr, self.bpm, notes, notes, range(12), self.region, [])
            self.assertEqual([n["midi"] for n in result], pitches)
            for got, expected in zip(result, notes):
                self.assertAlmostEqual(got["start_sec"], expected["start_sec"], delta=0.055)

    def test_protect_agreed_attacks_faster_than_the_grid(self):
        for count in (16, 32):
            step = 4 / count
            wave = np.zeros(round(self.sr * 4.2))
            clicks = np.zeros_like(wave)
            notes = []
            for i in range(count):
                start = 0.12 + i * step
                midi = 69 + 2 * ((i // 4 if count == 16 else i) % 2)
                off = round(start * self.sr)
                t = np.arange(round(self.sr * step * 0.85)) / self.sr
                wave[off : off + len(t)] = 0.3 * np.sin(2 * np.pi * 440 * 2 ** ((midi - 69) / 12) * t)
                if i % (count // 16) == 0:
                    clicks[off : off + 16] = 0.8
                notes.append(dict(start_sec=start, dur_sec=step * 0.85, midi=midi, confidence=0.95))
            result = refine(wave, clicks, self.sr, self.bpm, notes, notes, range(12), self.region, notes)
            self.assertEqual([n["midi"] for n in result], [n["midi"] for n in notes])

    def test_first_pick_on_clip_boundary(self):
        wave, mix, notes = self.synth(self.pattern)
        cut = round(0.12 * self.sr)
        clipped = [dict(n, start_sec=n["start_sec"] - 0.12) for n in notes]
        got = refine(wave[cut:], mix[cut:], self.sr, self.bpm, clipped, clipped, range(12), self.region, [])
        self.assertEqual([n["midi"] for n in got], self.pattern)
        self.assertAlmostEqual(got[0]["start_sec"], 0, delta=0.045)

    def test_incomplete_polyphonic_picks(self):
        wave, mix, notes = self.synth(([60] * 4 + [62] * 4) * 2)
        bp = [n for i, n in enumerate(notes) if i % 4]
        got = refine(wave, mix, self.sr, self.bpm, notes, bp, range(12), self.region, notes)
        self.assertEqual([n["midi"] for n in got], [n["midi"] for n in notes])

    def test_silence_never_hallucinates_a_solo(self):
        wave, mix, notes = self.synth(self.pattern)
        self.assertEqual(refine(wave * 0, mix, self.sr, self.bpm, [], [], [], self.region, []), [])

    def test_weak_pulse_keeps_unquantized_events(self):
        wave, mix, notes = self.synth(self.pattern)
        for mix_in, regions in ((mix * 0, self.region), (mix, [])):
            got = refine(wave, mix_in, self.sr, self.bpm, [], [], [], regions, notes)
            self.assertEqual(notes, got)

    def test_sustained_tone_with_octave_flicker(self):
        wave, mix, notes = self.synth([60] * 16)
        t = np.arange(len(wave)) / self.sr
        center = 0.16 * np.sin(2 * np.pi * 261.63 * t)
        py = [dict(n, midi=72 if i % 2 else 60) for i, n in enumerate(notes)]
        result = refine(center, mix, self.sr, self.bpm, py, notes, range(12), self.region, notes[:1])
        self.assertEqual([n["midi"] for n in result], [60])
        self.assertGreater(result[0]["dur_sec"], 3.5)


if __name__ == "__main__":
    unittest.main()
