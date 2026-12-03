import type { HardsubRegion } from '../../core/types';

export interface HardsubReaderCallbacks {
  onRecognizeFrame: (
    imageDataUrl: string
  ) => Promise<{ original: string; translated: string; engineUsed: string }>;
  onResult: (original: string, translated: string, engineUsed: string) => void;
  onStatus?: (message: string) => void;
  onError?: (message: string) => void;
}

const SIG_WIDTH = 96;
const SIG_HEIGHT = 24;
const POLL_INTERVAL_MS = 500;
const CHANGE_THRESHOLD = 0.055; // Normalized mean pixel difference
const MIN_REQUEST_INTERVAL_MS = 1200;

/**
 * Computes a normalized pixel difference (0..1) between two grayscale frame signatures.
 * Exported for unit testing.
 */
export function computeSignatureDiff(a: Uint8Array, b: Uint8Array): number {
  if (a.length === 0 || a.length !== b.length) return 1;
  let totalDiff = 0;
  for (let i = 0; i < a.length; i++) {
    totalDiff += Math.abs(a[i] - b[i]);
  }
  return totalDiff / (a.length * 255);
}

/**
 * Watches the configured subtitle region of an HTMLVideoElement, detects when
 * burned-in subtitle pixels actually change, and dispatches cropped JPEG frames
 * for OCR / Vision recognition without spamming requests on static frames.
 */
export class HardsubReader {
  private readonly callbacks: HardsubReaderCallbacks;
  private video: HTMLVideoElement | null = null;
  private region: HardsubRegion;

  private captureCanvas: HTMLCanvasElement;
  private captureCtx: CanvasRenderingContext2D | null;
  private sigCanvas: HTMLCanvasElement;
  private sigCtx: CanvasRenderingContext2D | null;

  private timer: number | null = null;
  private running = false;
  private inFlight = false;
  private lastSubmittedSig: Uint8Array | null = null;
  private lastSubmitAt = 0;
  private forceNextCapture = false;

  constructor(region: HardsubRegion, callbacks: HardsubReaderCallbacks) {
    this.region = { ...region };
    this.callbacks = callbacks;

    this.captureCanvas = document.createElement('canvas');
    this.captureCtx = this.captureCanvas.getContext('2d', { willReadFrequently: true });

    this.sigCanvas = document.createElement('canvas');
    this.sigCanvas.width = SIG_WIDTH;
    this.sigCanvas.height = SIG_HEIGHT;
    this.sigCtx = this.sigCanvas.getContext('2d', { willReadFrequently: true });
  }

  setRegion(region: HardsubRegion): void {
    this.region = { ...region };
    this.lastSubmittedSig = null;
    this.forceNextCapture = true;
  }

  start(video: HTMLVideoElement): void {
    this.video = video;
    this.lastSubmittedSig = null;
    this.forceNextCapture = true;

    if (this.running) return;
    this.running = true;

    this.timer = window.setInterval(() => {
      void this.tick();
    }, POLL_INTERVAL_MS);

    void this.tick();
  }

  stop(): void {
    this.running = false;
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
    this.lastSubmittedSig = null;
    this.inFlight = false;
  }

  triggerImmediateCapture(): void {
    this.forceNextCapture = true;
    this.lastSubmittedSig = null;
    if (this.running) {
      void this.tick();
    }
  }

  private async tick(): Promise<void> {
    if (!this.running || this.inFlight || !this.video) return;
    if (this.video.readyState < 2 || this.video.videoWidth === 0 || this.video.videoHeight === 0) {
      return;
    }
    if (this.video.paused && !this.forceNextCapture) {
      return;
    }

    const now = Date.now();
    if (!this.forceNextCapture && now - this.lastSubmitAt < MIN_REQUEST_INTERVAL_MS) {
      return;
    }

    const vw = this.video.videoWidth;
    const vh = this.video.videoHeight;

    const sx = Math.max(0, Math.floor((this.region.leftPercent / 100) * vw));
    const sy = Math.max(0, Math.floor((this.region.topPercent / 100) * vh));
    const sw = Math.max(32, Math.min(vw - sx, Math.floor((this.region.widthPercent / 100) * vw)));
    const sh = Math.max(24, Math.min(vh - sy, Math.floor((this.region.heightPercent / 100) * vh)));

    if (!this.sigCtx || !this.captureCtx) return;

    let sig: Uint8Array;
    try {
      this.sigCtx.drawImage(this.video, sx, sy, sw, sh, 0, 0, SIG_WIDTH, SIG_HEIGHT);
      const imgData = this.sigCtx.getImageData(0, 0, SIG_WIDTH, SIG_HEIGHT).data;
      sig = new Uint8Array(SIG_WIDTH * SIG_HEIGHT);
      for (let i = 0, p = 0; i < imgData.length; i += 4, p++) {
        // Luminance grayscale
        sig[p] = (imgData[i] * 77 + imgData[i + 1] * 150 + imgData[i + 2] * 29) >> 8;
      }
    } catch {
      this.callbacks.onError?.('Não foi possível capturar o frame do vídeo (CORS).');
      return;
    }

    if (!this.forceNextCapture && this.lastSubmittedSig) {
      const diff = computeSignatureDiff(sig, this.lastSubmittedSig);
      if (diff < CHANGE_THRESHOLD) {
        return;
      }
    }

    // Scale crop to crisp width (max 768px) for fast OCR / Vision
    const scale = Math.min(1, 768 / sw);
    const outW = Math.max(64, Math.round(sw * scale));
    const outH = Math.max(32, Math.round(sh * scale));
    this.captureCanvas.width = outW;
    this.captureCanvas.height = outH;

    let dataUrl: string;
    try {
      this.captureCtx.drawImage(this.video, sx, sy, sw, sh, 0, 0, outW, outH);
      dataUrl = this.captureCanvas.toDataURL('image/jpeg', 0.82);
    } catch {
      this.callbacks.onError?.('Falha ao codificar frame da legenda.');
      return;
    }

    this.inFlight = true;
    this.forceNextCapture = false;
    this.lastSubmittedSig = sig;
    this.lastSubmitAt = now;
    this.callbacks.onStatus?.('Lendo legenda na tela...');

    try {
      const res = await this.callbacks.onRecognizeFrame(dataUrl);
      if (!this.running) return;
      this.callbacks.onResult(res.original, res.translated, res.engineUsed);
    } catch (err) {
      if (!this.running) return;
      this.callbacks.onError?.(err instanceof Error ? err.message : String(err));
    } finally {
      this.inFlight = false;
    }
  }
}
