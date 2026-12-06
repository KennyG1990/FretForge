import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { getMasterVolume, playSynthPluck, setMasterVolume } from "../audio/guitarSynth";
import { TabHighway } from "../components/TabHighway";
import { NOTATION_LESSONS, ORIGINAL_SONGS } from "../content/curriculum";
import { validateLessonJson, exportLessonJson } from "../engine/lessonSchema";
import { parseMusicXml } from "../importers/musicXmlParser";
import {
  durationToNoteType,
  exportSongToMusicXml,
  guitarPositionsForMidi,
  midiToStaffNote,
} from "./notation";

function setRangeValue(el: HTMLInputElement, val: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setter?.call(el, val);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

describe("Guitar Musical Notation Engine & MusicXML Export", () => {
  it("maps all six open guitar strings to standard Treble Clef (8vb) positions and ledger lines", () => {
    const e2 = midiToStaffNote(40);
    expect(e2.staffStep).toBe(-7);
    expect(e2.ledgerSteps).toEqual([-2, -4, -6]);
    expect(e2.noteName).toBe("E2");
    expect(e2.writtenOctave).toBe(3);

    const a2 = midiToStaffNote(45);
    expect(a2.staffStep).toBe(-4);
    expect(a2.ledgerSteps).toEqual([-2, -4]);

    const d3 = midiToStaffNote(50);
    expect(d3.staffStep).toBe(-1);
    expect(d3.ledgerSteps).toEqual([]);

    const g3 = midiToStaffNote(55);
    expect(g3.staffStep).toBe(2);
    expect(g3.ledgerSteps).toEqual([]);

    const b3 = midiToStaffNote(59);
    expect(b3.staffStep).toBe(4);
    expect(b3.ledgerSteps).toEqual([]);

    const e4 = midiToStaffNote(64);
    expect(e4.staffStep).toBe(7);
    expect(e4.ledgerSteps).toEqual([]);

    const fSharp2 = midiToStaffNote(42);
    expect(fSharp2.isSharp).toBe(true);
    expect(fSharp2.letter).toBe("F");

    expect(durationToNoteType(4)).toBe("whole");
    expect(durationToNoteType(2)).toBe("half");
    expect(durationToNoteType(1)).toBe("quarter");
    expect(durationToNoteType(0.5)).toBe("eighth");

    expect(guitarPositionsForMidi(40)[0]).toEqual({ stringIndex: 0, fret: 0 });
  });

  it("round-trips SongDefinition through MusicXML export -> parseMusicXml and rejects empty songs", () => {
    const song = ORIGINAL_SONGS[0]; // Iron Porch Blues
    const xml = exportSongToMusicXml(song);
    expect(xml).toContain("<score-partwise");
    expect(xml).toContain("<clef-octave-change>-1</clef-octave-change>");

    const reparsed = parseMusicXml(xml);
    expect(reparsed.ok).toBe(true);
    expect(reparsed.song?.bpm).toBe(song.bpm);
    expect(reparsed.song?.events.map((e) => e.midiPitches[0])).toEqual(
      song.events.map((e) => e.midiPitches[0])
    );

    expect(() =>
      exportSongToMusicXml({
        ...song,
        events: [],
      })
    ).toThrow(/empty song/i);
  });

  it("validates L07-L09 Musical Notation lessons against schema 1.0.0", () => {
    expect(NOTATION_LESSONS.length).toBe(3);
    for (const lesson of NOTATION_LESSONS) {
      const res = validateLessonJson(exportLessonJson(lesson));
      expect(res.ok).toBe(true);
      expect(res.errors).toEqual([]);
      expect(lesson.rightsMetadata.source).toBe("original");
    }
  });

  it("mutes synth playback cleanly at 0% volume without NaN or throwing", async () => {
    setMasterVolume(0);
    expect(getMasterVolume()).toBe(0);
    await expect(playSynthPluck(40, 0.5, 440, 0)).resolves.toBeUndefined();
    setMasterVolume(0.75);
    expect(getMasterVolume()).toBe(0.75);
  });

  it("renders TabHighway with 0-100% speed & volume sliders, safe 0% speed freeze, and Tab/Notation view switching", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const onVolumeChange = vi.fn();

    act(() => {
      root.render(
        createElement(TabHighway, {
          events: ORIGINAL_SONGS[0].events,
          bpm: 76,
          countInBeats: 2,
          assessmentsById: {},
          defaultGuideSound: true,
          defaultViewMode: "tab",
          volume: 0.75,
          onVolumeChange,
        })
      );
    });

    const speedSlider = container.querySelector('[data-testid="highway-speed-slider"]') as HTMLInputElement;
    const volSlider = container.querySelector('[data-testid="highway-volume-slider"]') as HTMLInputElement;
    expect(speedSlider.min).toBe("0");
    expect(speedSlider.max).toBe("100");
    expect(volSlider.min).toBe("0");
    expect(volSlider.max).toBe("100");

    // Set speed to 0% -> Paused (0 BPM) with zero NaN
    act(() => {
      setRangeValue(speedSlider, "0");
    });
    expect(container.querySelector('[data-testid="highway-speed-readout"]')?.textContent).toContain("0% Paused");
    expect(container.textContent).not.toContain("NaN");

    // Change volume to 35%
    act(() => {
      setRangeValue(volSlider, "35");
    });
    expect(onVolumeChange).toHaveBeenCalledWith(0.35);

    // Switch Tab -> Notation -> Tab + Notation
    expect(container.querySelector('[data-testid="tab-highway-svg"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="staff-notation-svg"]')).toBeNull();

    act(() => {
      (container.querySelector('[data-testid="view-mode-notation"]') as HTMLButtonElement).click();
    });
    expect(container.querySelector('[data-testid="staff-notation-svg"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="tab-highway-svg"]')).toBeNull();

    act(() => {
      (container.querySelector('[data-testid="view-mode-both"]') as HTMLButtonElement).click();
    });
    expect(container.querySelector('[data-testid="staff-notation-svg"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="tab-highway-svg"]')).not.toBeNull();

    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it("renders TabHighway sustain bars and keeps them visible mid-sustain after seeking past startBeat", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    const sustainedEvents = [
      {
        id: "sustained-1",
        label: "F#2",
        kind: "note" as const,
        midiPitches: [42],
        stringIndex: 0,
        fret: 2,
        startBeat: 0,
        durationBeats: 4,
        pitchToleranceCents: 50,
        timingWindowMs: 260,
      },
    ];

    act(() => {
      root.render(
        createElement(TabHighway, {
          events: sustainedEvents,
          bpm: 90,
          countInBeats: 1,
          assessmentsById: {},
          defaultViewMode: "tab",
        })
      );
    });

    expect(container.querySelector('[data-testid="tab-sustain-sustained-1"]')).not.toBeNull();

    // Seek to beat 2.0 (2 beats AFTER startBeat=0, well past pill off-left-edge x = 160 - 192 = -32 < 64!)
    const seekInput = container.querySelector('input[aria-label="Seek timeline"]') as HTMLInputElement;
    act(() => {
      setRangeValue(seekInput, "2");
    });

    expect(container.querySelector('[data-testid="tab-sustain-sustained-1"]')).not.toBeNull();

    act(() => {
      root.unmount();
    });
    container.remove();
  });
});
