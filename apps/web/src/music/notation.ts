import {
  midiToNoteName,
  STANDARD_OPEN_MIDI,
  type ExpectedEvent,
  type SongDefinition,
} from "../types/contracts";

export interface StaffNoteInfo {
  soundingMidi: number;
  writtenMidi: number;
  noteName: string;
  letter: string;
  isSharp: boolean;
  soundingOctave: number;
  writtenOctave: number;
  staffStep: number; // 0 = written E4 (bottom treble line), 8 = written F5 (top treble line)
  ledgerSteps: number[]; // even integers requiring ledger lines
  positionDescription: string;
}

const PITCH_CLASS_TO_DIATONIC: ReadonlyArray<{ letter: string; diatonic: number; isSharp: boolean }> = [
  { letter: "C", diatonic: 0, isSharp: false },
  { letter: "C", diatonic: 0, isSharp: true },
  { letter: "D", diatonic: 1, isSharp: false },
  { letter: "D", diatonic: 1, isSharp: true },
  { letter: "E", diatonic: 2, isSharp: false },
  { letter: "F", diatonic: 3, isSharp: false },
  { letter: "F", diatonic: 3, isSharp: true },
  { letter: "G", diatonic: 4, isSharp: false },
  { letter: "G", diatonic: 4, isSharp: true },
  { letter: "A", diatonic: 5, isSharp: false },
  { letter: "A", diatonic: 5, isSharp: true },
  { letter: "B", diatonic: 6, isSharp: false },
];

// Bottom line of Treble Clef = written E4 => 4 * 7 + 2 = 30
const TREBLE_BOTTOM_LINE_DIATONIC = 4 * 7 + 2;

function describeStaffStep(step: number, letter: string): string {
  switch (step) {
    case 0:
      return `Line 1 (${letter} — bottom line)`;
    case 1:
      return `Space 1 (${letter} — F-A-C-E)`;
    case 2:
      return `Line 2 (${letter} — treble G-clef swirl)`;
    case 3:
      return `Space 2 (${letter} — F-A-C-E)`;
    case 4:
      return `Line 3 (${letter} — middle line)`;
    case 5:
      return `Space 3 (${letter} — F-A-C-E)`;
    case 6:
      return `Line 4 (${letter} — Every Good Boy Does...)`;
    case 7:
      return `Space 4 (${letter} — top space, high open e)`;
    case 8:
      return `Line 5 (${letter} — top line)`;
    case -1:
      return `Space below Line 1 (Open D string)`;
    case -2:
      return `1st ledger line below staff (written C4)`;
    case -3:
      return `Space below 1st ledger line (${letter})`;
    case -4:
      return `2nd ledger line below staff (Open A string)`;
    case -5:
      return `Space below 2nd ledger line (${letter})`;
    case -6:
      return `3rd ledger line below staff (${letter})`;
    case -7:
      return `Space below 3rd ledger line (Open low E string)`;
    default:
      if (step < -7) {
        return `Below 3rd ledger line (${letter})`;
      }
      if (step === 9) {
        return `Space above top line (${letter})`;
      }
      return `${Math.floor((step - 8) / 2)} ledger position above staff (${letter})`;
  }
}

/**
 * Maps a sounding guitar MIDI note onto standard guitar Treble Clef (8vb),
 * where pitches are notated one octave higher than they sound.
 */
export function midiToStaffNote(soundingMidi: number): StaffNoteInfo {
  const clamped = Math.max(36, Math.min(96, Math.round(soundingMidi)));
  const writtenMidi = clamped + 12;
  const pc = ((writtenMidi % 12) + 12) % 12;
  const spec = PITCH_CLASS_TO_DIATONIC[pc];
  const soundingOctave = Math.floor(clamped / 12) - 1;
  const writtenOctave = Math.floor(writtenMidi / 12) - 1;
  const writtenDiatonic = writtenOctave * 7 + spec.diatonic;
  const staffStep = writtenDiatonic - TREBLE_BOTTOM_LINE_DIATONIC;

  const ledgerSteps: number[] = [];
  if (staffStep <= -2) {
    for (let s = -2; s >= staffStep; s -= 2) {
      ledgerSteps.push(s);
    }
  } else if (staffStep >= 10) {
    for (let s = 10; s <= staffStep; s += 2) {
      ledgerSteps.push(s);
    }
  }

  return {
    soundingMidi: clamped,
    writtenMidi,
    noteName: midiToNoteName(clamped),
    letter: spec.letter,
    isSharp: spec.isSharp,
    soundingOctave,
    writtenOctave,
    staffStep,
    ledgerSteps,
    positionDescription: describeStaffStep(staffStep, spec.letter),
  };
}

export type NotationDurationType = "whole" | "half" | "quarter" | "eighth";

export function durationToNoteType(durationBeats: number): NotationDurationType {
  if (durationBeats >= 3.5) return "whole";
  if (durationBeats >= 1.75) return "half";
  if (durationBeats >= 0.75) return "quarter";
  return "eighth";
}

export function guitarPositionsForMidi(
  soundingMidi: number,
  maxFret = 12
): Array<{ stringIndex: number; fret: number }> {
  const positions: Array<{ stringIndex: number; fret: number }> = [];
  for (let s = 0; s < STANDARD_OPEN_MIDI.length; s++) {
    const fret = soundingMidi - STANDARD_OPEN_MIDI[s];
    if (fret >= 0 && fret <= maxFret) {
      positions.push({ stringIndex: s, fret });
    }
  }
  positions.sort((a, b) => a.fret - b.fret || a.stringIndex - b.stringIndex);
  return positions;
}

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function midiToXmlPitch(midi: number): { step: string; alter: number; octave: number } {
  const pc = ((midi % 12) + 12) % 12;
  const spec = PITCH_CLASS_TO_DIATONIC[pc];
  return {
    step: spec.letter,
    alter: spec.isSharp ? 1 : 0,
    octave: Math.floor(midi / 12) - 1,
  };
}

function durationBeatsToXmlParts(durationBeats: number): { divisionsDur: number; typeName: NotationDurationType } {
  // With <divisions>4</divisions>, 1 beat (quarter note) = 4 divisions, minimum 1 (16th)
  const divisionsDur = Math.max(1, Math.round(durationBeats * 4));
  return {
    divisionsDur,
    typeName: durationToNoteType(durationBeats),
  };
}

/**
 * Exports any FretForge SongDefinition to MusicXML 3.1 (<score-partwise>),
 * encoding concert pitches plus <technical><string>/<fret> so it round-trips
 * cleanly through parseMusicXml and external notation editors (MuseScore, Guitar Pro, Finale).
 */
export function exportSongToMusicXml(song: SongDefinition): string {
  if (!song || song.events.length === 0) {
    throw new Error("Cannot export empty song with zero playable events to MusicXML.");
  }

  const divisions = 4; // quarter = 4 divisions
  const sorted = [...song.events].sort((a, b) => a.startBeat - b.startBeat);
  const measures: Array<{ number: number; itemsXml: string[] }> = [];
  let beatCursor = 0;

  const ensureMeasure = (beat: number): { number: number; itemsXml: string[] } => {
    const mIdx = Math.max(0, Math.floor(beat / 4));
    while (measures.length <= mIdx) {
      measures.push({ number: measures.length + 1, itemsXml: [] });
    }
    return measures[mIdx];
  };

  for (const ev of sorted) {
    if (ev.startBeat > beatCursor + 0.2) {
      const gapBeats = ev.startBeat - beatCursor;
      const gapDur = Math.max(1, Math.round(gapBeats * divisions));
      const m = ensureMeasure(beatCursor);
      m.itemsXml.push(
        `      <note>\n        <rest/>\n        <duration>${gapDur}</duration>\n        <type>${durationToNoteType(gapBeats)}</type>\n      </note>`
      );
      beatCursor = ev.startBeat;
    }

    const m = ensureMeasure(ev.startBeat);
    const { divisionsDur, typeName } = durationBeatsToXmlParts(ev.durationBeats);
    const pitches = ev.midiPitches.length > 0 ? ev.midiPitches : [STANDARD_OPEN_MIDI[ev.stringIndex] + ev.fret];

    pitches.forEach((midi, idx) => {
      const p = midiToXmlPitch(midi);
      const xmlString = 6 - Math.max(0, Math.min(5, ev.stringIndex));
      const techBlock =
        idx === 0
          ? `\n        <notations>\n          <technical>\n            <string>${xmlString}</string>\n            <fret>${Math.max(0, Math.min(24, ev.fret))}</fret>\n          </technical>\n        </notations>`
          : "";
      const chordTag = idx > 0 ? "\n        <chord/>" : "";
      const alterTag = p.alter !== 0 ? `\n          <alter>${p.alter}</alter>` : "";

      m.itemsXml.push(
        `      <note>${chordTag}\n        <pitch>\n          <step>${p.step}</step>${alterTag}\n          <octave>${p.octave}</octave>\n        </pitch>\n        <duration>${divisionsDur}</duration>\n        <type>${typeName}</type>${techBlock}\n      </note>`
      );
    });

    beatCursor = Math.max(beatCursor, ev.startBeat + Math.max(0.25, ev.durationBeats));
  }

  ensureMeasure(0);

  const measuresXml = measures
    .map((m, idx) => {
      const attrs =
        idx === 0
          ? `      <attributes>\n        <divisions>${divisions}</divisions>\n        <time>\n          <beats>4</beats>\n          <beat-type>4</beat-type>\n        </time>\n        <clef>\n          <sign>G</sign>\n          <line>2</line>\n          <clef-octave-change>-1</clef-octave-change>\n        </clef>\n      </attributes>\n      <direction placement="above">\n        <sound tempo="${Math.round(song.bpm)}"/>\n      </direction>\n`
          : "";
      return `    <measure number="${m.number}">\n${attrs}${m.itemsXml.join("\n")}\n    </measure>`;
    })
    .join("\n");

  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<score-partwise version="3.1">\n` +
    `  <work>\n    <work-title>${escapeXml(song.title)}</work-title>\n  </work>\n` +
    `  <part-list>\n    <score-part id="P1">\n      <part-name>Guitar (8vb)</part-name>\n    </score-part>\n  </part-list>\n` +
    `  <part id="P1">\n${measuresXml}\n  </part>\n</score-partwise>\n`
  );
}

export function downloadTextFile(filename: string, content: string, mime = "application/xml"): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 500);
}

export function songEventsToStaffNotes(ev: ExpectedEvent): StaffNoteInfo[] {
  const midis = ev.midiPitches.length > 0 ? ev.midiPitches : [STANDARD_OPEN_MIDI[ev.stringIndex] + ev.fret];
  return midis.map(midiToStaffNote);
}
