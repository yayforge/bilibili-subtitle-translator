import { loadSettings, updateSettings } from '../core/settings';
import {
  SUPPORTED_TARGET_LANGUAGES,
  type DisplayMode,
  type ErrorResponse,
  type ExportSubtitlesResponse,
  type LiveMode,
  type ProviderId,
  type TabSubtitleState,
} from '../core/types';

const enabledToggle = document.getElementById('enabledToggle') as HTMLInputElement;
const statusDot = document.getElementById('statusDot') as HTMLSpanElement;
const statusMsg = document.getElementById('statusMsg') as HTMLSpanElement;
const refreshBtn = document.getElementById('refreshBtn') as HTMLButtonElement;
const progressWrap = document.getElementById('progressWrap') as HTMLDivElement;
const progressBar = document.getElementById('progressBar') as HTMLDivElement;
const videoMeta = document.getElementById('videoMeta') as HTMLDivElement;

const liveModeButtons = Array.from(
  document.querySelectorAll<HTMLButtonElement>('#liveModeSegmented button')
);
const captureBoxToggleWrap = document.getElementById('captureBoxToggleWrap') as HTMLLabelElement;
const showCaptureBoxToggle = document.getElementById('showCaptureBoxToggle') as HTMLInputElement;
const liveErrorNote = document.getElementById('liveErrorNote') as HTMLParagraphElement;

const trackField = document.getElementById('trackField') as HTMLDivElement;
const trackSelect = document.getElementById('trackSelect') as HTMLSelectElement;
const targetLangSelect = document.getElementById('targetLangSelect') as HTMLSelectElement;
const providerSelect = document.getElementById('providerSelect') as HTMLSelectElement;
const modeButtons = Array.from(
  document.querySelectorAll<HTMLButtonElement>('#modeSegmented button')
);
const fontSizeRange = document.getElementById('fontSizeRange') as HTMLInputElement;
const fontSizeVal = document.getElementById('fontSizeVal') as HTMLSpanElement;
const bgOpacityRange = document.getElementById('bgOpacityRange') as HTMLInputElement;
const bgOpacityVal = document.getElementById('bgOpacityVal') as HTMLSpanElement;
const exportSrtBtn = document.getElementById('exportSrtBtn') as HTMLButtonElement;
const exportVttBtn = document.getElementById('exportVttBtn') as HTMLButtonElement;
const openOptionsBtn = document.getElementById('openOptionsBtn') as HTMLButtonElement;

let activeTabId: number | null = null;
let currentDisplayMode: DisplayMode = 'dual';
let currentLiveMode: LiveMode = 'cc';

function populateLanguages(): void {
  targetLangSelect.replaceChildren();
  for (const lang of SUPPORTED_TARGET_LANGUAGES) {
    const opt = document.createElement('option');
    opt.value = lang.code;
    opt.textContent = lang.label;
    targetLangSelect.appendChild(opt);
  }
}

function setActiveModeUI(mode: DisplayMode): void {
  currentDisplayMode = mode;
  for (const btn of modeButtons) {
    btn.classList.toggle('active', btn.dataset.mode === mode);
  }
}

function setLiveModeUI(mode: LiveMode): void {
  currentLiveMode = mode;
  for (const btn of liveModeButtons) {
    btn.classList.toggle('active', btn.dataset.live === mode);
  }
  captureBoxToggleWrap.classList.toggle('hidden', mode !== 'hardsub');
  trackField.classList.toggle('hidden', mode !== 'cc');
}

function showLiveError(msg: string | null): void {
  if (!msg) {
    liveErrorNote.classList.add('hidden');
    liveErrorNote.textContent = '';
  } else {
    liveErrorNote.classList.remove('hidden');
    liveErrorNote.textContent = msg;
  }
}

function renderTabState(state: TabSubtitleState): void {
  statusMsg.textContent = state.statusMessage;
  statusDot.className = 'status-dot';
  if (state.status === 'ready') statusDot.classList.add('ready');
  else if (state.status === 'live-hardsub' || state.status === 'live-audio') {
    statusDot.classList.add('live');
  } else if (
    state.status === 'translating' ||
    state.status === 'loading-track' ||
    state.status === 'detecting'
  ) {
    statusDot.classList.add('translating');
  } else if (state.status === 'no-subtitles' || state.status === 'login-required') {
    statusDot.classList.add('warning');
  } else if (state.status === 'error') {
    statusDot.classList.add('error');
  }

  setLiveModeUI(state.liveMode);

  if (state.totalCues > 0 && state.liveMode === 'cc') {
    const pct = Math.min(100, Math.round((state.translatedCues / state.totalCues) * 100));
    progressWrap.classList.remove('hidden');
    progressBar.style.width = `${pct}%`;
  } else {
    progressWrap.classList.add('hidden');
  }

  if (state.videoContext?.videoId) {
    videoMeta.classList.remove('hidden');
    videoMeta.textContent = `${state.site} · ${state.videoContext.videoId}${
      state.videoContext.title ? ` · ${state.videoContext.title}` : ''
    }`;
  } else {
    videoMeta.classList.add('hidden');
  }

  trackSelect.replaceChildren();
  if (state.tracks.length === 0) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = 'Nenhuma faixa CC/IA encontrada';
    trackSelect.appendChild(opt);
    trackSelect.disabled = true;
  } else {
    for (const track of state.tracks) {
      const opt = document.createElement('option');
      opt.value = track.id;
      opt.textContent = `${track.label} (${track.lang})${track.isAiGenerated ? ' · IA' : ''}`;
      trackSelect.appendChild(opt);
    }
    trackSelect.disabled = false;
    if (state.activeTrackId) {
      trackSelect.value = state.activeTrackId;
    }
  }

  const canExport = state.totalCues > 0;
  exportSrtBtn.disabled = !canExport;
  exportVttBtn.disabled = !canExport;
}

async function queryActiveTabState(): Promise<void> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  activeTabId = tab?.id ?? null;

  const url = tab?.url ?? '';
  const isBilibili = url.includes('bilibili.com') || url.includes('bilibili.tv');
  if (!activeTabId || !isBilibili) {
    statusDot.className = 'status-dot';
    statusMsg.textContent = 'Abra um vídeo no bilibili.com ou bilibili.tv';
    trackSelect.disabled = true;
    exportSrtBtn.disabled = true;
    exportVttBtn.disabled = true;
    for (const btn of liveModeButtons) btn.disabled = true;
    return;
  }

  for (const btn of liveModeButtons) btn.disabled = false;

  try {
    const res = (await chrome.tabs.sendMessage(activeTabId, {
      type: 'GET_TAB_STATE',
    })) as { ok: true; state: TabSubtitleState } | undefined;
    if (res?.ok && res.state) {
      renderTabState(res.state);
    }
  } catch {
    statusDot.className = 'status-dot warning';
    statusMsg.textContent = 'Recarregue a aba do Bilibili para ativar a extensão';
  }
}

async function switchLiveMode(targetMode: LiveMode): Promise<void> {
  if (!activeTabId) return;
  showLiveError(null);

  if (targetMode === 'audio') {
    const res = (await chrome.runtime.sendMessage({
      type: 'START_AUDIO_TRANSLATION',
      tabId: activeTabId,
    })) as { ok: true } | ErrorResponse | undefined;

    if (!res || !res.ok) {
      showLiveError(
        res && !res.ok ? res.error : 'Não foi possível iniciar a captura de áudio da aba.'
      );
      return;
    }
    setLiveModeUI('audio');
    window.setTimeout(() => void queryActiveTabState(), 350);
    return;
  }

  if (currentLiveMode === 'audio') {
    await chrome.runtime
      .sendMessage({ type: 'STOP_AUDIO_TRANSLATION', tabId: activeTabId })
      .catch(() => {});
  }

  await chrome.tabs.sendMessage(activeTabId, {
    type: 'SET_LIVE_MODE',
    mode: targetMode,
  });
  setLiveModeUI(targetMode);
  window.setTimeout(() => void queryActiveTabState(), 350);
}

async function exportSubtitles(format: 'srt' | 'vtt'): Promise<void> {
  if (!activeTabId) return;
  const mode = currentDisplayMode === 'off' ? 'dual' : currentDisplayMode;
  const res = (await chrome.tabs.sendMessage(activeTabId, {
    type: 'EXPORT_SUBTITLES',
    format,
    mode,
  })) as ExportSubtitlesResponse | ErrorResponse | undefined;

  if (!res || !res.ok) {
    statusMsg.textContent = res && !res.ok ? res.error : 'Erro ao exportar legenda.';
    return;
  }

  const blob = new Blob([res.content], { type: 'text/plain;charset=utf-8' });
  const blobUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = blobUrl;
  a.download = res.filename;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1500);
}

async function init(): Promise<void> {
  populateLanguages();
  const settings = await loadSettings();

  enabledToggle.checked = settings.enabled;
  targetLangSelect.value = settings.targetLang;
  providerSelect.value = settings.providerId;
  showCaptureBoxToggle.checked = settings.live.showCaptureBox;
  setActiveModeUI(settings.displayMode);
  setLiveModeUI('cc');

  fontSizeRange.value = String(settings.style.fontSize);
  fontSizeVal.textContent = `${settings.style.fontSize}px`;

  const opacityPct = Math.round(settings.style.backgroundOpacity * 100);
  bgOpacityRange.value = String(opacityPct);
  bgOpacityVal.textContent = `${opacityPct}%`;

  enabledToggle.addEventListener('change', () => {
    void updateSettings({ enabled: enabledToggle.checked });
  });

  showCaptureBoxToggle.addEventListener('change', () => {
    void updateSettings({ live: { showCaptureBox: showCaptureBoxToggle.checked } });
  });

  for (const btn of liveModeButtons) {
    btn.addEventListener('click', () => {
      const target = btn.dataset.live as LiveMode;
      void switchLiveMode(target);
    });
  }

  targetLangSelect.addEventListener('change', () => {
    void updateSettings({ targetLang: targetLangSelect.value });
  });

  providerSelect.addEventListener('change', () => {
    void updateSettings({ providerId: providerSelect.value as ProviderId });
  });

  for (const btn of modeButtons) {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.mode as DisplayMode;
      setActiveModeUI(mode);
      void updateSettings({ displayMode: mode });
    });
  }

  fontSizeRange.addEventListener('input', () => {
    const val = Number(fontSizeRange.value);
    fontSizeVal.textContent = `${val}px`;
    void updateSettings({ style: { fontSize: val } });
  });

  bgOpacityRange.addEventListener('input', () => {
    const pct = Number(bgOpacityRange.value);
    bgOpacityVal.textContent = `${pct}%`;
    void updateSettings({ style: { backgroundOpacity: pct / 100 } });
  });

  trackSelect.addEventListener('change', async () => {
    if (!activeTabId || !trackSelect.value) return;
    await chrome.tabs.sendMessage(activeTabId, {
      type: 'SELECT_TRACK',
      trackId: trackSelect.value,
    });
    window.setTimeout(() => void queryActiveTabState(), 500);
  });

  refreshBtn.addEventListener('click', async () => {
    if (!activeTabId) return;
    statusMsg.textContent = 'Atualizando legendas...';
    await chrome.tabs.sendMessage(activeTabId, { type: 'REFRESH_SUBTITLES' });
    window.setTimeout(() => void queryActiveTabState(), 900);
  });

  exportSrtBtn.addEventListener('click', () => void exportSubtitles('srt'));
  exportVttBtn.addEventListener('click', () => void exportSubtitles('vtt'));
  openOptionsBtn.addEventListener('click', () => chrome.runtime.openOptionsPage());

  await queryActiveTabState();
  window.setInterval(() => void queryActiveTabState(), 1800);
}

void init();
