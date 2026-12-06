import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { sharedAudioEngine } from "./audio/audioEngine";
import { setMasterVolume } from "./audio/guitarSynth";
import { AppShell } from "./components/AppShell";
import { COURSE_1_LESSONS, NOTATION_LESSONS } from "./content/curriculum";
import { ChordLibraryScreen } from "./screens/ChordLibraryScreen";
import { ImportStudioScreen } from "./screens/ImportStudioScreen";
import { LearnScreen } from "./screens/LearnScreen";
import { LessonScreen } from "./screens/LessonScreen";
import { OnboardingView } from "./screens/OnboardingView";
import { SettingsScreen } from "./screens/SettingsScreen";
import { SongsScreen } from "./screens/SongsScreen";
import { ToolsScreen, type ToolsSubTab } from "./screens/ToolsScreen";
import { deleteAudioAsset } from "./storage/audioBlobStore";
import {
  loadProfileState,
  recordLessonSession,
  resetProfileState,
  saveProfileState,
} from "./storage/profileStore";
import type {
  AppSettings,
  EngineSnapshot,
  Lesson,
  MicPermissionState,
  ProfileState,
  ScreenId,
  SessionCheckpoint,
  SessionRecord,
} from "./types/contracts";

export function App() {
  const [profile, setProfile] = useState<ProfileState>(() => loadProfileState());
  const [screen, setScreen] = useState<ScreenId>("learn");
  const [toolsSubTab, setToolsSubTab] = useState<ToolsSubTab>("tuner");
  const [activeLesson, setActiveLesson] = useState<{
    lesson: Lesson;
    checkpoint: SessionCheckpoint | null;
  } | null>(null);

  const [snapshot, setSnapshot] = useState<EngineSnapshot | null>(null);
  const wasCalibratingRef = useRef(false);
  const [micState, setMicState] = useState<{
    permission: MicPermissionState;
    running: boolean;
    errorMessage: string | null;
    devices: MediaDeviceInfo[];
  }>(() => ({
    permission: "idle",
    running: false,
    errorMessage: null,
    devices: [],
  }));

  // Apply root accessibility tokens
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--ff-scale", String(profile.settings.textScale));
    root.dataset.highContrast = String(profile.settings.highContrast);
    root.dataset.reducedMotion = String(profile.settings.reducedMotion);
  }, [profile.settings]);

  // Persist profile state automatically
  useEffect(() => {
    saveProfileState(profile);
  }, [profile]);

  // Subscribe to WASM AudioWorklet engine
  useEffect(() => {
    const offSnap = sharedAudioEngine.onSnapshot((snap) => {
      setSnapshot(snap);
      if (wasCalibratingRef.current && !snap.telemetry.calibrating) {
        const rounded = Math.round(snap.telemetry.noiseFloorDbfs);
        setProfile((prev) =>
          prev.settings.noiseFloorDb === rounded
            ? prev
            : {
                ...prev,
                settings: {
                  ...prev.settings,
                  noiseFloorDb: rounded,
                },
              }
        );
      }
      wasCalibratingRef.current = snap.telemetry.calibrating;
    });
    const offStatus = sharedAudioEngine.onStatus((st) => {
      setMicState({
        permission: st.permission,
        running: st.running,
        errorMessage: st.errorMessage,
        devices: st.devices,
      });
    });
    return () => {
      offSnap();
      offStatus();
    };
  }, []);

  // Sync audio config when settings change
  useEffect(() => {
    sharedAudioEngine.setA4Hz(profile.settings.a4Hz);
    sharedAudioEngine.setNoiseFloorDb(profile.settings.noiseFloorDb);
    setMasterVolume(profile.settings.playbackVolume);
  }, [profile.settings.a4Hz, profile.settings.noiseFloorDb, profile.settings.playbackVolume]);

  const allLessons = useMemo(
    () => [...COURSE_1_LESSONS, ...NOTATION_LESSONS, ...profile.customLessons],
    [profile.customLessons]
  );

  const handleStartMic = useCallback(async () => {
    return sharedAudioEngine.start(profile.settings.preferredDeviceId || undefined);
  }, [profile.settings.preferredDeviceId]);

  const handleToggleMic = useCallback(() => {
    if (micState.running) {
      void sharedAudioEngine.stop();
    } else {
      void handleStartMic();
    }
  }, [micState.running, handleStartMic]);

  const handleUpdateSettings = useCallback((updates: Partial<AppSettings>) => {
    setProfile((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        ...updates,
      },
    }));
  }, []);

  const handleSaveCheckpoint = useCallback((cp: SessionCheckpoint | null) => {
    setProfile((prev) => {
      if (
        prev.checkpoint?.lessonId === cp?.lessonId &&
        prev.checkpoint?.stepIndex === cp?.stepIndex &&
        prev.checkpoint?.phase === cp?.phase
      ) {
        return prev;
      }
      return { ...prev, checkpoint: cp };
    });
  }, []);

  const handleCompleteSession = useCallback((record: SessionRecord) => {
    setProfile((prev) => recordLessonSession(prev, record));
  }, []);

  return (
    <AppShell
      activeScreen={screen}
      onNavigate={(s) => {
        setActiveLesson(null);
        setScreen(s);
      }}
      practiceMode={Boolean(activeLesson)}
      micStatus={{
        permission: micState.permission,
        running: micState.running,
        clipping: snapshot?.telemetry.clipping ?? false,
      }}
      onToggleMic={handleToggleMic}
    >
      {!profile.settings.onboardingComplete ? (
        <OnboardingView
          settings={profile.settings}
          micPermissionError={micState.errorMessage}
          onEnableMicAndCalibrate={async () => {
            const ok = await handleStartMic();
            if (ok) sharedAudioEngine.startCalibration(1500);
            return ok;
          }}
          onComplete={(updates) => {
            handleUpdateSettings({ ...updates, onboardingComplete: true });
          }}
        />
      ) : activeLesson ? (
        <LessonScreen
          lesson={activeLesson.lesson}
          initialCheckpoint={activeLesson.checkpoint}
          handedness={profile.settings.handedness}
          a4Hz={profile.settings.a4Hz}
          playbackVolume={profile.settings.playbackVolume}
          snapshot={snapshot}
          micRunning={micState.running}
          micPermission={micState.permission}
          micError={micState.errorMessage}
          onStartMic={handleStartMic}
          onChangeVolume={(v) => handleUpdateSettings({ playbackVolume: v })}
          onSaveCheckpoint={handleSaveCheckpoint}
          onCompleteSession={handleCompleteSession}
          onExit={() => setActiveLesson(null)}
        />
      ) : screen === "learn" ? (
        <LearnScreen
          lessons={allLessons}
          profile={profile}
          onStartLesson={(lesson, resume) =>
            setActiveLesson({
              lesson,
              checkpoint: resume ? profile.checkpoint : null,
            })
          }
          onOpenTuner={() => {
            setToolsSubTab("tuner");
            setScreen("tools");
          }}
          onOpenNotationTrainer={() => {
            setToolsSubTab("notation");
            setScreen("tools");
          }}
        />
      ) : screen === "songs" ? (
        <SongsScreen
          favoriteSongIds={profile.favoriteSongIds}
          completedLessonIds={profile.completedLessonIds}
          customSongs={profile.customSongs}
          a4Hz={profile.settings.a4Hz}
          playbackVolume={profile.settings.playbackVolume}
          onChangeVolume={(v) => handleUpdateSettings({ playbackVolume: v })}
          onToggleFavorite={(songId) =>
            setProfile((prev) => ({
              ...prev,
              favoriteSongIds: prev.favoriteSongIds.includes(songId)
                ? prev.favoriteSongIds.filter((id) => id !== songId)
                : [...prev.favoriteSongIds, songId],
            }))
          }
          onStartScoredSong={(lesson) =>
            setActiveLesson({ lesson, checkpoint: null })
          }
          onDeleteCustomSong={(songId) =>
            setProfile((prev) => {
              const victim = prev.customSongs.find((s) => s.id === songId);
              if (victim?.audioAssetId) {
                void deleteAudioAsset(victim.audioAssetId);
              }
              return {
                ...prev,
                customSongs: prev.customSongs.filter((s) => s.id !== songId),
              };
            })
          }
          onUpdateCustomSong={(song) =>
            setProfile((prev) => ({
              ...prev,
              customSongs: prev.customSongs.map((s) => (s.id === song.id ? song : s)),
            }))
          }
          onOpenImport={() => setScreen("import")}
        />
      ) : screen === "import" ? (
        <ImportStudioScreen
          a4Hz={profile.settings.a4Hz}
          playbackVolume={profile.settings.playbackVolume}
          onChangeVolume={(v) => handleUpdateSettings({ playbackVolume: v })}
          onSaveSong={(song) =>
            setProfile((prev) => ({
              ...prev,
              customSongs: [song, ...prev.customSongs.filter((s) => s.id !== song.id)],
            }))
          }
          onGoToSongs={() => setScreen("songs")}
        />
      ) : screen === "chords" ? (
        <ChordLibraryScreen
          handedness={profile.settings.handedness}
          a4Hz={profile.settings.a4Hz}
          snapshot={snapshot}
          micRunning={micState.running}
          onStartMic={handleStartMic}
        />
      ) : screen === "tools" ? (
        <ToolsScreen
          snapshot={snapshot}
          handedness={profile.settings.handedness}
          a4Hz={profile.settings.a4Hz}
          playbackVolume={profile.settings.playbackVolume}
          onChangeA4={(hz) => handleUpdateSettings({ a4Hz: hz })}
          onChangeVolume={(v) => handleUpdateSettings({ playbackVolume: v })}
          micRunning={micState.running}
          micPermission={micState.permission}
          micError={micState.errorMessage}
          onStartMic={handleStartMic}
          customLessons={profile.customLessons}
          onImportLesson={(lesson) =>
            setProfile((prev) => ({
              ...prev,
              customLessons: [
                ...prev.customLessons.filter((l) => l.id !== lesson.id),
                lesson,
              ],
            }))
          }
          initialSubTab={toolsSubTab}
        />
      ) : (
        <SettingsScreen
          profile={profile}
          devices={micState.devices}
          snapshot={snapshot}
          micRunning={micState.running}
          onUpdateSettings={handleUpdateSettings}
          onSelectDeviceAndStart={async (id) => {
            await sharedAudioEngine.start(id || undefined);
          }}
          onImportProfile={(next) => setProfile(next)}
          onResetAll={() => {
            setActiveLesson(null);
            setProfile(resetProfileState());
          }}
        />
      )}
    </AppShell>
  );
}
export default App;
