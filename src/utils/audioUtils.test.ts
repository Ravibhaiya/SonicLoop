import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatTimer,
  formatDurationShort,
  formatDefaultFilename,
  sanitizeFilename,
  formatFileSize,
  analyzeTimeDomainSignal,
  computeAutoStopRemaining,
  encodeWavBuffer,
  interleaveFloat32ToInt16,
  findSystemLoopbackDevice,
  clampVolumePercent,
  parseSavedSettings,
} from './audioUtils';

test('formatTimer renders MM:SS.ms accurately', () => {
  assert.equal(formatTimer(0), '00:00.00');
  assert.equal(formatTimer(-50), '00:00.00');
  assert.equal(formatTimer(65430), '01:05.43');
  assert.equal(formatTimer(3661090), '61:01.09');
});

test('formatDurationShort renders MM:SS cleanly', () => {
  assert.equal(formatDurationShort(0), '00:00');
  assert.equal(formatDurationShort(125000), '02:05');
  assert.equal(formatDurationShort(3599000), '59:59');
});

test('formatDefaultFilename produces Recording_YYYY-MM-DD_HH-MM', () => {
  const sampleDate = new Date(2026, 10, 30, 9, 5); // Nov 30, 2026 09:05
  assert.equal(formatDefaultFilename(sampleDate), 'Recording_2026-11-30_09-05');
});

test('sanitizeFilename strips invalid chars and enforces extension without duplication', () => {
  const wav = sanitizeFilename('  My: Podcast/Mix?.wav  ', 'wav');
  assert.equal(wav.baseName, 'My PodcastMix');
  assert.equal(wav.fullName, 'My PodcastMix.wav');

  const webm = sanitizeFilename('Synth Loop.webm', 'webm');
  assert.equal(webm.baseName, 'Synth Loop');
  assert.equal(webm.fullName, 'Synth Loop.webm');

  const empty = sanitizeFilename('   ...   ', 'wav');
  assert.match(empty.baseName, /^Recording_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}$/);
  assert.ok(empty.fullName.endsWith('.wav'));
});

test('formatFileSize formats bytes, KB, and MB cleanly', () => {
  assert.equal(formatFileSize(512), '512 B');
  assert.equal(formatFileSize(2048), '2.0 KB');
  assert.equal(formatFileSize(2.5 * 1024 * 1024), '2.50 MB');
});

test('analyzeTimeDomainSignal distinguishes silence vs audio with hysteresis', () => {
  const silence = new Uint8Array(256).fill(128);
  const silentRes = analyzeTimeDomainSignal(silence, false);
  assert.equal(silentRes.isAudioDetected, false);
  assert.equal(silentRes.rms, 0);

  const loud = new Uint8Array(256);
  for (let i = 0; i < loud.length; i++) {
    loud[i] = i % 2 === 0 ? 180 : 76;
  }
  const loudRes = analyzeTimeDomainSignal(loud, false);
  assert.equal(loudRes.isAudioDetected, true);
  assert.ok(loudRes.rms > 0.3);

  // Subtle signal between OFF (0.004) and ON (0.008) obeys hysteresis
  const subtle = new Uint8Array(256);
  for (let i = 0; i < subtle.length; i++) {
    subtle[i] = i % 2 === 0 ? 129 : 128; // rms ~ 0.0055
  }
  assert.equal(analyzeTimeDomainSignal(subtle, false).isAudioDetected, false);
  assert.equal(analyzeTimeDomainSignal(subtle, true).isAudioDetected, true);
});

test('computeAutoStopRemaining returns null when Off and triggers when limit reached', () => {
  assert.equal(computeAutoStopRemaining(5000, 0), null);

  const running = computeAutoStopRemaining(60_000, 15);
  assert.deepEqual(running, { remainingMs: 14 * 60_000, shouldStop: false });

  const done = computeAutoStopRemaining(15 * 60_000 + 25, 15);
  assert.deepEqual(done, { remainingMs: 0, shouldStop: true });
});

test('encodeWavBuffer creates a valid 44-byte RIFF/WAVE header and PCM payload', () => {
  const left = new Float32Array([0, 0.5, -0.5, 1.0]);
  const right = new Float32Array([0, -0.5, 0.5, -1.0]);
  const chunk = interleaveFloat32ToInt16(left, right);
  const wav = encodeWavBuffer([chunk], 48000, 2);

  // 44-byte header + 8 Int16 samples * 2 bytes = 60 bytes
  assert.equal(wav.byteLength, 60);
  const view = new DataView(wav);
  const riff = String.fromCharCode(
    view.getUint8(0),
    view.getUint8(1),
    view.getUint8(2),
    view.getUint8(3)
  );
  const wave = String.fromCharCode(
    view.getUint8(8),
    view.getUint8(9),
    view.getUint8(10),
    view.getUint8(11)
  );
  assert.equal(riff, 'RIFF');
  assert.equal(wave, 'WAVE');
  assert.equal(view.getUint16(20, true), 1); // PCM
  assert.equal(view.getUint16(22, true), 2); // Stereo
  assert.equal(view.getUint32(24, true), 48000); // Sample rate
  assert.equal(view.getUint16(34, true), 16); // 16-bit
  assert.equal(view.getUint32(40, true), 16); // Data chunk bytes
});

test('findSystemLoopbackDevice detects virtual loopback routers and skips microphones & Stereo Mix', () => {
  const micsAndStereoMix = [
    { kind: 'audioinput', deviceId: 'default', label: 'Default - Microphone Array (Intel)' },
    { kind: 'audioinput', deviceId: 'mic-1', label: 'USB Condenser Microphone' },
    { kind: 'audioinput', deviceId: 'sm-1', label: 'Stereo Mix (Realtek High Definition Audio)' },
    { kind: 'audiooutput', deviceId: 'spk-1', label: 'Speakers (Realtek Audio)' },
  ];
  assert.equal(findSystemLoopbackDevice(micsAndStereoMix), null);

  const withVbCable = [
    ...micsAndStereoMix,
    { kind: 'audioinput', deviceId: 'vb-1', label: 'CABLE Output (VB-Audio Virtual Cable)' },
  ];
  assert.deepEqual(findSystemLoopbackDevice(withVbCable), {
    deviceId: 'vb-1',
    label: 'CABLE Output (VB-Audio Virtual Cable)',
  });

  const withBlackHole = [
    { kind: 'audioinput', deviceId: 'bh-2ch', label: 'BlackHole 2ch' },
  ];
  assert.deepEqual(findSystemLoopbackDevice(withBlackHole), {
    deviceId: 'bh-2ch',
    label: 'BlackHole 2ch',
  });
});

test('clampVolumePercent bounds percentages to 0..100 integers', () => {
  assert.equal(clampVolumePercent(-20), 0);
  assert.equal(clampVolumePercent(74.6), 75);
  assert.equal(clampVolumePercent(150), 100);
  assert.equal(clampVolumePercent(Number.NaN), 100);
});

test('parseSavedSettings restores valid persisted settings and guards corrupted fields', () => {
  const defaults = {
    format: 'wav' as const,
    bitrate: 192 as const,
    autoStopMinutes: 0 as const,
    includeOutsideAudio: false,
    outsideAudioVolume: 100,
  };

  assert.deepEqual(parseSavedSettings(null, defaults), defaults);
  assert.deepEqual(parseSavedSettings('{invalid json', defaults), defaults);

  const validJson = JSON.stringify({
    format: 'webm',
    bitrate: 320,
    autoStopMinutes: 30,
    includeOutsideAudio: true,
    outsideAudioVolume: 65,
  });
  assert.deepEqual(parseSavedSettings(validJson, defaults), {
    format: 'webm',
    bitrate: 320,
    autoStopMinutes: 30,
    includeOutsideAudio: true,
    outsideAudioVolume: 65,
  });

  // Invalid fields fall back safely while valid ones are preserved
  const partialBad = JSON.stringify({
    format: 'mp3',
    bitrate: 999,
    autoStopMinutes: 15,
    includeOutsideAudio: true,
    outsideAudioVolume: 250,
  });
  assert.deepEqual(parseSavedSettings(partialBad, defaults), {
    format: 'wav',
    bitrate: 192,
    autoStopMinutes: 15,
    includeOutsideAudio: true,
    outsideAudioVolume: 100,
  });
});

