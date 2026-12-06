import type { Lesson, ProfileState } from "../types/contracts";
import { isLessonUnlocked } from "./lessonMachine";

export interface AdaptiveRecommendation {
  lessonId: string;
  title: string;
  reason: string;
  focusSkill: string | null;
}

export interface AchievementBadge {
  id: string;
  title: string;
  description: string;
  earned: boolean;
  evidenceText: string;
}

export function recommendNextLesson(
  lessons: Lesson[],
  profile: ProfileState
): AdaptiveRecommendation {
  const ordered = [...lessons].sort((a, b) => a.order - b.order);

  // 1. Resume saved checkpoint first
  if (profile.checkpoint) {
    const ckLesson = ordered.find((l) => l.id === profile.checkpoint?.lessonId);
    if (ckLesson) {
      return {
        lessonId: ckLesson.id,
        title: ckLesson.title,
        reason: `Resume your saved checkpoint at step ${profile.checkpoint.stepIndex + 1}.`,
        focusSkill: ckLesson.skills[0] ?? null,
      };
    }
  }

  // 2. Check recent failed/low-accuracy skills on unlocked lessons (spaced review)
  const weakSkill = Object.values(profile.mastery)
    .filter((m) => m.attempts > 0 && (!m.mastered || m.bestAccuracy < 0.85))
    .sort((a, b) => a.bestAccuracy - b.bestAccuracy)[0];

  if (weakSkill) {
    const targetLesson = ordered.find(
      (l) =>
        l.skills.includes(weakSkill.skillId) &&
        isLessonUnlocked(l, profile.completedLessonIds)
    );
    if (targetLesson) {
      return {
        lessonId: targetLesson.id,
        title: targetLesson.title,
        reason: `Recommended review: "${weakSkill.skillId.replace(/_/g, " ")}" is at ${Math.round(weakSkill.bestAccuracy * 100)}% best accuracy.`,
        focusSkill: weakSkill.skillId,
      };
    }
  }

  // 3. Next uncompleted unlocked lesson
  const nextNew = ordered.find(
    (l) =>
      !profile.completedLessonIds.includes(l.id) &&
      isLessonUnlocked(l, profile.completedLessonIds)
  );
  if (nextNew) {
    return {
      lessonId: nextNew.id,
      title: nextNew.title,
      reason:
        nextNew.prerequisites.length > 0
          ? `Unlocked after completing ${nextNew.prerequisites.join(", ")}.`
          : "Recommended starting point for your beginner path.",
      focusSkill: nextNew.skills[0] ?? null,
    };
  }

  const fallback = ordered[ordered.length - 1];
  return {
    lessonId: fallback.id,
    title: fallback.title,
    reason: "Course 1 completed — replay any lesson to sharpen timing and accuracy.",
    focusSkill: fallback.skills[0] ?? null,
  };
}

export function computeAchievements(profile: ProfileState): AchievementBadge[] {
  const realSessions = profile.history.filter((h) => !h.simulatedOnly);
  const realPasses = realSessions.filter((h) => h.passed);
  const highTiming = realSessions.filter(
    (h) => h.timingAccuracy !== null && h.timingAccuracy >= 0.85 && h.passed
  );

  return [
    {
      id: "first_real_note",
      title: "First Verified Session",
      description: "Complete a graded practice session with live microphone input.",
      earned: realPasses.length >= 1,
      evidenceText:
        realPasses.length >= 1
          ? `Backed by ${realPasses.length} verified session(s).`
          : "Requires 1 genuine passed session (simulated runs excluded).",
    },
    {
      id: "steady_clock",
      title: "In The Pocket",
      description: "Pass a timed tablature highway lesson with >= 85% timing accuracy.",
      earned: highTiming.length >= 1,
      evidenceText:
        highTiming.length >= 1
          ? `Achieved in ${highTiming[0].lessonTitle}.`
          : "Requires >= 85% timing score on timed highway.",
    },
    {
      id: "course1_graduate",
      title: "Course 1 Complete",
      description: "Complete all 6 lessons of Original Course 1.",
      earned: profile.completedLessonIds.length >= 6,
      evidenceText: `${profile.completedLessonIds.length} / 6 lessons completed.`,
    },
  ];
}
