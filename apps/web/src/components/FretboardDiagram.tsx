import type { ChordFinger, Handedness } from "../types/contracts";

interface FretboardDiagramProps {
  handedness: Handedness;
  title?: string;
  markers?: ChordFinger[];
  highlightTarget?: {
    stringIndex: number; // 0=low E2 .. 5=high e4
    fret: number;
    finger?: number;
  };
  strumFromString?: number;
  feedbackState?: "none" | "correct" | "incorrect" | "uncertain";
}

// High e at top (visual lane 0) down to low E at bottom (visual lane 5)
const VISUAL_STRINGS = [
  { stringIndex: 5, label: "e", width: 1.4 },
  { stringIndex: 4, label: "B", width: 1.8 },
  { stringIndex: 3, label: "G", width: 2.2 },
  { stringIndex: 2, label: "D", width: 2.7 },
  { stringIndex: 1, label: "A", width: 3.2 },
  { stringIndex: 0, label: "E", width: 3.7 },
] as const;

export function FretboardDiagram({
  handedness,
  title,
  markers = [],
  highlightTarget,
  strumFromString,
  feedbackState = "none",
}: FretboardDiagramProps) {
  const isLeft = handedness === "left";
  const width = 760;
  const height = 276;
  const nutXRightHand = 128;
  const fretSpan = 124;
  const fretCount = 4;

  // Map horizontal coordinate from right-handed neck space so left-handed mirrors horizontally
  const mapX = (x: number) => (isLeft ? width - x : x);
  const nutX = mapX(nutXRightHand);

  const markerMap = new Map<number, ChordFinger>();
  for (const m of markers) {
    markerMap.set(m.stringIndex, m);
  }

  const dotColor =
    feedbackState === "correct"
      ? "#2dd4bf"
      : feedbackState === "incorrect"
      ? "#f87171"
      : feedbackState === "uncertain"
      ? "#fbbf24"
      : "#2dd4bf";

  return (
    <div className="ff-svg-box">
      <svg
        data-testid="fretboard-svg"
        data-handedness={handedness}
        data-nut-x={nutX}
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`${title ?? "Guitar fretboard"} (${isLeft ? "left-handed" : "right-handed"} view)`}
      >
        {/* Neck wood surface */}
        <rect
          x={isLeft ? width - (nutXRightHand + fretSpan * fretCount + 24) : nutXRightHand - 12}
          y={42}
          width={fretSpan * fretCount + 36}
          height={192}
          rx={10}
          fill="#352a24"
          stroke="#57473e"
          strokeWidth={1.5}
        />

        {/* Frets 0..4 (fret 0 = nut) */}
        {[0, 1, 2, 3, 4].map((f) => {
          const x = mapX(nutXRightHand + f * fretSpan);
          const labelX = mapX(nutXRightHand + (f + 0.5) * fretSpan);
          return (
            <g key={`fret-${f}`}>
              <line
                x1={x}
                y1={42}
                x2={x}
                y2={234}
                stroke={f === 0 ? "#e5dccb" : "#9ca3af"}
                strokeWidth={f === 0 ? 8 : 3}
              />
              {f < fretCount && (
                <text
                  x={labelX}
                  y={26}
                  fill="#a9b7c9"
                  fontSize={14}
                  fontWeight={700}
                  textAnchor="middle"
                >
                  Fret {f + 1}
                </text>
              )}
            </g>
          );
        })}

        {/* Fretboard inlay dots */}
        <circle cx={mapX(nutXRightHand + 2.5 * fretSpan)} cy={138} r={7} fill="#5e4f46" />

        {/* 6 Strings (always high e at top down to low E) */}
        {VISUAL_STRINGS.map((vs, laneIdx) => {
          const y = 58 + laneIdx * 32;
          const labelX = isLeft ? width - 38 : 38;
          const lineLeft = isLeft ? 74 : 72;
          const lineRight = isLeft ? width - 72 : width - 74;
          const m = markerMap.get(vs.stringIndex);
          const isTarget = highlightTarget?.stringIndex === vs.stringIndex;
          const openCx = mapX(nutXRightHand - 30);

          return (
            <g key={vs.label}>
              <text
                x={labelX}
                y={y + 5}
                fill="#f8fafc"
                fontSize={16}
                fontWeight={700}
                textAnchor="middle"
              >
                {vs.label}
              </text>
              <line
                x1={lineLeft}
                x2={lineRight}
                y1={y}
                y2={y}
                stroke={isTarget ? "#fbbf24" : "#d7dce2"}
                strokeWidth={vs.width}
              />

              {/* Chord marker */}
              {m && m.fret === 0 && (
                <circle
                  cx={openCx}
                  cy={y}
                  r={9}
                  fill="#1f2937"
                  stroke="#f8fafc"
                  strokeWidth={2.4}
                />
              )}
              {m && m.fret === -1 && (
                <text
                  x={openCx}
                  y={y + 6}
                  fill="#f87171"
                  fontSize={18}
                  fontWeight={800}
                  textAnchor="middle"
                >
                  ✕
                </text>
              )}
              {m && m.fret > 0 && (
                <g>
                  <circle
                    cx={mapX(nutXRightHand + (m.fret - 0.5) * fretSpan)}
                    cy={y}
                    r={16}
                    fill={dotColor}
                    stroke="#062c2b"
                    strokeWidth={2}
                  />
                  <text
                    x={mapX(nutXRightHand + (m.fret - 0.5) * fretSpan)}
                    y={y + 5}
                    fill="#062c2b"
                    fontSize={14}
                    fontWeight={800}
                    textAnchor="middle"
                  >
                    {m.finger ?? "•"}
                  </text>
                </g>
              )}

              {/* Single-note highlight */}
              {isTarget && highlightTarget.fret === 0 && (
                <g>
                  <circle
                    cx={openCx}
                    cy={y}
                    r={13}
                    fill={dotColor}
                    stroke="#f8fafc"
                    strokeWidth={2.5}
                  />
                  <text
                    x={openCx}
                    y={y + 5}
                    fill="#062c2b"
                    fontSize={13}
                    fontWeight={800}
                    textAnchor="middle"
                  >
                    0
                  </text>
                </g>
              )}
              {isTarget && highlightTarget.fret > 0 && (
                <g>
                  <circle
                    cx={mapX(nutXRightHand + (highlightTarget.fret - 0.5) * fretSpan)}
                    cy={y}
                    r={17}
                    fill={dotColor}
                    stroke="#f8fafc"
                    strokeWidth={2.5}
                  />
                  <text
                    x={mapX(nutXRightHand + (highlightTarget.fret - 0.5) * fretSpan)}
                    y={y + 5}
                    fill="#062c2b"
                    fontSize={14}
                    fontWeight={800}
                    textAnchor="middle"
                  >
                    {highlightTarget.finger ?? highlightTarget.fret}
                  </text>
                </g>
              )}
            </g>
          );
        })}

        {/* Strum direction cue */}
        {typeof strumFromString === "number" && (
          <g>
            <line
              x1={mapX(nutXRightHand + 4.35 * fretSpan)}
              y1={222}
              x2={mapX(nutXRightHand + 4.35 * fretSpan)}
              y2={54}
              stroke="#2dd4bf"
              strokeWidth={3}
              strokeDasharray="5 4"
            />
            <text
              x={mapX(nutXRightHand + 4.35 * fretSpan)}
              y={254}
              fill="#2dd4bf"
              fontSize={12}
              fontWeight={700}
              textAnchor="middle"
            >
              STRUM ↑ (low→high)
            </text>
          </g>
        )}
      </svg>
    </div>
  );
}
