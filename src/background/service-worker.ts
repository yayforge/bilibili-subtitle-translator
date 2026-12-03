import { loadSettings } from '../core/settings';
import type {
  AudioStatusResponse,
  CacheStatsResponse,
  ErrorResponse,
  FetchSubtitleUrlRequest,
  FetchSubtitleUrlResponse,
  LiveSubtitleUpdateMessage,
  OffscreenAudioChunkMessage,
  RecognizeHardsubRequest,
  RecognizeHardsubResponse,
  RuntimeMessage,
  StartAudioTranslationRequest,
  StopAudioTranslationRequest,
  TestProviderRequest,
  TestProviderResponse,
  TranslateBatchRequest,
  TranslateBatchResponse,
} from '../core/types';
import { buildCacheKey, TranslationCache } from './cache';
import {
  recognizeHardsubWithGemini,
  recognizeHardsubWithOpenAI,
  resolveAudioEngine,
  resolveHardsubEngine,
  transcribeAudioWithGemini,
  transcribeAudioWithOpenAIWhisper,
} from './live-engines';
import { getTranslator } from './translators';

const cache = new TranslationCache();
const OFFSCREEN_URL = 'offscreen/offscreen.html';

let activeAudioTabId: number | null = null;
let audioChunkInFlight = false;

async function ensureOffscreenDocument(): Promise<void> {
  const existing = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
  });
  if (existing.length > 0) return;

  await chrome.offscreen.createDocument({
    url: OFFSCREEN_URL,
    reasons: [chrome.offscreen.Reason.USER_MEDIA, chrome.offscreen.Reason.WORKERS],
    justification:
      'Executa OCR local (Tesseract WASM) para legendas queimadas e captura áudio da aba para tradução ao vivo.',
  });
}

async function handleTranslateBatch(
  msg: TranslateBatchRequest
): Promise<TranslateBatchResponse | ErrorResponse> {
  const settings = await loadSettings();
  const providerId = msg.providerId ?? settings.providerId;
  const targetLang = msg.targetLang || settings.targetLang;
  const sourceLang = msg.sourceLang || settings.sourceLangHint || 'auto';

  if (!Array.isArray(msg.texts) || msg.texts.length === 0) {
    return { ok: true, translations: [], cachedCount: 0 };
  }

  const keys = msg.texts.map((text) => buildCacheKey(providerId, targetLang, text));
  const cachedMap = await cache.getMany(keys);

  const result = new Array<string>(msg.texts.length);
  const missingIndices: number[] = [];
  const missingTexts: string[] = [];

  for (let i = 0; i < msg.texts.length; i++) {
    const cachedVal = cachedMap.get(keys[i]);
    if (cachedVal !== undefined) {
      result[i] = cachedVal;
    } else {
      missingIndices.push(i);
      missingTexts.push(msg.texts[i]);
    }
  }

  const cachedCount = msg.texts.length - missingIndices.length;

  if (missingTexts.length > 0) {
    const provider = getTranslator(providerId);
    const translated = await provider.translateBatch(missingTexts, {
      sourceLang,
      targetLang,
      credentials: settings.credentials,
    });

    const toStore: Array<{ key: string; value: string }> = [];
    for (let j = 0; j < missingIndices.length; j++) {
      const idx = missingIndices[j];
      const text = translated[j] ?? msg.texts[idx];
      result[idx] = text;
      toStore.push({ key: keys[idx], value: text });
    }
    await cache.setMany(toStore);
  }

  return {
    ok: true,
    translations: result,
    cachedCount,
  };
}

async function handleTestProvider(
  msg: TestProviderRequest
): Promise<TestProviderResponse | ErrorResponse> {
  const settings = await loadSettings();
  const provider = getTranslator(msg.providerId);
  const sampleInput = '欢迎来到B站，今天我们一起来测试双语字幕！';
  const t0 = Date.now();
  const [sampleOutput] = await provider.translateBatch([sampleInput], {
    sourceLang: 'zh-CN',
    targetLang: msg.targetLang || settings.targetLang,
    credentials: msg.credentials ?? settings.credentials,
  });

  return {
    ok: true,
    sampleInput,
    sampleOutput,
    latencyMs: Date.now() - t0,
  };
}

async function handleFetchSubtitleUrl(
  msg: FetchSubtitleUrlRequest
): Promise<FetchSubtitleUrlResponse | ErrorResponse> {
  const normalizedUrl = msg.url.startsWith('//') ? `https:${msg.url}` : msg.url;
  const parsed = new URL(normalizedUrl);
  const allowedHosts = ['hdslb.com', 'bilibili.com', 'bilibili.tv', 'bstarstatic.com'];
  const isAllowed = allowedHosts.some(
    (domain) => parsed.hostname === domain || parsed.hostname.endsWith(`.${domain}`)
  );

  if (!isAllowed) {
    return { ok: false, error: `Domínio de legenda não permitido: ${parsed.hostname}` };
  }

  const res = await fetch(normalizedUrl, { credentials: 'omit' });
  if (!res.ok) {
    return { ok: false, error: `Falha ao baixar legenda (HTTP ${res.status})` };
  }

  const text = await res.text();
  return {
    ok: true,
    text,
    contentType: res.headers.get('content-type') ?? '',
  };
}

async function handleRecognizeHardsub(
  msg: RecognizeHardsubRequest
): Promise<RecognizeHardsubResponse | ErrorResponse> {
  const settings = await loadSettings();
  const targetLang = msg.targetLang || settings.targetLang;
  const engine = resolveHardsubEngine(msg.engine, settings);

  if (engine === 'gemini') {
    const { original, translated } = await recognizeHardsubWithGemini(
      msg.imageDataUrl,
      targetLang,
      settings.credentials
    );
    return { ok: true, original, translated, engineUsed: 'Gemini Vision' };
  }

  if (engine === 'openai') {
    const { original, translated } = await recognizeHardsubWithOpenAI(
      msg.imageDataUrl,
      targetLang,
      settings.credentials
    );
    return { ok: true, original, translated, engineUsed: 'OpenAI/Ollama Vision' };
  }

  // Local free browser OCR (Tesseract WASM in Offscreen Document) + active text translator
  await ensureOffscreenDocument();
  const ocrResp = (await chrome.runtime.sendMessage({
    target: 'offscreen',
    type: 'OFFSCREEN_OCR_IMAGE',
    imageDataUrl: msg.imageDataUrl,
    ocrLang: msg.ocrLang || settings.live.ocrLang || 'chi_sim',
  })) as { ok: true; text: string } | ErrorResponse | undefined;

  if (!ocrResp || !ocrResp.ok) {
    return {
      ok: false,
      error: ocrResp && !ocrResp.ok ? ocrResp.error : 'Falha no OCR local.',
    };
  }

  const original = ocrResp.text.trim();
  if (!original) {
    return { ok: true, original: '', translated: '', engineUsed: 'OCR Local (Grátis)' };
  }

  const trResp = await handleTranslateBatch({
    type: 'TRANSLATE_BATCH',
    texts: [original],
    sourceLang: 'auto',
    targetLang,
    providerId: settings.providerId,
  });

  if (!trResp.ok) {
    return trResp;
  }

  return {
    ok: true,
    original,
    translated: trResp.translations[0] ?? original,
    engineUsed: 'OCR Local (Grátis)',
  };
}

function getTabMediaStreamId(tabId: number): Promise<string> {
  return new Promise((resolve, reject) => {
    chrome.tabCapture.getMediaStreamId({ targetTabId: tabId }, (streamId) => {
      if (chrome.runtime.lastError || !streamId) {
        reject(
          new Error(
            chrome.runtime.lastError?.message ||
              'Não foi possível iniciar a captura de áudio da aba.'
          )
        );
        return;
      }
      resolve(streamId);
    });
  });
}

async function handleStartAudioTranslation(
  msg: StartAudioTranslationRequest
): Promise<{ ok: true } | ErrorResponse> {
  const settings = await loadSettings();
  const engine = resolveAudioEngine(settings.live.audioEngine, settings);
  if (!engine) {
    return {
      ok: false,
      error:
        'Para Áudio ao Vivo, configure uma chave Gemini (gratuita no Google AI Studio) ou OpenAI/Whisper local nas Opções.',
    };
  }

  const streamId = await getTabMediaStreamId(msg.tabId);
  await ensureOffscreenDocument();

  const startResp = (await chrome.runtime.sendMessage({
    target: 'offscreen',
    type: 'OFFSCREEN_START_AUDIO',
    streamId,
    tabId: msg.tabId,
    chunkDurationMs: (settings.live.audioChunkSeconds || 4) * 1000,
  })) as { ok: true } | ErrorResponse | undefined;

  if (!startResp || !startResp.ok) {
    return {
      ok: false,
      error: startResp && !startResp.ok ? startResp.error : 'Falha ao iniciar captura de áudio.',
    };
  }

  activeAudioTabId = msg.tabId;
  await chrome.tabs
    .sendMessage(msg.tabId, {
      type: 'SET_LIVE_MODE',
      mode: 'audio',
    })
    .catch(() => {});

  return { ok: true };
}

async function handleStopAudioTranslation(
  msg?: StopAudioTranslationRequest
): Promise<{ ok: true }> {
  const prevTab = msg?.tabId ?? activeAudioTabId;
  activeAudioTabId = null;

  const existing = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
  });
  if (existing.length > 0) {
    await chrome.runtime
      .sendMessage({
        target: 'offscreen',
        type: 'OFFSCREEN_STOP_AUDIO',
      })
      .catch(() => {});
  }

  if (prevTab !== null && prevTab !== undefined) {
    await chrome.tabs
      .sendMessage(prevTab, {
        type: 'SET_LIVE_MODE',
        mode: 'cc',
      })
      .catch(() => {});
  }

  return { ok: true };
}

async function handleOffscreenAudioChunk(msg: OffscreenAudioChunkMessage): Promise<void> {
  if (activeAudioTabId === null || msg.tabId !== activeAudioTabId) return;
  if (audioChunkInFlight) return; // Drop backlog chunk so live subtitles stay synced
  audioChunkInFlight = true;

  try {
    const settings = await loadSettings();
    const engine = resolveAudioEngine(settings.live.audioEngine, settings);
    if (!engine) return;

    let original = '';
    let translated = '';

    if (engine === 'gemini') {
      const res = await transcribeAudioWithGemini(
        msg.wavBase64,
        settings.targetLang,
        settings.credentials
      );
      original = res.original;
      translated = res.translated;
    } else {
      original = await transcribeAudioWithOpenAIWhisper(msg.wavBase64, settings.credentials);
      if (original) {
        const tr = await handleTranslateBatch({
          type: 'TRANSLATE_BATCH',
          texts: [original],
          sourceLang: 'auto',
          targetLang: settings.targetLang,
          providerId: settings.providerId,
        });
        translated = tr.ok ? (tr.translations[0] ?? original) : original;
      }
    }

    if (original || translated) {
      const update: LiveSubtitleUpdateMessage = {
        type: 'LIVE_SUBTITLE_UPDATE',
        source: 'audio',
        original,
        translated,
        statusText:
          engine === 'gemini'
            ? `Áudio ao vivo · Gemini (${settings.targetLang})`
            : `Áudio ao vivo · Whisper (${settings.targetLang})`,
      };
      await chrome.tabs.sendMessage(msg.tabId, update).catch(() => {});
    }
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    await chrome.tabs
      .sendMessage(msg.tabId, {
        type: 'LIVE_SUBTITLE_UPDATE',
        source: 'audio',
        original: '',
        translated: '',
        error: errorMsg,
      } satisfies LiveSubtitleUpdateMessage)
      .catch(() => {});
  } finally {
    audioChunkInFlight = false;
  }
}

chrome.tabs.onRemoved.addListener((tabId) => {
  if (tabId === activeAudioTabId) {
    void handleStopAudioTranslation({ type: 'STOP_AUDIO_TRANSLATION', tabId });
  }
});

chrome.runtime.onMessage.addListener((message: RuntimeMessage, _sender, sendResponse) => {
  // Ignore messages addressed exclusively to the offscreen document
  if ('target' in message && message.target === 'offscreen') {
    return false;
  }

  if (message.type === 'OFFSCREEN_AUDIO_CHUNK') {
    void handleOffscreenAudioChunk(message);
    return false;
  }

  const run = async (): Promise<unknown> => {
    try {
      switch (message.type) {
        case 'TRANSLATE_BATCH':
          return await handleTranslateBatch(message);
        case 'TEST_PROVIDER':
          return await handleTestProvider(message);
        case 'FETCH_SUBTITLE_URL':
          return await handleFetchSubtitleUrl(message);
        case 'RECOGNIZE_HARDSUB':
          return await handleRecognizeHardsub(message);
        case 'START_AUDIO_TRANSLATION':
          return await handleStartAudioTranslation(message);
        case 'STOP_AUDIO_TRANSLATION':
          return await handleStopAudioTranslation(message);
        case 'GET_AUDIO_STATUS':
          return {
            ok: true,
            active: activeAudioTabId === message.tabId,
            tabId: activeAudioTabId,
          } satisfies AudioStatusResponse;
        case 'GET_CACHE_STATS': {
          const stats = await cache.getStats();
          return { ok: true, ...stats } satisfies CacheStatsResponse;
        }
        case 'CLEAR_CACHE':
          await cache.clear();
          return { ok: true };
        default:
          return undefined;
      }
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      } satisfies ErrorResponse;
    }
  };

  if (
    message.type === 'TRANSLATE_BATCH' ||
    message.type === 'TEST_PROVIDER' ||
    message.type === 'FETCH_SUBTITLE_URL' ||
    message.type === 'RECOGNIZE_HARDSUB' ||
    message.type === 'START_AUDIO_TRANSLATION' ||
    message.type === 'STOP_AUDIO_TRANSLATION' ||
    message.type === 'GET_AUDIO_STATUS' ||
    message.type === 'GET_CACHE_STATS' ||
    message.type === 'CLEAR_CACHE'
  ) {
    void run().then(sendResponse);
    return true;
  }

  return false;
});
