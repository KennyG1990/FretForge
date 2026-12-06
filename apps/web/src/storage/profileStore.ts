import type { Lesson, ProfileState, SessionRecord, SongDefinition } from "../types/contracts";

const STORAGE_KEY = "fretforge.profile.v1";

export function createDefaultProfile(): ProfileState {
  return {
    schemaVersion: 1,
    profileId: "local-default",
    displayName: "Player 1",
    settings: {
      handedness: "right",
      guitarType: "acoustic",
      experience: "brand_new",
      a4Hz: 440,
      noiseFloorDb: -58,
      playbackVolume: 0.75,
      textScale: 1,
      highContrast: false,
      reducedMotion: false,
      preferredDeviceId: "",
      onboardingComplete: false,
    },
    completedLessonIds: [],
    mastery: {},
    history: [],
    favoriteSongIds: [],
    checkpoint: null,
    customLessons: [],
    customSongs: [],
  };
}

export function loadProfileState(): ProfileState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return createDefaultProfile();
    const parsed = JSON.parse(raw) as Partial<ProfileState>;
    const base = createDefaultProfile();
    return {
      ...base,
      ...parsed,
      schemaVersion: 1,
      settings: {
        ...base.settings,
        ...(parsed.settings ?? {}),
        playbackVolume:
          typeof parsed.settings?.playbackVolume === "number" &&
          Number.isFinite(parsed.settings.playbackVolume)
            ? Math.max(0, Math.min(1, parsed.settings.playbackVolume))
            : base.settings.playbackVolume,
      },
      completedLessonIds: Array.isArray(parsed.completedLessonIds) ? parsed.completedLessonIds : [],
      mastery: parsed.mastery && typeof parsed.mastery === "object" ? parsed.mastery : {},
      history: Array.isArray(parsed.history) ? parsed.history : [],
      favoriteSongIds: Array.isArray(parsed.favoriteSongIds) ? parsed.favoriteSongIds : [],
      checkpoint: parsed.checkpoint ?? null,
      customLessons: Array.isArray(parsed.customLessons) ? (parsed.customLessons as Lesson[]) : [],
      customSongs: Array.isArray(parsed.customSongs) ? (parsed.customSongs as SongDefinition[]) : [],
    };
  } catch {
    return createDefaultProfile();
  }
}

export function saveProfileState(state: ProfileState): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Storage quota error ignored safely
  }
}

export function resetProfileState(): ProfileState {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore
  }
  const fresh = createDefaultProfile();
  saveProfileState(fresh);
  return fresh;
}

export function exportProfileJson(state: ProfileState): string {
  return JSON.stringify(state, null, 2);
}

export function importProfileJson(raw: string): { ok: true; state: ProfileState } | { ok: false; error: string } {
  try {
    const parsed = JSON.parse(raw) as Partial<ProfileState>;
    if (!parsed || typeof parsed !== "object" || typeof parsed.schemaVersion !== "number" || !parsed.settings) {
      return { ok: false, error: "Invalid FretForge backup structure." };
    }
    const base = createDefaultProfile();
    const merged: ProfileState = {
      ...base,
      ...parsed,
      schemaVersion: 1,
      settings: {
        ...base.settings,
        ...parsed.settings,
        playbackVolume:
          typeof parsed.settings.playbackVolume === "number" &&
          Number.isFinite(parsed.settings.playbackVolume)
            ? Math.max(0, Math.min(1, parsed.settings.playbackVolume))
            : base.settings.playbackVolume,
      },
      completedLessonIds: Array.isArray(parsed.completedLessonIds) ? parsed.completedLessonIds : [],
      mastery: parsed.mastery ?? {},
      history: Array.isArray(parsed.history) ? parsed.history : [],
      favoriteSongIds: Array.isArray(parsed.favoriteSongIds) ? parsed.favoriteSongIds : [],
      checkpoint: parsed.checkpoint ?? null,
      customLessons: Array.isArray(parsed.customLessons) ? parsed.customLessons : [],
      customSongs: Array.isArray(parsed.customSongs) ? parsed.customSongs : [],
    };
    saveProfileState(merged);
    return { ok: true, state: merged };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Invalid JSON" };
  }
}

/**
 * Records a finished session. Simulated or ungraded sessions NEVER unlock lessons or update mastery.
 */
export function recordLessonSession(state: ProfileState, record: SessionRecord): ProfileState {
  const nextHistory = [record, ...state.history].slice(0, 100);
  if (record.simulatedOnly) {
    return {
      ...state,
      history: nextHistory,
    };
  }

  const nextCompleted =
    record.passed && !state.completedLessonIds.includes(record.lessonId)
      ? [...state.completedLessonIds, record.lessonId]
      : state.completedLessonIds;

  const nextMastery = { ...state.mastery };
  for (const skillId of record.skillsTargeted) {
    const prev = nextMastery[skillId] ?? {
      skillId,
      attempts: 0,
      passes: 0,
      bestAccuracy: 0,
      lastPracticedAt: record.completedAt,
      mastered: false,
    };
    const bestAccuracy = Math.max(prev.bestAccuracy, record.pitchAccuracy);
    const passes = prev.passes + (record.passed ? 1 : 0);
    nextMastery[skillId] = {
      skillId,
      attempts: prev.attempts + 1,
      passes,
      bestAccuracy,
      lastPracticedAt: record.completedAt,
      mastered: passes >= 1 && bestAccuracy >= 0.75,
    };
  }

  return {
    ...state,
    completedLessonIds: nextCompleted,
    mastery: nextMastery,
    history: nextHistory,
    checkpoint: record.passed && state.checkpoint?.lessonId === record.lessonId ? null : state.checkpoint,
  };
}
