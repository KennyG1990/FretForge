import type { Assessment } from "../types/contracts";

interface FeedbackOverlayProps {
  latest: Assessment | null;
  playbackGateActive: boolean;
  clipping: boolean;
}

export function FeedbackOverlay({
  latest,
  playbackGateActive,
  clipping,
}: FeedbackOverlayProps) {
  if (clipping) {
    return (
      <div className="ff-badge err" role="status" data-testid="feedback-banner">
        <span aria-hidden="true">!</span>
        <span>Clipping detected — reduce guitar/mic input gain</span>
      </div>
    );
  }

  if (playbackGateActive) {
    return (
      <div className="ff-badge warn" role="status" data-testid="feedback-banner">
        <span aria-hidden="true">♪</span>
        <span>App audio playing — microphone scoring paused</span>
      </div>
    );
  }

  if (!latest) {
    return (
      <div className="ff-badge" role="status" data-testid="feedback-banner">
        <span aria-hidden="true">•</span>
        <span>Listening — play the highlighted target</span>
      </div>
    );
  }

  if (latest.status === "correct") {
    return (
      <div className="ff-badge ok" role="status" data-testid="feedback-banner">
        <span aria-hidden="true">✓</span>
        <span>
          Matched ({Math.round(latest.pitchErrorCents)}c)
          {latest.simulated ? " · SIMULATED" : ""}
        </span>
      </div>
    );
  }

  if (latest.status === "uncertain") {
    return (
      <div className="ff-badge warn" role="status" data-testid="feedback-banner">
        <span aria-hidden="true">?</span>
        <span>Uncertain — {latest.reason}</span>
      </div>
    );
  }

  return (
    <div className="ff-badge err" role="status" data-testid="feedback-banner">
      <span aria-hidden="true">✕</span>
      <span>{latest.reason}</span>
    </div>
  );
}
