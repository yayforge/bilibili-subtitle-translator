import { DEFAULT_SETTINGS, loadSettings, saveSettings } from '../core/settings';
import {
  SUPPORTED_TARGET_LANGUAGES,
  type AudioEngine,
  type CacheStatsResponse,
  type DisplayMode,
  type DualOrder,
  type ErrorResponse,
  type HardsubEngine,
  type ProviderId,
  type TestProviderResponse,
  type UserSettings,
} from '../core/types';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const saveBadge = $<HTMLSpanElement>('saveBadge');
const resetBtn = $<HTMLButtonElement>('resetBtn');

const providerIdEl = $<HTMLSelectElement>('providerId');
const targetLangEl = $<HTMLSelectElement>('targetLang');
const geminiApiKeyEl = $<HTMLInputElement>('geminiApiKey');
const geminiModelEl = $<HTMLInputElement>('geminiModel');
const openaiBaseUrlEl = $<HTMLInputElement>('openaiBaseUrl');
const openaiModelEl = $<HTMLInputElement>('openaiModel');
const whisperModelEl = $<HTMLInputElement>('whisperModel');
const openaiApiKeyEl = $<HTMLInputElement>('openaiApiKey');
const deeplApiKeyEl = $<HTMLInputElement>('deeplApiKey');
const customGlossaryEl = $<HTMLTextAreaElement>('customGlossary');
const testProviderBtn = $<HTMLButtonElement>('testProviderBtn');
const testResultEl = $<HTMLDivElement>('testResult');

const hardsubEngineEl = $<HTMLSelectElement>('hardsubEngine');
const ocrLangEl = $<HTMLSelectElement>('ocrLang');
const regionTopEl = $<HTMLInputElement>('regionTop');
const regionTopOut = $<HTMLElement>('regionTopOut');
const regionHeightEl = $<HTMLInputElement>('regionHeight');
const regionHeightOut = $<HTMLElement>('regionHeightOut');
const showCaptureBoxEl = $<HTMLInputElement>('showCaptureBox');
const audioEngineEl = $<HTMLSelectElement>('audioEngine');
const audioChunkSecondsEl = $<HTMLInputElement>('audioChunkSeconds');
const audioChunkOut = $<HTMLElement>('audioChunkOut');

const displayModeEl = $<HTMLSelectElement>('displayMode');
const dualOrderEl = $<HTMLSelectElement>('dualOrder');
const fontSizeEl = $<HTMLInputElement>('fontSize');
const fontSizeOut = $<HTMLElement>('fontSizeOut');
const secondaryScaleEl = $<HTMLInputElement>('secondaryScale');
const secondaryScaleOut = $<HTMLElement>('secondaryScaleOut');
const translatedColorEl = $<HTMLInputElement>('translatedColor');
const originalColorEl = $<HTMLInputElement>('originalColor');
const backgroundColorEl = $<HTMLInputElement>('backgroundColor');
const backgroundOpacityEl = $<HTMLInputElement>('backgroundOpacity');
const bgOpacityOut = $<HTMLElement>('bgOpacityOut');
const bottomOffsetPercentEl = $<HTMLInputElement>('bottomOffsetPercent');
const bottomOffsetOut = $<HTMLElement>('bottomOffsetOut');
const hideNativeSubtitlesEl = $<HTMLInputElement>('hideNativeSubtitles');
const textShadowEl = $<HTMLInputElement>('textShadow');

const previewWrapper = $<HTMLDivElement>('previewWrapper');
const previewCueBox = $<HTMLDivElement>('previewCueBox');
const previewLine1 = $<HTMLSpanElement>('previewLine1');
const previewLine2 = $<HTMLSpanElement>('previewLine2');

const cacheStatsEl = $<HTMLDivElement>('cacheStats');
const clearCacheBtn = $<HTMLButtonElement>('clearCacheBtn');

const providerBoxes = Array.from(document.querySelectorAll<HTMLDivElement>('.provider-box'));

let currentSettings: UserSettings = structuredClone(DEFAULT_SETTINGS);
let badgeTimer: number | null = null;

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16) || 0;
  const g = parseInt(clean.slice(2, 4), 16) || 0;
  const b = parseInt(clean.slice(4, 6), 16) || 0;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function showSavedBadge(): void {
  saveBadge.classList.add('visible');
  if (badgeTimer !== null) window.clearTimeout(badgeTimer);
  badgeTimer = window.setTimeout(() => saveBadge.classList.remove('visible'), 1600);
}

function updateVisibleProviderBox(providerId: ProviderId): void {
  for (const box of providerBoxes) {
    box.classList.toggle('hidden', box.dataset.provider !== providerId);
  }
}

function renderPreview(): void {
  const { style, displayMode } = currentSettings;
  previewWrapper.style.bottom = `${Math.min(60, style.bottomOffsetPercent)}%`;
  previewCueBox.style.backgroundColor = hexToRgba(style.backgroundColor, style.backgroundOpacity);
  previewCueBox.style.textShadow = style.textShadow
    ? '0 1px 3px rgba(0,0,0,0.95), 0 0 8px rgba(0,0,0,0.85)'
    : 'none';

  const sampleTranslated = 'Bem-vindo ao Bilibili! Legendas duplas ativas.';
  const sampleOriginal = '欢迎来到B站！双语字幕已开启。';

  if (displayMode === 'translated') {
    previewLine1.textContent = sampleTranslated;
    previewLine1.style.color = style.translatedColor;
    previewLine1.style.fontSize = `${style.fontSize}px`;
    previewLine2.textContent = '';
  } else if (displayMode === 'original') {
    previewLine1.textContent = sampleOriginal;
    previewLine1.style.color = style.originalColor;
    previewLine1.style.fontSize = `${style.fontSize}px`;
    previewLine2.textContent = '';
  } else if (style.dualOrder === 'translated-first') {
    previewLine1.textContent = sampleTranslated;
    previewLine1.style.color = style.translatedColor;
    previewLine1.style.fontSize = `${style.fontSize}px`;
    previewLine2.textContent = sampleOriginal;
    previewLine2.style.color = style.originalColor;
    previewLine2.style.fontSize = `${Math.round(style.fontSize * style.secondaryScale)}px`;
  } else {
    previewLine1.textContent = sampleOriginal;
    previewLine1.style.color = style.originalColor;
    previewLine1.style.fontSize = `${style.fontSize}px`;
    previewLine2.textContent = sampleTranslated;
    previewLine2.style.color = style.translatedColor;
    previewLine2.style.fontSize = `${Math.round(style.fontSize * style.secondaryScale)}px`;
  }
}

function hydrateForm(s: UserSettings): void {
  providerIdEl.value = s.providerId;
  targetLangEl.value = s.targetLang;
  geminiApiKeyEl.value = s.credentials.geminiApiKey;
  geminiModelEl.value = s.credentials.geminiModel;
  openaiBaseUrlEl.value = s.credentials.openaiBaseUrl;
  openaiModelEl.value = s.credentials.openaiModel;
  whisperModelEl.value = s.credentials.whisperModel;
  openaiApiKeyEl.value = s.credentials.openaiApiKey;
  deeplApiKeyEl.value = s.credentials.deeplApiKey;
  customGlossaryEl.value = s.credentials.customGlossary;

  hardsubEngineEl.value = s.live.hardsubEngine;
  ocrLangEl.value = s.live.ocrLang;
  regionTopEl.value = String(s.live.hardsubRegion.topPercent);
  regionTopOut.textContent = `${s.live.hardsubRegion.topPercent}%`;
  regionHeightEl.value = String(s.live.hardsubRegion.heightPercent);
  regionHeightOut.textContent = `${s.live.hardsubRegion.heightPercent}%`;
  showCaptureBoxEl.checked = s.live.showCaptureBox;
  audioEngineEl.value = s.live.audioEngine;
  audioChunkSecondsEl.value = String(s.live.audioChunkSeconds);
  audioChunkOut.textContent = `${s.live.audioChunkSeconds}s`;

  displayModeEl.value = s.displayMode === 'off' ? 'dual' : s.displayMode;
  dualOrderEl.value = s.style.dualOrder;
  fontSizeEl.value = String(s.style.fontSize);
  fontSizeOut.textContent = `${s.style.fontSize}px`;

  const secPct = Math.round(s.style.secondaryScale * 100);
  secondaryScaleEl.value = String(secPct);
  secondaryScaleOut.textContent = `${secPct}%`;

  translatedColorEl.value = s.style.translatedColor;
  originalColorEl.value = s.style.originalColor;
  backgroundColorEl.value = s.style.backgroundColor;

  const opPct = Math.round(s.style.backgroundOpacity * 100);
  backgroundOpacityEl.value = String(opPct);
  bgOpacityOut.textContent = `${opPct}%`;

  bottomOffsetPercentEl.value = String(s.style.bottomOffsetPercent);
  bottomOffsetOut.textContent = `${s.style.bottomOffsetPercent}%`;

  hideNativeSubtitlesEl.checked = s.style.hideNativeSubtitles;
  textShadowEl.checked = s.style.textShadow;

  updateVisibleProviderBox(s.providerId);
  renderPreview();
}

async function persistFromForm(): Promise<void> {
  currentSettings = {
    ...currentSettings,
    providerId: providerIdEl.value as ProviderId,
    targetLang: targetLangEl.value,
    displayMode: displayModeEl.value as DisplayMode,
    style: {
      ...currentSettings.style,
      dualOrder: dualOrderEl.value as DualOrder,
      fontSize: Number(fontSizeEl.value),
      secondaryScale: Number(secondaryScaleEl.value) / 100,
      translatedColor: translatedColorEl.value,
      originalColor: originalColorEl.value,
      backgroundColor: backgroundColorEl.value,
      backgroundOpacity: Number(backgroundOpacityEl.value) / 100,
      bottomOffsetPercent: Number(bottomOffsetPercentEl.value),
      hideNativeSubtitles: hideNativeSubtitlesEl.checked,
      textShadow: textShadowEl.checked,
    },
    credentials: {
      geminiApiKey: geminiApiKeyEl.value.trim(),
      geminiModel: geminiModelEl.value.trim() || 'gemini-2.5-flash',
      openaiBaseUrl: openaiBaseUrlEl.value.trim() || 'https://api.openai.com/v1',
      openaiModel: openaiModelEl.value.trim() || 'gpt-4o-mini',
      whisperModel: whisperModelEl.value.trim() || 'whisper-1',
      openaiApiKey: openaiApiKeyEl.value.trim(),
      deeplApiKey: deeplApiKeyEl.value.trim(),
      customGlossary: customGlossaryEl.value,
    },
    live: {
      ...currentSettings.live,
      hardsubEngine: hardsubEngineEl.value as HardsubEngine,
      ocrLang: ocrLangEl.value,
      hardsubRegion: {
        ...currentSettings.live.hardsubRegion,
        topPercent: Number(regionTopEl.value),
        heightPercent: Number(regionHeightEl.value),
      },
      showCaptureBox: showCaptureBoxEl.checked,
      audioEngine: audioEngineEl.value as AudioEngine,
      audioChunkSeconds: Number(audioChunkSecondsEl.value),
    },
  };

  fontSizeOut.textContent = `${currentSettings.style.fontSize}px`;
  secondaryScaleOut.textContent = `${Math.round(currentSettings.style.secondaryScale * 100)}%`;
  bgOpacityOut.textContent = `${Math.round(currentSettings.style.backgroundOpacity * 100)}%`;
  bottomOffsetOut.textContent = `${currentSettings.style.bottomOffsetPercent}%`;
  regionTopOut.textContent = `${currentSettings.live.hardsubRegion.topPercent}%`;
  regionHeightOut.textContent = `${currentSettings.live.hardsubRegion.heightPercent}%`;
  audioChunkOut.textContent = `${currentSettings.live.audioChunkSeconds}s`;

  updateVisibleProviderBox(currentSettings.providerId);
  renderPreview();
  await saveSettings(currentSettings);
  showSavedBadge();
}

async function ensureCustomOriginPermissionIfNeeded(): Promise<void> {
  if (currentSettings.providerId !== 'openai') return;
  try {
    const parsed = new URL(currentSettings.credentials.openaiBaseUrl);
    if (parsed.hostname === 'api.openai.com') return;
    const originPattern = `${parsed.protocol}//${parsed.hostname}/*`;
    const has = await chrome.permissions.contains({ origins: [originPattern] });
    if (!has) {
      await chrome.permissions.request({ origins: [originPattern] });
    }
  } catch {
    // Let provider test report URL errors cleanly
  }
}

async function refreshCacheStats(): Promise<void> {
  try {
    const res = (await chrome.runtime.sendMessage({
      type: 'GET_CACHE_STATS',
    })) as CacheStatsResponse | ErrorResponse | undefined;
    if (res && res.ok) {
      const kb = (res.approxBytes / 1024).toFixed(1);
      cacheStatsEl.textContent = `${res.entries} linhas em cache (~${kb} KB)`;
    }
  } catch {
    cacheStatsEl.textContent = 'Estatísticas indisponíveis.';
  }
}

async function init(): Promise<void> {
  targetLangEl.replaceChildren();
  for (const lang of SUPPORTED_TARGET_LANGUAGES) {
    const opt = document.createElement('option');
    opt.value = lang.code;
    opt.textContent = lang.label;
    targetLangEl.appendChild(opt);
  }

  currentSettings = await loadSettings();
  hydrateForm(currentSettings);
  await refreshCacheStats();

  const inputs = [
    providerIdEl,
    targetLangEl,
    geminiApiKeyEl,
    geminiModelEl,
    openaiBaseUrlEl,
    openaiModelEl,
    whisperModelEl,
    openaiApiKeyEl,
    deeplApiKeyEl,
    customGlossaryEl,
    hardsubEngineEl,
    ocrLangEl,
    regionTopEl,
    regionHeightEl,
    showCaptureBoxEl,
    audioEngineEl,
    audioChunkSecondsEl,
    displayModeEl,
    dualOrderEl,
    fontSizeEl,
    secondaryScaleEl,
    translatedColorEl,
    originalColorEl,
    backgroundColorEl,
    backgroundOpacityEl,
    bottomOffsetPercentEl,
    hideNativeSubtitlesEl,
    textShadowEl,
  ];

  for (const el of inputs) {
    const eventName =
      el instanceof HTMLInputElement && (el.type === 'range' || el.type === 'color')
        ? 'input'
        : 'change';
    el.addEventListener(eventName, () => void persistFromForm());
  }

  testProviderBtn.addEventListener('click', async () => {
    await persistFromForm();
    await ensureCustomOriginPermissionIfNeeded();
    testProviderBtn.disabled = true;
    testResultEl.className = 'test-result visible';
    testResultEl.textContent = 'Testando tradução...';

    try {
      const res = (await chrome.runtime.sendMessage({
        type: 'TEST_PROVIDER',
        providerId: currentSettings.providerId,
        targetLang: currentSettings.targetLang,
        credentials: currentSettings.credentials,
      })) as TestProviderResponse | ErrorResponse | undefined;

      if (res && res.ok) {
        testResultEl.className = 'test-result visible ok';
        testResultEl.textContent = `Conexão OK (${res.latencyMs}ms)\nOriginal: ${res.sampleInput}\nTradução: ${res.sampleOutput}`;
      } else {
        testResultEl.className = 'test-result visible err';
        testResultEl.textContent = `Erro: ${res && !res.ok ? res.error : 'Sem resposta.'}`;
      }
    } catch (err) {
      testResultEl.className = 'test-result visible err';
      testResultEl.textContent = `Erro: ${err instanceof Error ? err.message : String(err)}`;
    } finally {
      testProviderBtn.disabled = false;
    }
  });

  clearCacheBtn.addEventListener('click', async () => {
    clearCacheBtn.disabled = true;
    await chrome.runtime.sendMessage({ type: 'CLEAR_CACHE' });
    await refreshCacheStats();
    clearCacheBtn.disabled = false;
    showSavedBadge();
  });

  resetBtn.addEventListener('click', async () => {
    currentSettings = structuredClone(DEFAULT_SETTINGS);
    await saveSettings(currentSettings);
    hydrateForm(currentSettings);
    showSavedBadge();
  });
}

void init();
