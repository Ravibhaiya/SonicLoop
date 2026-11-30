import { useEffect, useRef } from 'react';
import type { RecordingStatus } from '../types/audio';

interface AudioVisualizerProps {
  analyserNode: AnalyserNode | null;
  status: RecordingStatus;
  isAudioDetected: boolean;
}

const BAR_COUNT = 52;

export function AudioVisualizer({
  analyserNode,
  status,
  isAudioDetected,
}: AudioVisualizerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const smoothedBarsRef = useRef<Float32Array>(new Float32Array(BAR_COUNT));

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let freqData: Uint8Array<ArrayBuffer> | null = null;
    if (analyserNode) {
      freqData = new Uint8Array(new ArrayBuffer(analyserNode.frequencyBinCount));
    }

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const resizeCanvas = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const targetW = Math.max(1, Math.floor(rect.width * dpr));
      const targetH = Math.max(1, Math.floor(rect.height * dpr));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      return { width: rect.width, height: rect.height };
    };

    const drawFrame = (timestamp: number) => {
      const { width, height } = resizeCanvas();
      ctx.clearRect(0, 0, width, height);

      const bars = smoothedBarsRef.current;
      const centerY = height / 2;
      const horizontalPad = 12;
      const usableW = Math.max(10, width - horizontalPad * 2);
      const step = usableW / BAR_COUNT;
      const barWidth = Math.max(3, Math.min(8, step * 0.56));
      const maxBarHeight = height * 0.8;
      const minBarHeight = 6;

      // Subtle center baseline
      ctx.save();
      ctx.strokeStyle = 'rgba(184, 174, 201, 0.12)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(horizontalPad, centerY);
      ctx.lineTo(width - horizontalPad, centerY);
      ctx.stroke();
      ctx.restore();

      if (status === 'recording' && analyserNode && freqData) {
        analyserNode.getByteFrequencyData(freqData);
        // Focus on the musical/speech audible spectrum (bins 1..~220)
        const usefulBins = Math.min(freqData.length, 220);

        for (let i = 0; i < BAR_COUNT; i++) {
          // Symmetric mirror mapping for a balanced studio equalizer silhouette
          const distFromCenter = Math.abs(i - (BAR_COUNT - 1) / 2) / ((BAR_COUNT - 1) / 2);
          const binStart = Math.floor(Math.pow(distFromCenter, 1.35) * (usefulBins - 8)) + 1;
          const binEnd = Math.min(usefulBins, binStart + 4);

          let sum = 0;
          for (let b = binStart; b < binEnd; b++) {
            sum += freqData[b];
          }
          const avg = sum / Math.max(1, binEnd - binStart) / 255;

          // Boost low-to-mid dynamics slightly so speech and music feel lively
          const target = Math.min(1, Math.pow(avg, 0.85) * 1.18);
          const smoothing = target > bars[i] ? 0.42 : 0.16;
          bars[i] = bars[i] + (target - bars[i]) * smoothing;
        }
      } else if (status === 'paused') {
        // Softly settle bars into a resting frozen posture
        for (let i = 0; i < BAR_COUNT; i++) {
          bars[i] = bars[i] * 0.92 + 0.08 * 0.1;
        }
      } else {
        // Gentle idle studio resting wave
        const t = prefersReducedMotion ? 0 : timestamp * 0.0014;
        for (let i = 0; i < BAR_COUNT; i++) {
          const norm = i / (BAR_COUNT - 1);
          const envelope = Math.pow(Math.sin(norm * Math.PI), 1.2);
          const wave =
            0.08 +
            envelope * (0.14 + 0.09 * Math.sin(norm * 10 + t) + 0.05 * Math.cos(norm * 5 - t * 0.7));
          bars[i] = bars[i] + (Math.max(0.06, wave) - bars[i]) * 0.12;
        }
      }

      // Create M3 Expressive horizontal gradient: violet -> teal -> coral
      const gradient = ctx.createLinearGradient(horizontalPad, 0, width - horizontalPad, 0);
      if (status === 'recording') {
        gradient.addColorStop(0, '#c5adff');
        gradient.addColorStop(0.5, '#5eead4');
        gradient.addColorStop(1, '#ff8075');
      } else if (status === 'paused') {
        gradient.addColorStop(0, 'rgba(197, 173, 255, 0.45)');
        gradient.addColorStop(0.5, 'rgba(184, 174, 201, 0.4)');
        gradient.addColorStop(1, 'rgba(197, 173, 255, 0.45)');
      } else {
        gradient.addColorStop(0, 'rgba(197, 173, 255, 0.34)');
        gradient.addColorStop(0.5, 'rgba(94, 234, 212, 0.44)');
        gradient.addColorStop(1, 'rgba(197, 173, 255, 0.34)');
      }

      ctx.fillStyle = gradient;

      for (let i = 0; i < BAR_COUNT; i++) {
        const energy = bars[i];
        const barH = Math.max(minBarHeight, energy * maxBarHeight);
        const x = horizontalPad + i * step + (step - barWidth) / 2;
        const y = centerY - barH / 2;
        const radius = barWidth / 2;

        ctx.beginPath();
        ctx.roundRect(x, y, barWidth, barH, radius);
        ctx.fill();
      }

      if (!prefersReducedMotion || status === 'recording') {
        rafId = window.requestAnimationFrame(drawFrame);
      }
    };

    rafId = window.requestAnimationFrame(drawFrame);

    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [analyserNode, status]);

  return (
    <div
      data-testid="audio-visualizer"
      data-status={status}
      data-audio-detected={isAudioDetected ? 'true' : 'false'}
      className="relative w-full h-32 sm:h-36 rounded-[28px] bg-m3-surface-low/90 border border-m3-outline-variant/70 px-3 py-3 overflow-hidden"
    >
      <canvas
        ref={canvasRef}
        aria-label={
          status === 'recording'
            ? isAudioDetected
              ? 'Live audio waveform showing active system sound'
              : 'Live audio waveform waiting for system sound'
            : status === 'paused'
              ? 'Audio waveform paused'
              : 'Idle audio waveform ready to record'
        }
        role="img"
        className="w-full h-full block"
      />
    </div>
  );
}
