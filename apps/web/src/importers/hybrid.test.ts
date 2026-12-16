import { afterEach, describe, expect, it, vi } from "vitest";
import { alignChordEvents, transcribeAudioFileWithAiStudio } from "./audioTranscriber";
import type { ExpectedEvent } from "../types/contracts";

const chord: ExpectedEvent = {
  id: "one", label: "A", kind: "chord", midiPitches: [45, 52, 57],
  stringIndex: 1, fret: 0, startBeat: 24, durationBeats: 4,
  pitchToleranceCents: 50, timingWindowMs: 260,
};

describe("Hybrid import", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("preserves clip-relative seconds for chord starts and lengths without mutating the original", () => {
    const [aligned] = alignChordEvents([chord], 120, 93);
    expect(aligned.startBeat * 60 / 93).toBeCloseTo(12);
    expect(aligned.durationBeats * 60 / 93).toBeCloseTo(2);
    expect(chord.startBeat).toBe(24);
    expect(() => alignChordEvents([chord], 0, 93)).toThrow(/tempo/);
  });

  it("does not pass off the old server response as a hybrid transcription", async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ inputType: "full_mix" }) });
    vi.stubGlobal("fetch", fetch);
    const file = { name: "test.wav", arrayBuffer: async () => new ArrayBuffer(8) } as File;
    await expect(transcribeAudioFileWithAiStudio(file, 2, { hybrid: true, clipStartSec: 11 }))
      .rejects.toThrow(/Restart FretForge/);
    expect(fetch.mock.calls[0][1].headers).toMatchObject({
      "X-Input-Type": "hybrid", "X-Clip-Start": "11", "X-Passes": "2",
    });
  });

  it("keeps isolated input on Direct even with Hybrid selected", async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: false, status: 400, json: async () => ({ error: "No audio" }) });
    vi.stubGlobal("fetch", fetch);
    const file = { name: "guitar.wav", arrayBuffer: async () => new ArrayBuffer(0) } as File;
    await expect(transcribeAudioFileWithAiStudio(file, 2, { hybrid: true, inputType: "guitar_stem" }))
      .rejects.toThrow("No audio");
    expect(fetch.mock.calls[0][1].headers["X-Input-Type"]).toBe("guitar_stem");
  });
});
