import { sharedAudioEngine } from "./audioEngine";

function midiToHz(midi: number, a4Hz = 440): number {
  return a4Hz * Math.pow(2, (midi - 69) / 12);
}

/**
 * Plays an offline synthesized guitar pluck through Web Audio and engages the microphone
 * playback-gate lockout so speaker output is never scored as learner performance.
 */
export async function playSynthPluck(
  midi: number,
  durationSec = 1.15,
  a4Hz = 440,
  delaySec = 0
): Promise<void> {
  const ctx = sharedAudioEngine.getAudioContext();
  if (ctx.state === "suspended") {
    await ctx.resume();
  }

  const startAt = ctx.currentTime + delaySec;
  const freq = midiToHz(midi, a4Hz);

  // Additive + lowpass harmonic pluck approximation (zero external samples)
  const master = ctx.createGain();
  const filter = ctx.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.setValueAtTime(Math.min(freq * 6, 4800), startAt);
  filter.frequency.exponentialRampToValueAtTime(Math.max(freq * 1.4, 240), startAt + durationSec);

  master.gain.setValueAtTime(0.0001, startAt);
  master.gain.linearRampToValueAtTime(0.24, startAt + 0.008);
  master.gain.exponentialRampToValueAtTime(0.0008, startAt + durationSec);

  const osc1 = ctx.createOscillator();
  osc1.type = "triangle";
  osc1.frequency.setValueAtTime(freq, startAt);

  const osc2 = ctx.createOscillator();
  osc2.type = "sawtooth";
  osc2.frequency.setValueAtTime(freq, startAt);

  const osc2Gain = ctx.createGain();
  osc2Gain.gain.value = 0.28;

  osc1.connect(filter);
  osc2.connect(osc2Gain);
  osc2Gain.connect(filter);
  filter.connect(master);
  master.connect(ctx.destination);

  sharedAudioEngine.pushPlaybackGate(true);
  osc1.start(startAt);
  osc2.start(startAt);
  osc1.stop(startAt + durationSec + 0.03);
  osc2.stop(startAt + durationSec + 0.03);

  const lockMs = Math.round((delaySec + durationSec + 0.14) * 1000);
  window.setTimeout(() => {
    sharedAudioEngine.pushPlaybackGate(false);
  }, lockMs);
}

export async function playSynthChord(midis: number[], a4Hz = 440): Promise<void> {
  for (let i = 0; i < midis.length; i++) {
    await playSynthPluck(midis[i], 1.4, a4Hz, i * 0.032);
  }
}

export async function playMetronomeClick(accent: boolean): Promise<void> {
  const ctx = sharedAudioEngine.getAudioContext();
  if (ctx.state === "suspended") {
    await ctx.resume();
  }
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(accent ? 1320 : 880, now);
  gain.gain.setValueAtTime(accent ? 0.22 : 0.13, now);
  gain.gain.exponentialRampToValueAtTime(0.0005, now + 0.045);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.05);
}
