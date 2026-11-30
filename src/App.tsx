import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Disc3,
  Pause,
  Play,
  Square,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { AudioVisualizer } from './components/AudioVisualizer';
import { MissingAudioAlert } from './components/MissingAudioAlert';
import { SaveRecordingDialog } from './components/SaveRecordingDialog';
import { SessionHistory } from './components/SessionHistory';
import { SettingsBar } from './components/SettingsBar';
import { useSystemAudioRecorder } from './hooks/useSystemAudioRecorder';
import type {
  PendingRecording,
  RecorderSettings,
  SessionRecording,
} from './types/audio';
import {
  computeAutoStopRemaining,
  formatDurationShort,
  formatTimer,
  loadSavedSettings,
  persistSettings,
  saveAudioToLocalDisk,
} from './utils/audioUtils';

const INITIAL_SETTINGS: RecorderSettings = {
  format: 'wav',
  bitrate: 192,
  autoStopMinutes: 0,
  includeOutsideAudio: false,
  outsideAudioVolume: 100,
};

export default function App() {
  const [settings, setSettings] = useState<RecorderSettings>(() =>
    loadSavedSettings(
      typeof window !== 'undefined' ? window.localStorage : null,
      INITIAL_SETTINGS
    )
  );
  const [pendingRecording, setPendingRecording] =
    useState<PendingRecording | null>(null);
  const [sessionHistory, setSessionHistory] = useState<SessionRecording[]>([]);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // Remember user's previous settings across sessions
  useEffect(() => {
    if (typeof window !== 'undefined') {
      persistSettings(window.localStorage, settings);
    }
  }, [settings]);

  const showToast = useCallback((message: string) => {
    setToastMessage(message);
  }, []);

  useEffect(() => {
    if (!toastMessage) return;
    const timer = window.setTimeout(() => setToastMessage(null), 3500);
    return () => window.clearTimeout(timer);
  }, [toastMessage]);

  const handleRecordingComplete = useCallback((recording: PendingRecording) => {
    setPendingRecording((prev) => {
      if (prev) {
        URL.revokeObjectURL(prev.url);
      }
      return recording;
    });
  }, []);

  const handleOutsideAudioFailed = useCallback(
    (message: string) => {
      setSettings((prev) => ({ ...prev, includeOutsideAudio: false }));
      showToast(message);
    },
    [showToast]
  );

  const {
    status,
    elapsedMs,
    isAudioDetected,
    isSilenceWarning,
    analyserNode,
    error,
    sourceLabel,
    isSystemSourceReady,
    isOutsideAudioLive,
    clearError,
    startRecording,
    pauseRecording,
    resumeRecording,
    stopRecording,
    discardRecording,
    disconnectSystemSource,
    reconnectLiveAudio,
  } = useSystemAudioRecorder({
    settings,
    onRecordingComplete: handleRecordingComplete,
    onOutsideAudioFailed: handleOutsideAudioFailed,
    onDeviceChanged: showToast,
  });

  const isActive = status === 'recording' || status === 'paused';
  const isRecording = status === 'recording';
  const isPaused = status === 'paused';
  const isRequesting = status === 'requesting';

  const autoStopInfo = isActive
    ? computeAutoStopRemaining(elapsedMs, settings.autoStopMinutes)
    : null;

  const commitToSessionHistory = useCallback(
    (recording: PendingRecording, fullFilename: string, savedToDisk: boolean) => {
      const entry: SessionRecording = {
        id: recording.id,
        filename: fullFilename,
        blob: recording.blob,
        url: recording.url,
        format: recording.format,
        bitrate: recording.bitrate,
        durationMs: recording.durationMs,
        sizeBytes: recording.sizeBytes,
        createdAt: recording.createdAt,
        savedToDisk,
      };
      setSessionHistory((prev) => [entry, ...prev]);
    },
    []
  );

  const handleSavePending = useCallback(
    async (fullFilename: string) => {
      if (!pendingRecording) return;
      setIsSaving(true);
      try {
        const result = await saveAudioToLocalDisk(
          pendingRecording.blob,
          fullFilename,
          pendingRecording.format
        );
        if (result === 'saved') {
          commitToSessionHistory(pendingRecording, fullFilename, true);
          setPendingRecording(null);
          showToast(`Saved ${fullFilename}`);
        }
      } finally {
        setIsSaving(false);
      }
    },
    [commitToSessionHistory, pendingRecording, showToast]
  );

  const handleKeepInSession = useCallback(
    (fullFilename: string) => {
      if (!pendingRecording) return;
      commitToSessionHistory(pendingRecording, fullFilename, false);
      setPendingRecording(null);
      showToast(`Kept ${fullFilename} in Session History`);
    },
    [commitToSessionHistory, pendingRecording, showToast]
  );

  const handleDiscardPending = useCallback(() => {
    if (!pendingRecording) return;
    URL.revokeObjectURL(pendingRecording.url);
    setPendingRecording(null);
    showToast('Recording discarded');
  }, [pendingRecording, showToast]);

  const handleDiscardActive = useCallback(() => {
    discardRecording();
    showToast('Recording discarded');
  }, [discardRecording, showToast]);

  const handleRedownload = useCallback(
    async (item: SessionRecording) => {
      const result = await saveAudioToLocalDisk(
        item.blob,
        item.filename,
        item.format
      );
      if (result === 'saved') {
        showToast(`Saved ${item.filename}`);
      }
    },
    [showToast]
  );

  const handleRemoveHistoryItem = useCallback((id: string) => {
    setSessionHistory((prev) => {
      const target = prev.find((r) => r.id === id);
      if (target) {
        URL.revokeObjectURL(target.url);
      }
      return prev.filter((r) => r.id !== id);
    });
  }, []);

  // Global keyboard shortcuts: Space (Pause/Resume), Ctrl+S (Save)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTextField =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable);

      // Space -> Pause / Resume when recording or paused (and Save dialog is closed)
      if (
        e.code === 'Space' &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !isTextField &&
        !pendingRecording &&
        (status === 'recording' || status === 'paused')
      ) {
        e.preventDefault();
        if (status === 'recording') {
          pauseRecording();
        } else {
          resumeRecording();
        }
        return;
      }

      // Ctrl+S / Cmd+S -> Stop to Save (when recording/paused) or Save latest clip
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        if (pendingRecording) {
          // Handled directly inside SaveRecordingDialog
          return;
        }
        e.preventDefault();
        if (status === 'recording' || status === 'paused') {
          stopRecording();
        } else if (sessionHistory.length > 0) {
          void handleRedownload(sessionHistory[0]);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    handleRedownload,
    pauseRecording,
    pendingRecording,
    resumeRecording,
    sessionHistory,
    status,
    stopRecording,
  ]);

  return (
    <div
      data-testid="sonicloop-app"
      data-recorder-status={status}
      className="min-h-screen bg-m3-bg text-m3-on-surface flex flex-col"
    >
      {/* Top Bar — uncluttered native desktop utility header */}
      <header className="w-full max-w-[1040px] mx-auto px-5 sm:px-8 pt-5 pb-3 flex items-center justify-between gap-8">
        <div className="flex items-center gap-3 whitespace-nowrap shrink-0">
          <div
            aria-hidden="true"
            className="w-10 h-10 rounded-[14px] bg-m3-violet-container text-m3-violet flex items-center justify-center"
          >
            <svg
              viewBox="0 0 28 28"
              className="w-6 h-6"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
            >
              <path d="M5 14v0M9.5 9v10M14 5.5v17M18.5 10v8M23 14v0" />
            </svg>
          </div>
          <span className="font-display text-2xl font-extrabold tracking-tight text-m3-on-surface">
            SonicLoop
          </span>
        </div>

        <div className="hidden sm:flex items-center gap-3 text-xs text-m3-on-surface-subtle whitespace-nowrap shrink-0">
          <span>
            <kbd className="font-mono text-m3-on-surface-muted">Space</kbd>{' '}
            Pause / Resume
          </span>
          <span aria-hidden="true">·</span>
          <span>
            <kbd className="font-mono text-m3-on-surface-muted">Ctrl+S</kbd>{' '}
            Save
          </span>
        </div>
      </header>

      {/* Main Centered Desktop Utility Workspace */}
      <main className="flex-1 w-full max-w-[1040px] mx-auto px-5 sm:px-8 pb-8 space-y-5">
        {/* Missing System Audio / Error Alert Banner */}
        {error && (
          <MissingAudioAlert
            error={error}
            onRetry={() => void startRecording()}
            onDismiss={clearError}
          />
        )}

        {/* Primary Focal Recorder Stage */}
        <section
          aria-label="System audio recorder"
          className="rounded-[36px] bg-m3-surface border border-m3-outline-variant/65 px-6 sm:px-9 py-6 sm:py-7 space-y-5"
        >
          {/* Live Status Strip */}
          <div className="flex flex-wrap items-center justify-between gap-4 min-h-[36px]">
            <div className="flex items-center gap-3 min-w-0">
              {isRecording ? (
                <div
                  data-testid="rec-badge"
                  className="inline-flex items-center gap-2.5 px-4 py-1.5 rounded-full bg-m3-coral-container text-m3-coral font-mono text-xs font-bold tracking-wider"
                >
                  <span
                    aria-hidden="true"
                    className="w-2.5 h-2.5 rounded-full bg-m3-coral animate-rec-dot"
                  />
                  <span>REC</span>
                </div>
              ) : isPaused ? (
                <div
                  data-testid="paused-badge"
                  className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-m3-violet-container text-m3-violet font-mono text-xs font-bold tracking-wider"
                >
                  <span>PAUSED</span>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                  <p
                    data-testid="audio-mode-label"
                    className="text-sm font-medium text-m3-on-surface-muted"
                  >
                    {isSystemSourceReady
                      ? settings.includeOutsideAudio
                        ? 'System Audio + Outside Mic · Instant Start'
                        : 'System Audio Connected · Instant Start'
                      : settings.includeOutsideAudio
                        ? 'Internal System Audio + Outside Audio (Mic)'
                        : 'Internal System Audio Only · Outside Audio Off'}
                  </p>
                  {isSystemSourceReady && (
                    <button
                      type="button"
                      onClick={disconnectSystemSource}
                      className="text-xs font-semibold text-m3-on-surface-subtle hover:text-m3-coral underline underline-offset-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m3-violet rounded"
                    >
                      Disconnect
                    </button>
                  )}
                </div>
              )}

              {isActive && (
                <span className="text-xs text-m3-on-surface-subtle truncate max-w-[260px] sm:max-w-[360px]">
                  {sourceLabel || 'System Audio'}
                  {isOutsideAudioLive ? ' + Outside Mic' : ''}
                </span>
              )}
            </div>

            {/* Animated "Audio Detected" vs "Silence" Indicator */}
            {isActive ? (
              <div
                data-testid="signal-indicator"
                role="status"
                aria-live="polite"
                className={`inline-flex items-center gap-2.5 px-4 py-1.5 rounded-full text-xs font-semibold transition-colors ${
                  isRecording && isAudioDetected
                    ? 'bg-m3-teal-container text-m3-teal border border-m3-teal/35'
                    : 'bg-m3-surface-high text-m3-on-surface-muted border border-m3-outline-variant/60'
                }`}
              >
                {isRecording && isAudioDetected ? (
                  <>
                    <span
                      aria-hidden="true"
                      className="inline-flex items-end gap-[2.5px] h-3.5"
                    >
                      <span
                        className="w-[2.5px] h-full rounded-full bg-m3-teal animate-signal-bar"
                        style={{ animationDelay: '0ms' }}
                      />
                      <span
                        className="w-[2.5px] h-full rounded-full bg-m3-teal animate-signal-bar"
                        style={{ animationDelay: '150ms' }}
                      />
                      <span
                        className="w-[2.5px] h-full rounded-full bg-m3-teal animate-signal-bar"
                        style={{ animationDelay: '300ms' }}
                      />
                    </span>
                    <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Audio Detected</span>
                  </>
                ) : (
                  <>
                    <VolumeX className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{isPaused ? 'Paused' : 'Silence'}</span>
                  </>
                )}
              </div>
            ) : (
              <div className="text-xs text-m3-on-surface-subtle font-mono tabular-nums">
                {settings.format === 'wav'
                  ? 'WAV · 16-bit PCM'
                  : `WebM / Opus · ${settings.bitrate} kbps`}
                {settings.autoStopMinutes > 0
                  ? ` · Auto-stop ${settings.autoStopMinutes}m`
                  : ''}
              </div>
            )}
          </div>

          {/* Crisp MM:SS.ms Timer Display */}
          <div className="text-center space-y-1.5">
            <div
              data-testid="recording-timer"
              className={`font-mono tabular-nums text-5xl sm:text-7xl font-bold tracking-tight transition-colors ${
                isRecording
                  ? 'text-m3-on-surface'
                  : isPaused
                    ? 'text-m3-violet'
                    : 'text-m3-on-surface/85'
              }`}
            >
              {formatTimer(elapsedMs)}
            </div>

            {isRecording && isSilenceWarning ? (
              <div className="flex flex-wrap items-center justify-center gap-2 text-xs text-m3-on-surface-muted">
                <span>
                  Still silent — if you switched to wired earphones, reconnect to the active output:
                </span>
                <button
                  type="button"
                  onClick={() => void reconnectLiveAudio()}
                  className="font-semibold text-m3-teal hover:underline underline-offset-2 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m3-teal rounded"
                >
                  Reconnect Audio
                </button>
              </div>
            ) : autoStopInfo ? (
              <p className="text-xs font-mono tabular-nums text-m3-on-surface-muted">
                Auto-stop in {formatDurationShort(autoStopInfo.remainingMs)}
              </p>
            ) : (
              <p className="text-sm text-m3-on-surface-subtle">
                {isRecording
                  ? isOutsideAudioLive
                    ? 'Capturing internal system audio + outside microphone in 1s chunks'
                    : 'Capturing internal computer audio in 1s chunks'
                  : isPaused
                    ? 'Recording paused — press Space or Resume to continue'
                    : isSystemSourceReady
                      ? 'System audio is linked — click Start Recording to begin immediately'
                      : 'Record all computer sound cleanly; slide Outside Audio on anytime to mix in your mic'}
              </p>
            )}
          </div>

          {/* Real-Time Animated Web Audio Waveform / Bar Visualizer */}
          <AudioVisualizer
            analyserNode={analyserNode}
            status={status}
            isAudioDetected={isAudioDetected}
          />

          {/* Big Expressive Tactile Controls (40px–52px icons) */}
          <div className="pt-2 flex flex-col items-center justify-center">
            {!isActive ? (
              <button
                type="button"
                disabled={isRequesting}
                onClick={() => void startRecording()}
                className="group inline-flex items-center justify-center gap-4 min-h-[84px] px-10 sm:px-12 py-4 rounded-[34px] bg-m3-violet text-m3-on-violet hover:brightness-105 active:scale-[0.98] transition-all shadow-lg shadow-m3-violet-strong/15 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-m3-violet cursor-pointer disabled:opacity-65 disabled:cursor-wait"
              >
                <Disc3
                  className={`w-11 h-11 sm:w-12 sm:h-12 shrink-0 ${
                    isRequesting ? 'animate-spin' : 'group-hover:rotate-12 transition-transform'
                  }`}
                  strokeWidth={2.2}
                  aria-hidden="true"
                />
                <span className="font-display text-2xl sm:text-[28px] font-extrabold tracking-tight whitespace-nowrap">
                  {isRequesting ? 'Select Audio Source...' : 'Start Recording'}
                </span>
              </button>
            ) : (
              <div className="flex items-center justify-center gap-6 sm:gap-10">
                {/* Discard Button */}
                <div className="flex flex-col items-center gap-2.5">
                  <button
                    type="button"
                    onClick={handleDiscardActive}
                    aria-label="Discard recording"
                    className="w-20 h-20 sm:w-22 sm:h-22 rounded-[28px] bg-m3-surface-high border border-m3-outline-variant text-m3-on-surface-muted hover:text-m3-coral hover:bg-m3-coral-container/40 hover:border-m3-coral/40 active:scale-95 flex items-center justify-center transition-all focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-m3-coral cursor-pointer"
                  >
                    <Trash2
                      className="w-10 h-10"
                      strokeWidth={2}
                      aria-hidden="true"
                    />
                  </button>
                  <span className="text-xs font-semibold text-m3-on-surface-muted">
                    Discard
                  </span>
                </div>

                {/* Primary Stop Button with Pulsing Glowing Ring */}
                <div className="flex flex-col items-center gap-2.5">
                  <div className="relative flex items-center justify-center">
                    {isRecording && (
                      <>
                        <span
                          aria-hidden="true"
                          className="pointer-events-none absolute -inset-2 rounded-[40px] border-2 border-m3-coral/70 animate-rec-ring"
                        />
                        <span
                          aria-hidden="true"
                          className="pointer-events-none absolute -inset-2 rounded-[40px] bg-m3-coral/20 blur-md animate-rec-ring-delayed"
                        />
                      </>
                    )}
                    <button
                      type="button"
                      onClick={stopRecording}
                      aria-label="Stop recording"
                      className={`relative w-24 h-24 sm:w-28 sm:h-28 rounded-[34px] bg-m3-coral text-m3-on-coral hover:brightness-105 active:scale-95 flex items-center justify-center transition-all focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-m3-coral cursor-pointer ${
                        isRecording
                          ? 'shadow-[0_0_32px_rgba(255,128,117,0.38)]'
                          : 'shadow-lg'
                      }`}
                    >
                      <Square
                        className="w-12 h-12 fill-current"
                        strokeWidth={2}
                        aria-hidden="true"
                      />
                    </button>
                  </div>
                  <span className="text-xs font-bold text-m3-coral">
                    Stop
                  </span>
                </div>

                {/* Pause / Resume Button with Subtle Pulsing Ring */}
                <div className="flex flex-col items-center gap-2.5">
                  <div className="relative flex items-center justify-center">
                    {isRecording && (
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute -inset-1.5 rounded-[34px] border border-m3-violet/45 animate-rec-ring"
                      />
                    )}
                    <button
                      type="button"
                      onClick={isPaused ? resumeRecording : pauseRecording}
                      aria-label={isPaused ? 'Resume recording' : 'Pause recording'}
                      className={`relative w-20 h-20 sm:w-22 sm:h-22 rounded-[28px] active:scale-95 flex items-center justify-center transition-all focus-visible:outline-2 focus-visible:outline-offset-4 cursor-pointer ${
                        isPaused
                          ? 'bg-m3-teal text-m3-on-teal hover:brightness-105 focus-visible:outline-m3-teal'
                          : 'bg-m3-violet-container text-m3-violet hover:brightness-110 focus-visible:outline-m3-violet'
                      }`}
                    >
                      {isPaused ? (
                        <Play
                          className="w-11 h-11 fill-current ml-1"
                          strokeWidth={2}
                          aria-hidden="true"
                        />
                      ) : (
                        <Pause
                          className="w-11 h-11 fill-current"
                          strokeWidth={2}
                          aria-hidden="true"
                        />
                      )}
                    </button>
                  </div>
                  <span className="text-xs font-semibold text-m3-on-surface-muted">
                    {isPaused ? 'Resume' : 'Pause'}
                  </span>
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Expressive Settings Bar */}
        <SettingsBar
          settings={settings}
          disabled={isActive || isRequesting}
          isOutsideAudioLive={isOutsideAudioLive}
          onChange={setSettings}
        />

        {/* Session History List */}
        <SessionHistory
          recordings={sessionHistory}
          onDownload={(item) => void handleRedownload(item)}
          onRemove={handleRemoveHistoryItem}
        />
      </main>

      {/* Save Recording Modal Dialog */}
      {pendingRecording && (
        <SaveRecordingDialog
          recording={pendingRecording}
          isSaving={isSaving}
          onSave={handleSavePending}
          onKeepInSession={handleKeepInSession}
          onDiscard={handleDiscardPending}
        />
      )}

      {/* Subtle Floating Confirmation Toast */}
      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          data-testid="toast-notification"
          className="fixed bottom-6 right-6 z-40 inline-flex items-center gap-2.5 px-5 py-3 rounded-full bg-m3-surface-highest border border-m3-outline text-sm font-medium text-m3-on-surface shadow-xl"
        >
          <CheckCircle2
            className="w-4 h-4 text-m3-teal shrink-0"
            aria-hidden="true"
          />
          <span>{toastMessage}</span>
        </div>
      )}
    </div>
  );
}
