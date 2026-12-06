import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { sharedAudioEngine } from "../audio/audioEngine";
import { playMetronomeClick, playSynthChord, playSynthPluck } from "../audio/guitarSynth";
import type { Assessment, ExpectedEvent } from "../types/contracts";

// Tablature convention NEVER flips vertically in left-handed mode: always high e at top .. low E at bottom.
const TAB_LANES = [
  { stringIndex: 5, label: "e", stroke: 1.4 },
  { stringIndex: 4, label: "B", stroke: 1.7 },
  { stringIndex: 3, label: "G", stroke: 2.0 },
  { stringIndex: 2, label: "D", stroke: 2.4 },
  { stringIndex: 1, label: "A", stroke: 2.8 },
  { stringIndex: 0, label: "E", stroke: 3.2 },
] as const;

interface TabHighwayProps {
  events: ExpectedEvent[];
  bpm: number;
  countInBeats: number;
  assessmentsById: Record<string, Assessment>;
  backingAudioBuffer?: AudioBuffer | null;
  defaultGuideSound?: boolean;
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
  defaultGuideSound = false,
  onClockTick,
  onFinished,
  onResetRun,
}: TabHighwayProps) {
  const [playing, setPlaying] = useState(false);
  const [tempoScale, setTempoScale] = useState(1);
  const [loopEnabled, setLoopEnabled] = useState(false);
  const [guideSound, setGuideSound] = useState(defaultGuideSound);
  const [songAudioOn, setSongAudioOn] = useState(true);
  const [currentBeat, setCurrentBeat] = useState(-countInBeats);

  const rafRef = useRef<number | null>(null);
  const lastFrameMsRef = useRef<number | null>(null);
  const beatRef = useRef<number>(-countInBeats);
  const lastClickedBeatRef = useRef<number>(Math.floor(-countInBeats) - 1);
  const triggeredEventsRef = useRef<Set<string>>(new Set());
  const backingSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const finishedSentRef = useRef(false);

  const maxBeat = useMemo(() => {
    const end = events.reduce((acc, e) => Math.max(acc, e.startBeat + e.durationBeats), 4);
    return end + 1;
  }, [events]);

  const effectiveBpm = bpm * tempoScale;
  const beatDurMs = 60000 / Math.max(25, effectiveBpm);

  const stopBackingAudio = useCallback(() => {
    if (backingSourceRef.current) {
      try {
        backingSourceRef.current.stop();
        backingSourceRef.current.disconnect();
      } catch {
        // Ignore already-stopped source
      }
      backingSourceRef.current = null;
    }
  }, []);

  const startBackingAudioAtBeat = useCallback(
    async (beat: number) => {
      stopBackingAudio();
      if (!backingAudioBuffer || !songAudioOn || beat < 0) return;
      const offsetSec = (beat * 60) / Math.max(25, bpm);
      if (offsetSec >= backingAudioBuffer.duration) return;
      const ctx = sharedAudioEngine.getAudioContext();
      if (ctx.state === "suspended") {
        await ctx.resume();
      }
      const src = ctx.createBufferSource();
      src.buffer = backingAudioBuffer;
      src.playbackRate.value = tempoScale;
      const gain = ctx.createGain();
      gain.gain.value = 0.7;
      src.connect(gain);
      gain.connect(ctx.destination);
      src.start(ctx.currentTime, offsetSec);
      backingSourceRef.current = src;
    },
    [backingAudioBuffer, songAudioOn, bpm, tempoScale, stopBackingAudio]
  );

  useEffect(() => {
    beatRef.current = -countInBeats;
    lastClickedBeatRef.current = Math.floor(-countInBeats) - 1;
    triggeredEventsRef.current.clear();
    finishedSentRef.current = false;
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

    if (beatRef.current >= 0) {
      void startBackingAudioAtBeat(beatRef.current);
    }

    const tick = (now: number) => {
      if (lastFrameMsRef.current !== null) {
        const prev = beatRef.current;
        const dtMs = Math.min(100, now - lastFrameMsRef.current);
        const dtBeats = dtMs / beatDurMs;
        let next = prev + dtBeats;

        // Start backing song audio as count-in crosses beat 0
        if (prev < 0 && next >= 0 && backingAudioBuffer && songAudioOn) {
          void startBackingAudioAtBeat(next);
        }

        const wholeBeat = Math.floor(next);
        if (wholeBeat > lastClickedBeatRef.current && next < maxBeat) {
          lastClickedBeatRef.current = wholeBeat;
          const isAccent = ((wholeBeat % 4) + 4) % 4 === 0;
          void playMetronomeClick(isAccent);
        }

        // Trigger audible guitar guide synthesis as events hit PLAY LINE
        if (guideSound && next >= 0) {
          for (const ev of events) {
            if (
              !triggeredEventsRef.current.has(ev.id) &&
              ev.startBeat <= next &&
              ev.startBeat >= next - 0.6
            ) {
              triggeredEventsRef.current.add(ev.id);
              const durSec = Math.min(1.6, Math.max(0.28, (ev.durationBeats * beatDurMs) / 1000));
              if (ev.kind === "chord" && ev.midiPitches.length > 1) {
                void playSynthChord(ev.midiPitches);
              } else if (ev.midiPitches.length > 0) {
                void playSynthPluck(ev.midiPitches[0], durSec);
              }
            }
          }
        }

        if (next >= maxBeat) {
          if (loopEnabled) {
            next = 0;
            lastClickedBeatRef.current = -1;
            triggeredEventsRef.current.clear();
            stopBackingAudio();
            if (backingAudioBuffer && songAudioOn) {
              void startBackingAudioAtBeat(0);
            }
            onResetRun?.();
          } else {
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
        }

        beatRef.current = next;
        setCurrentBeat(next);
        onClockTick?.(next, next * beatDurMs, next < 0);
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
    beatDurMs,
    maxBeat,
    loopEnabled,
    guideSound,
    songAudioOn,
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

  const playLineX = 160;
  const pxPerBeat = 96;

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
          <span className="ff-tag">TIMED TABLATURE HIGHWAY · {Math.round(effectiveBpm)} BPM</span>
          <p className="ff-muted">
            {currentBeat < 0
              ? `Count-in: ${Math.ceil(Math.abs(currentBeat))}...`
              : `Beat ${Math.max(0, currentBeat).toFixed(1)} / ${maxBeat.toFixed(0)}`}
          </p>
        </div>
        <div className="ff-row">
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
        </div>
      </div>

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

          {/* Events */}
          {events.map((ev) => {
            const x = playLineX + (ev.startBeat - currentBeat) * pxPerBeat;
            if (x < 64 || x > 756) return null;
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

            return (
              <g key={ev.id}>
                {ev.kind === "chord" && (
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
                <rect
                  x={x - 17}
                  y={y - 14}
                  width={34}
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
                  fontSize={15}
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

      <div className="ff-between">
        <div className="ff-row">
          <label className="ff-row">
            <span>Tempo</span>
            <select
              aria-label="Practice tempo scale"
              value={tempoScale}
              onChange={(e) => setTempoScale(Number(e.target.value))}
            >
              <option value={0.5}>50%</option>
              <option value={0.75}>75%</option>
              <option value={0.9}>90%</option>
              <option value={1}>100%</option>
            </select>
          </label>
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
            className={guideSound ? "active" : ""}
            aria-pressed={guideSound}
            onClick={() => setGuideSound((v) => !v)}
            data-testid="highway-guide-toggle"
          >
            {guideSound ? "♪ Guide Sound: On" : "♪ Guide Sound: Off"}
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

        <label className="ff-row" style={{ flex: "1 1 200px", maxWidth: 320 }}>
          <span>Seek</span>
          <input
            type="range"
            aria-label="Seek timeline"
            min={-countInBeats}
            max={maxBeat}
            step={0.25}
            value={currentBeat}
            onChange={(e) => handleSeek(Number(e.target.value))}
            style={{ width: "100%" }}
          />
        </label>
      </div>
    </div>
  );
}
