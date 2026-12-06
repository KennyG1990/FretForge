import { computeAchievements, recommendNextLesson } from "../engine/adaptiveEngine";
import { isLessonUnlocked } from "../engine/lessonMachine";
import type { Lesson, ProfileState } from "../types/contracts";

interface LearnScreenProps {
  lessons: Lesson[];
  profile: ProfileState;
  onStartLesson: (lesson: Lesson, resumeCheckpoint: boolean) => void;
  onOpenTuner: () => void;
  onOpenNotationTrainer: () => void;
}

export function LearnScreen({
  lessons,
  profile,
  onStartLesson,
  onOpenTuner,
  onOpenNotationTrainer,
}: LearnScreenProps) {
  const ordered = [...lessons].sort((a, b) => a.order - b.order);
  const courseLessons = ordered.filter((l) => l.track !== "Musical Notation");
  const notationLessons = ordered.filter((l) => l.track === "Musical Notation");
  const rec = recommendNextLesson(ordered, profile);
  const recLesson = ordered.find((l) => l.id === rec.lessonId) ?? ordered[0];
  const achievements = computeAchievements(profile);
  const completionPct = Math.round((profile.completedLessonIds.length / Math.max(1, ordered.length)) * 100);

  const renderLessonGrid = (items: Lesson[]) => (
    <div className="ff-grid">
      {items.map((lesson) => {
        const done = profile.completedLessonIds.includes(lesson.id);
        const unlocked = isLessonUnlocked(lesson, profile.completedLessonIds);
        return (
          <article
            key={lesson.id}
            className={`ff-tile ${!unlocked ? "is-locked" : ""}`}
            data-testid={`lesson-card-${lesson.id}`}
          >
            <div className="ff-between">
              <small className="ff-muted">
                0{lesson.order} · {lesson.track.toUpperCase()}
              </small>
              {done ? (
                <span className="ff-badge ok">✓ Done</span>
              ) : unlocked ? (
                <span className="ff-badge">Ready</span>
              ) : (
                <span className="ff-badge warn">Locked</span>
              )}
            </div>
            <h3>{lesson.title}</h3>
            <p className="ff-muted">{lesson.subtitle}</p>
            {!unlocked && (
              <small className="ff-muted">
                Requires: {lesson.prerequisites.join(", ")}
              </small>
            )}
            <div className="ff-row" style={{ marginTop: "auto" }}>
              <button
                type="button"
                className={unlocked && !done ? "primary" : ""}
                disabled={!unlocked}
                onClick={() => onStartLesson(lesson, false)}
                data-testid={`start-${lesson.id}`}
              >
                {done ? "Practice Again" : unlocked ? "Open Lesson" : "Complete Prerequisite"}
              </button>
            </div>
          </article>
        );
      })}
    </div>
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }} data-testid="learn-screen">
      {/* Continue / Adaptive Recommendation Hero */}
      <section className="ff-panel ff-hero">
        <div className="ff-between">
          <div>
            <span className="ff-tag">
              {profile.checkpoint ? "RESUME CHECKPOINT" : "ADAPTIVE NEXT PRACTICE"}
            </span>
            <h2>{recLesson.title}</h2>
          </div>
          <div className="ff-row">
            <button type="button" onClick={onOpenTuner} data-testid="open-tuner-shortcut">
              Quick Tuner
            </button>
            <button
              type="button"
              onClick={onOpenNotationTrainer}
              data-testid="open-notation-trainer-shortcut"
            >
              Notation Trainer
            </button>
          </div>
        </div>

        <p>{recLesson.objective}</p>
        <p className="ff-notice" data-testid="adaptive-reason">
          Why this drill: {rec.reason}
        </p>

        <div className="ff-progress" aria-label={`Course progress ${completionPct} percent`}>
          <span style={{ width: `${completionPct}%` }} />
        </div>
        <div className="ff-between">
          <small className="ff-muted">
            Curriculum: {profile.completedLessonIds.length} of {ordered.length} lessons completed
          </small>
          <button
            type="button"
            className="primary"
            onClick={() => onStartLesson(recLesson, Boolean(profile.checkpoint))}
            data-testid="continue-lesson-btn"
          >
            {profile.checkpoint ? "Resume Lesson →" : "Start Lesson →"}
          </button>
        </div>
      </section>

      {/* Course 1 Path */}
      <section className="ff-panel">
        <div>
          <span className="ff-tag">ORIGINAL COURSE 1 · SKILL PATH</span>
          <h2>Beginner Foundations to First Chords</h2>
        </div>
        {renderLessonGrid(courseLessons)}
      </section>

      {/* Track 2: Musical Notation */}
      {notationLessons.length > 0 && (
        <section className="ff-panel" data-testid="notation-lessons-section">
          <div className="ff-between">
            <div>
              <span className="ff-tag">TRACK 2 · LEARN MUSICAL NOTATION (TREBLE CLEF 8VB)</span>
              <h2>Read Sheet Music & Sight-Read on Guitar</h2>
            </div>
            <button type="button" onClick={onOpenNotationTrainer}>
              Open Interactive Trainer →
            </button>
          </div>
          {renderLessonGrid(notationLessons)}
        </section>
      )}

      {/* Evidence-backed Achievements */}
      <section className="ff-panel">
        <span className="ff-tag">EVIDENCE-BACKED ACHIEVEMENTS</span>
        <div className="ff-grid">
          {achievements.map((a) => (
            <div key={a.id} className="ff-tile">
              <div className="ff-between">
                <h3>{a.title}</h3>
                <span className={a.earned ? "ff-badge ok" : "ff-badge"}>
                  {a.earned ? "✓ Earned" : "Pending"}
                </span>
              </div>
              <p className="ff-muted">{a.description}</p>
              <small className="ff-muted">{a.evidenceText}</small>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
