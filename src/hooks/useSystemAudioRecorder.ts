import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  CaptureError,
  PendingRecording,
  RecorderSettings,
  RecordingStatus,
  StopReason,
} from '../types/audio';
import {
  analyzeTimeDomainSignal,
  audioBufferToWavBlob,
  clampVolumePercent,
  computeAutoStopRemaining,
  encodeWavBuffer,
  findSystemLoopbackDevice,
  formatDefaultFilename,
  getPreferredWebmMimeType,
  interleaveFloat32ToInt16,
} from '../utils/audioUtils';

interface UseSystemAudioRecorderOptions {
  settings: RecorderSettings;
  onRecordingComplete: (recording: PendingRecording) => void;
  onOutsideAudioFailed?: (message: string) => void;
  onDeviceChanged?: (message: string) => void;
}

export interface UseSystemAudioRecorderReturn {
  status: RecordingStatus;
  elapsedMs: number;
  isAudioDetected: boolean;
  isSilenceWarning: boolean;
  analyserNode: AnalyserNode | null;
  error: CaptureError | null;
  sourceLabel: string | null;
  isSystemSourceReady: boolean;
  isOutsideAudioLive: boolean;
  clearError: () => void;
  startRecording: () => Promise<void>;
  pauseRecording: () => void;
  resumeRecording: () => void;
  stopRecording: () => void;
  discardRecording: () => void;
  disconnectSystemSource: () => void;
  reconnectLiveAudio: () => Promise<void>;
}

type ExtendedDisplayMediaOptions = DisplayMediaStreamOptions & {
  systemAudio?: 'include' | 'exclude';
  selfBrowserSurface?: 'include' | 'exclude';
  surfaceSwitching?: 'include' | 'exclude';
  monitorTypeSurfaces?: 'include' | 'exclude';
  suppressLocalAudioPlayback?: boolean;
};

export function useSystemAudioRecorder({
  settings,
  onRecordingComplete,
  onOutsideAudioFailed,
  onDeviceChanged,
}: UseSystemAudioRecorderOptions): UseSystemAudioRecorderReturn {
  const [status, setStatus] = useState<RecordingStatus>('idle');
  const [elapsedMs, setElapsedMs] = useState<number>(0);
  const [isAudioDetected, setIsAudioDetected] = useState<boolean>(false);
  const [isSilenceWarning, setIsSilenceWarning] = useState<boolean>(false);
  const [analyserNode, setAnalyserNode] = useState<AnalyserNode | null>(null);
  const [error, setError] = useState<CaptureError | null>(null);
  const [sourceLabel, setSourceLabel] = useState<string | null>(null);
  const [isSystemSourceReady, setIsSystemSourceReady] = useState<boolean>(false);
  const [isOutsideAudioLive, setIsOutsideAudioLive] = useState<boolean>(false);

  const statusRef = useRef<RecordingStatus>('idle');
  const settingsRef = useRef<RecorderSettings>(settings);
  const onCompleteRef = useRef(onRecordingComplete);
  const onOutsideAudioFailedRef = useRef(onOutsideAudioFailed);
  const onDeviceChangedRef = useRef(onDeviceChanged);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    onCompleteRef.current = onRecordingComplete;
  }, [onRecordingComplete]);

  useEffect(() => {
    onOutsideAudioFailedRef.current = onOutsideAudioFailed;
  }, [onOutsideAudioFailed]);

  useEffect(() => {
    onDeviceChangedRef.current = onDeviceChanged;
  }, [onDeviceChanged]);

  // Persistent system audio track (kept warm between recordings to avoid repeated pickers)
  const systemTrackRef = useRef<MediaStreamTrack | null>(null);

  // Per-recording capture & mixing graph resources
  const systemSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const sinkAudioRef = useRef<HTMLAudioElement | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const micSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const micGainRef = useRef<GainNode | null>(null);
  const mixBusRef = useRef<GainNode | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const workletNodeRef = useRef<AudioWorkletNode | null>(null);
  const workletUrlRef = useRef<string | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const muteGainRef = useRef<GainNode | null>(null);

  // Recording buffers
  const webmChunksRef = useRef<Blob[]>([]);
  const pcmChunksRef = useRef<Int16Array[]>([]);
  const pcmSampleRateRef = useRef<number>(48000);
  const activeSettingsRef = useRef<RecorderSettings>(settings);
  const usedOutsideAudioRef = useRef<boolean>(false);

  // Timing & signal detection
  const accumulatedMsRef = useRef<number>(0);
  const segmentStartRef = useRef<number | null>(null);
  const timerIntervalRef = useRef<number | null>(null);
  const isAudioDetectedRef = useRef<boolean>(false);
  const lastAudioSeenAtRef = useRef<number>(0);
  const silenceWarningRef = useRef<boolean>(false);
  const timeDomainBufRef = useRef<Uint8Array<ArrayBuffer> | null>(null);

  // Lifecycle guards
  const isFinalizingRef = useRef<boolean>(false);
  const isDiscardingRef = useRef<boolean>(false);
  const stopReasonRef = useRef<StopReason>('user');

  const updateStatus = useCallback((next: RecordingStatus) => {
    statusRef.current = next;
    setStatus(next);
  }, []);

  const getCurrentElapsedMs = useCallback((): number => {
    if (statusRef.current === 'recording' && segmentStartRef.current !== null) {
      return accumulatedMsRef.current + (performance.now() - segmentStartRef.current);
    }
    return accumulatedMsRef.current;
  }, []);

  const stopTimerLoop = useCallback(() => {
    if (timerIntervalRef.current !== null) {
      window.clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
  }, []);

  const detachOutsideAudio = useCallback(() => {
    if (micSourceRef.current) {
      try {
        micSourceRef.current.disconnect();
      } catch {
        // Ignore
      }
      micSourceRef.current = null;
    }

    if (micGainRef.current) {
      try {
        micGainRef.current.disconnect();
      } catch {
        // Ignore
      }
      micGainRef.current = null;
    }

    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((track) => track.stop());
      micStreamRef.current = null;
    }

    setIsOutsideAudioLive(false);
  }, []);

  const attachOutsideAudio = useCallback(
    async (audioCtx: AudioContext, mixBus: GainNode, volumePercent: number) => {
      if (micStreamRef.current) {
        if (micGainRef.current) {
          micGainRef.current.gain.value = clampVolumePercent(volumePercent) / 100;
        }
        return true;
      }

      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== 'function'
      ) {
        onOutsideAudioFailedRef.current?.(
          'Outside microphone capture is not supported in this browser.'
        );
        return false;
      }

      try {
        const micStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });

        // If recording already stopped while awaiting mic permission, release immediately
        if (audioContextRef.current !== audioCtx || audioCtx.state === 'closed') {
          micStream.getTracks().forEach((t) => t.stop());
          return false;
        }

        const micSource = audioCtx.createMediaStreamSource(micStream);
        const micGain = audioCtx.createGain();
        micGain.gain.value = clampVolumePercent(volumePercent) / 100;

        micSource.connect(micGain);
        micGain.connect(mixBus);

        micStreamRef.current = micStream;
        micSourceRef.current = micSource;
        micGainRef.current = micGain;
        usedOutsideAudioRef.current = true;
        setIsOutsideAudioLive(true);
        return true;
      } catch {
        onOutsideAudioFailedRef.current?.(
          'Microphone permission was denied — continuing with internal system audio only.'
        );
        setIsOutsideAudioLive(false);
        return false;
      }
    },
    []
  );

  // Sync live Outside Audio toggle & volume slider during active recording/pause
  useEffect(() => {
    const audioCtx = audioContextRef.current;
    const mixBus = mixBusRef.current;
    const isSessionActive =
      statusRef.current === 'recording' || statusRef.current === 'paused';

    if (!isSessionActive || !audioCtx || !mixBus) return;

    if (settings.includeOutsideAudio) {
      if (micGainRef.current) {
        micGainRef.current.gain.value =
          clampVolumePercent(settings.outsideAudioVolume) / 100;
      } else {
        void attachOutsideAudio(audioCtx, mixBus, settings.outsideAudioVolume);
      }
    } else if (micStreamRef.current) {
      detachOutsideAudio();
    }
  }, [
    attachOutsideAudio,
    detachOutsideAudio,
    settings.includeOutsideAudio,
    settings.outsideAudioVolume,
  ]);

  const cleanupRecordingGraph = useCallback(() => {
    stopTimerLoop();
    detachOutsideAudio();

    if (sinkAudioRef.current) {
      try {
        sinkAudioRef.current.pause();
        sinkAudioRef.current.srcObject = null;
      } catch {
        // Ignore
      }
      sinkAudioRef.current = null;
    }

    if (systemSourceRef.current) {
      try {
        systemSourceRef.current.disconnect();
      } catch {
        // Ignore
      }
      systemSourceRef.current = null;
    }

    if (workletNodeRef.current) {
      try {
        workletNodeRef.current.port.onmessage = null;
        workletNodeRef.current.disconnect();
      } catch {
        // Ignore
      }
      workletNodeRef.current = null;
    }

    if (workletUrlRef.current) {
      URL.revokeObjectURL(workletUrlRef.current);
      workletUrlRef.current = null;
    }

    if (processorRef.current) {
      try {
        processorRef.current.onaudioprocess = null;
        processorRef.current.disconnect();
      } catch {
        // Ignore
      }
      processorRef.current = null;
    }

    if (muteGainRef.current) {
      try {
        muteGainRef.current.disconnect();
      } catch {
        // Ignore
      }
      muteGainRef.current = null;
    }

    if (mixBusRef.current) {
      try {
        mixBusRef.current.disconnect();
      } catch {
        // Ignore
      }
      mixBusRef.current = null;
    }

    if (analyserRef.current) {
      try {
        analyserRef.current.disconnect();
      } catch {
        // Ignore
      }
      analyserRef.current = null;
      setAnalyserNode(null);
    }

    if (audioContextRef.current) {
      const ctx = audioContextRef.current;
      audioContextRef.current = null;
      ctx.onstatechange = null;
      if (ctx.state !== 'closed') {
        ctx.close().catch(() => {});
      }
    }

    mediaRecorderRef.current = null;
    isAudioDetectedRef.current = false;
    silenceWarningRef.current = false;
    setIsAudioDetected(false);
    setIsSilenceWarning(false);

    // Keep systemTrackRef alive if still live so next Start Recording is instant!
    const track = systemTrackRef.current;
    if (!track || track.readyState !== 'live') {
      systemTrackRef.current = null;
      setIsSystemSourceReady(false);
      setSourceLabel(null);
    }
  }, [detachOutsideAudio, stopTimerLoop]);

  const disconnectSystemSource = useCallback(() => {
    if (systemTrackRef.current) {
      systemTrackRef.current.onended = null;
      systemTrackRef.current.stop();
      systemTrackRef.current = null;
    }
    setIsSystemSourceReady(false);
    setSourceLabel(null);
  }, []);

  const assembleFinalBlob = useCallback(
    async (
      format: RecorderSettings['format'],
      mimeType: string,
      webmChunks: Blob[],
      pcmChunks: Int16Array[],
      sampleRate: number
    ): Promise<Blob> => {
      if (format === 'wav') {
        if (pcmChunks.length > 0) {
          const wavBuffer = encodeWavBuffer(pcmChunks, sampleRate, 2);
          return new Blob([wavBuffer], { type: 'audio/wav' });
        }

        if (webmChunks.length > 0) {
          try {
            const fallbackWebm = new Blob(webmChunks, {
              type: mimeType || 'audio/webm',
            });
            const arrayBuf = await fallbackWebm.arrayBuffer();
            const decodeCtx = new AudioContext();
            try {
              const decoded = await decodeCtx.decodeAudioData(arrayBuf);
              return audioBufferToWavBlob(decoded);
            } finally {
              decodeCtx.close().catch(() => {});
            }
          } catch {
            const emptyWav = encodeWavBuffer([], sampleRate, 2);
            return new Blob([emptyWav], { type: 'audio/wav' });
          }
        }

        const emptyWav = encodeWavBuffer([], sampleRate, 2);
        return new Blob([emptyWav], { type: 'audio/wav' });
      }

      return new Blob(webmChunks, { type: mimeType || 'audio/webm' });
    },
    []
  );

  const finalizeRecording = useCallback(
    (reason: StopReason) => {
      if (isFinalizingRef.current || statusRef.current === 'idle') return;
      isFinalizingRef.current = true;
      isDiscardingRef.current = false;
      stopReasonRef.current = reason;

      const finalDurationMs = Math.max(0, Math.round(getCurrentElapsedMs()));
      accumulatedMsRef.current = finalDurationMs;
      segmentStartRef.current = null;
      setElapsedMs(finalDurationMs);
      stopTimerLoop();

      const recorder = mediaRecorderRef.current;
      const recordedSettings = activeSettingsRef.current;
      const includedOutside = usedOutsideAudioRef.current;

      const deliverResult = async (mimeType: string) => {
        const capturedWebm = [...webmChunksRef.current];
        const capturedPcm = [...pcmChunksRef.current];
        const capturedSampleRate = pcmSampleRateRef.current;

        webmChunksRef.current = [];
        pcmChunksRef.current = [];

        cleanupRecordingGraph();
        updateStatus('idle');
        setElapsedMs(0);
        accumulatedMsRef.current = 0;
        isFinalizingRef.current = false;

        const blob = await assembleFinalBlob(
          recordedSettings.format,
          mimeType,
          capturedWebm,
          capturedPcm,
          capturedSampleRate
        );

        const now = new Date();
        const url = URL.createObjectURL(blob);
        onCompleteRef.current({
          id: `${now.getTime()}-${Math.random().toString(36).slice(2, 8)}`,
          blob,
          url,
          format: recordedSettings.format,
          bitrate: recordedSettings.bitrate,
          durationMs: finalDurationMs,
          sizeBytes: blob.size,
          createdAt: now,
          defaultFilename: formatDefaultFilename(now),
          stopReason: stopReasonRef.current,
          includedOutsideAudio: includedOutside,
        });
      };

      if (recorder && recorder.state !== 'inactive') {
        const chosenMime = recorder.mimeType || 'audio/webm';
        recorder.onstop = () => {
          void deliverResult(chosenMime);
        };
        try {
          if (recorder.state === 'recording') {
            recorder.requestData();
          }
          recorder.stop();
        } catch {
          void deliverResult(chosenMime);
        }
      } else {
        void deliverResult('audio/webm');
      }
    },
    [
      assembleFinalBlob,
      cleanupRecordingGraph,
      getCurrentElapsedMs,
      stopTimerLoop,
      updateStatus,
    ]
  );

  const startTimerLoop = useCallback(() => {
    stopTimerLoop();
    lastAudioSeenAtRef.current = performance.now();
    silenceWarningRef.current = false;
    setIsSilenceWarning(false);

    timerIntervalRef.current = window.setInterval(() => {
      if (statusRef.current !== 'recording') return;

      const currentMs = getCurrentElapsedMs();
      setElapsedMs(currentMs);

      const analyser = analyserRef.current;
      const buf = timeDomainBufRef.current;
      if (analyser && buf) {
        analyser.getByteTimeDomainData(buf);
        const { isAudioDetected: nextDetected } = analyzeTimeDomainSignal(
          buf,
          isAudioDetectedRef.current
        );
        if (nextDetected !== isAudioDetectedRef.current) {
          isAudioDetectedRef.current = nextDetected;
          setIsAudioDetected(nextDetected);
        }

        const now = performance.now();
        if (nextDetected) {
          lastAudioSeenAtRef.current = now;
          if (silenceWarningRef.current) {
            silenceWarningRef.current = false;
            setIsSilenceWarning(false);
          }
        } else if (now - lastAudioSeenAtRef.current > 4500 && !silenceWarningRef.current) {
          silenceWarningRef.current = true;
          setIsSilenceWarning(true);
        }
      }

      const autoStop = computeAutoStopRemaining(
        currentMs,
        activeSettingsRef.current.autoStopMinutes
      );
      if (autoStop?.shouldStop) {
        finalizeRecording('auto-stop');
      }
    }, 33);
  }, [finalizeRecording, getCurrentElapsedMs, stopTimerLoop]);

  /**
   * Acquires the internal system audio track with minimal friction:
   * 1. Reuses already-connected warm system audio track (zero popup).
   * 2. Uses an OS loopback input device like Windows Stereo Mix / BlackHole / VB-Cable if exposed (zero popup).
   * 3. Falls back to getDisplayMedia defaulting directly to Entire Screen + System Audio,
   *    stopping the video track immediately and keeping the audio track warm for future recordings.
   */
  const acquireSystemAudioTrack = useCallback(async (): Promise<MediaStreamTrack | null> => {
    // 1. Reuse warm track if still live -> instant start, zero picker
    if (systemTrackRef.current && systemTrackRef.current.readyState === 'live') {
      return systemTrackRef.current;
    }

    if (typeof navigator === 'undefined' || !navigator.mediaDevices) {
      setError({
        kind: 'unsupported',
        title: 'System Audio Capture Not Supported',
        message:
          'Your current browser does not support system audio capture. Please use a modern desktop browser such as Chrome, Edge, or Brave.',
      });
      return null;
    }

    // 2. Auto-detect direct OS loopback device (e.g. Windows Stereo Mix, VB-Cable, BlackHole)
    if (
      typeof navigator.mediaDevices.enumerateDevices === 'function' &&
      typeof navigator.mediaDevices.getUserMedia === 'function'
    ) {
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const loopback = findSystemLoopbackDevice(devices);
        if (loopback) {
          const loopbackStream = await navigator.mediaDevices.getUserMedia({
            audio: {
              deviceId: { exact: loopback.deviceId },
              echoCancellation: false,
              noiseSuppression: false,
              autoGainControl: false,
            },
          });
          const track = loopbackStream.getAudioTracks()[0];
          if (track && track.readyState === 'live') {
            systemTrackRef.current = track;
            setSourceLabel(loopback.label);
            setIsSystemSourceReady(true);
            return track;
          }
        }
      } catch {
        // Fall through to getDisplayMedia
      }
    }

    // 3. Fallback to getDisplayMedia with Entire Screen + System Audio prioritized
    if (typeof navigator.mediaDevices.getDisplayMedia !== 'function') {
      setError({
        kind: 'unsupported',
        title: 'System Audio Capture Not Supported',
        message:
          'Your current browser does not support display audio capture. Please use a modern desktop browser such as Chrome, Edge, or Brave.',
      });
      return null;
    }

    let displayStream: MediaStream;
    try {
      const displayOptions: ExtendedDisplayMediaOptions = {
        video: {
          displaySurface: 'monitor',
        } as MediaTrackConstraints,
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
        systemAudio: 'include',
        monitorTypeSurfaces: 'include',
        selfBrowserSurface: 'exclude',
        surfaceSwitching: 'exclude',
        suppressLocalAudioPlayback: false,
      };
      displayStream = await navigator.mediaDevices.getDisplayMedia(displayOptions);
    } catch (err) {
      if (
        err instanceof DOMException &&
        (err.name === 'NotAllowedError' || err.name === 'AbortError')
      ) {
        setError({
          kind: 'permission-denied',
          title: 'System Audio Permission Cancelled',
          message:
            'Browser security requires selecting Entire Screen with "Share with system audio" toggled on once per session. After granting it once, SonicLoop stays connected for instant 1-click recording.',
        });
      } else {
        setError({
          kind: 'unknown',
          title: 'Could Not Start System Audio Capture',
          message:
            err instanceof Error
              ? err.message
              : 'An unexpected browser error prevented system audio capture.',
        });
      }
      return null;
    }

    // Immediately stop and remove all video tracks so ZERO CPU is wasted on video
    displayStream.getVideoTracks().forEach((videoTrack) => {
      videoTrack.stop();
      displayStream.removeTrack(videoTrack);
    });

    const audioTracks = displayStream.getAudioTracks();
    if (audioTracks.length === 0 || audioTracks[0].readyState === 'ended') {
      displayStream.getTracks().forEach((t) => t.stop());
      setError({
        kind: 'no-audio-track',
        title: 'No System Audio Detected',
        message:
          'Turn ON "Share with system audio" at the bottom of the picker dialog once — SonicLoop will then stay connected so future recordings start immediately.',
      });
      return null;
    }

    const audioTrack = audioTracks[0];
    systemTrackRef.current = audioTrack;
    const rawLabel = (audioTrack.label || '').trim();
    const isTechnicalLabel =
      !rawLabel || /MediaStreamAudio|AudioDestinationNode/i.test(rawLabel);
    setSourceLabel(isTechnicalLabel ? 'System Audio' : rawLabel);
    setIsSystemSourceReady(true);

    return audioTrack;
  }, []);

  const startRecording = useCallback(async () => {
    if (statusRef.current !== 'idle') return;

    setError(null);
    updateStatus('requesting');

    const audioTrack = await acquireSystemAudioTrack();
    if (!audioTrack) {
      updateStatus('idle');
      return;
    }

    // Protect recording if user stops sharing or closes the shared source
    audioTrack.onended = () => {
      systemTrackRef.current = null;
      setIsSystemSourceReady(false);
      setSourceLabel(null);
      if (
        !isDiscardingRef.current &&
        !isFinalizingRef.current &&
        (statusRef.current === 'recording' || statusRef.current === 'paused')
      ) {
        finalizeRecording('source-ended');
      }
    };

    const currentSettings = { ...settingsRef.current };
    activeSettingsRef.current = currentSettings;
    usedOutsideAudioRef.current = false;
    webmChunksRef.current = [];
    pcmChunksRef.current = [];
    accumulatedMsRef.current = 0;
    isFinalizingRef.current = false;
    isDiscardingRef.current = false;

    audioTrack.enabled = true;
    const systemOnlyStream = new MediaStream([audioTrack]);
    let recordableStream: MediaStream = systemOnlyStream;

    // Attach a muted <audio> sink to work around Chromium/WebView2 crbug.com/933677
    // where createMediaStreamSource on WASAPI display audio tracks can stall/go silent
    // on wired 3.5mm/USB-C headphone drivers unless an audio element consumes the stream.
    try {
      const sinkAudio = new Audio();
      sinkAudio.muted = true;
      sinkAudio.srcObject = systemOnlyStream;
      void sinkAudio.play().catch(() => {});
      sinkAudioRef.current = sinkAudio;
    } catch {
      // Ignore if Audio element playback is restricted
    }

    // Build Web Audio mixing bus -> AnalyserNode + MediaStreamDestination + optional WAV Worklet
    try {
      // Match hardware sample rate of the captured audio track (wired earphones vs Bluetooth often differ)
      const trackSampleRate =
        typeof audioTrack.getSettings === 'function'
          ? audioTrack.getSettings().sampleRate
          : undefined;

      let audioCtx: AudioContext;
      if (
        typeof trackSampleRate === 'number' &&
        trackSampleRate >= 8000 &&
        trackSampleRate <= 96000
      ) {
        try {
          audioCtx = new AudioContext({ sampleRate: trackSampleRate });
        } catch {
          audioCtx = new AudioContext();
        }
      } else {
        audioCtx = new AudioContext();
      }

      if (audioCtx.state === 'suspended') {
        await audioCtx.resume();
      }

      // Auto-resume if plugging/unplugging wired earphones interrupts the AudioContext clock
      audioCtx.onstatechange = () => {
        if (
          audioContextRef.current === audioCtx &&
          (statusRef.current === 'recording' || statusRef.current === 'paused') &&
          audioCtx.state === 'suspended'
        ) {
          audioCtx.resume().catch(() => {});
        }
      };

      audioContextRef.current = audioCtx;
      pcmSampleRateRef.current = audioCtx.sampleRate;

      const mixBus = audioCtx.createGain();
      mixBus.gain.value = 1;
      mixBusRef.current = mixBus;

      const systemSource = audioCtx.createMediaStreamSource(systemOnlyStream);
      systemSource.connect(mixBus);
      systemSourceRef.current = systemSource;

      // Optional Outside Audio (Microphone) mixed directly into mixBus when toggled ON
      if (currentSettings.includeOutsideAudio) {
        await attachOutsideAudio(audioCtx, mixBus, currentSettings.outsideAudioVolume);
      }

      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.8;
      mixBus.connect(analyser);
      analyserRef.current = analyser;
      timeDomainBufRef.current = new Uint8Array(new ArrayBuffer(analyser.fftSize));
      setAnalyserNode(analyser);

      // Route mixed bus into a MediaStreamDestination so MediaRecorder records both
      // System Audio and (when toggled on/off dynamically) Outside Audio seamlessly!
      const mixDest = audioCtx.createMediaStreamDestination();
      mixBus.connect(mixDest);
      recordableStream = mixDest.stream;

      // For WAV format, capture uncompressed 16-bit PCM chunks off the main thread
      if (currentSettings.format === 'wav') {
        const muteGain = audioCtx.createGain();
        muteGain.gain.value = 0;
        muteGainRef.current = muteGain;

        let workletInitialized = false;
        if (audioCtx.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
          try {
            const workletCode = `
              class SonicLoopPcmProcessor extends AudioWorkletProcessor {
                constructor() {
                  super();
                  this.bufferSize = 4096;
                  this.buffer = new Int16Array(this.bufferSize * 2);
                  this.offset = 0;
                }
                process(inputs) {
                  const input = inputs[0];
                  if (!input || input.length === 0) return true;
                  const left = input[0];
                  const right = input.length > 1 ? input[1] : left;
                  for (let i = 0; i < left.length; i++) {
                    const l = Math.max(-1, Math.min(1, left[i]));
                    const r = Math.max(-1, Math.min(1, right[i]));
                    this.buffer[this.offset++] = l < 0 ? Math.round(l * 0x8000) : Math.round(l * 0x7fff);
                    this.buffer[this.offset++] = r < 0 ? Math.round(r * 0x8000) : Math.round(r * 0x7fff);
                    if (this.offset >= this.buffer.length) {
                      const chunk = this.buffer;
                      this.port.postMessage(chunk, [chunk.buffer]);
                      this.buffer = new Int16Array(this.bufferSize * 2);
                      this.offset = 0;
                    }
                  }
                  return true;
                }
              }
              registerProcessor('sonicloop-pcm-processor', SonicLoopPcmProcessor);
            `;
            const workletBlob = new Blob([workletCode], {
              type: 'application/javascript',
            });
            const workletUrl = URL.createObjectURL(workletBlob);
            workletUrlRef.current = workletUrl;
            await audioCtx.audioWorklet.addModule(workletUrl);

            const workletNode = new AudioWorkletNode(
              audioCtx,
              'sonicloop-pcm-processor',
              { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 2 }
            );
            workletNode.port.onmessage = (event: MessageEvent<Int16Array>) => {
              if (statusRef.current === 'recording' && event.data) {
                pcmChunksRef.current.push(event.data);
              }
            };

            mixBus.connect(workletNode);
            workletNode.connect(muteGain);
            muteGain.connect(audioCtx.destination);
            workletNodeRef.current = workletNode;
            workletInitialized = true;
          } catch {
            workletInitialized = false;
          }
        }

        if (!workletInitialized && typeof audioCtx.createScriptProcessor === 'function') {
          const processor = audioCtx.createScriptProcessor(4096, 2, 2);
          processor.onaudioprocess = (event: AudioProcessingEvent) => {
            if (statusRef.current !== 'recording') return;
            const input = event.inputBuffer;
            const left = input.getChannelData(0);
            const right =
              input.numberOfChannels > 1
                ? input.getChannelData(1)
                : input.getChannelData(0);
            pcmChunksRef.current.push(interleaveFloat32ToInt16(left, right));
          };

          mixBus.connect(processor);
          processor.connect(muteGain);
          muteGain.connect(audioCtx.destination);
          processorRef.current = processor;
        }
      }
    } catch {
      // Fallback to recording the raw system audio stream directly if AudioContext fails
    }

    // Set up MediaRecorder with timeslice = 1000ms for smooth chunked recording
    try {
      const preferredMime = getPreferredWebmMimeType();
      const recorderOptions: MediaRecorderOptions = {
        audioBitsPerSecond: currentSettings.bitrate * 1000,
      };
      if (preferredMime) {
        recorderOptions.mimeType = preferredMime;
      }

      const recorder = new MediaRecorder(recordableStream, recorderOptions);
      recorder.ondataavailable = (event: BlobEvent) => {
        if (!isDiscardingRef.current && event.data && event.data.size > 0) {
          webmChunksRef.current.push(event.data);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start(1000);
    } catch (err) {
      cleanupRecordingGraph();
      updateStatus('idle');
      setError({
        kind: 'unknown',
        title: 'Recorder Initialization Failed',
        message:
          err instanceof Error
            ? err.message
            : 'Unable to initialize MediaRecorder for this audio stream.',
      });
      return;
    }

    segmentStartRef.current = performance.now();
    setElapsedMs(0);
    updateStatus('recording');
    startTimerLoop();
  }, [
    acquireSystemAudioTrack,
    attachOutsideAudio,
    cleanupRecordingGraph,
    finalizeRecording,
    startTimerLoop,
    updateStatus,
  ]);

  const pauseRecording = useCallback(() => {
    if (statusRef.current !== 'recording') return;

    const currentMs = getCurrentElapsedMs();
    accumulatedMsRef.current = currentMs;
    segmentStartRef.current = null;
    setElapsedMs(currentMs);

    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state === 'recording') {
      try {
        recorder.pause();
      } catch {
        // Ignore
      }
    }

    isAudioDetectedRef.current = false;
    setIsAudioDetected(false);
    updateStatus('paused');
    stopTimerLoop();
  }, [getCurrentElapsedMs, stopTimerLoop, updateStatus]);

  const resumeRecording = useCallback(() => {
    if (statusRef.current !== 'paused') return;

    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state === 'paused') {
      try {
        recorder.resume();
      } catch {
        // Ignore
      }
    }

    segmentStartRef.current = performance.now();
    updateStatus('recording');
    startTimerLoop();
  }, [startTimerLoop, updateStatus]);

  const stopRecording = useCallback(() => {
    if (statusRef.current !== 'recording' && statusRef.current !== 'paused') return;
    finalizeRecording('user');
  }, [finalizeRecording]);

  const discardRecording = useCallback(() => {
    if (statusRef.current !== 'recording' && statusRef.current !== 'paused') return;
    isDiscardingRef.current = true;
    isFinalizingRef.current = false;

    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      recorder.onstop = null;
      try {
        recorder.stop();
      } catch {
        // Ignore
      }
    }

    webmChunksRef.current = [];
    pcmChunksRef.current = [];
    accumulatedMsRef.current = 0;
    segmentStartRef.current = null;

    cleanupRecordingGraph();
    setElapsedMs(0);
    updateStatus('idle');
    isDiscardingRef.current = false;
  }, [cleanupRecordingGraph, updateStatus]);

  /**
   * Hot-swaps the system audio track during a live recording (e.g. after plugging
   * in wired earphones mid-recording) without stopping or losing recorded audio.
   */
  const reconnectLiveAudio = useCallback(async () => {
    const audioCtx = audioContextRef.current;
    const mixBus = mixBusRef.current;
    if (
      !audioCtx ||
      !mixBus ||
      (statusRef.current !== 'recording' && statusRef.current !== 'paused')
    ) {
      return;
    }

    // Release old track before requesting fresh capture so acquireSystemAudioTrack binds anew
    const previousTrack = systemTrackRef.current;
    if (previousTrack) {
      previousTrack.onended = null;
      previousTrack.stop();
      systemTrackRef.current = null;
    }

    const freshTrack = await acquireSystemAudioTrack();
    if (!freshTrack) return;

    freshTrack.enabled = true;
    freshTrack.onended = () => {
      systemTrackRef.current = null;
      setIsSystemSourceReady(false);
      setSourceLabel(null);
      if (
        !isDiscardingRef.current &&
        !isFinalizingRef.current &&
        (statusRef.current === 'recording' || statusRef.current === 'paused')
      ) {
        finalizeRecording('source-ended');
      }
    };

    const freshStream = new MediaStream([freshTrack]);

    if (sinkAudioRef.current) {
      try {
        sinkAudioRef.current.pause();
        sinkAudioRef.current.srcObject = freshStream;
        void sinkAudioRef.current.play().catch(() => {});
      } catch {
        // Ignore
      }
    }

    if (systemSourceRef.current) {
      try {
        systemSourceRef.current.disconnect();
      } catch {
        // Ignore
      }
    }

    const nextSource = audioCtx.createMediaStreamSource(freshStream);
    nextSource.connect(mixBus);
    systemSourceRef.current = nextSource;

    if (audioCtx.state === 'suspended') {
      await audioCtx.resume().catch(() => {});
    }

    lastAudioSeenAtRef.current = performance.now();
    silenceWarningRef.current = false;
    setIsSilenceWarning(false);
    onDeviceChangedRef.current?.('System audio reconnected to active output device');
  }, [acquireSystemAudioTrack, finalizeRecording]);

  // Automatically invalidate stale warm tracks when wired earphones / Bluetooth devices change
  useEffect(() => {
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.addEventListener !== 'function'
    ) {
      return;
    }

    const handleDeviceChange = () => {
      if (statusRef.current === 'idle') {
        if (systemTrackRef.current) {
          disconnectSystemSource();
          onDeviceChangedRef.current?.(
            'Audio device changed — system audio will reconnect on next recording'
          );
        }
      } else if (statusRef.current === 'recording' || statusRef.current === 'paused') {
        const ctx = audioContextRef.current;
        if (ctx && ctx.state === 'suspended') {
          ctx.resume().catch(() => {});
        }
      }
    };

    navigator.mediaDevices.addEventListener('devicechange', handleDeviceChange);
    return () => {
      navigator.mediaDevices.removeEventListener('devicechange', handleDeviceChange);
    };
  }, [disconnectSystemSource]);

  const clearError = useCallback(() => {
    setError(null);
  }, []);

  // Ensure complete teardown on unmount
  useEffect(() => {
    return () => {
      isDiscardingRef.current = true;
      cleanupRecordingGraph();
      disconnectSystemSource();
    };
  }, [cleanupRecordingGraph, disconnectSystemSource]);

  return {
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
  };
}
