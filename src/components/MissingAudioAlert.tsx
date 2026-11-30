import { AlertTriangle, RefreshCw, Volume2, X } from 'lucide-react';
import type { CaptureError } from '../types/audio';

interface MissingAudioAlertProps {
  error: CaptureError;
  onRetry: () => void;
  onDismiss: () => void;
}

export function MissingAudioAlert({
  error,
  onRetry,
  onDismiss,
}: MissingAudioAlertProps) {
  const isNoAudio = error.kind === 'no-audio-track';

  return (
    <div
      role="alert"
      data-testid="capture-error-banner"
      className="rounded-[28px] bg-m3-coral-container/45 border border-m3-coral/40 p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center gap-5"
    >
      <div className="flex items-start gap-4 flex-1 min-w-0">
        <div className="w-12 h-12 rounded-[18px] bg-m3-coral/20 text-m3-coral flex items-center justify-center shrink-0">
          {isNoAudio ? (
            <Volume2 className="w-6 h-6" aria-hidden="true" />
          ) : (
            <AlertTriangle className="w-6 h-6" aria-hidden="true" />
          )}
        </div>

        <div className="min-w-0 flex-1 space-y-1.5">
          <h2 className="font-display text-lg font-bold text-m3-on-surface leading-snug">
            {error.title}
          </h2>
          <p className="text-sm text-m3-on-surface-muted leading-relaxed">
            {error.message}
          </p>

          {isNoAudio && (
            <ol className="pt-1.5 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-m3-coral font-medium">
              <li>1. Pick a Tab or Entire Screen</li>
              <li>2. Turn ON &ldquo;Share system audio&rdquo;</li>
              <li>3. Click Share</li>
            </ol>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2.5 shrink-0 self-end sm:self-center">
        {error.kind !== 'unsupported' && (
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex items-center gap-2 px-5 py-3 rounded-full bg-m3-coral text-m3-on-coral font-semibold text-sm hover:brightness-105 active:scale-[0.98] transition-all whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m3-coral cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" aria-hidden="true" />
            <span>Try Again</span>
          </button>
        )}

        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss alert"
          className="w-11 h-11 rounded-full bg-m3-surface/60 text-m3-on-surface-muted hover:text-m3-on-surface hover:bg-m3-surface-high flex items-center justify-center transition-colors shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m3-violet cursor-pointer"
        >
          <X className="w-5 h-5" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
