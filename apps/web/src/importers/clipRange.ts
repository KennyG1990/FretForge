export interface ClipRangeValidation {
  ok: boolean;
  startSec?: number;
  endSec?: number;
  error?: string;
}

/**
 * Parses "M:SS", "M:SS.d", or numeric seconds into seconds.
 * Empty strings return null (meaning unset / song bound). Malformed strings return NaN.
 */
export function parseTimeToSec(raw: string): number | null {
  const s = raw.trim();
  if (!s) return null;
  if (s.startsWith("-")) return Number.NaN;
  if (/^\d+(?:\.\d+)?$/.test(s)) {
    return Number(s);
  }
  const mmss = s.match(/^(\d+):([0-5]?\d(?:\.\d+)?)$/);
  if (mmss) {
    return Number(mmss[1]) * 60 + Number(mmss[2]);
  }
  return Number.NaN;
}

export function formatSecToMMSS(sec: number): string {
  const clamped = Math.max(0, Math.round(Number.isFinite(sec) ? sec : 0));
  const mins = Math.floor(clamped / 60);
  const rem = clamped % 60;
  return `${mins}:${String(rem).padStart(2, "0")}`;
}

/**
 * Validates optional clip Start/End inputs against each other and total song duration.
 */
export function validateClipRange(
  startRaw: string,
  endRaw: string,
  totalDurationSec?: number
): ClipRangeValidation {
  const parsedStart = parseTimeToSec(startRaw);
  const parsedEnd = parseTimeToSec(endRaw);
  if (Number.isNaN(parsedStart) || Number.isNaN(parsedEnd)) {
    return { ok: false, error: "Enter valid clip times as M:SS or seconds (e.g. 2:05 or 125)." };
  }
  if (parsedStart === null && parsedEnd === null) {
    return { ok: true };
  }

  const startSec = parsedStart ?? 0;
  let endSec = parsedEnd ?? totalDurationSec;

  if (totalDurationSec !== undefined && Number.isFinite(totalDurationSec) && totalDurationSec > 0) {
    if (startSec >= totalDurationSec - 0.4) {
      return {
        ok: false,
        error: `Clip Start (${formatSecToMMSS(startSec)}) must be before song end (${formatSecToMMSS(totalDurationSec)}).`,
      };
    }
    if (endSec !== undefined && endSec > totalDurationSec) {
      endSec = totalDurationSec;
    }
  }

  if (endSec !== undefined && endSec - startSec < 0.5) {
    return {
      ok: false,
      error: "Clip End must be at least 0.5s after Clip Start.",
    };
  }

  return { ok: true, startSec, endSec };
}
