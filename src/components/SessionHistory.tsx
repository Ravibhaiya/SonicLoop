import { useEffect, useRef, useState } from 'react';
import { AudioLines, Download, Pause, Play, Trash2 } from 'lucide-react';
import type { SessionRecording } from '../types/audio';
import { formatDurationShort, formatFileSize } from '../utils/audioUtils';

interface SessionHistoryProps {
  recordings: SessionRecording[];
  onDownload: (recording: SessionRecording) => void;
  onRemove: (id: string) => void;
}

function formatClockTime(date: Date): string {
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function SessionHistory({
  recordings,
  onDownload,
  onRemove,
}: SessionHistoryProps) {
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [playbackProgress, setPlaybackProgress] = useState<number>(0);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    // Stop playback if currently playing item was removed
    if (playingId && !recordings.some((r) => r.id === playingId)) {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.src = '';
      }
      setPlayingId(null);
      setPlaybackProgress(0);
    }
  }, [playingId, recordings]);

  useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
    };
  }, []);

  const handleTogglePlay = async (item: SessionRecording) => {
    if (!audioRef.current) {
      audioRef.current = new Audio();
    }
    const audio = audioRef.current;

    if (playingId === item.id && !audio.paused) {
      audio.pause();
      setPlayingId(null);
      return;
    }

    audio.pause();
    audio.src = item.url;
    audio.currentTime = 0;
    setPlaybackProgress(0);

    const fallbackDuration = Math.max(0.1, item.durationMs / 1000);
    audio.ontimeupdate = () => {
      const dur =
        Number.isFinite(audio.duration) && audio.duration > 0
          ? audio.duration
          : fallbackDuration;
      setPlaybackProgress(Math.min(100, (audio.currentTime / dur) * 100));
    };
    audio.onended = () => {
      setPlayingId(null);
      setPlaybackProgress(0);
    };

    try {
      await audio.play();
      setPlayingId(item.id);
    } catch {
      setPlayingId(null);
    }
  };

  return (
    <section aria-labelledby="session-history-heading" className="space-y-3.5">
      <div className="flex items-baseline justify-between gap-4 px-2">
        <h2
          id="session-history-heading"
          className="font-display text-xl font-bold text-m3-on-surface tracking-tight"
        >
          Session History
        </h2>
        <span className="text-xs text-m3-on-surface-subtle font-mono tabular-nums">
          {recordings.length === 0
            ? 'No recordings yet'
            : `${recordings.length} ${recordings.length === 1 ? 'recording' : 'recordings'}`}
        </span>
      </div>

      {recordings.length === 0 ? (
        <div
          data-testid="session-history-empty"
          className="rounded-[28px] bg-m3-surface-low/80 border border-m3-outline-variant/50 px-6 py-5 flex flex-col sm:flex-row items-center justify-center sm:justify-start gap-4 text-center sm:text-left"
        >
          <div className="w-11 h-11 rounded-[16px] bg-m3-surface-high text-m3-on-surface-subtle flex items-center justify-center shrink-0">
            <AudioLines className="w-5 h-5" aria-hidden="true" />
          </div>
          <div className="space-y-0.5">
            <p className="text-sm font-medium text-m3-on-surface-muted">
              Completed captures from this session will appear here
            </p>
            <p className="text-xs text-m3-on-surface-subtle">
              Preview any clip or re-download it to your local folder anytime before closing the tab.
            </p>
          </div>
        </div>
      ) : (
        <div
          data-testid="session-history-list"
          className="rounded-[30px] bg-m3-surface border border-m3-outline-variant/60 divide-y divide-m3-outline-variant/50 overflow-hidden"
        >
          {recordings.map((item) => {
            const isPlaying = playingId === item.id;
            const displayDurationMs =
              item.durationMs > 0 ? Math.max(1000, item.durationMs) : 0;
            return (
              <div
                key={item.id}
                className="px-5 sm:px-6 py-4 flex items-center gap-4 hover:bg-m3-surface-high/45 transition-colors"
              >
                <button
                  type="button"
                  onClick={() => void handleTogglePlay(item)}
                  aria-label={
                    isPlaying
                      ? `Pause ${item.filename}`
                      : `Play ${item.filename}`
                  }
                  className={`w-12 h-12 rounded-full flex items-center justify-center shrink-0 transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m3-teal cursor-pointer ${
                    isPlaying
                      ? 'bg-m3-teal text-m3-on-teal'
                      : 'bg-m3-surface-high text-m3-on-surface hover:bg-m3-surface-highest'
                  }`}
                >
                  {isPlaying ? (
                    <Pause className="w-5 h-5 fill-current" aria-hidden="true" />
                  ) : (
                    <Play
                      className="w-5 h-5 fill-current ml-0.5"
                      aria-hidden="true"
                    />
                  )}
                </button>

                <div className="flex-1 min-w-0 space-y-1">
                  <p className="text-sm sm:text-base font-semibold text-m3-on-surface truncate">
                    {item.filename}
                  </p>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-m3-on-surface-muted font-mono tabular-nums">
                    <span>{item.format === 'wav' ? 'WAV' : 'WebM/Opus'}</span>
                    <span aria-hidden="true" className="text-m3-on-surface-subtle">
                      ·
                    </span>
                    <span>
                      {item.format === 'wav' ? 'PCM' : `${item.bitrate} kbps`}
                    </span>
                    <span aria-hidden="true" className="text-m3-on-surface-subtle">
                      ·
                    </span>
                    <span>{formatDurationShort(displayDurationMs)}</span>
                    <span aria-hidden="true" className="text-m3-on-surface-subtle">
                      ·
                    </span>
                    <span>{formatFileSize(item.sizeBytes)}</span>
                    <span aria-hidden="true" className="text-m3-on-surface-subtle">
                      ·
                    </span>
                    <span className="font-sans">{formatClockTime(item.createdAt)}</span>
                  </div>

                  {isPlaying && (
                    <div
                      aria-hidden="true"
                      className="pt-1 w-full max-w-xs h-1.5 rounded-full bg-m3-surface-highest overflow-hidden"
                    >
                      <div
                        className="h-full bg-m3-teal rounded-full transition-all duration-100"
                        style={{ width: `${playbackProgress}%` }}
                      />
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onDownload(item)}
                    aria-label={`Download ${item.filename}`}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-m3-violet-container text-m3-violet hover:brightness-110 active:scale-[0.98] text-xs sm:text-sm font-semibold transition-all whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m3-violet cursor-pointer"
                  >
                    <Download className="w-4 h-4" aria-hidden="true" />
                    <span className="hidden sm:inline">Download</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onRemove(item.id)}
                    aria-label={`Remove ${item.filename} from session`}
                    className="w-10 h-10 rounded-full text-m3-on-surface-subtle hover:text-m3-coral hover:bg-m3-coral-container/35 flex items-center justify-center transition-colors shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m3-coral cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
