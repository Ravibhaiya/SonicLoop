import { Mic, MicOff } from 'lucide-react';
import type {
  AudioFormat,
  AutoStopMinutes,
  BitrateKbps,
  RecorderSettings,
} from '../types/audio';

interface SettingsBarProps {
  settings: RecorderSettings;
  disabled: boolean;
  isOutsideAudioLive: boolean;
  onChange: (next: RecorderSettings) => void;
}

const FORMAT_OPTIONS: Array<{ value: AudioFormat; label: string }> = [
  { value: 'wav', label: 'WAV' },
  { value: 'webm', label: 'WebM / Opus' },
];

const BITRATE_OPTIONS: BitrateKbps[] = [128, 192, 320];

const AUTO_STOP_OPTIONS: Array<{ value: AutoStopMinutes; label: string }> = [
  { value: 0, label: 'Off' },
  { value: 15, label: '15m' },
  { value: 30, label: '30m' },
  { value: 60, label: '60m' },
];

export function SettingsBar({
  settings,
  disabled,
  isOutsideAudioLive,
  onChange,
}: SettingsBarProps) {
  const outsideOn = settings.includeOutsideAudio;

  return (
    <section
      aria-label="Recording settings"
      className="rounded-[30px] bg-m3-surface border border-m3-outline-variant/60 px-6 py-5 space-y-5"
    >
      {/* Outside Audio (Microphone) Sliding Toggle Switch + Live Mix Slider */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-5 border-b border-m3-outline-variant/50">
        <div className="flex items-center gap-3.5 min-w-0">
          <div
            aria-hidden="true"
            className={`w-11 h-11 rounded-[16px] flex items-center justify-center shrink-0 transition-colors ${
              outsideOn
                ? 'bg-m3-teal-container text-m3-teal border border-m3-teal/30'
                : 'bg-m3-surface-high text-m3-on-surface-subtle'
            }`}
          >
            {outsideOn ? (
              <Mic className="w-5 h-5" />
            ) : (
              <MicOff className="w-5 h-5" />
            )}
          </div>

          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <span className="text-sm font-bold text-m3-on-surface">
                Outside Audio (Microphone)
              </span>
              {outsideOn && isOutsideAudioLive && (
                <span className="text-xs font-mono font-semibold text-m3-teal">
                  · Live in Mix
                </span>
              )}
            </div>
            <p className="text-xs text-m3-on-surface-subtle truncate">
              {outsideOn
                ? 'Recording internal system sound + outside microphone audio together'
                : 'Off — recording internal computer system audio only'}
            </p>
          </div>
        </div>

        <div className="flex items-center justify-between md:justify-end gap-5 shrink-0">
          {/* Mic Mix Level Slider (shown when Outside Audio is toggled ON) */}
          {outsideOn && (
            <div className="flex items-center gap-3 min-w-[175px]">
              <label
                htmlFor="outside-audio-volume"
                className="text-xs font-medium text-m3-on-surface-muted whitespace-nowrap"
              >
                Mic Level
              </label>
              <input
                id="outside-audio-volume"
                type="range"
                min={0}
                max={100}
                step={5}
                value={settings.outsideAudioVolume}
                onChange={(e) =>
                  onChange({
                    ...settings,
                    outsideAudioVolume: Number(e.target.value),
                  })
                }
                style={{
                  background: `linear-gradient(to right, #5eead4 ${settings.outsideAudioVolume}%, #312b42 ${settings.outsideAudioVolume}%)`,
                }}
                className="w-24 sm:w-28 h-1.5 rounded-full m3-slider"
              />
              <span className="text-xs font-mono tabular-nums text-m3-teal w-9 text-right">
                {settings.outsideAudioVolume}%
              </span>
            </div>
          )}

          {/* Material Design 3 Expressive Sliding Toggle Switch */}
          <button
            type="button"
            role="switch"
            aria-checked={outsideOn}
            aria-label="Record outside audio (microphone)"
            data-testid="outside-audio-switch"
            onClick={() =>
              onChange({
                ...settings,
                includeOutsideAudio: !outsideOn,
              })
            }
            className={`relative inline-flex items-center w-[62px] h-[34px] rounded-full p-1 transition-colors shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m3-teal cursor-pointer ${
              outsideOn
                ? 'bg-m3-teal'
                : 'bg-m3-surface-high border-2 border-m3-outline'
            }`}
          >
            <span
              aria-hidden="true"
              className={`inline-block rounded-full transition-transform duration-200 ease-out ${
                outsideOn
                  ? 'w-6 h-6 bg-m3-on-teal translate-x-[28px]'
                  : 'w-5 h-5 bg-m3-on-surface-muted translate-x-[2px]'
              }`}
            />
          </button>
        </div>
      </div>

      {/* Format, Bitrate, and Auto-Stop Controls (locked while recording) */}
      <div
        className={`grid grid-cols-1 lg:grid-cols-3 gap-6 lg:gap-8 items-start transition-opacity ${
          disabled ? 'opacity-65' : 'opacity-100'
        }`}
      >
        {/* Audio Format */}
        <div className="space-y-2.5">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-xs font-semibold text-m3-on-surface-muted tracking-wide">
              Audio Format
            </span>
            <span className="text-xs text-m3-on-surface-subtle">
              {settings.format === 'wav' ? '16-bit Lossless PCM' : 'Opus Stereo'}
            </span>
          </div>
          <div
            role="group"
            aria-label="Audio Format"
            className="grid grid-cols-2 gap-1.5 p-1.5 rounded-full bg-m3-surface-low border border-m3-outline-variant/50"
          >
            {FORMAT_OPTIONS.map((opt) => {
              const active = settings.format === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  disabled={disabled}
                  aria-pressed={active}
                  onClick={() => onChange({ ...settings, format: opt.value })}
                  className={`px-4 py-2.5 rounded-full text-sm font-semibold transition-all whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m3-violet ${
                    active
                      ? 'bg-m3-violet text-m3-on-violet shadow-sm'
                      : 'text-m3-on-surface-muted hover:text-m3-on-surface hover:bg-m3-surface-high/60'
                  } ${disabled ? 'cursor-not-allowed' : 'cursor-pointer'}`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Bitrate / Quality */}
        <div className="space-y-2.5">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-xs font-semibold text-m3-on-surface-muted tracking-wide">
              Bitrate &amp; Quality
            </span>
            <span className="text-xs text-m3-on-surface-subtle">
              {settings.format === 'wav'
                ? 'Applied for WebM'
                : `${settings.bitrate} kbps`}
            </span>
          </div>
          <div
            role="group"
            aria-label="Bitrate Quality"
            className="grid grid-cols-3 gap-1.5 p-1.5 rounded-full bg-m3-surface-low border border-m3-outline-variant/50"
          >
            {BITRATE_OPTIONS.map((kbps) => {
              const active = settings.bitrate === kbps;
              return (
                <button
                  key={kbps}
                  type="button"
                  disabled={disabled}
                  aria-pressed={active}
                  onClick={() => onChange({ ...settings, bitrate: kbps })}
                  className={`px-3 py-2.5 rounded-full text-sm font-semibold font-mono tabular-nums transition-all whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m3-violet ${
                    active
                      ? 'bg-m3-teal-container text-m3-teal border border-m3-teal/35'
                      : 'text-m3-on-surface-muted hover:text-m3-on-surface hover:bg-m3-surface-high/60 border border-transparent'
                  } ${disabled ? 'cursor-not-allowed' : 'cursor-pointer'}`}
                >
                  {kbps}k
                </button>
              );
            })}
          </div>
        </div>

        {/* Auto-Stop Timer */}
        <div className="space-y-2.5">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-xs font-semibold text-m3-on-surface-muted tracking-wide">
              Auto-Stop Timer
            </span>
            <span className="text-xs text-m3-on-surface-subtle">
              {settings.autoStopMinutes === 0
                ? 'Manual stop'
                : `Stops at ${settings.autoStopMinutes} min`}
            </span>
          </div>
          <div
            role="group"
            aria-label="Auto-Stop Timer"
            className="grid grid-cols-4 gap-1.5 p-1.5 rounded-full bg-m3-surface-low border border-m3-outline-variant/50"
          >
            {AUTO_STOP_OPTIONS.map((opt) => {
              const active = settings.autoStopMinutes === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  disabled={disabled}
                  aria-pressed={active}
                  onClick={() =>
                    onChange({ ...settings, autoStopMinutes: opt.value })
                  }
                  className={`px-3 py-2.5 rounded-full text-sm font-semibold tabular-nums transition-all whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m3-violet ${
                    active
                      ? 'bg-m3-violet-container text-m3-violet border border-m3-violet/35'
                      : 'text-m3-on-surface-muted hover:text-m3-on-surface hover:bg-m3-surface-high/60 border border-transparent'
                  } ${disabled ? 'cursor-not-allowed' : 'cursor-pointer'}`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
