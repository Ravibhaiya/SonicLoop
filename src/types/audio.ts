export type AudioFormat = 'wav' | 'webm';

export type BitrateKbps = 128 | 192 | 320;

export type AutoStopMinutes = 0 | 15 | 30 | 60;

export type RecordingStatus = 'idle' | 'requesting' | 'recording' | 'paused';

export interface RecorderSettings {
  format: AudioFormat;
  bitrate: BitrateKbps;
  autoStopMinutes: AutoStopMinutes;
  includeOutsideAudio: boolean;
  outsideAudioVolume: number; // 0 to 100
}

export type StopReason = 'user' | 'auto-stop' | 'source-ended';

export interface PendingRecording {
  id: string;
  blob: Blob;
  url: string;
  format: AudioFormat;
  bitrate: BitrateKbps;
  durationMs: number;
  sizeBytes: number;
  createdAt: Date;
  defaultFilename: string;
  stopReason: StopReason;
  includedOutsideAudio: boolean;
}

export interface SessionRecording {
  id: string;
  filename: string;
  blob: Blob;
  url: string;
  format: AudioFormat;
  bitrate: BitrateKbps;
  durationMs: number;
  sizeBytes: number;
  createdAt: Date;
  savedToDisk: boolean;
}

export type CaptureErrorKind =
  | 'no-audio-track'
  | 'permission-denied'
  | 'unsupported'
  | 'unknown';

export interface CaptureError {
  kind: CaptureErrorKind;
  title: string;
  message: string;
}
