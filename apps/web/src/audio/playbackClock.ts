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
