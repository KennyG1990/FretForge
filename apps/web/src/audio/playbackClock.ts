export interface AnchoredPlaybackClock {
  startBeat: number;
  startCtxTime: number;
  playbackRate: number;
}

/**
 * Computes the exact musical beat position from Web Audio's hardware AudioContext.currentTime clock,
 * eliminating frame-delta drift across long multi-minute song playback.
 */
export function computeAudioSyncedBeat(
  startBeat: number,
  startCtxTime: number,
  nowCtxTime: number,
  playbackRate: number,
  bpm: number
): number {
  const safeBpm = Math.max(25, Number.isFinite(bpm) ? bpm : 90);
  const safeRate = Math.max(0, Number.isFinite(playbackRate) ? playbackRate : 0);
  const elapsedSec = Math.max(0, nowCtxTime - startCtxTime);
  return startBeat + elapsedSec * safeRate * (safeBpm / 60);
}

/**
 * Re-anchors the hardware clock when speed changes mid-playback so updating
 * AudioBufferSourceNode.playbackRate never restarts audio or jumps the playhead.
 */
export function reanchorPlaybackClock(
  startBeat: number,
  startCtxTime: number,
  nowCtxTime: number,
  oldRate: number,
  newRate: number,
  bpm: number
): AnchoredPlaybackClock {
  const curBeat = computeAudioSyncedBeat(startBeat, startCtxTime, nowCtxTime, oldRate, bpm);
  return {
    startBeat: curBeat,
    startCtxTime: nowCtxTime,
    playbackRate: Math.max(0, Number.isFinite(newRate) ? newRate : 0),
  };
}

export interface LoopBounds {
  active: boolean;
  startBeat: number;
  endBeat: number;
}

/**
 * Computes active A-B section loop boundaries when Loop is enabled and valid A < B markers exist,
 * otherwise falling back cleanly to the full [0, maxBeat] timeline.
 */
export function computeLoopBounds(
  loopEnabled: boolean,
  loopA: number | null,
  loopB: number | null,
  maxBeat: number
): LoopBounds {
  if (!loopEnabled) {
    return { active: false, startBeat: 0, endBeat: maxBeat };
  }
  if (
    loopA !== null &&
    loopB !== null &&
    Number.isFinite(loopA) &&
    Number.isFinite(loopB) &&
    loopB > loopA + 0.25
  ) {
    return {
      active: true,
      startBeat: Math.max(0, loopA),
      endBeat: Math.min(maxBeat, loopB),
    };
  }
  return { active: true, startBeat: 0, endBeat: maxBeat };
}

export function beatToSec(beat: number, bpm: number): number {
  const safeBpm = Math.max(25, Number.isFinite(bpm) ? bpm : 90);
  return Math.max(0, (beat * 60) / safeBpm);
}

export function secToBeat(sec: number, bpm: number): number {
  const safeBpm = Math.max(25, Number.isFinite(bpm) ? bpm : 90);
  return Math.max(0, (sec * safeBpm) / 60);
}

export interface SegmentBounds {
  isolated: boolean;
  startBeat: number;
  endBeat: number;
  startSec: number;
  endSec: number;
}

/**
 * Computes active isolated [Start, End] segment bounds in beats and seconds when valid A < B
 * markers are active, falling back cleanly to the full [0, maxBeat] timeline otherwise.
 */
export function computeSegmentBounds(
  segStartBeat: number | null,
  segEndBeat: number | null,
  maxBeat: number,
  bpm: number
): SegmentBounds {
  if (
    segStartBeat !== null &&
    segEndBeat !== null &&
    Number.isFinite(segStartBeat) &&
    Number.isFinite(segEndBeat) &&
    segEndBeat > segStartBeat + 0.25
  ) {
    const startBeat = Math.max(0, Math.min(maxBeat - 0.25, segStartBeat));
    const endBeat = Math.min(maxBeat, Math.max(startBeat + 0.25, segEndBeat));
    return {
      isolated: true,
      startBeat,
      endBeat,
      startSec: beatToSec(startBeat, bpm),
      endSec: beatToSec(endBeat, bpm),
    };
  }
  return {
    isolated: false,
    startBeat: 0,
    endBeat: maxBeat,
    startSec: 0,
    endSec: beatToSec(maxBeat, bpm),
  };
}

/**
 * Filters note/chord events down to strictly the active isolated segment window.
 */
export function filterEventsToSegment<T extends { startBeat: number; durationBeats: number }>(
  events: T[],
  bounds: SegmentBounds
): T[] {
  if (!bounds.isolated) return events;
  return events.filter(
    (ev) => ev.startBeat >= bounds.startBeat - 0.125 && ev.startBeat <= bounds.endBeat + 0.05
  );
}
