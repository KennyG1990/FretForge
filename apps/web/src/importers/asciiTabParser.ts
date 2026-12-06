import {
  midiToNoteName,
  pitchClassMask,
  STANDARD_OPEN_MIDI,
  type ExpectedEvent,
  type SongDefinition,
} from "../types/contracts";

export interface AsciiParseResult {
  ok: boolean;
  song?: SongDefinition;
  errors: string[];
}

// Visual order top-to-bottom: high e (5), B (4), G (3), D (2), A (1), low E (0)
const TAB_LINE_REGEX = /^\s*([eEbBgGdDaA])?\s*\|([0-9xXhHpP/\\b~|\-\s]+)\|?\s*$/;

export function parseAsciiTab(
  rawText: string,
  title = "Imported ASCII Tab",
  bpm = 90
): AsciiParseResult {
  const lines = rawText.replace(/\r\n?/g, "\n").split("\n");
  const blocks: string[][] = [];
  let current: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      if (current.length === 6) {
        blocks.push(current);
        current = [];
      } else if (current.length > 0) {
        return {
          ok: false,
          errors: [`Incomplete tab block (${current.length} of 6 strings found).`],
        };
      }
      continue;
    }
    const m = line.match(TAB_LINE_REGEX);
    if (m) {
      current.push(m[2]);
      if (current.length === 6) {
        blocks.push(current);
        current = [];
      }
    }
  }
  if (current.length === 6) {
    blocks.push(current);
  } else if (current.length > 0) {
    return {
      ok: false,
      errors: [`Incomplete trailing tab block (${current.length} of 6 strings).`],
    };
  }

  if (blocks.length === 0) {
    return {
      ok: false,
      errors: ["No 6-line ASCII tablature blocks found (expected lines like e|---0---| ... E|---0---|)."],
    };
  }

  const events: ExpectedEvent[] = [];
  let beatCursor = 0;

  for (const block of blocks) {
    const maxLen = Math.max(...block.map((row) => row.length));
    const padded = block.map((row) => row.padEnd(maxLen, "-"));

    // Scan columns left-to-right, consuming 1- or 2-digit fret numbers across any of the 6 lanes
    let col = 0;
    while (col < maxLen) {
      // Check if any string starts a digit at `col`
      const hits: Array<{ stringIndex: number; fret: number; width: number }> = [];
      let maxWidth = 1;

      for (let lane = 0; lane < 6; lane++) {
        const ch = padded[lane][col];
        if (ch >= "0" && ch <= "9") {
          const nextCh = col + 1 < maxLen ? padded[lane][col + 1] : "-";
          const twoDigit = nextCh >= "0" && nextCh <= "9";
          const fret = Number(twoDigit ? ch + nextCh : ch);
          const width = twoDigit ? 2 : 1;
          if (fret <= 24) {
            hits.push({ stringIndex: 5 - lane, fret, width });
            if (width > maxWidth) maxWidth = width;
          }
        }
      }

      if (hits.length === 1) {
        const h = hits[0];
        const midi = STANDARD_OPEN_MIDI[h.stringIndex] + h.fret;
        events.push({
          id: `ascii-${events.length + 1}`,
          label: midiToNoteName(midi),
          kind: "note",
          midiPitches: [midi],
          stringIndex: h.stringIndex,
          fret: h.fret,
          startBeat: Number(beatCursor.toFixed(2)),
          durationBeats: 0.5,
          pitchToleranceCents: 50,
          timingWindowMs: 260,
        });
        beatCursor += 0.5;
        col += maxWidth;
      } else if (hits.length > 1) {
        const midis = hits.map((h) => STANDARD_OPEN_MIDI[h.stringIndex] + h.fret);
        const lowest = hits.reduce((a, b) => (b.stringIndex < a.stringIndex ? b : a), hits[0]);
        events.push({
          id: `ascii-${events.length + 1}`,
          label: hits.map((h) => midiToNoteName(STANDARD_OPEN_MIDI[h.stringIndex] + h.fret)).join("+"),
          kind: "chord",
          chordName: `${midiToNoteName(midis[0])} chord`,
          chordMask: pitchClassMask(midis),
          midiPitches: midis,
          stringIndex: lowest.stringIndex,
          fret: lowest.fret,
          startBeat: Number(beatCursor.toFixed(2)),
          durationBeats: 1,
          pitchToleranceCents: 55,
          timingWindowMs: 320,
        });
        beatCursor += 1;
        col += maxWidth;
      } else {
        // Advance slightly on bar lines/dashes after the first hit so spacing feels natural
        if (padded[0][col] === "|" && events.length > 0) {
          beatCursor = Math.ceil(beatCursor);
        }
        col += 1;
      }
    }
  }

  if (events.length === 0) {
    return {
      ok: false,
      errors: ["Tab block contained no playable fret digits (0-24)."],
    };
  }

  const safeBpm = Math.max(40, Math.min(220, Math.round(bpm) || 90));
  return {
    ok: true,
    errors: [],
    song: {
      id: `imported-ascii-${Date.now()}`,
      title: title.trim() || "Imported ASCII Tab",
      artist: "User Tab Import",
      difficulty: 1,
      bpm: safeBpm,
      styleTag: "ASCII Tab",
      description: `Converted from 6-line ASCII tablature (${events.length} events).`,
      chordNames: Array.from(new Set(events.filter((e) => e.chordName).map((e) => e.chordName!))),
      events,
      rightsMetadata: {
        author: "User Imported",
        license: "User-owned / local session import",
        source: "user_imported",
        notes: "Imported via FretForge ASCII Tab parser (FF-15).",
      },
    },
  };
}
