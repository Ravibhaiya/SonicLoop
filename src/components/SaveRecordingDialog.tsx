import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import {
  CheckCircle2,
  Download,
  Info,
  Pause,
  Play,
  Trash2,
  X,
} from 'lucide-react';
import type { PendingRecording } from '../types/audio';
import {
  formatDurationShort,
  formatFileSize,
  sanitizeFilename,
} from '../utils/audioUtils';

interface SaveRecordingDialogProps {
  recording: PendingRecording;
  isSaving: boolean;
  onSave: (fullFilename: string) => Promise<void>;
  onKeepInSession: (fullFilename: string) => void;
  onDiscard: () => void;
}

export function SaveRecordingDialog({
  recording,
  isSaving,
  onSave,
  onKeepInSession,
  onDiscard,
}: SaveRecordingDialogProps) {
  const [nameInput, setNameInput] = useState<string>(recording.defaultFilename);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [currentTimeSec, setCurrentTimeSec] = useState<number>(0);
  const [durationSec, setDurationSec] = useState<number>(
    Math.max(0.1, recording.durationMs / 1000)
  );

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const ext = recording.format === 'wav' ? '.wav' : '.webm';
  const sanitized = sanitizeFilename(nameInput, recording.format);

  useEffect(() => {
    setNameInput(recording.defaultFilename);
    setCurrentTimeSec(0);
    setDurationSec(Math.max(0.1, recording.durationMs / 1000));
    setIsPlaying(false);

    // Focus and select filename input so user can immediately type or press Enter
    const timer = window.setTimeout(() => {
      if (inputRef.current) {
        inputRef.current.focus();
        inputRef.current.select();
      }
    }, 60);
    return () => window.clearTimeout(timer);
  }, [recording]);

  const handleTogglePlay = useCallback(async () => {
    const audio = audioRef.current;
    if (!audio) return;

    if (audio.paused) {
      try {
        await audio.play();
        setIsPlaying(true);
      } catch {
        setIsPlaying(false);
      }
    } else {
      audio.pause();
      setIsPlaying(false);
    }
  }, []);

  const handleSeek = (nextSec: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.currentTime = nextSec;
    setCurrentTimeSec(nextSec);
  };

  const triggerSave = useCallback(async () => {
    if (isSaving) return;
    const audio = audioRef.current;
    if (audio && !audio.paused) {
      audio.pause();
      setIsPlaying(false);
    }
    await onSave(sanitized.fullName);
  }, [isSaving, onSave, sanitized.fullName]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void triggerSave();
  };

  // Support Ctrl+S / Cmd+S and Escape inside the dialog
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void triggerSave();
      } else if (e.key === 'Escape' && !isSaving) {
        e.preventDefault();
        onKeepInSession(sanitized.fullName);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isSaving, onKeepInSession, sanitized.fullName, triggerSave]);

  const progressPct =
    durationSec > 0 ? Math.min(100, (currentTimeSec / durationSec) * 100) : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-black/75 backdrop-blur-sm"
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="save-dialog-title"
        data-testid="save-recording-dialog"
        className="w-full max-w-xl rounded-[36px] bg-m3-surface border border-m3-outline-variant shadow-2xl p-6 sm:p-8 space-y-6"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <h2
              id="save-dialog-title"
              className="font-display text-2xl sm:text-3xl font-bold text-m3-on-surface tracking-tight"
            >
              Save Recording
            </h2>
            <div className="flex flex-wrap items-center gap-2 text-xs text-m3-on-surface-muted font-mono tabular-nums">
              <span>{recording.format === 'wav' ? 'WAV Uncompressed' : 'WebM / Opus'}</span>
              <span aria-hidden="true">·</span>
              <span>
                {recording.format === 'wav'
                  ? '16-bit PCM'
                  : `${recording.bitrate} kbps`}
              </span>
              <span aria-hidden="true">·</span>
              <span>{formatDurationShort(recording.durationMs)}</span>
              <span aria-hidden="true">·</span>
              <span>{formatFileSize(recording.sizeBytes)}</span>
            </div>
          </div>

          <button
            type="button"
            disabled={isSaving}
            onClick={() => onKeepInSession(sanitized.fullName)}
            aria-label="Close and keep in session history"
            className="w-11 h-11 rounded-full bg-m3-surface-high text-m3-on-surface-muted hover:text-m3-on-surface hover:bg-m3-surface-highest flex items-center justify-center transition-colors shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m3-violet cursor-pointer"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* Unexpected stop or Auto-stop notice */}
        {recording.stopReason !== 'user' && (
          <div
            role="status"
            className="rounded-[22px] bg-m3-teal-container/45 border border-m3-teal/30 px-4 py-3.5 flex items-center gap-3 text-sm text-m3-teal"
          >
            {recording.stopReason === 'source-ended' ? (
              <Info className="w-5 h-5 shrink-0" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="w-5 h-5 shrink-0" aria-hidden="true" />
            )}
            <span>
              {recording.stopReason === 'source-ended'
                ? 'The shared audio source closed unexpectedly. Your recording was safely finalized and preserved.'
                : 'Auto-stop timer finished. Your recording was cleanly finalized.'}
            </span>
          </div>
        )}

        {/* Audio Preview Player */}
        <div className="rounded-[26px] bg-m3-surface-low border border-m3-outline-variant/60 p-4 sm:p-5 space-y-3">
          <audio
            ref={audioRef}
            src={recording.url}
            preload="metadata"
            onLoadedMetadata={(e) => {
              const d = e.currentTarget.duration;
              if (Number.isFinite(d) && d > 0) {
                setDurationSec(d);
              }
            }}
            onTimeUpdate={(e) => {
              setCurrentTimeSec(e.currentTarget.currentTime);
            }}
            onEnded={() => {
              setIsPlaying(false);
              setCurrentTimeSec(0);
            }}
          />

          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => void handleTogglePlay()}
              aria-label={isPlaying ? 'Pause preview' : 'Play preview'}
              className="w-14 h-14 rounded-full bg-m3-teal text-m3-on-teal hover:brightness-105 active:scale-95 flex items-center justify-center transition-all shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m3-teal cursor-pointer"
            >
              {isPlaying ? (
                <Pause className="w-6 h-6 fill-current" aria-hidden="true" />
              ) : (
                <Play className="w-6 h-6 fill-current ml-0.5" aria-hidden="true" />
              )}
            </button>

            <div className="flex-1 min-w-0 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-m3-on-surface">
                  Preview Recording
                </span>
                <span className="font-mono tabular-nums text-m3-on-surface-muted">
                  {formatDurationShort(currentTimeSec * 1000)} /{' '}
                  {formatDurationShort(durationSec * 1000)}
                </span>
              </div>

              <input
                type="range"
                aria-label="Seek preview playback"
                min={0}
                max={durationSec || 1}
                step={0.05}
                value={Math.min(currentTimeSec, durationSec || 1)}
                onChange={(e) => handleSeek(Number(e.target.value))}
                style={{
                  background: `linear-gradient(to right, #5eead4 ${progressPct}%, #312b42 ${progressPct}%)`,
                }}
                className="w-full h-1.5 rounded-full m3-slider"
              />
            </div>
          </div>
        </div>

        {/* File Name Form */}
        <form onSubmit={handleSubmit} className="space-y-6">
          <div className="space-y-2">
            <label
              htmlFor="recording-filename-input"
              className="block text-sm font-semibold text-m3-on-surface"
            >
              File Name
            </label>

            <div className="flex items-center rounded-[22px] bg-m3-surface-low border border-m3-outline focus-within:border-m3-violet focus-within:ring-2 focus-within:ring-m3-violet/30 transition-all overflow-hidden">
              <input
                ref={inputRef}
                id="recording-filename-input"
                type="text"
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                placeholder={recording.defaultFilename}
                autoComplete="off"
                spellCheck={false}
                className="flex-1 min-w-0 bg-transparent px-4 py-3.5 text-base font-medium text-m3-on-surface placeholder:text-m3-on-surface-subtle focus:outline-none"
              />
              <span className="pr-4 pl-2 text-sm font-mono font-semibold text-m3-violet select-none shrink-0">
                {ext}
              </span>
            </div>

            <p className="text-xs text-m3-on-surface-subtle">
              Will save as{' '}
              <span className="font-mono text-m3-on-surface-muted">
                {sanitized.fullName}
              </span>
            </p>
          </div>

          {/* Action Buttons */}
          <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-3 pt-1">
            <button
              type="button"
              disabled={isSaving}
              onClick={onDiscard}
              className="inline-flex items-center justify-center gap-2 px-5 py-3.5 rounded-full text-sm font-semibold text-m3-coral hover:bg-m3-coral-container/40 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m3-coral cursor-pointer"
            >
              <Trash2 className="w-4 h-4" aria-hidden="true" />
              <span>Discard</span>
            </button>

            <div className="flex items-center gap-2.5 justify-end">
              <button
                type="button"
                disabled={isSaving}
                onClick={() => onKeepInSession(sanitized.fullName)}
                className="px-5 py-3.5 rounded-full bg-m3-surface-high text-m3-on-surface text-sm font-semibold hover:bg-m3-surface-highest transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m3-violet cursor-pointer"
              >
                Keep Only
              </button>

              <button
                type="submit"
                disabled={isSaving}
                className="inline-flex items-center justify-center gap-2.5 px-7 py-3.5 rounded-full bg-m3-violet text-m3-on-violet font-display font-bold text-base hover:brightness-105 active:scale-[0.98] transition-all whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m3-violet cursor-pointer disabled:opacity-60"
              >
                <Download className="w-5 h-5" aria-hidden="true" />
                <span>{isSaving ? 'Saving...' : 'Save to Computer'}</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
