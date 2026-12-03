import { createWorker, OEM, type Worker } from 'tesseract.js';
import {
  cleanCjkOcrText,
  computeRms,
  concatFloat32Arrays,
  downsampleAndEncodeWav,
  uint8ArrayToBase64,
} from '../core/audio-wav';
import type {
  OffscreenOcrRequest,
  OffscreenStartAudioRequest,
  OffscreenStopAudioRequest,
} from '../core/types';

// ========================
// 1. Local Tesseract WASM OCR
// ========================
let ocrWorker: Worker | null = null;
let ocrWorkerLang = '';
let ocrInitPromise: Promise<Worker> | null = null;
let ocrQueue: Promise<unknown> = Promise.resolve();

async function getOcrWorker(lang: string): Promise<Worker> {
  if (ocrWorker && ocrWorkerLang === lang) {
    return ocrWorker;
  }
  if (ocrInitPromise && ocrWorkerLang === lang) {
    return ocrInitPromise;
  }

  if (ocrWorker) {
    try {
      await ocrWorker.terminate();
    } catch {
      // Ignore cleanup errors
    }
    ocrWorker = null;
  }

  ocrWorkerLang = lang;
  ocrInitPromise = createWorker(lang, OEM.LSTM_ONLY, {
    workerPath: chrome.runtime.getURL('tesseract/worker.min.js'),
    corePath: chrome.runtime.getURL('tesseract/'),
    langPath: 'https://tessdata.projectnaptha.com/4.0.0_fast',
    workerBlobURL: false,
  })
    .then((worker) => {
      ocrWorker = worker;
      return worker;
    })
    .catch((err) => {
      ocrInitPromise = null;
      ocrWorkerLang = '';
      throw err;
    });

  return ocrInitPromise;
}

async function runOcrSerialized(imageDataUrl: string, ocrLang: string): Promise<string> {
  const run = async () => {
    const worker = await getOcrWorker(ocrLang || 'chi_sim');
    const result = await worker.recognize(imageDataUrl);
    const confidence = result.data.confidence ?? 0;
    const cleaned = cleanCjkOcrText(result.data.text ?? '');
    // Filter pure visual noise with very low OCR confidence
    if (confidence < 32 && cleaned.length < 3) {
      return '';
    }
    return cleaned;
  };

  const next = ocrQueue.then(run, run);
  ocrQueue = next.catch(() => {});
  return next;
}

// ========================
// 2. Live Tab Audio Capture (16kHz Mono WAV + VAD)
// ========================
let activeStream: MediaStream | null = null;
let activeAudioCtx: AudioContext | null = null;
let activeProcessor: ScriptProcessorNode | null = null;
let activeTabId: number | null = null;
let pcmChunks: Float32Array[] = [];
let flushTimer: number | null = null;

function stopAudioCapture(): void {
  if (flushTimer !== null) {
    window.clearInterval(flushTimer);
    flushTimer = null;
  }
  if (activeProcessor) {
    try {
      activeProcessor.disconnect();
    } catch {
      // Ignore
    }
    activeProcessor = null;
  }
  if (activeAudioCtx) {
    void activeAudioCtx.close().catch(() => {});
    activeAudioCtx = null;
  }
  if (activeStream) {
    for (const track of activeStream.getTracks()) {
      track.stop();
    }
    activeStream = null;
  }
  activeTabId = null;
  pcmChunks = [];
}

async function startAudioCapture(req: OffscreenStartAudioRequest): Promise<void> {
  stopAudioCapture();

  const mediaStream = await navigator.mediaDevices.getUserMedia({
    audio: {
      // Chrome MV3 tabCapture constraint shape
      mandatory: {
        chromeMediaSource: 'tab',
        chromeMediaSourceId: req.streamId,
      },
    } as MediaTrackConstraints,
    video: false,
  });

  const audioCtx = new AudioContext();
  const source = audioCtx.createMediaStreamSource(mediaStream);

  // IMPORTANT: keep audio routed to speakers so the user hears the video normally!
  source.connect(audioCtx.destination);

  // Capture raw mono PCM frames via ScriptProcessorNode connected to a muted sink
  const processor = audioCtx.createScriptProcessor(4096, 1, 1);
  const muteGain = audioCtx.createGain();
  muteGain.gain.value = 0;

  source.connect(processor);
  processor.connect(muteGain);
  muteGain.connect(audioCtx.destination);

  activeStream = mediaStream;
  activeAudioCtx = audioCtx;
  activeProcessor = processor;
  activeTabId = req.tabId;
  pcmChunks = [];

  processor.onaudioprocess = (ev) => {
    const input = ev.inputBuffer.getChannelData(0);
    // Copy slice because Web Audio reuses input buffers
    pcmChunks.push(new Float32Array(input));
  };

  // Stop cleanly if the captured tab closes or stream ends
  mediaStream.getAudioTracks().forEach((track) => {
    track.addEventListener('ended', () => {
      stopAudioCapture();
    });
  });

  const intervalMs = Math.max(2500, Math.min(8000, req.chunkDurationMs || 4000));
  flushTimer = window.setInterval(() => {
    if (pcmChunks.length === 0 || !activeAudioCtx || activeTabId === null) return;
    const merged = concatFloat32Arrays(pcmChunks);
    pcmChunks = [];

    const rms = computeRms(merged);
    // Simple Voice Activity Detection: skip silence/background hum
    if (rms < 0.008) return;

    const wavBytes = downsampleAndEncodeWav(merged, activeAudioCtx.sampleRate, 16000);
    const wavBase64 = uint8ArrayToBase64(wavBytes);

    void chrome.runtime.sendMessage({
      type: 'OFFSCREEN_AUDIO_CHUNK',
      tabId: activeTabId,
      wavBase64,
      rms,
    });
  }, intervalMs);
}

chrome.runtime.onMessage.addListener(
  (
    msg: OffscreenOcrRequest | OffscreenStartAudioRequest | OffscreenStopAudioRequest,
    _sender,
    sendResponse
  ) => {
    if (!msg || msg.target !== 'offscreen') return false;

    if (msg.type === 'OFFSCREEN_OCR_IMAGE') {
      void runOcrSerialized(msg.imageDataUrl, msg.ocrLang)
        .then((text) => sendResponse({ ok: true, text }))
        .catch((err) =>
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          })
        );
      return true;
    }

    if (msg.type === 'OFFSCREEN_START_AUDIO') {
      void startAudioCapture(msg)
        .then(() => sendResponse({ ok: true }))
        .catch((err) =>
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          })
        );
      return true;
    }

    if (msg.type === 'OFFSCREEN_STOP_AUDIO') {
      stopAudioCapture();
      sendResponse({ ok: true });
      return false;
    }

    return false;
  }
);
