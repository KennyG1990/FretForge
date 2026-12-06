import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { sharedAudioEngine } from "../audio/audioEngine";
import { playSynthChord, playSynthPluck } from "../audio/guitarSynth";
import { FeedbackOverlay } from "../components/FeedbackOverlay";
import { FretboardDiagram } from "../components/FretboardDiagram";
import { StaffNotation } from "../components/StaffNotation";
import { TabHighway } from "../components/TabHighway";
import { CHORD_LIBRARY } from "../content/curriculum";
import {
  buildSessionRecord,
  evaluateChordAgainstExpected,
  evaluateNoteAgainstExpected,
  summarizeStepResults,
  type StepAssessmentSummary,
} from "../engine/lessonMachine";
import {
  ChordStatusCode,
  NoteStatusCode,
  type Assessment,
  type EngineSnapshot,
  type Handedness,
  type Lesson,
  type LessonPhase,
  type MicPermissionState,
  type SessionCheckpoint,
  type SessionRecord,
} from "../types/contracts";

interface LessonScreenProps {
  lesson: Lesson;
  initialCheckpoint: SessionCheckpoint | null;
  handedness: Handedness;
  a4Hz: number;
  playbackVolume: number;
  snapshot: EngineSnapshot | null;
  micRunning: boolean;
  micPermission: MicPermissionState;
  micError: string | null;
  onStartMic: () => Promise<boolean>;
  onChangeVolume: (v: number) => void;
  onSaveCheckpoint: (cp: SessionCheckpoint | null) => void;
  onCompleteSession: (record: SessionRecord) => void;
  onExit: () => void;
}

export function LessonScreen({
  lesson,
  initialCheckpoint,
  handedness,
  a4Hz,
  playbackVolume,
  snapshot,
  micRunning,
  micPermission,
  micError,
  onStartMic,
  onChangeVolume,
  onSaveCheckpoint,
  onCompleteSession,
  onExit,
}: LessonScreenProps) {
  const startStepIdx =
    initialCheckpoint && initialCheckpoint.lessonId === lesson.id
      ? Math.min(initialCheckpoint.stepIndex, lesson.steps.length - 1)
      : 0;
  const startPhase: LessonPhase =
    initialCheckpoint && initialCheckpoint.lessonId === lesson.id
      ? initialCheckpoint.phase
      : "explain";

  const [stepIdx, setStepIdx] = useState(startStepIdx);
  const [phase, setPhase] = useState<LessonPhase>(startPhase);
  const [targetCursor, setTargetCursor] = useState(0);
  const [assessmentsById, setAssessmentsById] = useState<Record<string, Assessment>>({});
  const [latestFeedback, setLatestFeedback] = useState<Assessment | null>(null);
  const [stepSummaries, setStepSummaries] = useState<StepAssessmentSummary[]>([]);
  const [paused, setPaused] = useState(false);
  const [hideFretboardHint, setHideFretboardHint] = useState(false);

  const startedAtRef = useRef<number>(Date.now());
  const lastSeqRef = useRef<number>(snapshot?.noteEvent.seq ?? 0);
  const lastChordAcceptRef = useRef<number>(0);
  const currentBeatRef = useRef<number>(-4);
  const isCountInRef = useRef<boolean>(true);
  const completedSessionSentRef = useRef(false);

  const step = lesson.steps[stepIdx] ?? lesson.steps[0];
  const currentTarget = step.expectedEvents[targetCursor] ?? step.expectedEvents[0];

  const chordDef = useMemo(() => {
    const targetChordName = currentTarget?.chordName ?? step.targetChordId;
    return targetChordName ? CHORD_LIBRARY.find((c) => c.id === targetChordName) : undefined;
  }, [currentTarget, step.targetChordId]);

  // Persist checkpoint on every step/phase transition while active
  useEffect(() => {
    if (phase === "results") return;
    onSaveCheckpoint({
      lessonId: lesson.id,
      stepIndex: stepIdx,
      phase,
      completedStepIds: stepSummaries.map((s) => s.stepId),
      updatedAt: new Date().toISOString(),
    });
  }, [lesson.id, stepIdx, phase, stepSummaries, onSaveCheckpoint]);

  // Configure WASM expected chord mask for static chord mode
  useEffect(() => {
    if (phase === "practice" && step.mode === "chord_static" && currentTarget?.chordMask) {
      sharedAudioEngine.setExpectedChordMask(currentTarget.chordMask);
    } else {
      sharedAudioEngine.setExpectedChordMask(0);
    }
    return () => {
      sharedAudioEngine.setExpectedChordMask(0);
    };
  }, [phase, step.mode, currentTarget]);

  const finishCurrentStep = useCallback(
    (finalMap: Record<string, Assessment>) => {
      const list = step.expectedEvents.map(
        (ev) =>
          finalMap[ev.id] ?? {
            eventId: ev.id,
            status: "missing" as const,
            timingErrorMs: 0,
            pitchErrorCents: 0,
            confidence: 0,
            fingeringUnverified: true,
            reason: "Not played.",
            simulated: false,
          }
      );
      const summary = summarizeStepResults(
        step.id,
        list,
        step.passAccuracy,
        step.mode === "timed_highway"
      );
      const nextSummaries = [...stepSummaries.filter((s) => s.stepId !== step.id), summary];
      setStepSummaries(nextSummaries);

      if (stepIdx + 1 < lesson.steps.length) {
        setStepIdx(stepIdx + 1);
        setPhase("explain");
        setTargetCursor(0);
        setAssessmentsById({});
        setLatestFeedback(null);
        setHideFretboardHint(false);
      } else {
        setPhase("results");
        if (!completedSessionSentRef.current) {
          completedSessionSentRef.current = true;
          const record = buildSessionRecord(
            lesson,
            nextSummaries,
            (Date.now() - startedAtRef.current) / 1000
          );
          onCompleteSession(record);
        }
      }
    },
    [step, stepIdx, lesson, stepSummaries, onCompleteSession]
  );

  // Process incoming live WASM snapshots
  useEffect(() => {
    if (!snapshot || phase !== "practice" || paused) return;

    if (step.mode === "untimed" && currentTarget) {
      if (snapshot.noteEvent.seq !== lastSeqRef.current) {
        lastSeqRef.current = snapshot.noteEvent.seq;
        if (
          snapshot.noteEvent.status === NoteStatusCode.Confirmed ||
          snapshot.noteEvent.status === NoteStatusCode.Uncertain
        ) {
          const res = evaluateNoteAgainstExpected(
            currentTarget,
            snapshot.noteEvent,
            null,
            snapshot.playbackGateActive
          );
          setLatestFeedback(res);
          if (res.status === "correct") {
            const nextMap = { ...assessmentsById, [currentTarget.id]: res };
            setAssessmentsById(nextMap);
            if (targetCursor + 1 < step.expectedEvents.length) {
              setTargetCursor(targetCursor + 1);
            } else {
              finishCurrentStep(nextMap);
            }
          }
        }
      }
    } else if (step.mode === "chord_static" && currentTarget) {
      const now = performance.now();
      if (
        snapshot.chord.status !== ChordStatusCode.Silent &&
        now - lastChordAcceptRef.current > 650
      ) {
        const res = evaluateChordAgainstExpected(
          currentTarget,
          snapshot.chord,
          snapshot.playbackGateActive,
          snapshot.telemetry.clipping
        );
        setLatestFeedback(res);
        if (res.status === "correct") {
          lastChordAcceptRef.current = now;
          const nextMap = { ...assessmentsById, [currentTarget.id]: res };
          setAssessmentsById(nextMap);
          if (targetCursor + 1 < step.expectedEvents.length) {
            setTargetCursor(targetCursor + 1);
          } else {
            finishCurrentStep(nextMap);
          }
        }
      }
    } else if (step.mode === "timed_highway") {
      if (snapshot.noteEvent.seq !== lastSeqRef.current && !isCountInRef.current) {
        lastSeqRef.current = snapshot.noteEvent.seq;
        if (
          snapshot.noteEvent.status === NoteStatusCode.Confirmed ||
          snapshot.noteEvent.status === NoteStatusCode.Uncertain
        ) {
          const beat = currentBeatRef.current;
          // Find closest unassessed event around current play-line beat
          const cand = step.expectedEvents.find(
            (ev) => !assessmentsById[ev.id] && Math.abs(ev.startBeat - beat) <= 0.75
          );
          if (cand) {
            const beatDeltaMs = (beat - cand.startBeat) * (60000 / step.bpm);
            const syntheticEvent = {
              ...snapshot.noteEvent,
              onsetMs: cand.startBeat * (60000 / step.bpm) + beatDeltaMs,
            };
            const res = evaluateNoteAgainstExpected(
              cand,
              syntheticEvent,
              cand.startBeat * (60000 / step.bpm),
              snapshot.playbackGateActive
            );
            setLatestFeedback(res);
            const nextMap = { ...assessmentsById, [cand.id]: res };
            setAssessmentsById(nextMap);
          }
        }
      }
    }
  }, [
    snapshot,
    phase,
    paused,
    step,
    currentTarget,
    targetCursor,
    assessmentsById,
    finishCurrentStep,
  ]);

  const handleClockTick = useCallback(
    (beat: number, _elapsedMs: number, isCountIn: boolean) => {
      currentBeatRef.current = beat;
      isCountInRef.current = isCountIn;
      if (isCountIn) return;
      const expired = step.expectedEvents.filter(
        (ev) => !assessmentsById[ev.id] && beat > ev.startBeat + ev.timingWindowMs / (60000 / step.bpm) + 0.15
      );
      if (expired.length > 0) {
        const nextMap = { ...assessmentsById };
        for (const ev of expired) {
          nextMap[ev.id] = {
            eventId: ev.id,
            status: "missing",
            timingErrorMs: ev.timingWindowMs,
            pitchErrorCents: 0,
            confidence: 0,
            fingeringUnverified: true,
            reason: "Missed timing window (silence does not pass).",
            simulated: false,
          };
        }
        setAssessmentsById(nextMap);
      }
    },
    [step, assessmentsById]
  );

  const handleSimulate = (kind: "correct" | "wrong" | "uncertain") => {
    if (!currentTarget) return;
    const simulatedAssessment: Assessment =
      kind === "correct"
        ? {
            eventId: currentTarget.id,
            status: "correct",
            timingErrorMs: 0,
            pitchErrorCents: 0,
            confidence: 0.99,
            fingeringUnverified: true,
            reason: "Simulated match (mastery locked).",
            simulated: true,
          }
        : kind === "wrong"
        ? {
            eventId: currentTarget.id,
            status: "incorrect",
            timingErrorMs: 0,
            pitchErrorCents: 200,
            confidence: 0.95,
            fingeringUnverified: true,
            reason: "Simulated wrong note.",
            simulated: true,
          }
        : {
            eventId: currentTarget.id,
            status: "uncertain",
            timingErrorMs: 0,
            pitchErrorCents: 0,
            confidence: 0.35,
            fingeringUnverified: true,
            reason: "Simulated uncertain input.",
            simulated: true,
          };

    setLatestFeedback(simulatedAssessment);
    if (kind === "correct") {
      const nextMap = { ...assessmentsById, [currentTarget.id]: simulatedAssessment };
      setAssessmentsById(nextMap);
      if (targetCursor + 1 < step.expectedEvents.length) {
        setTargetCursor(targetCursor + 1);
      } else {
        finishCurrentStep(nextMap);
      }
    }
  };

  const handlePlayDemo = async () => {
    if (step.expectedEvents.length === 0) {
      await playSynthPluck(40, 1.0, a4Hz, 0, playbackVolume);
      return;
    }
    if (chordDef) {
      await playSynthChord(chordDef.midiPitches, a4Hz, playbackVolume);
      return;
    }
    for (let i = 0; i < Math.min(step.expectedEvents.length, 6); i++) {
      await playSynthPluck(step.expectedEvents[i].midiPitches[0], 0.65, a4Hz, i * 0.45, playbackVolume);
    }
  };

  const handleAuditionTarget = () => {
    if (!currentTarget) return;
    if (chordDef) {
      void playSynthChord(chordDef.midiPitches, a4Hz, playbackVolume);
    } else if (currentTarget.midiPitches.length > 0) {
      void playSynthPluck(currentTarget.midiPitches[0], 0.9, a4Hz, 0, playbackVolume);
    }
  };

  const handleRetryLesson = () => {
    completedSessionSentRef.current = false;
    startedAtRef.current = Date.now();
    setStepIdx(0);
    setPhase("explain");
    setTargetCursor(0);
    setAssessmentsById({});
    setLatestFeedback(null);
    setStepSummaries([]);
    setHideFretboardHint(false);
  };

  const showStaffStatic =
    step.displayMode === "staff" || step.displayMode === "staff_and_fretboard";
  const feedbackVisualState =
    latestFeedback?.status === "correct"
      ? "correct"
      : latestFeedback?.status === "incorrect"
      ? "incorrect"
      : latestFeedback?.status === "uncertain"
      ? "uncertain"
      : "none";

  return (
    <section style={{ display: "flex", flexDirection: "column", gap: 12 }} data-testid="lesson-screen">
      {/* Top lesson bar */}
      <div className="ff-panel ff-lesson-topbar">
        <div className="ff-between">
          <div>
            <span className="ff-tag">
              {lesson.track.toUpperCase()} · STEP {stepIdx + 1} / {lesson.steps.length}
            </span>
            <h2>{lesson.title}</h2>
          </div>
          <div className="ff-row">
            {phase === "practice" && (
              <button type="button" onClick={() => setPaused((p) => !p)} data-testid="lesson-pause-btn">
                {paused ? "Resume" : "Pause"}
              </button>
            )}
            <button type="button" onClick={onExit} data-testid="lesson-exit-btn">
              Exit Lesson
            </button>
          </div>
        </div>
        <div className="ff-progress">
          <span style={{ width: `${Math.round(((stepIdx + (phase === "results" ? 1 : 0)) / lesson.steps.length) * 100)}%` }} />
        </div>
      </div>

      {/* Phase 1: Explain */}
      {phase === "explain" && (
        <div className="ff-panel" data-testid="lesson-phase-explain">
          <span className="ff-tag">EXPLAIN · OBJECTIVE</span>
          <h3>{step.title}</h3>
          <p>{step.instruction}</p>
          <p className="ff-muted">{lesson.demonstrationSummary}</p>
          <div className="ff-row">
            <button
              type="button"
              className="primary"
              onClick={() => setPhase(step.mode === "explain" ? "practice" : "demonstrate")}
              data-testid="lesson-to-demo-btn"
            >
              {step.mode === "explain" ? "Complete Step →" : "See & Hear Demo →"}
            </button>
          </div>
        </div>
      )}

      {/* Phase 2: Demonstrate */}
      {phase === "demonstrate" && (
        <div className="ff-panel" data-testid="lesson-phase-demo">
          <span className="ff-tag">DEMONSTRATE (ANIMATED FRETBOARD + SYNTH AUDIO)</span>
          <h3>{step.title}</h3>
          {showStaffStatic ? (
            <div className="ff-grid">
              <div className="ff-tile">
                <StaffNotation
                  mode="static"
                  midiPitches={
                    chordDef
                      ? chordDef.midiPitches
                      : currentTarget?.midiPitches ?? [40]
                  }
                  chordName={chordDef?.name}
                  showNoteLabel={true}
                  onAudition={() => void handlePlayDemo()}
                />
              </div>
              <div className="ff-tile">
                <FretboardDiagram
                  handedness={handedness}
                  title={chordDef ? chordDef.fullName : step.title}
                  markers={chordDef?.fingers}
                  highlightTarget={
                    !chordDef && currentTarget
                      ? {
                          stringIndex: currentTarget.stringIndex,
                          fret: currentTarget.fret,
                          finger: currentTarget.finger,
                        }
                      : undefined
                  }
                  strumFromString={chordDef?.strumStartString}
                />
              </div>
            </div>
          ) : (
            <FretboardDiagram
              handedness={handedness}
              title={chordDef ? chordDef.fullName : step.title}
              markers={chordDef?.fingers}
              highlightTarget={
                !chordDef && currentTarget
                  ? {
                      stringIndex: currentTarget.stringIndex,
                      fret: currentTarget.fret,
                      finger: currentTarget.finger,
                    }
                  : undefined
              }
              strumFromString={chordDef?.strumStartString}
            />
          )}
          <div className="ff-row">
            <button type="button" onClick={() => void handlePlayDemo()} data-testid="lesson-play-demo-btn">
              ♪ Play Audio Demo
            </button>
            <button
              type="button"
              className="primary"
              onClick={() => {
                lastSeqRef.current = snapshot?.noteEvent.seq ?? 0;
                setPhase("practice");
              }}
              data-testid="lesson-start-practice-btn"
            >
              Your Turn (Start Practice) →
            </button>
          </div>
        </div>
      )}

      {/* Phase 3: Practice */}
      {phase === "practice" && (
        <div className="ff-panel" data-testid="lesson-phase-practice">
          <div className="ff-between ff-practice-heading">
            <div>
              <span className="ff-tag">
                {step.mode === "timed_highway"
                  ? "TIMED PRACTICE"
                  : step.mode === "chord_static"
                  ? "STATIC CHORD CHECK"
                  : "UNTIMED PRACTICE"}
              </span>
              <h3>
                {currentTarget
                  ? `Play: ${currentTarget.label} (${targetCursor + 1} of ${step.expectedEvents.length})`
                  : step.title}
              </h3>
            </div>
            <FeedbackOverlay
              latest={latestFeedback}
              playbackGateActive={snapshot?.playbackGateActive ?? false}
              clipping={snapshot?.telemetry.clipping ?? false}
            />
          </div>

          {!micRunning && step.mode !== "explain" && (
            <div className="ff-notice ff-practice-mic-banner" data-testid="practice-mic-prompt">
              <span>
                {micPermission === "denied"
                  ? "Microphone access denied — browsing non-scored preview mode. "
                  : "Microphone is off — connect your mic for real scoring. "}
              </span>
              {micError && <span>{micError} </span>}
              <button type="button" className="primary" onClick={() => void onStartMic()} data-testid="practice-start-mic-btn">
                Start Microphone
              </button>
            </div>
          )}

          {step.mode === "explain" ? (
            <div className="ff-row">
              <p>{step.instruction}</p>
              <button type="button" className="primary" onClick={() => finishCurrentStep({})} data-testid="explain-ack-btn">
                Got it — Continue →
              </button>
            </div>
          ) : step.mode === "timed_highway" ? (
            <TabHighway
              events={step.expectedEvents}
              bpm={step.bpm}
              countInBeats={step.countInBeats}
              assessmentsById={assessmentsById}
              defaultViewMode={
                step.displayMode === "notation" || step.displayMode === "both"
                  ? step.displayMode
                  : "tab"
              }
              defaultGuideSound={!micRunning}
              volume={playbackVolume}
              a4Hz={a4Hz}
              showHeadphoneHint={micRunning}
              onVolumeChange={onChangeVolume}
              onClockTick={handleClockTick}
              onFinished={() => finishCurrentStep(assessmentsById)}
              onResetRun={() => setAssessmentsById({})}
            />
          ) : showStaffStatic ? (
            <>
              <div className="ff-row">
                <button type="button" onClick={handleAuditionTarget}>
                  ♪ Hear Target Note
                </button>
                <button
                  type="button"
                  onClick={() => setHideFretboardHint((v) => !v)}
                  data-testid="toggle-fretboard-hint"
                >
                  {hideFretboardHint
                    ? "Show Fretboard Hint"
                    : "Hide Fretboard Hint (Sight-Read)"}
                </button>
              </div>
              <div className="ff-grid">
                <div className="ff-tile">
                  <StaffNotation
                    mode="static"
                    midiPitches={
                      chordDef
                        ? chordDef.midiPitches
                        : currentTarget?.midiPitches ?? [40]
                    }
                    chordName={chordDef?.name}
                    showNoteLabel={!hideFretboardHint}
                    feedbackState={feedbackVisualState}
                    onAudition={handleAuditionTarget}
                  />
                </div>
                {step.displayMode !== "staff" && !hideFretboardHint && (
                  <div className="ff-tile">
                    <FretboardDiagram
                      handedness={handedness}
                      title={currentTarget?.label}
                      markers={chordDef?.fingers}
                      highlightTarget={
                        !chordDef && currentTarget
                          ? {
                              stringIndex: currentTarget.stringIndex,
                              fret: currentTarget.fret,
                              finger: currentTarget.finger,
                            }
                          : undefined
                      }
                      strumFromString={chordDef?.strumStartString}
                      feedbackState={feedbackVisualState}
                    />
                  </div>
                )}
              </div>
            </>
          ) : (
            <FretboardDiagram
              handedness={handedness}
              title={currentTarget?.label}
              markers={chordDef?.fingers}
              highlightTarget={
                !chordDef && currentTarget
                  ? {
                      stringIndex: currentTarget.stringIndex,
                      fret: currentTarget.fret,
                      finger: currentTarget.finger,
                    }
                  : undefined
              }
              strumFromString={chordDef?.strumStartString}
              feedbackState={feedbackVisualState}
            />
          )}

          {step.mode !== "explain" && (
            <details className="ff-details" data-testid="dev-simulator-bar">
              <summary>Dev / Simulator Test Bar (SIMULATED — MASTERY NOT SAVED)</summary>
              <div className="ff-row" style={{ marginTop: 8 }}>
                <span className="ff-badge warn">SIMULATED ONLY — DOES NOT UNLOCK LESSONS</span>
                <button type="button" onClick={() => handleSimulate("correct")}>
                  Simulate Match
                </button>
                <button type="button" onClick={() => handleSimulate("wrong")}>
                  Simulate Wrong
                </button>
                <button type="button" onClick={() => handleSimulate("uncertain")}>
                  Simulate Uncertain
                </button>
              </div>
            </details>
          )}
        </div>
      )}

      {/* Phase 4: Results */}
      {phase === "results" && (
        <div className="ff-panel" data-testid="lesson-phase-results">
          <span className="ff-tag">SESSION RESULTS</span>
          {(() => {
            const graded = stepSummaries.filter((s) => s.assessments.length > 0);
            const simulated = stepSummaries.some((s) => s.simulatedOnly);
            const pitchAcc =
              graded.length > 0
                ? Math.round(
                    (graded.reduce((a, b) => a + b.pitchAccuracy, 0) / graded.length) * 100
                  )
                : 100;
            const passed = !simulated && graded.every((s) => s.passed);
            return (
              <>
                <div className="ff-between ff-practice-heading">
                  <h2>{passed ? "✓ Lesson Passed!" : simulated ? "Simulated Run Complete" : "Keep Practicing"}</h2>
                  <span className={passed ? "ff-badge ok" : "ff-badge warn"}>
                    Pitch: {pitchAcc}%
                  </span>
                </div>
                {simulated && (
                  <p className="ff-notice">
                    This run used simulated inputs. Mastery and lesson unlocks require live microphone performance.
                  </p>
                )}
                <div className="ff-row">
                  <button type="button" onClick={handleRetryLesson} data-testid="results-retry-btn">
                    Retry Lesson
                  </button>
                  <button type="button" className="primary" onClick={onExit} data-testid="results-done-btn">
                    Back to Learning Path
                  </button>
                </div>
              </>
            );
          })()}
        </div>
      )}
    </section>
  );
}
