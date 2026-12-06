import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { sharedAudioEngine } from "../audio/audioEngine";
import {
  playMetronomeClick,
  playSynthChord,
  playSynthPluck,
  setMasterVolume,
} from "../audio/guitarSynth";
import { computeAudioSyncedBeat, reanchorPlaybackClock, computeLoopBounds } from "../audio/playbackClock";
import type { Assessment, ExpectedEvent, SoloSection } from "../types/contracts";
import { StaffNotation } from "./StaffNotation";

// Tablature convention NEVER flips vertically in left-handed mode: always high e at top .. low E at bottom.
const TAB_LANES = [
  { stringIndex: 5, label: "e", stroke: 1.4 },
  { stringIndex: 4, label: "B", stroke: 1.7 },
  { stringIndex: 3, label: "G", stroke: 2.0 },
  { stringIndex: 2, label: "D", stroke: 2.4 },
  { stringIndex: 1, label: "A", stroke: 2.8 },
  { stringIndex: 0, label: "E", stroke: 3.2 },
] as const;

export type HighwayViewMode = "tab" | "notation" | "both";

interface TabHighwayProps {
  events: ExpectedEvent[];
  bpm: number;
  countInBeats: number;
  assessmentsById: Record<string, Assessment>;
  backingAudioBuffer?: AudioBuffer | null;
  soloSections?: SoloSection[];
  defaultGuideSound?: boolean;
  defaultViewMode?: HighwayViewMode;
  volume?: number; // 0..1
  a4Hz?: number;
  showHeadphoneHint?: boolean;
  onVolumeChange?: (volume: number) => void;
  onExportMusicXml?: () => void;
  onExportMidi?: () => void;
  onClockTick?: (beat: number, elapsedMs: number, isCountIn: boolean) => void;
  onFinished?: () => void;
  onResetRun?: () => void;
}

export function TabHighway({
  events,
  bpm,
  countInBeats,
  assessmentsById,
  backingAudioBuffer = null,
  soloSections,
  defaultGuideSound = false,
  defaultViewMode = "tab",
  volume = 0.75,
  a4Hz = 440,
  showHeadphoneHint = false,
  onVolumeChange,
  onExportMusicXml,
  onExportMidi,
  onClockTick,
  onFinished,
  onResetRun,
}: TabHighwayProps) {
  const [playing, setPlaying] = useState(false);
  const [speedPercent, setSpeedPercent] = useState(100);
  const [vol, setVol] = useState(() => Math.round(Math.max(0, Math.min(1, volume)) * 100));
  const [viewMode, setViewMode] = useState<HighwayViewMode>(defaultViewMode);
  const [loopEnabled, setLoopEnabled] = useState(false);
  const [loopA, setLoopA] = useState<number | null>(null);
  const [loopB, setLoopB] = useState<number | null>(null);
  const [guideSound, setGuideSound] = useState(defaultGuideSound);
  const [songAudioOn, setSongAudioOn] = useState(true);
  const [metronomeOn, setMetronomeOn] = useState(() => !backingAudioBuffer);
  const [currentBeat, setCurrentBeat] = useState(-countInBeats);

  const rafRef = useRef<number | null>(null);
  const lastFrameMsRef = useRef<number | null>(null);
  const beatRef = useRef<number>(-countInBeats);
  const lastClickedBeatRef = useRef<number>(Math.floor(-countInBeats) - 1);
  const triggeredEventsRef = useRef<Set<string>>(new Set());
  const backingSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const backingGainRef = useRef<GainNode | null>(null);
  const backingStartCtxTimeRef = useRef<number | null>(null);
  const backingStartBeatRef = useRef<number>(0);
  const backingRateRef = useRef<number>(1);
  const backingStartSeqRef = useRef<number>(0);
  const finishedSentRef = useRef(false);
  const wasSlowFrozenRef = useRef(false);

  const playingRef = useRef(playing);
  const speedPercentRef = useRef(speedPercent);
  const volRef = useRef(vol);
  const guideSoundRef = useRef(guideSound);
  const songAudioOnRef = useRef(songAudioOn);
  const loopEnabledRef = useRef(loopEnabled);
  const loopARef = useRef(loopA);
  const loopBRef = useRef(loopB);
  const metronomeOnRef = useRef(metronomeOn);
  const a4HzRef = useRef(a4Hz);

  playingRef.current = playing;
  speedPercentRef.current = speedPercent;
  volRef.current = vol;
  guideSoundRef.current = guideSound;
  songAudioOnRef.current = songAudioOn;
  loopEnabledRef.current = loopEnabled;
  loopARef.current = loopA;
  loopBRef.current = loopB;
  metronomeOnRef.current = metronomeOn;
  a4HzRef.current = a4Hz;

  const hasBacking = Boolean(backingAudioBuffer);
  useEffect(() => {
    setMetronomeOn(!hasBacking);
  }, [hasBacking]);

  useEffect(() => {
    const next = Math.round(Math.max(0, Math.min(1, volume)) * 100);
    setVol(next);
  }, [volume]);

  const maxBeat = useMemo(() => {
    const end = events.reduce((acc, e) => Math.max(acc, e.startBeat + e.durationBeats), 4);
    return end + 1;
  }, [events]);

  const effectiveBpm = (bpm * speedPercent) / 100;

  const stopBackingAudio = useCallback(() => {
    backingStartSeqRef.current += 1;
    backingStartCtxTimeRef.current = null;
    if (backingSourceRef.current) {
      try {
        backingSourceRef.current.stop();
        backingSourceRef.current.disconnect();
      } catch {
        // Ignore already-stopped source
      }
      backingSourceRef.current = null;
    }
    if (backingGainRef.current) {
      try {
        backingGainRef.current.disconnect();
      } catch {
        // Ignore already-disconnected gain
      }
      backingGainRef.current = null;
    }
  }, []);

  const startBackingAudioAtBeat = useCallback(
    async (beat: number) => {
      stopBackingAudio();
      if (!backingAudioBuffer || !songAudioOnRef.current || beat < 0 || speedPercentRef.current < 5) {
        return;
      }
      const offsetSec = (beat * 60) / Math.max(25, bpm);
      if (offsetSec >= backingAudioBuffer.duration) return;
      const token = ++backingStartSeqRef.current;
      const ctx = sharedAudioEngine.getAudioContext();
      if (ctx.state === "suspended") {
        await ctx.resume();
      }
      if (
        token !== backingStartSeqRef.current ||
        !playingRef.current ||
        !songAudioOnRef.current ||
        speedPercentRef.current < 5
      ) {
        return;
      }
      const rate = speedPercentRef.current / 100;
      const src = ctx.createBufferSource();
      src.buffer = backingAudioBuffer;
      src.playbackRate.value = rate;
      const gain = ctx.createGain();
      gain.gain.value = (volRef.current / 100) * 0.75;
      src.connect(gain);
      gain.connect(ctx.destination);
      const startedAt = ctx.currentTime;
      src.start(startedAt, offsetSec);
      backingSourceRef.current = src;
      backingGainRef.current = gain;
      backingStartCtxTimeRef.current = startedAt;
      backingStartBeatRef.current = beat;
      backingRateRef.current = rate;
    },
    [backingAudioBuffer, bpm, stopBackingAudio]
  );

  // Smooth live updates to volume & playback speed on active AudioBufferSourceNode without restarting audio
  useEffect(() => {
    setMasterVolume(vol / 100);
    if (backingGainRef.current) {
      backingGainRef.current.gain.value = songAudioOn ? (vol / 100) * 0.75 : 0;
    }
  }, [vol, songAudioOn]);

  useEffect(() => {
    if (!playingRef.current) return;
    if (songAudioOn && beatRef.current >= 0 && speedPercentRef.current >= 5) {
      if (!backingSourceRef.current) {
        void startBackingAudioAtBeat(beatRef.current);
      }
    } else if (!songAudioOn) {
      stopBackingAudio();
    }
  }, [songAudioOn, startBackingAudioAtBeat, stopBackingAudio]);

  useEffect(() => {
    if (speedPercent < 5) {
      if (backingSourceRef.current && backingStartCtxTimeRef.current !== null) {
        const ctx = sharedAudioEngine.getAudioContext();
        beatRef.current = computeAudioSyncedBeat(
          backingStartBeatRef.current,
          backingStartCtxTimeRef.current,
          ctx.currentTime,
          backingRateRef.current,
          bpm
        );
      }
      wasSlowFrozenRef.current = true;
      stopBackingAudio();
      return;
    }
    const newRate = speedPercent / 100;
    if (backingSourceRef.current && backingStartCtxTimeRef.current !== null) {
      const ctx = sharedAudioEngine.getAudioContext();
      const anchored = reanchorPlaybackClock(
        backingStartBeatRef.current,
        backingStartCtxTimeRef.current,
        ctx.currentTime,
        backingRateRef.current,
        newRate,
        bpm
      );
      backingStartBeatRef.current = anchored.startBeat;
      backingStartCtxTimeRef.current = anchored.startCtxTime;
      backingRateRef.current = anchored.playbackRate;
      backingSourceRef.current.playbackRate.value = newRate;
      wasSlowFrozenRef.current = false;
    } else if (wasSlowFrozenRef.current && playingRef.current && beatRef.current >= 0) {
      wasSlowFrozenRef.current = false;
      void startBackingAudioAtBeat(beatRef.current);
    }
  }, [speedPercent, bpm, startBackingAudioAtBeat, stopBackingAudio]);

  useEffect(() => {
    beatRef.current = -countInBeats;
    lastClickedBeatRef.current = Math.floor(-countInBeats) - 1;
    triggeredEventsRef.current.clear();
    finishedSentRef.current = false;
    setLoopA(null);
    setLoopB(null);
    stopBackingAudio();
    setCurrentBeat(-countInBeats);
  }, [countInBeats, events, stopBackingAudio]);

  useEffect(() => {
    if (!playing) {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      lastFrameMsRef.current = null;
      stopBackingAudio();
      return;
    }

    if (beatRef.current >= 0 && speedPercentRef.current >= 5 && songAudioOnRef.current) {
      void startBackingAudioAtBeat(beatRef.current);
    }

    const tick = (now: number) => {
      const prev = beatRef.current;
      const curSpeed = speedPercentRef.current;
      const effBpm = (bpm * curSpeed) / 100;
      const curBeatDurMs = effBpm > 0 ? 60000 / effBpm : 0;

      // At 0% speed, freeze timeline cleanly without NaN/Infinity
      if (curSpeed > 0 && curBeatDurMs > 0) {
        let next: number;
        if (
          backingSourceRef.current !== null &&
          backingStartCtxTimeRef.current !== null &&
          curSpeed >= 5
        ) {
          next = computeAudioSyncedBeat(
            backingStartBeatRef.current,
            backingStartCtxTimeRef.current,
            sharedAudioEngine.getAudioContext().currentTime,
            backingRateRef.current,
            bpm
          );
        } else if (lastFrameMsRef.current !== null) {
          const dtMs = Math.min(100, now - lastFrameMsRef.current);
          next = prev + dtMs / curBeatDurMs;
        } else {
          next = prev;
        }

        // Start backing song audio as count-in crosses beat 0
        if (prev < 0 && next >= 0 && backingAudioBuffer && songAudioOnRef.current && curSpeed >= 5) {
          void startBackingAudioAtBeat(next);
        }

        const wholeBeat = Math.floor(next);
        if (wholeBeat > lastClickedBeatRef.current && next < maxBeat) {
          lastClickedBeatRef.current = wholeBeat;
          if (wholeBeat < 0 || metronomeOnRef.current) {
            const isAccent = ((wholeBeat % 4) + 4) % 4 === 0;
            void playMetronomeClick(isAccent, volRef.current / 100);
          }
        }

        // Trigger audible guitar guide synthesis as events hit PLAY LINE
        if (guideSoundRef.current && volRef.current > 0 && next >= 0) {
          for (const ev of events) {
            if (
              !triggeredEventsRef.current.has(ev.id) &&
              ev.startBeat <= next &&
              ev.startBeat >= next - 0.6
            ) {
              triggeredEventsRef.current.add(ev.id);
              const durSec = Math.min(
                1.8,
                Math.max(0.28, (ev.durationBeats * curBeatDurMs) / 1000)
              );
              if (ev.kind === "chord" && ev.midiPitches.length > 1) {
                void playSynthChord(ev.midiPitches, a4HzRef.current, volRef.current / 100);
              } else if (ev.midiPitches.length > 0) {
                void playSynthPluck(ev.midiPitches[0], durSec, a4HzRef.current, 0, volRef.current / 100);
              }
            }
          }
        }

        const loopBounds = computeLoopBounds(
          loopEnabledRef.current,
          loopARef.current,
          loopBRef.current,
          maxBeat
        );
        if (loopBounds.active && next >= loopBounds.endBeat) {
          next = loopBounds.startBeat;
          lastClickedBeatRef.current = Math.floor(loopBounds.startBeat) - 1;
          triggeredEventsRef.current = new Set(
            events.filter((e) => e.startBeat < loopBounds.startBeat).map((e) => e.id)
          );
          stopBackingAudio();
          if (backingAudioBuffer && songAudioOnRef.current && speedPercentRef.current >= 5) {
            void startBackingAudioAtBeat(loopBounds.startBeat);
          }
          onResetRun?.();
        } else if (!loopBounds.active && next >= maxBeat) {
          next = maxBeat;
          beatRef.current = next;
          setCurrentBeat(next);
          setPlaying(false);
          stopBackingAudio();
          if (!finishedSentRef.current) {
            finishedSentRef.current = true;
            onFinished?.();
          }
          return;
        }

        beatRef.current = next;
        setCurrentBeat(next);
        onClockTick?.(next, next * curBeatDurMs, next < 0);
      }
      lastFrameMsRef.current = now;
      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      stopBackingAudio();
    };
  }, [
    playing,
    bpm,
    maxBeat,
    backingAudioBuffer,
    events,
    startBackingAudioAtBeat,
    stopBackingAudio,
    onClockTick,
    onFinished,
    onResetRun,
  ]);

  const handleReset = () => {
    setPlaying(false);
    stopBackingAudio();
    beatRef.current = -countInBeats;
    lastClickedBeatRef.current = Math.floor(-countInBeats) - 1;
    triggeredEventsRef.current.clear();
    finishedSentRef.current = false;
    setCurrentBeat(-countInBeats);
    onResetRun?.();
  };

  const handleSeek = (val: number) => {
    beatRef.current = val;
    lastClickedBeatRef.current = Math.floor(val);
    triggeredEventsRef.current = new Set(
      events.filter((e) => e.startBeat < val).map((e) => e.id)
    );
    finishedSentRef.current = false;
    setCurrentBeat(val);
    if (playing) {
      void startBackingAudioAtBeat(val);
    }
  };

  const handleSetLoopA = () => {
    const nextA = Math.max(0, Number(beatRef.current.toFixed(2)));
    setLoopA(nextA);
    if (loopB !== null && loopB <= nextA + 0.25) {
      setLoopB(null);
    }
  };

  const handleSetLoopB = () => {
    const nextB = Math.max(0.5, Number(beatRef.current.toFixed(2)));
    if (loopA === null || loopA >= nextB - 0.25) {
      setLoopA(Math.max(0, Number((nextB - 4).toFixed(2))));
    }
    setLoopB(nextB);
    setLoopEnabled(true);
  };

  const handleClearAB = () => {
    setLoopA(null);
    setLoopB(null);
  };

  const handleJumpToSolo = (s: SoloSection) => {
    setLoopA(s.startBeat);
    setLoopB(s.endBeat);
    setLoopEnabled(true);
    handleSeek(s.startBeat);
  };

  const handleAuditionEvent = useCallback(
    (ev: ExpectedEvent) => {
      const effectiveVol = Math.max(0, Math.min(1, vol / 100));
      if (effectiveVol <= 0.001) return;
      if (ev.kind === "chord" && ev.midiPitches.length > 1) {
        void playSynthChord(ev.midiPitches, a4Hz, effectiveVol);
      } else if (ev.midiPitches.length > 0) {
        void playSynthPluck(ev.midiPitches[0], 0.9, a4Hz, 0, effectiveVol);
      }
    },
    [vol, a4Hz]
  );

  const handleVolumeSlider = (nextPercent: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(nextPercent)));
    setVol(clamped);
    setMasterVolume(clamped / 100);
    onVolumeChange?.(clamped / 100);
  };

  const isDenseShred = useMemo(() => {
    if (events.length < 6) return false;
    let fastCount = 0;
    let totalDeltas = 0;
    for (let i = 1; i < events.length; i++) {
      const dt = events[i].startBeat - events[i - 1].startBeat;
      if (dt > 0) {
        totalDeltas += 1;
        if (dt <= 0.25) fastCount += 1;
      }
    }
    return fastCount >= 4 && totalDeltas > 0 && fastCount / totalDeltas >= 0.2;
  }, [events]);

  const playLineX = 160;
  const pxPerBeat = isDenseShred ? 132 : 96;
  const pillW = isDenseShred ? 28 : 34;

  // Group chord/simultaneous labels by startBeat for caption pills
  const chordCaptions = useMemo(() => {
    const seen = new Map<number, string>();
    for (const ev of events) {
      if (ev.chordName && !seen.has(ev.startBeat)) {
        seen.set(ev.startBeat, ev.chordName);
      }
    }
    return Array.from(seen.entries());
  }, [events]);

  const totalBars = Math.ceil(maxBeat);

  return (
    <div className="ff-panel" data-testid="tab-highway">
      <div className="ff-between">
        <div>
          <span className="ff-tag">
            TIMED HIGHWAY · {speedPercent === 0 ? "PAUSED (0 BPM)" : `${Math.round(effectiveBpm)} BPM`}
          </span>
          <p className="ff-muted">
            {currentBeat < 0
              ? `Count-in: ${Math.ceil(Math.abs(currentBeat))}...`
              : `Beat ${Math.max(0, currentBeat).toFixed(1)} / ${maxBeat.toFixed(0)}`}
          </p>
        </div>

        <div className="ff-row">
          <div className="ff-row" role="group" aria-label="Display mode" style={{ gap: 4 }}>
            <button
              type="button"
              className={viewMode === "tab" ? "active" : ""}
              aria-pressed={viewMode === "tab"}
              onClick={() => setViewMode("tab")}
              data-testid="view-mode-tab"
            >
              Tab
            </button>
            <button
              type="button"
              className={viewMode === "notation" ? "active" : ""}
              aria-pressed={viewMode === "notation"}
              onClick={() => setViewMode("notation")}
              data-testid="view-mode-notation"
            >
              Notation
            </button>
            <button
              type="button"
              className={viewMode === "both" ? "active" : ""}
              aria-pressed={viewMode === "both"}
              onClick={() => setViewMode("both")}
              data-testid="view-mode-both"
            >
              Tab + Notation
            </button>
          </div>

          <button
            type="button"
            className={playing ? "amber" : "primary"}
            onClick={() => setPlaying((p) => !p)}
            data-testid="highway-play-btn"
          >
            {playing ? "Pause" : "Start"}
          </button>
          <button type="button" onClick={handleReset} data-testid="highway-reset-btn">
            Reset
          </button>
          {onExportMusicXml && (
            <button
              type="button"
              onClick={onExportMusicXml}
              data-testid="export-musicxml-btn"
            >
              Export MusicXML
            </button>
          )}
          {onExportMidi && (
            <button
              type="button"
              onClick={onExportMidi}
              data-testid="export-midi-btn"
            >
              Export MIDI (.mid)
            </button>
          )}
        </div>
      </div>

      {soloSections && soloSections.length > 0 && (
        <div className="ff-row" data-testid="solo-sections-bar" role="group" aria-label="Detected guitar solos">
          <span className="ff-tag">SOLO JUMPS (A–B LOOP):</span>
          {soloSections.map((s) => (
            <button
              key={s.id}
              type="button"
              className={loopEnabled && loopA === s.startBeat && loopB === s.endBeat ? "active" : ""}
              onClick={() => handleJumpToSolo(s)}
              data-testid={`solo-jump-${s.id}`}
            >
              {s.label} · {s.noteCount} notes
            </button>
          ))}
        </div>
      )}

      {showHeadphoneHint && guideSound && (
        <small className="ff-muted">
          Mic active: speaker Guide Sound engages the anti-bleed playback gate while playing; use headphones or mute Guide Sound when grading yourself.
        </small>
      )}

      {(viewMode === "notation" || viewMode === "both") && (
        <StaffNotation
          mode="highway"
          events={events}
          currentBeat={currentBeat}
          maxBeat={maxBeat}
          assessmentsById={assessmentsById}
          playLineX={playLineX}
          pxPerBeat={pxPerBeat}
          onClickEvent={handleAuditionEvent}
        />
      )}

      {(viewMode === "tab" || viewMode === "both") && (
        <div className="ff-svg-box">
          <svg
            data-testid="tab-highway-svg"
            viewBox="0 0 780 264"
            role="img"
            aria-label="Six-lane tablature highway (e B G D A E top to bottom)"
          >
            <rect x={54} y={32} width={712} height={200} rx={12} fill="#151d2a" stroke="#364459" />

            {/* Beat grid lines */}
            {Array.from({ length: totalBars + 2 }, (_, b) => {
              const x = playLineX + (b - currentBeat) * pxPerBeat;
              if (x < 56 || x > 764) return null;
              return (
                <line
                  key={`beat-${b}`}
                  x1={x}
                  y1={32}
                  x2={x}
                  y2={232}
                  stroke={b % 4 === 0 ? "#4e6380" : "#2f3d52"}
                  strokeDasharray={b % 4 === 0 ? undefined : "4 5"}
                  strokeWidth={b % 4 === 0 ? 1.8 : 1}
                />
              );
            })}

            {/* Optional A-B loop span overlay */}
            {loopA !== null && loopB !== null && loopB > loopA && (() => {
              const rawAx = playLineX + (loopA - currentBeat) * pxPerBeat;
              const rawBx = playLineX + (loopB - currentBeat) * pxPerBeat;
              const x1 = Math.max(56, rawAx);
              const x2 = Math.min(764, rawBx);
              if (x2 <= 56 || x1 >= 764) return null;
              return (
                <g>
                  {x2 > x1 && (
                    <rect x={x1} y={32} width={x2 - x1} height={200} fill="#2dd4bf" fillOpacity={0.09} />
                  )}
                  {rawAx >= 56 && rawAx <= 764 && (
                    <>
                      <line x1={rawAx} y1={32} x2={rawAx} y2={232} stroke="#fbbf24" strokeDasharray="5 3" strokeWidth={2} />
                      <text x={rawAx + 6} y={44} fill="#fbbf24" fontSize={11} fontWeight={800}>A</text>
                    </>
                  )}
                  {rawBx >= 56 && rawBx <= 764 && (
                    <>
                      <line x1={rawBx} y1={32} x2={rawBx} y2={232} stroke="#fbbf24" strokeDasharray="5 3" strokeWidth={2} />
                      <text x={rawBx - 12} y={44} fill="#fbbf24" fontSize={11} fontWeight={800}>B</text>
                    </>
                  )}
                </g>
              );
            })()}

            {/* 6 Tab Lanes (high e always on top!) */}
            {TAB_LANES.map((lane, i) => {
              const y = 52 + i * 32;
              return (
                <g key={lane.label}>
                  <text
                    x={26}
                    y={y + 5}
                    fill="#f8fafc"
                    fontSize={16}
                    fontWeight={700}
                    textAnchor="middle"
                    data-testid={`tab-lane-label-${i}`}
                  >
                    {lane.label}
                  </text>
                  <line
                    x1={56}
                    x2={764}
                    y1={y}
                    y2={y}
                    stroke="#9eacbe"
                    strokeWidth={lane.stroke}
                  />
                </g>
              );
            })}

            {/* Chord captions */}
            {chordCaptions.map(([beat, name]) => {
              const x = playLineX + (beat - currentBeat) * pxPerBeat;
              if (x < 68 || x > 748) return null;
              return (
                <g key={`cap-${beat}-${name}`}>
                  <rect x={x - 24} y={6} width={48} height={22} rx={6} fill="#2dd4bf" />
                  <text
                    x={x}
                    y={21}
                    fill="#062c2b"
                    fontSize={12}
                    fontWeight={800}
                    textAnchor="middle"
                  >
                    {name}
                  </text>
                </g>
              );
            })}

            {/* Events (click any event to hear it!) */}
            {events.map((ev) => {
              const x = playLineX + (ev.startBeat - currentBeat) * pxPerBeat;
              const xEnd = playLineX + (ev.startBeat + ev.durationBeats - currentBeat) * pxPerBeat;
              if (xEnd < 64 || x > 756) return null;
              const laneIdx = TAB_LANES.findIndex((l) => l.stringIndex === ev.stringIndex);
              const y = 52 + Math.max(0, laneIdx) * 32;
              const assess = assessmentsById[ev.id];
              const fill =
                assess?.status === "correct"
                  ? "#2dd4bf"
                  : assess?.status === "incorrect" || assess?.status === "missing"
                  ? "#f87171"
                  : assess?.status === "uncertain"
                  ? "#fbbf24"
                  : "#f8fafc";
              const isHeldNow = currentBeat >= ev.startBeat && currentBeat <= ev.startBeat + ev.durationBeats;
              const susX1 = Math.max(56, x);
              const susX2 = Math.min(764, xEnd);
              const showPill = x >= 64 && x <= 756;

              return (
                <g
                  key={ev.id}
                  onClick={() => handleAuditionEvent(ev)}
                  style={{ cursor: "pointer" }}
                  data-testid={`tab-event-${ev.id}`}
                >
                  {ev.durationBeats > 0.35 && susX2 > susX1 + 4 && (
                    <rect
                      x={susX1}
                      y={y - 6}
                      width={susX2 - susX1}
                      height={12}
                      rx={6}
                      fill={isHeldNow ? "#2dd4bf" : "#94a3b8"}
                      fillOpacity={isHeldNow ? 0.55 : 0.38}
                      data-testid={`tab-sustain-${ev.id}`}
                    />
                  )}
                  {showPill && ev.kind === "chord" && (
                    <rect
                      x={x - 20}
                      y={44}
                      width={40}
                      height={176}
                      rx={8}
                      fill={fill}
                      fillOpacity={0.22}
                      stroke={fill}
                      strokeWidth={2}
                    />
                  )}
                  {showPill && (
                    <>
                      <rect
                        x={x - pillW / 2}
                        y={y - 14}
                        width={pillW}
                        height={28}
                        rx={7}
                        fill={fill}
                        stroke={ev.uncertain ? "#fbbf24" : undefined}
                        strokeWidth={ev.uncertain ? 2.5 : undefined}
                        strokeDasharray={ev.uncertain ? "3 2" : undefined}
                      />
                      <text
                        x={x}
                        y={y + 5}
                        fill="#111827"
                        fontSize={isDenseShred ? 13 : 15}
                        fontWeight={800}
                        textAnchor="middle"
                      >
                        {ev.kind === "chord" ? ev.chordName ?? "Ch" : ev.fret}
                      </text>
                      {ev.uncertain && (
                        <text x={x + 15} y={y - 11} fill="#fbbf24" fontSize={11} fontWeight={800}>
                          ?
                        </text>
                      )}
                    </>
                  )}
                </g>
              );
            })}

            {/* Teal PLAY LINE */}
            <line x1={playLineX} y1={28} x2={playLineX} y2={238} stroke="#2dd4bf" strokeWidth={4} />
            <text
              x={playLineX}
              y={256}
              fill="#2dd4bf"
              fontSize={12}
              fontWeight={800}
              textAnchor="middle"
            >
              PLAY LINE
            </text>
          </svg>
        </div>
      )}

      <div className="ff-between ff-highway-controls" style={{ gap: 12 }}>
        <label className="ff-row" style={{ flex: "1 1 200px" }}>
          <span>Speed</span>
          <input
            type="range"
            aria-label="Playback speed percent"
            min={0}
            max={100}
            step={1}
            value={speedPercent}
            onChange={(e) => setSpeedPercent(Number(e.target.value))}
            data-testid="highway-speed-slider"
            style={{ flex: "1 1 110px" }}
          />
          <span
            className="ff-badge"
            data-testid="highway-speed-readout"
            style={{ minWidth: 68, justifyContent: "center" }}
          >
            {speedPercent === 0 ? "0% Paused" : `${speedPercent}%`}
          </span>
        </label>

        <label className="ff-row" style={{ flex: "1 1 180px" }}>
          <span>Volume</span>
          <input
            type="range"
            aria-label="Playback volume percent"
            min={0}
            max={100}
            step={1}
            value={vol}
            onChange={(e) => handleVolumeSlider(Number(e.target.value))}
            data-testid="highway-volume-slider"
            style={{ flex: "1 1 96px" }}
          />
          <span
            className="ff-badge"
            data-testid="highway-volume-readout"
            style={{ minWidth: 58, justifyContent: "center" }}
          >
            {vol === 0 ? "0% Muted" : `${vol}%`}
          </span>
        </label>

        <label className="ff-row" style={{ flex: "1 1 180px" }}>
          <span>Seek</span>
          <input
            type="range"
            aria-label="Seek timeline"
            min={-countInBeats}
            max={maxBeat}
            step={0.25}
            value={currentBeat}
            onChange={(e) => handleSeek(Number(e.target.value))}
            style={{ flex: "1 1 100px" }}
          />
        </label>

        <div className="ff-row">
          <button
            type="button"
            className={loopEnabled ? "active" : ""}
            aria-pressed={loopEnabled}
            onClick={() => setLoopEnabled((v) => !v)}
          >
            {loopEnabled ? "Loop: On" : "Loop: Off"}
          </button>
          <button
            type="button"
            onClick={handleSetLoopA}
            data-testid="highway-set-a-btn"
          >
            Set A
          </button>
          <button
            type="button"
            onClick={handleSetLoopB}
            data-testid="highway-set-b-btn"
          >
            Set B
          </button>
          {(loopA !== null || loopB !== null) && (
            <>
              <span className="ff-badge" data-testid="highway-ab-readout">
                A–B: Beat {loopA !== null ? loopA.toFixed(1) : "?"}–{loopB !== null ? loopB.toFixed(1) : "?"}
              </span>
              <button
                type="button"
                onClick={handleClearAB}
                data-testid="highway-clear-ab-btn"
              >
                Clear A–B
              </button>
            </>
          )}
          <button
            type="button"
            className={guideSound ? "active" : ""}
            aria-pressed={guideSound}
            onClick={() => setGuideSound((v) => !v)}
            data-testid="highway-guide-toggle"
          >
            {guideSound ? "♪ Guide Sound: On" : "♪ Guide Sound: Off"}
          </button>
          <button
            type="button"
            className={metronomeOn ? "active" : ""}
            aria-pressed={metronomeOn}
            onClick={() => setMetronomeOn((v) => !v)}
            data-testid="highway-metronome-toggle"
          >
            {metronomeOn ? "Click: On" : "Click: Off"}
          </button>
          {backingAudioBuffer && (
            <button
              type="button"
              className={songAudioOn ? "active" : ""}
              aria-pressed={songAudioOn}
              onClick={() => setSongAudioOn((v) => !v)}
              data-testid="highway-backing-toggle"
            >
              {songAudioOn ? "Song Audio: On" : "Song Audio: Off"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
