import type { AudioFormat, AutoStopMinutes } from '../types/audio';

/**
 * Formats elapsed milliseconds as MM:SS.ms (two-digit centiseconds).
 */
export function formatTimer(ms: number): string {
  const safeMs = Math.max(0, Math.floor(ms));
  const totalSeconds = Math.floor(safeMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  const centiseconds = Math.floor((safeMs % 1000) / 10);

  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  const cs = String(centiseconds).padStart(2, '0');
  return `${mm}:${ss}.${cs}`;
}

/**
 * Formats milliseconds or seconds cleanly as MM:SS for playback & session history.
 */
export function formatDurationShort(ms: number): string {
  const safeMs = Math.max(0, Math.floor(ms));
  const totalSeconds = Math.floor(safeMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

/**
 * Generates a smart default recording filename: Recording_YYYY-MM-DD_HH-MM
 */
export function formatDefaultFilename(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `Recording_${year}-${month}-${day}_${hours}-${minutes}`;
}

/**
 * Sanitizes a user-typed filename and ensures the exact format extension.
 */
export function sanitizeFilename(rawName: string, format: AudioFormat): {
  baseName: string;
  fullName: string;
} {
  const ext = format === 'wav' ? '.wav' : '.webm';
  // Remove illegal filesystem characters and control chars
  let cleaned = rawName
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  // Strip trailing extension if the user typed .wav or .webm manually
  cleaned = cleaned.replace(/\.(wav|webm)$/i, '').trim();

  // Strip leading/trailing dots so we never produce hidden or malformed names
  cleaned = cleaned.replace(/^\.+|\.+$/g, '').trim();

  const baseName = cleaned.length > 0 ? cleaned : formatDefaultFilename();
  return {
    baseName,
    fullName: `${baseName}${ext}`,
  };
}

/**
 * Formats a byte size into a compact human-readable string (e.g., 2.4 MB).
 */
export function formatFileSize(bytes: number): string {
  const safeBytes = Math.max(0, bytes);
  if (safeBytes < 1024) return `${safeBytes} B`;
  if (safeBytes < 1024 * 1024) return `${(safeBytes / 1024).toFixed(1)} KB`;
  if (safeBytes < 1024 * 1024 * 1024) {
    return `${(safeBytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${(safeBytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/**
 * Computes normalized RMS audio level (0..1) from unsigned 8-bit time-domain data
 * (centered at 128) and determines whether audible signal is present with hysteresis
 * to avoid flickering between "Audio Detected" and "Silence".
 */
export function analyzeTimeDomainSignal(
  timeDomainData: Uint8Array,
  wasAudioDetected: boolean
): { rms: number; isAudioDetected: boolean } {
  if (timeDomainData.length === 0) {
    return { rms: 0, isAudioDetected: false };
  }

  let sumSquares = 0;
  for (let i = 0; i < timeDomainData.length; i++) {
    const centered = (timeDomainData[i] - 128) / 128;
    sumSquares += centered * centered;
  }

  const rms = Math.sqrt(sumSquares / timeDomainData.length);
  // Hysteresis thresholds: turn on slightly higher, stay on until lower
  const ON_THRESHOLD = 0.008;
  const OFF_THRESHOLD = 0.004;

  const isAudioDetected = wasAudioDetected
    ? rms >= OFF_THRESHOLD
    : rms >= ON_THRESHOLD;

  return { rms, isAudioDetected };
}

/**
 * Calculates remaining auto-stop time in ms, or null if Auto-Stop is disabled.
 */
export function computeAutoStopRemaining(
  elapsedMs: number,
  autoStopMinutes: AutoStopMinutes
): { remainingMs: number; shouldStop: boolean } | null {
  if (autoStopMinutes <= 0) return null;
  const limitMs = autoStopMinutes * 60 * 1000;
  const remainingMs = Math.max(0, limitMs - elapsedMs);
  return {
    remainingMs,
    shouldStop: elapsedMs >= limitMs,
  };
}

/**
 * Encodes interleaved 16-bit signed PCM chunks into a standard RIFF/WAVE Blob.
 */
export function encodeWavBuffer(
  interleavedChunks: Int16Array[],
  sampleRate: number,
  numChannels: number
): ArrayBuffer {
  let totalSamples = 0;
  for (const chunk of interleavedChunks) {
    totalSamples += chunk.length;
  }

  const bytesPerSample = 2;
  const dataByteLength = totalSamples * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataByteLength);
  const view = new DataView(buffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  // RIFF chunk descriptor
  writeString(0, 'RIFF');
  view.setUint32(4, 36 + dataByteLength, true);
  writeString(8, 'WAVE');

  // fmt sub-chunk
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM subchunk size
  view.setUint16(20, 1, true); // PCM format = 1
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * bytesPerSample, true); // ByteRate
  view.setUint16(32, numChannels * bytesPerSample, true); // BlockAlign
  view.setUint16(34, 16, true); // BitsPerSample

  // data sub-chunk
  writeString(36, 'data');
  view.setUint32(40, dataByteLength, true);

  // Copy PCM sample payloads
  const target = new Int16Array(buffer, 44, totalSamples);
  let offset = 0;
  for (const chunk of interleavedChunks) {
    target.set(chunk, offset);
    offset += chunk.length;
  }

  return buffer;
}

/**
 * Converts float32 channel buffers into an interleaved Int16Array.
 */
export function interleaveFloat32ToInt16(
  left: Float32Array,
  right?: Float32Array
): Int16Array {
  const length = left.length;
  if (!right) {
    const output = new Int16Array(length);
    for (let i = 0; i < length; i++) {
      const clamped = Math.max(-1, Math.min(1, left[i]));
      output[i] = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
    }
    return output;
  }

  const output = new Int16Array(length * 2);
  for (let i = 0; i < length; i++) {
    const l = Math.max(-1, Math.min(1, left[i]));
    const r = Math.max(-1, Math.min(1, right[i]));
    output[i * 2] = l < 0 ? Math.round(l * 0x8000) : Math.round(l * 0x7fff);
    output[i * 2 + 1] = r < 0 ? Math.round(r * 0x8000) : Math.round(r * 0x7fff);
  }
  return output;
}

/**
 * Converts an AudioBuffer to a WAV Blob (used as a lossless fallback if PCM capture
 * produced no frames, e.g. when decoding MediaRecorder chunks).
 */
export function audioBufferToWavBlob(audioBuffer: AudioBuffer): Blob {
  const numChannels = Math.min(2, Math.max(1, audioBuffer.numberOfChannels));
  const left = audioBuffer.getChannelData(0);
  const right = numChannels > 1 ? audioBuffer.getChannelData(1) : undefined;
  const interleaved = interleaveFloat32ToInt16(left, right);
  const wavBuffer = encodeWavBuffer([interleaved], audioBuffer.sampleRate, numChannels);
  return new Blob([wavBuffer], { type: 'audio/wav' });
}

/**
 * Picks the best supported MediaRecorder MIME type for WebM/Opus.
 */
export function getPreferredWebmMimeType(): string {
  if (typeof MediaRecorder === 'undefined') {
    return 'audio/webm';
  }
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  return '';
}

// Only auto-select dedicated virtual audio loopback routers (not Windows Realtek
// "Stereo Mix", which frequently outputs silence when wired 3.5mm earphones are plugged in).
const SYSTEM_LOOPBACK_PATTERN =
  /cable output|vb-audio|blackhole|soundflower|loopback audio|monitor of/i;

/**
 * Detects a dedicated virtual OS loopback device (e.g. VB-Cable, BlackHole,
 * PulseAudio Monitor) so recording can start directly without a screen picker.
 * Deliberately excludes Windows Realtek "Stereo Mix" because it often goes
 * silent when wired headphones/earphones are connected.
 */
export function findSystemLoopbackDevice(
  devices: ReadonlyArray<{ kind: string; deviceId: string; label: string }>
): { deviceId: string; label: string } | null {
  for (const dev of devices) {
    if (
      dev.kind === 'audioinput' &&
      dev.deviceId &&
      dev.label &&
      SYSTEM_LOOPBACK_PATTERN.test(dev.label)
    ) {
      return { deviceId: dev.deviceId, label: dev.label };
    }
  }
  return null;
}

/**
 * Clamps a microphone/outside-audio mix percentage to 0..100.
 */
export function clampVolumePercent(value: number): number {
  if (!Number.isFinite(value)) return 100;
  return Math.max(0, Math.min(100, Math.round(value)));
}

export const SETTINGS_STORAGE_KEY = 'sonicloop:settings:v1';

const VALID_FORMATS = new Set(['wav', 'webm']);
const VALID_BITRATES = new Set([128, 192, 320]);
const VALID_AUTO_STOP = new Set([0, 15, 30, 60]);

/**
 * Safely parses and validates persisted RecorderSettings JSON, falling back
 * field-by-field to defaults when missing or malformed.
 */
export function parseSavedSettings(
  rawJson: string | null,
  fallback: import('../types/audio').RecorderSettings
): import('../types/audio').RecorderSettings {
  if (!rawJson) return { ...fallback };
  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') {
      return { ...fallback };
    }

    return {
      format:
        typeof parsed.format === 'string' && VALID_FORMATS.has(parsed.format)
          ? (parsed.format as import('../types/audio').AudioFormat)
          : fallback.format,
      bitrate:
        typeof parsed.bitrate === 'number' && VALID_BITRATES.has(parsed.bitrate)
          ? (parsed.bitrate as import('../types/audio').BitrateKbps)
          : fallback.bitrate,
      autoStopMinutes:
        typeof parsed.autoStopMinutes === 'number' &&
        VALID_AUTO_STOP.has(parsed.autoStopMinutes)
          ? (parsed.autoStopMinutes as import('../types/audio').AutoStopMinutes)
          : fallback.autoStopMinutes,
      includeOutsideAudio:
        typeof parsed.includeOutsideAudio === 'boolean'
          ? parsed.includeOutsideAudio
          : fallback.includeOutsideAudio,
      outsideAudioVolume:
        typeof parsed.outsideAudioVolume === 'number'
          ? clampVolumePercent(parsed.outsideAudioVolume)
          : fallback.outsideAudioVolume,
    };
  } catch {
    return { ...fallback };
  }
}

export function loadSavedSettings(
  storage: Pick<Storage, 'getItem'> | null,
  fallback: import('../types/audio').RecorderSettings
): import('../types/audio').RecorderSettings {
  if (!storage) return { ...fallback };
  try {
    return parseSavedSettings(storage.getItem(SETTINGS_STORAGE_KEY), fallback);
  } catch {
    return { ...fallback };
  }
}

export function persistSettings(
  storage: Pick<Storage, 'setItem'> | null,
  settings: import('../types/audio').RecorderSettings
): void {
  if (!storage) return;
  try {
    storage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

interface SaveFilePickerWindow extends Window {
  showSaveFilePicker?: (options?: {
    suggestedName?: string;
    types?: Array<{
      description?: string;
      accept: Record<string, string[]>;
    }>;
  }) => Promise<{
    createWritable: () => Promise<{
      write: (data: Blob) => Promise<void>;
      close: () => Promise<void>;
    }>;
  }>;
}

/**
 * Saves an audio Blob to the local filesystem using window.showSaveFilePicker when
 * available, with automatic fallback to standard browser download if unsupported or
 * restricted (e.g., cross-origin iframe). Returns 'saved' | 'cancelled'.
 */
export async function saveAudioToLocalDisk(
  blob: Blob,
  fullFilename: string,
  format: AudioFormat
): Promise<'saved' | 'cancelled'> {
  const win = window as SaveFilePickerWindow;

  if (typeof win.showSaveFilePicker === 'function') {
    try {
      const mimeType = format === 'wav' ? 'audio/wav' : 'audio/webm';
      const extension = format === 'wav' ? '.wav' : '.webm';
      const description =
        format === 'wav' ? 'WAV Uncompressed Audio' : 'WebM Opus Audio';

      const handle = await win.showSaveFilePicker({
        suggestedName: fullFilename,
        types: [
          {
            description,
            accept: { [mimeType]: [extension] },
          },
        ],
      });

      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      return 'saved';
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return 'cancelled';
      }
      // SecurityError (e.g., iframe restriction) or other picker failure -> fall back
    }
  }

  // Standard file-download fallback
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = fullFilename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 10000);
  return 'saved';
}
