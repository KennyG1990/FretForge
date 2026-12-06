import {
  midiToNoteName,
  STRING_FULL_NAMES,
  TunerStatusCode,
  type TunerReading,
} from "../types/contracts";

interface TunerGaugeProps {
  reading: TunerReading;
  signalPresent: boolean;
  calibrating: boolean;
  calibrationProgress: number;
}

export function TunerGauge({
  reading,
  signalPresent,
  calibrating,
  calibrationProgress,
}: TunerGaugeProps) {
  const clampedCents = Math.max(-50, Math.min(50, reading.cents));
  const needleX = 240 + (clampedCents / 50) * 190;

  let badgeClass = "ff-badge";
  let statusIcon = "•";
  let statusLabel = "Pluck a string";

  if (calibrating) {
    badgeClass = "ff-badge warn";
    statusIcon = "⋯";
    statusLabel = `Calibrating noise floor (${Math.round(calibrationProgress * 100)}%)`;
  } else if (!signalPresent || reading.status === TunerStatusCode.Silent) {
    statusLabel = "Silent — pluck an open string";
  } else if (reading.status === TunerStatusCode.InTune) {
    badgeClass = "ff-badge ok";
    statusIcon = "✓";
    statusLabel = "In Tune";
  } else if (reading.status === TunerStatusCode.Flat) {
    badgeClass = "ff-badge warn";
    statusIcon = "↓";
    statusLabel = "Flat — tune higher (tighten)";
  } else if (reading.status === TunerStatusCode.Sharp) {
    badgeClass = "ff-badge warn";
    statusIcon = "↑";
    statusLabel = "Sharp — tune lower (loosen)";
  } else if (reading.status === TunerStatusCode.WrongString) {
    badgeClass = "ff-badge err";
    statusIcon = "✕";
    const heard =
      reading.wrongStringIndex >= 0
        ? STRING_FULL_NAMES[reading.wrongStringIndex]
        : "another string";
    statusLabel = `Wrong string — heard ${heard}`;
  } else {
    badgeClass = "ff-badge warn";
    statusIcon = "?";
    statusLabel = "Uncertain — pluck cleanly";
  }

  const targetName =
    reading.targetStringIndex >= 0 && reading.targetStringIndex < 6
      ? STRING_FULL_NAMES[reading.targetStringIndex]
      : midiToNoteName(reading.targetMidi);

  const stabilityPct = Math.min(100, Math.round((reading.stableMs / 250) * 100));

  return (
    <div className="ff-panel" data-testid="tuner-gauge">
      <div className="ff-between">
        <div>
          <span className="ff-tag">TARGET STRING</span>
          <h2 style={{ fontSize: "2rem", margin: "4px 0" }}>
            {targetName}{" "}
            <small className="ff-muted" style={{ fontSize: "1rem" }}>
              {reading.detectedHz > 0 ? `${reading.detectedHz.toFixed(1)} Hz` : "— Hz"}
            </small>
          </h2>
        </div>
        <div className={badgeClass} data-testid="tuner-status-badge">
          <span aria-hidden="true">{statusIcon}</span>
          <span>{statusLabel}</span>
        </div>
      </div>

      <div className="ff-svg-box">
        <svg
          viewBox="0 0 480 96"
          role="img"
          aria-label={`Tuner cents gauge: ${
            signalPresent ? `${reading.cents.toFixed(1)} cents` : "waiting for signal"
          }`}
        >
          <rect x={24} y={24} width={432} height={36} rx={12} fill="#151d2a" stroke="#364459" />
          {/* +-5 cent sweet spot */}
          <rect x={221} y={24} width={38} height={36} fill="rgba(45, 212, 191, 0.22)" />
          <line x1={240} y1={16} x2={240} y2={68} stroke="#2dd4bf" strokeWidth={2.5} />

          {/* Tick labels */}
          <text x={48} y={84} fill="#a9b7c9" fontSize={12} textAnchor="middle">
            -50c
          </text>
          <text x={144} y={84} fill="#a9b7c9" fontSize={12} textAnchor="middle">
            -25c
          </text>
          <text x={240} y={84} fill="#2dd4bf" fontSize={12} fontWeight={700} textAnchor="middle">
            0c (In Tune)
          </text>
          <text x={336} y={84} fill="#a9b7c9" fontSize={12} textAnchor="middle">
            +25c
          </text>
          <text x={432} y={84} fill="#a9b7c9" fontSize={12} textAnchor="middle">
            +50c
          </text>

          {/* Needle */}
          {signalPresent && reading.status !== TunerStatusCode.Silent && (
            <g>
              <line
                x1={needleX}
                y1={14}
                x2={needleX}
                y2={68}
                stroke={
                  reading.status === TunerStatusCode.InTune
                    ? "#2dd4bf"
                    : reading.status === TunerStatusCode.WrongString
                    ? "#f87171"
                    : "#fbbf24"
                }
                strokeWidth={5}
                strokeLinecap="round"
              />
              <circle
                cx={needleX}
                cy={42}
                r={7}
                fill={reading.status === TunerStatusCode.InTune ? "#2dd4bf" : "#f8fafc"}
              />
            </g>
          )}
        </svg>
      </div>

      <div className="ff-between">
        <span className="ff-muted">
          Offset:{" "}
          <strong data-testid="tuner-cents-readout">
            {signalPresent && reading.detectedHz > 0
              ? `${reading.cents >= 0 ? "+" : ""}${reading.cents.toFixed(1)} cents`
              : "—"}
          </strong>
        </span>
        <span className="ff-muted">Hold steady ({stabilityPct}%)</span>
      </div>
      <div className="ff-progress" aria-label={`In-tune stability ${stabilityPct}%`}>
        <span style={{ width: `${stabilityPct}%` }} />
      </div>
    </div>
  );
}
