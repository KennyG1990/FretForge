import { useMemo } from "react";
import { durationToNoteType, midiToStaffNote } from "../music/notation";
import type { Assessment, ExpectedEvent } from "../types/contracts";

interface HighwayStaffProps {
  mode: "highway";
  events: ExpectedEvent[];
  currentBeat: number;
  maxBeat: number;
  assessmentsById: Record<string, Assessment>;
  playLineX?: number;
  pxPerBeat?: number;
  onClickEvent?: (ev: ExpectedEvent) => void;
}

interface StaticStaffProps {
  mode: "static";
  midiPitches: number[];
  durationBeats?: number;
  chordName?: string;
  showNoteLabel?: boolean;
  feedbackState?: "none" | "correct" | "incorrect" | "uncertain";
  onAudition?: () => void;
}

export type StaffNotationProps = HighwayStaffProps | StaticStaffProps;

const Y_BASE_E4 = 136; // Bottom treble staff line (written E4)
const STEP_PX = 7; // 14px between adjacent staff lines

function yForStep(staffStep: number): number {
  return Y_BASE_E4 - staffStep * STEP_PX;
}

// Custom crisp vector G-clef centered around line 2 (G4 => y = 122) with "8vb" below
function TrebleClef({ x }: { x: number }) {
  return (
    <g aria-hidden="true" transform={`translate(${x - 28}, 0)`}>
      <path
        d="M 30 62 C 36 74, 24 94, 26 114 L 29 148 C 29 154, 20 154, 20 147"
        fill="none"
        stroke="#e2e8f0"
        strokeWidth={2.5}
        strokeLinecap="round"
      />
      <path
        d="M 29 90 C 40 94, 41 114, 29 124 C 18 132, 15 113, 26 107 C 35 103, 40 115, 34 126 C 28 135, 17 132, 17 121"
        fill="none"
        stroke="#2dd4bf"
        strokeWidth={2.4}
        strokeLinecap="round"
      />
      <circle cx={29} cy={122} r={2.3} fill="#2dd4bf" />
      <text x={28} y={166} fill="#94a3b8" fontSize={11} fontWeight={700} textAnchor="middle">
        8vb
      </text>
    </g>
  );
}

function renderStaffColumn(
  colX: number,
  midiPitches: number[],
  durationBeats: number,
  fill: string,
  opts: {
    keyPrefix: string;
    chordName?: string;
    uncertain?: boolean;
    labelText?: string;
    onClick?: () => void;
    testId?: string;
  }
) {
  const notes = midiPitches.map(midiToStaffNote).sort((a, b) => a.staffStep - b.staffStep);
  if (notes.length === 0) return null;

  const noteType = durationToNoteType(durationBeats);
  const hollowHead = noteType === "whole" || noteType === "half";
  const hasStem = noteType !== "whole";
  const hasFlag = noteType === "eighth";

  const minStep = notes[0].staffStep;
  const maxStep = notes[notes.length - 1].staffStep;
  const meanStep = (minStep + maxStep) / 2;
  const stemUp = meanStep < 4;

  // Offset adjacent steps (seconds) horizontally so noteheads stay legible
  const placed = notes.map((n, i) => {
    const isClusterOffset = i > 0 && n.staffStep - notes[i - 1].staffStep <= 1 && i % 2 === 1;
    const x = isClusterOffset ? colX + 12 : colX;
    return { info: n, x, y: yForStep(n.staffStep), isClusterOffset };
  });

  // Collect union of all required ledger steps
  const ledgerSet = new Set<number>();
  for (const n of notes) {
    for (const ls of n.ledgerSteps) ledgerSet.add(ls);
  }
  const hasOffset = placed.some((p) => p.isClusterOffset);
  const ledgerX1 = colX - 14;
  const ledgerX2 = hasOffset ? colX + 24 : colX + 14;

  // Vertical stem spans extreme noteheads
  const stemX = stemUp ? colX + 7 : colX - 7;
  const yBottom = yForStep(minStep);
  const yTop = yForStep(maxStep);
  const stemStartY = stemUp ? yBottom : yTop;
  const stemEndY = stemUp ? yTop - 32 : yBottom + 32;

  return (
    <g
      key={opts.keyPrefix}
      data-testid={opts.testId}
      onClick={opts.onClick}
      style={opts.onClick ? { cursor: "pointer" } : undefined}
    >
      {opts.chordName && (
        <g>
          <rect x={colX - 24} y={6} width={48} height={22} rx={6} fill="#2dd4bf" />
          <text x={colX} y={21} fill="#062c2b" fontSize={12} fontWeight={800} textAnchor="middle">
            {opts.chordName}
          </text>
        </g>
      )}

      {Array.from(ledgerSet).map((ls) => {
        const ly = yForStep(ls);
        return (
          <line
            key={`${opts.keyPrefix}-led-${ls}`}
            x1={ledgerX1}
            x2={ledgerX2}
            y1={ly}
            y2={ly}
            stroke="#cbd5e1"
            strokeWidth={1.6}
          />
        );
      })}

      {hasStem && (
        <>
          <line
            x1={stemX}
            y1={stemStartY}
            x2={stemX}
            y2={stemEndY}
            stroke={fill}
            strokeWidth={2}
          />
          {hasFlag && (
            <path
              d={
                stemUp
                  ? `M ${stemX} ${stemEndY} Q ${stemX + 11} ${stemEndY + 8}, ${stemX + 7} ${stemEndY + 18}`
                  : `M ${stemX} ${stemEndY} Q ${stemX + 11} ${stemEndY - 8}, ${stemX + 7} ${stemEndY - 18}`
              }
              fill="none"
              stroke={fill}
              strokeWidth={2}
              strokeLinecap="round"
            />
          )}
        </>
      )}

      {placed.map((p, idx) => (
        <g key={`${opts.keyPrefix}-nh-${idx}`}>
          {p.info.isSharp && (
            <text
              x={p.x - 16}
              y={p.y + 5}
              fill={fill}
              fontSize={16}
              fontWeight={800}
              textAnchor="middle"
            >
              #
            </text>
          )}
          <ellipse
            cx={p.x}
            cy={p.y}
            rx={7.8}
            ry={5.6}
            transform={`rotate(-18 ${p.x} ${p.y})`}
            fill={hollowHead ? "#151d2a" : fill}
            stroke={fill}
            strokeWidth={2.4}
          />
        </g>
      ))}

      {opts.uncertain && (
        <text x={colX + 14} y={yTop - 10} fill="#fbbf24" fontSize={12} fontWeight={800}>
          ?
        </text>
      )}

      {opts.labelText && (
        <text
          x={colX}
          y={208}
          fill="#cbd5e1"
          fontSize={12}
          fontWeight={700}
          textAnchor="middle"
          data-testid="staff-note-label"
        >
          {opts.labelText}
        </text>
      )}
    </g>
  );
}

export function StaffNotation(props: StaffNotationProps) {
  const totalBars = props.mode === "highway" ? Math.ceil(props.maxBeat) : 1;

  const chordCaptionsSeen = useMemo(() => {
    if (props.mode !== "highway") return new Map<string, string>();
    const map = new Map<string, string>();
    for (const ev of props.events) {
      if (ev.chordName) map.set(ev.id, ev.chordName);
    }
    return map;
  }, [props.mode, props.mode === "highway" ? props.events : null]);

  if (props.mode === "static") {
    const strokeAccent =
      props.feedbackState === "correct"
        ? "#2dd4bf"
        : props.feedbackState === "incorrect"
        ? "#f87171"
        : props.feedbackState === "uncertain"
        ? "#fbbf24"
        : "#f8fafc";

    const firstInfo = props.midiPitches.length > 0 ? midiToStaffNote(props.midiPitches[0]) : null;
    const labelText =
      props.showNoteLabel && firstInfo
        ? props.chordName
          ? props.chordName
          : `${firstInfo.noteName} (written ${firstInfo.letter}${firstInfo.isSharp ? "#" : ""}${firstInfo.writtenOctave})`
        : undefined;

    return (
      <div className="ff-svg-box">
        <svg
          data-testid="staff-notation-svg"
          viewBox="0 0 420 220"
          role="img"
          aria-label="Standard guitar treble clef 8vb staff notation"
          onClick={props.onAudition}
          style={props.onAudition ? { cursor: "pointer", maxWidth: 460 } : { maxWidth: 460 }}
        >
          <rect x={10} y={24} width={400} height={172} rx={12} fill="#151d2a" stroke="#364459" />
          {[0, 2, 4, 6, 8].map((s) => (
            <line
              key={`st-${s}`}
              x1={24}
              x2={394}
              y1={yForStep(s)}
              y2={yForStep(s)}
              stroke={s === 2 ? "#7dd3fc" : "#9eacbe"}
              strokeWidth={s === 2 ? 1.8 : 1.5}
            />
          ))}
          <TrebleClef x={52} />
          {renderStaffColumn(230, props.midiPitches, props.durationBeats ?? 1, strokeAccent, {
            keyPrefix: "static",
            chordName: props.showNoteLabel ? props.chordName : undefined,
            labelText,
            testId: "staff-static-note",
          })}
          {props.onAudition && (
            <text x={392} y={42} fill="#2dd4bf" fontSize={11} fontWeight={700} textAnchor="end">
              Click staff to hear ♪
            </text>
          )}
        </svg>
      </div>
    );
  }

  const playLineX = props.playLineX ?? 160;
  const pxPerBeat = props.pxPerBeat ?? 96;

  return (
    <div className="ff-svg-box">
      <svg
        data-testid="staff-notation-svg"
        viewBox="0 0 780 226"
        role="img"
        aria-label="Scrolling standard guitar treble clef 8vb musical notation"
      >
        <rect x={54} y={28} width={712} height={174} rx={12} fill="#151d2a" stroke="#364459" />

        {/* Beat & measure barlines */}
        {Array.from({ length: totalBars + 2 }, (_, b) => {
          const x = playLineX + (b - props.currentBeat) * pxPerBeat;
          if (x < 72 || x > 764) return null;
          const isBar = b % 4 === 0;
          return (
            <line
              key={`sb-${b}`}
              x1={x}
              y1={yForStep(8)}
              x2={x}
              y2={yForStep(0)}
              stroke={isBar ? "#64748b" : "#2b3749"}
              strokeDasharray={isBar ? undefined : "4 5"}
              strokeWidth={isBar ? 2 : 1}
            />
          );
        })}

        {/* 5 Treble staff lines (E4 bottom .. F5 top) */}
        {[0, 2, 4, 6, 8].map((s) => (
          <line
            key={`line-${s}`}
            x1={56}
            x2={764}
            y1={yForStep(s)}
            y2={yForStep(s)}
            stroke={s === 2 ? "#7dd3fc" : "#9eacbe"}
            strokeWidth={1.6}
          />
        ))}

        {/* Treble Clef 8vb badge */}
        <TrebleClef x={86} />

        {/* Scrolling Notes & Chords */}
        {props.events.map((ev) => {
          const x = playLineX + (ev.startBeat - props.currentBeat) * pxPerBeat;
          const xEnd = playLineX + (ev.startBeat + ev.durationBeats - props.currentBeat) * pxPerBeat;
          if (xEnd < 96 || x > 756) return null;
          const assess = props.assessmentsById[ev.id];
          const fill =
            assess?.status === "correct"
              ? "#2dd4bf"
              : assess?.status === "incorrect" || assess?.status === "missing"
              ? "#f87171"
              : assess?.status === "uncertain" || ev.uncertain
              ? "#fbbf24"
              : "#f8fafc";
          const firstStep = ev.midiPitches.length > 0 ? midiToStaffNote(ev.midiPitches[0]).staffStep : 4;
          const sy = yForStep(firstStep);
          const susX1 = Math.max(96, x);
          const susX2 = Math.min(756, xEnd);
          const isHeld = props.currentBeat >= ev.startBeat && props.currentBeat <= ev.startBeat + ev.durationBeats;

          return (
            <g key={`wrap-${ev.id}`}>
              {ev.durationBeats >= 1.25 && susX2 > susX1 + 4 && (
                <rect
                  x={susX1}
                  y={sy - 3}
                  width={susX2 - susX1}
                  height={6}
                  rx={3}
                  fill={isHeld ? "#2dd4bf" : "#94a3b8"}
                  fillOpacity={isHeld ? 0.52 : 0.34}
                  data-testid={`staff-sustain-${ev.id}`}
                />
              )}
              {x >= 96 && x <= 756 &&
                renderStaffColumn(x, ev.midiPitches, ev.durationBeats, fill, {
                  keyPrefix: ev.id,
                  chordName: chordCaptionsSeen.get(ev.id),
                  uncertain: ev.uncertain,
                  onClick: props.onClickEvent ? () => props.onClickEvent?.(ev) : undefined,
                  testId: `staff-note-${ev.id}`,
                })}
            </g>
          );
        })}

        {/* Teal PLAY LINE */}
        <line x1={playLineX} y1={24} x2={playLineX} y2={208} stroke="#2dd4bf" strokeWidth={4} />
        <text
          x={playLineX}
          y={222}
          fill="#2dd4bf"
          fontSize={12}
          fontWeight={800}
          textAnchor="middle"
        >
          PLAY LINE (CLICK ANY NOTE TO HEAR)
        </text>
      </svg>
    </div>
  );
}
