import {
  midiToNoteName,
  pitchClassMask,
  STANDARD_OPEN_MIDI,
  type ExpectedEvent,
  type SongDefinition,
} from "../types/contracts";
import { foldToGuitarRange, optimizeFingering } from "./fingeringOptimizer";

export interface MusicXmlParseResult {
  ok: boolean;
  song?: SongDefinition;
  errors: string[];
}

const STEP_SEMITONES: Record<string, number> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};

export function parseMusicXml(xmlText: string, fallbackTitle = "Imported MusicXML"): MusicXmlParseResult {
  const doc = new DOMParser().parseFromString(xmlText, "application/xml");
  if (doc.querySelector("parsererror")) {
    return { ok: false, errors: ["Invalid MusicXML document (XML syntax error)."] };
  }

  const part = doc.querySelector("part");
  if (!part) {
    return { ok: false, errors: ["No <part> element found in MusicXML."] };
  }

  const workTitle =
    doc.querySelector("work > work-title")?.textContent?.trim() ||
    doc.querySelector("movement-title")?.textContent?.trim() ||
    fallbackTitle;

  let divisions = 1;
  let bpm = 96;
  const tempoAttr = doc.querySelector("sound[tempo]")?.getAttribute("tempo");
  if (tempoAttr && Number(tempoAttr) > 0) {
    bpm = Math.max(40, Math.min(220, Math.round(Number(tempoAttr))));
  }

  interface RawXmlNote {
    startBeat: number;
    durationBeats: number;
    midi: number;
    stringIndex?: number;
    fret?: number;
  }

  const collected: RawXmlNote[] = [];
  let beatCursor = 0;
  let lastNoteStartBeat = 0;

  for (const measure of Array.from(part.querySelectorAll("measure"))) {
    const divText = measure.querySelector("attributes > divisions")?.textContent;
    if (divText && Number(divText) > 0) divisions = Number(divText);

    const mTempo = measure.querySelector("sound[tempo]")?.getAttribute("tempo");
    if (mTempo && Number(mTempo) > 0) {
      bpm = Math.max(40, Math.min(220, Math.round(Number(mTempo))));
    }

    for (const child of Array.from(measure.children)) {
      if (child.tagName !== "note") continue;
      const isRest = Boolean(child.querySelector("rest"));
      const isChord = Boolean(child.querySelector("chord"));
      const durVal = Number(child.querySelector("duration")?.textContent ?? divisions);
      const durBeats = Math.max(0.25, Number((durVal / divisions).toFixed(2)));

      const noteStart = isChord ? lastNoteStartBeat : beatCursor;
      if (!isChord) {
        lastNoteStartBeat = beatCursor;
        beatCursor += durBeats;
      }

      if (isRest) continue;

      const step = child.querySelector("pitch > step")?.textContent?.trim().toUpperCase();
      const octText = child.querySelector("pitch > octave")?.textContent;
      const alter = Number(child.querySelector("pitch > alter")?.textContent ?? 0);
      if (!step || !(step in STEP_SEMITONES) || octText === null || octText === undefined) {
        continue;
      }
      const midi = (Number(octText) + 1) * 12 + STEP_SEMITONES[step] + alter;

      // Read MusicXML <technical><string>1..6 (1=high e)</string><fret>N</fret> if present
      const xmlStrText = child.querySelector("notations > technical > string")?.textContent;
      const xmlFretText = child.querySelector("notations > technical > fret")?.textContent;
      let stringIndex: number | undefined;
      let fret: number | undefined;
      if (xmlStrText && xmlFretText !== null && xmlFretText !== undefined) {
        const sNum = Number(xmlStrText); // 1=high e4 .. 6=low E2
        const fNum = Number(xmlFretText);
        if (sNum >= 1 && sNum <= 6 && fNum >= 0 && fNum <= 24) {
          stringIndex = 6 - sNum; // FretForge: 0=low E2 .. 5=high e4
          fret = fNum;
        }
      }

      collected.push({
        startBeat: Number(noteStart.toFixed(2)),
        durationBeats: durBeats,
        midi: foldToGuitarRange(midi),
        stringIndex,
        fret,
      });
    }
  }

  if (collected.length === 0) {
    return { ok: false, errors: ["MusicXML <part> contained no pitched notes."] };
  }

  // Group chord notes sharing startBeat
  const grouped: RawXmlNote[][] = [];
  for (const item of collected) {
    const lastGrp = grouped[grouped.length - 1];
    if (lastGrp && Math.abs(lastGrp[0].startBeat - item.startBeat) < 0.05) {
      lastGrp.push(item);
    } else {
      grouped.push([item]);
    }
  }

  const dpPositions = optimizeFingering(grouped.map((g) => g[0].midi));
  const events: ExpectedEvent[] = grouped.map((grp, idx) => {
    const primary = grp[0];
    const sIdx = primary.stringIndex ?? dpPositions[idx].stringIndex;
    const fret =
      primary.fret ??
      (primary.stringIndex !== undefined
        ? Math.max(0, primary.midi - STANDARD_OPEN_MIDI[primary.stringIndex])
        : dpPositions[idx].fret);

    if (grp.length === 1) {
      return {
        id: `mxml-${idx + 1}`,
        label: midiToNoteName(primary.midi),
        kind: "note",
        midiPitches: [primary.midi],
        stringIndex: sIdx,
        fret,
        startBeat: primary.startBeat,
        durationBeats: primary.durationBeats,
        pitchToleranceCents: 50,
        timingWindowMs: 260,
      };
    }

    const midis = grp.map((n) => n.midi);
    return {
      id: `mxml-${idx + 1}`,
      label: midis.map(midiToNoteName).slice(0, 3).join("+"),
      kind: "chord",
      chordName: midiToNoteName(midis[0]),
      chordMask: pitchClassMask(midis),
      midiPitches: midis,
      stringIndex: sIdx,
      fret,
      startBeat: primary.startBeat,
      durationBeats: primary.durationBeats,
      pitchToleranceCents: 55,
      timingWindowMs: 320,
    };
  });

  return {
    ok: true,
    errors: [],
    song: {
      id: `imported-mxml-${Date.now()}`,
      title: workTitle,
      artist: "User MusicXML Import",
      difficulty: 2,
      bpm,
      styleTag: "MusicXML",
      description: `Imported from MusicXML (${events.length} events at ${bpm} BPM).`,
      chordNames: [],
      events,
      rightsMetadata: {
        author: "User Imported",
        license: "User-owned / local MusicXML import",
        source: "user_imported",
        notes: "Imported via FretForge MusicXML parser (FF-15).",
      },
    },
  };
}
