import { STANDARD_OPEN_MIDI } from "../types/contracts";

const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"] as const;

export interface ChordCatalogEntry {
  id: number;
  name: string;
  mask: number;
  midiPitches: number[];
}

// Exact 0..23 order matching crates/fretforge-dsp/src/transcribe.rs
export const CHORD_CATALOG_24: ChordCatalogEntry[] = Array.from({ length: 24 }, (_, id) => {
  const root = id % 12;
  const isMinor = id >= 12;
  const third = (root + (isMinor ? 3 : 4)) % 12;
  const fifth = (root + 7) % 12;
  const mask = (1 << root) | (1 << third) | (1 << fifth);

  // Guitar-friendly triad/power voicing near open neck
  const rootMidi = 40 + ((root - 4 + 12) % 12);
  const thirdMidi = rootMidi + (isMinor ? 3 : 4) + 12;
  const fifthMidi = rootMidi + 7;
  const octMidi = rootMidi + 12;
  return {
    id,
    name: `${NOTE_NAMES[root]}${isMinor ? "m" : ""}`,
    mask,
    midiPitches: [rootMidi, fifthMidi, octMidi, thirdMidi],
  };
});

export function foldToGuitarRange(midi: number): number {
  let m = Math.round(midi);
  while (m < 40) m += 12;
  while (m > 84) m -= 12;
  return m;
}

export function optimizeFingering(
  midis: number[]
): Array<{ stringIndex: number; fret: number }> {
  if (midis.length === 0) return [];

  const cands: Array<Array<{ stringIndex: number; fret: number }>> = midis.map((raw) => {
    const m = foldToGuitarRange(raw);
    const opts: Array<{ stringIndex: number; fret: number }> = [];
    for (let s = 0; s < STANDARD_OPEN_MIDI.length; s++) {
      const fret = m - STANDARD_OPEN_MIDI[s];
      if (fret >= 0 && fret <= 20) {
        opts.push({ stringIndex: s, fret });
      }
    }
    if (opts.length === 0) {
      opts.push({ stringIndex: 5, fret: 0 });
    }
    return opts;
  });

  const dp = cands.map((opts) => opts.map(() => Number.POSITIVE_INFINITY));
  const back = cands.map((opts) => opts.map(() => 0));

  for (let j = 0; j < cands[0].length; j++) {
    dp[0][j] = 0.35 * cands[0][j].fret;
  }

  for (let i = 1; i < cands.length; i++) {
    for (let j = 0; j < cands[i].length; j++) {
      const cur = cands[i][j];
      const baseCost = 0.35 * cur.fret;
      for (let k = 0; k < cands[i - 1].length; k++) {
        const prev = cands[i - 1][k];
        const cost =
          dp[i - 1][k] +
          baseCost +
          1.2 * Math.abs(cur.fret - prev.fret) +
          0.45 * Math.abs(cur.stringIndex - prev.stringIndex);
        if (cost < dp[i][j]) {
          dp[i][j] = cost;
          back[i][j] = k;
        }
      }
    }
  }

  const last = cands.length - 1;
  let bestIdx = 0;
  for (let j = 1; j < dp[last].length; j++) {
    if (dp[last][j] < dp[last][bestIdx]) {
      bestIdx = j;
    }
  }

  const out: Array<{ stringIndex: number; fret: number }> = new Array(cands.length);
  let curIdx = bestIdx;
  for (let i = last; i >= 0; i--) {
    out[i] = cands[i][curIdx];
    if (i > 0) curIdx = back[i][curIdx];
  }
  return out;
}
