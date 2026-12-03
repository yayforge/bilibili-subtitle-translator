import { findActiveCues } from '../core/cue-sync';
import { exportToSrt, exportToVtt } from '../core/parsers/subtitle-parser';
import { loadSettings, onSettingsChanged, updateSettings } from '../core/settings';
import { TranslationScheduler } from '../core/translation-scheduler';
import type {
  BilibiliSite,
  DisplayMode,
  ErrorResponse,
  ExportSubtitlesResponse,
  LiveMode,
  RecognizeHardsubResponse,
  RuntimeMessage,
  SubtitleCue,
  SubtitleSourceProvider,
  SubtitleStatusKind,
  SubtitleTrack,
  TabSubtitleState,
  TranslateBatchResponse,
  UserSettings,
  VideoContext,
} from '../core/types';
import { HardsubReader } from './hardsub/hardsub-reader';
import { SubtitleOverlay } from './overlay/subtitle-overlay';
import { BilibiliComProvider } from './providers/bilibili-com';
import { BilibiliTvProvider } from './providers/bilibili-tv';
import { PageNetworkBridge } from './providers/bridge';
import { NativeDomSubtitleObserver } from './providers/dom-observer';

function detectSite(): BilibiliSite | null {
  const host = window.location.hostname.toLowerCase();
  if (host === 'bilibili.com' || host.endsWith('.bilibili.com')) return 'bilibili.com';
  if (host === 'bilibili.tv' || host.endsWith('.bilibili.tv')) return 'bilibili.tv';
  return null;
}

class BilibiliSubtitleController {
  private readonly site: BilibiliSite;
  private readonly bridge = new PageNetworkBridge();
  private readonly provider: SubtitleSourceProvider;
  private readonly comProvider: BilibiliComProvider | null = null;
  private readonly domObserver = new NativeDomSubtitleObserver();

  private settings!: UserSettings;
  private overlay!: SubtitleOverlay;
  private scheduler!: TranslationScheduler;
  private hardsubReader!: HardsubReader;

  private liveMode: LiveMode = 'cc';
  private videoContext: VideoContext | null = null;
  private tracks: SubtitleTrack[] = [];
  private activeTrackId: string | null = null;
  private cues: SubtitleCue[] = [];
  private liveCue: SubtitleCue | null = null;
  private status: SubtitleStatusKind = 'idle';
  private statusMessage = 'Aguardando vídeo...';

  private videoElement: HTMLVideoElement | null = null;
  private rafId: number | null = null;
  private lastUrl = window.location.href;
  private lastRenderedKey = '';
  private lastPriorityReportSec = -10;
  private loadGeneration = 0;

  constructor(site: BilibiliSite) {
    this.site = site;
    if (site === 'bilibili.com') {
      this.comProvider = new BilibiliComProvider(this.bridge);
      this.provider = this.comProvider;
    } else {
      this.provider = new BilibiliTvProvider(this.bridge);
    }
  }

  async init(): Promise<void> {
    this.settings = await loadSettings();

    this.overlay = new SubtitleOverlay(this.settings.style, {
      onToggleEnabled: () => {
        void updateSettings({ enabled: !this.settings.enabled });
      },
      onCycleMode: () => {
        const order: DisplayMode[] = ['dual', 'translated', 'original'];
        const idx = order.indexOf(this.settings.displayMode);
        const next = order[(idx + 1) % order.length];
        void updateSettings({ displayMode: next });
      },
      onToggleHardsub: () => {
        this.setLiveMode(this.liveMode === 'hardsub' ? 'cc' : 'hardsub');
      },
      onPositionChanged: (bottomOffsetPercent) => {
        void updateSettings({ style: { bottomOffsetPercent } });
      },
      onRefresh: () => {
        if (this.liveMode === 'hardsub') {
          this.hardsubReader.triggerImmediateCapture();
        } else {
          void this.detectAndLoadForCurrentPage(true);
        }
      },
    });

    this.scheduler = new TranslationScheduler({
      batchSize: 18,
      maxBatchChars: 1600,
      translateBatch: async (texts) => this.requestTranslation(texts),
      onProgress: (translated, total) => {
        if (total === 0 || this.liveMode !== 'cc') return;
        if (translated < total) {
          this.setStatus('translating', `Traduzindo ${translated}/${total}...`);
        } else {
          this.setStatus('ready', `Legenda pronta (${this.settings.targetLang})`);
        }
      },
      onCuesUpdated: () => {
        this.lastRenderedKey = '';
        this.renderFrame();
      },
      onError: (err) => {
        if (this.liveMode === 'cc') {
          this.setStatus('error', `Erro: ${err.message.slice(0, 60)}`);
        }
      },
    });

    this.hardsubReader = new HardsubReader(this.settings.live.hardsubRegion, {
      onRecognizeFrame: async (imageDataUrl) => {
        const resp = (await chrome.runtime.sendMessage({
          type: 'RECOGNIZE_HARDSUB',
          imageDataUrl,
          targetLang: this.settings.targetLang,
          engine: this.settings.live.hardsubEngine,
          ocrLang: this.settings.live.ocrLang,
        })) as RecognizeHardsubResponse | ErrorResponse | undefined;

        if (!resp || !resp.ok) {
          throw new Error(
            resp && !resp.ok ? resp.error : 'Sem resposta do motor de leitura de tela.'
          );
        }
        return resp;
      },
      onResult: (original, translated, engineUsed) => {
        if (this.liveMode !== 'hardsub') return;
        if (!original && !translated) {
          this.liveCue = null;
          this.overlay.renderCues([]);
          this.setStatus('live-hardsub', `Hardsub (${engineUsed}) · aguardando fala`);
          return;
        }
        this.liveCue = {
          id: Date.now(),
          start: 0,
          end: Number.MAX_SAFE_INTEGER,
          original,
          translated,
        };
        this.overlay.renderCues([this.liveCue]);
        this.setStatus('live-hardsub', `Hardsub · ${engineUsed} (${this.settings.targetLang})`);
      },
      onStatus: (msg) => {
        if (this.liveMode === 'hardsub' && !this.liveCue) {
          this.setStatus('translating', msg);
        }
      },
      onError: (msg) => {
        if (this.liveMode === 'hardsub') {
          this.setStatus('error', `Hardsub: ${msg.slice(0, 64)}`);
        }
      },
    });

    onSettingsChanged((next) => this.handleSettingsChanged(next));
    this.setupKeyboardShortcuts();
    this.setupMessageListener();

    this.provider.start((context, interceptedTracks) => {
      this.videoContext = context;
      if (this.liveMode === 'cc') {
        this.handleTracksDiscovered(interceptedTracks);
      }
    });

    this.domObserver.start((nativeText) => {
      if (this.liveMode !== 'cc' || this.cues.length > 0) return;
      if (!nativeText) {
        this.liveCue = null;
        this.overlay.renderCues([]);
        return;
      }
      void this.translateNativeDomLine(nativeText);
    });

    this.attachVideoWatcher();
    this.startSyncLoop();
    void this.detectAndLoadForCurrentPage(false);
  }

  private async translateNativeDomLine(nativeText: string): Promise<void> {
    try {
      const [translated] = await this.requestTranslation([nativeText]);
      if (this.liveMode !== 'cc' || this.cues.length > 0) return;
      this.liveCue = {
        id: Date.now(),
        start: 0,
        end: Number.MAX_SAFE_INTEGER,
        original: nativeText,
        translated,
      };
      this.setStatus('ready', `CC Nativa (${this.settings.targetLang})`);
      this.overlay.renderCues([this.liveCue]);
    } catch {
      // Ignore transient DOM translation errors
    }
  }

  private setLiveMode(mode: LiveMode): void {
    if (this.liveMode === mode && mode !== 'hardsub') return;

    // Stop previous live mode if needed
    if (this.liveMode === 'hardsub' && mode !== 'hardsub') {
      this.hardsubReader.stop();
    }
    if (this.liveMode === 'audio' && mode !== 'audio') {
      void chrome.runtime.sendMessage({ type: 'STOP_AUDIO_TRANSLATION' }).catch(() => {});
    }

    this.liveMode = mode;
    this.liveCue = null;
    this.lastRenderedKey = '';
    this.syncOverlayConfig();

    if (mode === 'hardsub') {
      this.scheduler.cancel();
      this.attachCurrentVideo();
      if (!this.videoElement) {
        this.setStatus('error', 'Nenhum vídeo ativo encontrado na página.');
        return;
      }
      this.setStatus('live-hardsub', 'Hardsub ativo · lendo legenda na tela...');
      this.hardsubReader.start(this.videoElement);
    } else if (mode === 'audio') {
      this.scheduler.cancel();
      this.setStatus('live-audio', 'Áudio ao vivo ativo · ouvindo fala...');
    } else {
      // Back to CC/AI mode
      this.overlay.renderCues([]);
      if (this.cues.length > 0) {
        this.setStatus('ready', `Legenda pronta (${this.settings.targetLang})`);
        this.renderFrame();
      } else {
        void this.detectAndLoadForCurrentPage(false);
      }
    }
  }

  private syncOverlayConfig(): void {
    this.overlay.updateSettings(
      this.settings.style,
      this.settings.displayMode,
      this.settings.enabled,
      this.cues.length > 0,
      this.liveMode,
      this.settings.live.hardsubRegion,
      this.settings.live.showCaptureBox
    );
  }

  private async handleSettingsChanged(next: UserSettings): Promise<void> {
    const needsRetranslate =
      next.targetLang !== this.settings.targetLang ||
      next.providerId !== this.settings.providerId ||
      next.sourceLangHint !== this.settings.sourceLangHint;

    const regionChanged =
      JSON.stringify(next.live.hardsubRegion) !==
        JSON.stringify(this.settings.live.hardsubRegion) ||
      next.live.hardsubEngine !== this.settings.live.hardsubEngine ||
      next.live.ocrLang !== this.settings.live.ocrLang;

    this.settings = next;
    this.hardsubReader.setRegion(next.live.hardsubRegion);
    this.syncOverlayConfig();

    if (this.liveMode === 'hardsub') {
      if (regionChanged || needsRetranslate) {
        this.hardsubReader.triggerImmediateCapture();
      }
      return;
    }

    if (this.liveMode === 'audio') {
      if (this.liveCue) this.overlay.renderCues([this.liveCue]);
      return;
    }

    if (needsRetranslate && this.cues.length > 0) {
      for (const cue of this.cues) {
        cue.translated = undefined;
      }
      this.lastRenderedKey = '';
      this.setStatus('translating', `Retraduzindo para ${next.targetLang}...`);
      this.scheduler.setCues(this.cues, this.videoElement?.currentTime ?? 0);
    } else {
      this.lastRenderedKey = '';
      this.renderFrame();
    }
  }

  private async detectAndLoadForCurrentPage(forceRefresh: boolean): Promise<void> {
    if (this.liveMode !== 'cc') return;

    const gen = ++this.loadGeneration;
    this.lastUrl = window.location.href;
    this.attachCurrentVideo();

    if (!this.isWatchPage()) {
      this.tracks = [];
      this.cues = [];
      this.activeTrackId = null;
      this.scheduler.cancel();
      this.setStatus('idle', 'Abra um vídeo no Bilibili');
      this.overlay.renderCues([]);
      return;
    }

    if (!this.videoContext && this.comProvider) {
      this.videoContext = this.comProvider.parseUrlContext();
    }

    if (forceRefresh) {
      this.tracks = [];
      this.activeTrackId = null;
      this.cues = [];
      this.scheduler.cancel();
    }

    this.setStatus('detecting', 'Buscando legendas...');

    if (!forceRefresh) {
      await new Promise((r) => window.setTimeout(r, 900));
      if (gen !== this.loadGeneration || this.liveMode !== 'cc') return;
      if (this.tracks.length > 0 && this.cues.length > 0) return;
    }

    try {
      const fetchedTracks = await this.provider.refresh();
      if (gen !== this.loadGeneration || this.liveMode !== 'cc') return;
      this.handleTracksDiscovered(fetchedTracks);
    } catch (err) {
      if (gen !== this.loadGeneration || this.liveMode !== 'cc') return;
      const msg = err instanceof Error ? err.message : String(err);
      this.setStatus('error', `Falha ao buscar legendas: ${msg.slice(0, 60)}`);
    }
  }

  private handleTracksDiscovered(tracks: SubtitleTrack[]): void {
    this.tracks = tracks;

    if (tracks.length === 0) {
      this.cues = [];
      this.activeTrackId = null;
      this.scheduler.cancel();
      this.overlay.renderCues([]);

      if (this.comProvider && !this.comProvider.hasUserSession()) {
        this.setStatus(
          'login-required',
          'Faça login no Bilibili (ou clique "Ler Tela" para Hardsub)'
        );
      } else {
        this.setStatus('no-subtitles', 'Sem CC/IA · clique "Ler Tela" ou use Áudio');
      }
      this.syncOverlayConfig();
      return;
    }

    const existing = tracks.find((t) => t.id === this.activeTrackId);
    const chosen = existing ?? tracks[0];
    if (chosen.id === this.activeTrackId && this.cues.length > 0) {
      return;
    }

    void this.loadTrack(chosen);
  }

  private async loadTrack(track: SubtitleTrack): Promise<void> {
    const gen = ++this.loadGeneration;
    this.activeTrackId = track.id;
    this.scheduler.cancel();
    this.setStatus('loading-track', `Carregando faixa: ${track.label}`);

    try {
      const parsedCues = await this.provider.fetchTrackCues(track);
      if (gen !== this.loadGeneration || this.liveMode !== 'cc') return;

      this.cues = parsedCues;
      this.lastRenderedKey = '';
      this.syncOverlayConfig();

      if (parsedCues.length === 0) {
        this.setStatus('no-subtitles', 'Faixa de legenda vazia · tente "Ler Tela"');
        return;
      }

      const sameLang = this.isSameLanguage(track.lang, this.settings.targetLang);
      if (sameLang) {
        for (const c of this.cues) {
          c.translated = c.original;
        }
        this.setStatus('ready', `Legenda original (${track.label})`);
        this.renderFrame();
        return;
      }

      this.setStatus('translating', `Traduzindo 0/${parsedCues.length}...`);
      this.scheduler.setCues(this.cues, this.videoElement?.currentTime ?? 0);
      this.renderFrame();
    } catch (err) {
      if (gen !== this.loadGeneration) return;
      const msg = err instanceof Error ? err.message : String(err);
      this.setStatus('error', `Erro ao carregar legenda: ${msg.slice(0, 60)}`);
    }
  }

  private async requestTranslation(texts: string[]): Promise<string[]> {
    const activeTrack = this.tracks.find((t) => t.id === this.activeTrackId);
    const sourceLang =
      this.settings.sourceLangHint !== 'auto'
        ? this.settings.sourceLangHint
        : activeTrack?.lang || 'auto';

    const response = (await chrome.runtime.sendMessage({
      type: 'TRANSLATE_BATCH',
      texts,
      sourceLang,
      targetLang: this.settings.targetLang,
      providerId: this.settings.providerId,
    })) as TranslateBatchResponse | ErrorResponse | undefined;

    if (!response || !response.ok) {
      throw new Error(response && !response.ok ? response.error : 'Sem resposta do Service Worker.');
    }

    return response.translations;
  }

  private isSameLanguage(trackLang: string, targetLang: string): boolean {
    const a = trackLang.toLowerCase().replace(/^ai-/, '').split('-')[0];
    const b = targetLang.toLowerCase().split('-')[0];
    return a === b;
  }

  private isWatchPage(): boolean {
    const path = window.location.pathname;
    if (this.site === 'bilibili.com') {
      return path.includes('/video/') || path.includes('/bangumi/play/') || path.includes('/list/');
    }
    return path.includes('/play/') || path.includes('/video/');
  }

  private attachVideoWatcher(): void {
    const onUrlMaybeChanged = () => {
      if (window.location.href !== this.lastUrl) {
        this.lastUrl = window.location.href;
        this.tracks = [];
        this.activeTrackId = null;
        this.cues = [];
        this.liveCue = null;
        this.scheduler.cancel();
        if (this.liveMode === 'hardsub') {
          this.hardsubReader.triggerImmediateCapture();
        } else if (this.liveMode === 'cc') {
          void this.detectAndLoadForCurrentPage(false);
        }
      }
      this.attachCurrentVideo();
    };

    window.addEventListener('popstate', onUrlMaybeChanged);
    window.setInterval(onUrlMaybeChanged, 1200);

    const domObserver = new MutationObserver(() => {
      if (!this.videoElement || !document.contains(this.videoElement)) {
        this.attachCurrentVideo();
      }
    });
    domObserver.observe(document.documentElement, { childList: true, subtree: true });
  }

  private attachCurrentVideo(): void {
    const candidate = document.querySelector<HTMLVideoElement>('video');
    if (!candidate) return;
    if (candidate !== this.videoElement) {
      this.videoElement = candidate;
      candidate.addEventListener('seeked', () => {
        if (this.liveMode === 'hardsub') {
          this.hardsubReader.triggerImmediateCapture();
        } else if (this.liveMode === 'cc') {
          this.scheduler.prioritizeTime(candidate.currentTime);
          this.lastRenderedKey = '';
          this.renderFrame();
        }
      });
      if (this.liveMode === 'hardsub') {
        this.hardsubReader.start(candidate);
      }
    }
    this.overlay.mount(candidate);
  }

  private startSyncLoop(): void {
    const tick = () => {
      this.renderFrame();
      this.rafId = window.requestAnimationFrame(tick);
    };
    this.rafId = window.requestAnimationFrame(tick);
  }

  private renderFrame(): void {
    if (this.liveMode !== 'cc' || !this.videoElement || this.cues.length === 0) return;
    const now = this.videoElement.currentTime;

    if (Math.abs(now - this.lastPriorityReportSec) >= 5) {
      this.lastPriorityReportSec = now;
      this.scheduler.prioritizeTime(now);
    }

    const active = findActiveCues(this.cues, now);
    const renderKey = active.map((c) => `${c.id}:${c.translated ?? ''}`).join('|');

    if (renderKey === this.lastRenderedKey) return;
    this.lastRenderedKey = renderKey;
    this.overlay.renderCues(active);
  }

  private setStatus(kind: SubtitleStatusKind, message: string): void {
    this.status = kind;
    this.statusMessage = message;
    this.overlay.setStatus(kind, message);
  }

  private setupKeyboardShortcuts(): void {
    window.addEventListener('keydown', (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.altKey && !e.ctrlKey && !e.metaKey) {
        const key = e.key.toLowerCase();
        if (key === 't') {
          e.preventDefault();
          void updateSettings({ enabled: !this.settings.enabled });
        } else if (key === 'd') {
          e.preventDefault();
          const order: DisplayMode[] = ['dual', 'translated', 'original'];
          const idx = order.indexOf(this.settings.displayMode);
          void updateSettings({ displayMode: order[(idx + 1) % order.length] });
        } else if (key === 'h') {
          e.preventDefault();
          this.setLiveMode(this.liveMode === 'hardsub' ? 'cc' : 'hardsub');
        }
      }
    });
  }

  private setupMessageListener(): void {
    chrome.runtime.onMessage.addListener((message: RuntimeMessage, _sender, sendResponse) => {
      if (message.type === 'GET_TAB_STATE') {
        const state: TabSubtitleState = {
          site: this.site,
          videoContext: this.videoContext,
          status: this.status,
          statusMessage: this.statusMessage,
          liveMode: this.liveMode,
          tracks: this.tracks,
          activeTrackId: this.activeTrackId,
          totalCues: this.cues.length,
          translatedCues: this.scheduler.getTranslatedCount(),
          providerId: this.settings.providerId,
          targetLang: this.settings.targetLang,
          displayMode: this.settings.displayMode,
          enabled: this.settings.enabled,
        };
        sendResponse({ ok: true, state });
        return false;
      }

      if (message.type === 'SET_LIVE_MODE') {
        this.setLiveMode(message.mode);
        sendResponse({ ok: true });
        return false;
      }

      if (message.type === 'LIVE_SUBTITLE_UPDATE') {
        if (message.source === 'audio' && this.liveMode === 'audio') {
          if (message.error) {
            this.setStatus('error', `Áudio: ${message.error.slice(0, 64)}`);
          } else if (message.original || message.translated) {
            this.liveCue = {
              id: Date.now(),
              start: 0,
              end: Number.MAX_SAFE_INTEGER,
              original: message.original,
              translated: message.translated,
            };
            this.overlay.renderCues([this.liveCue]);
            if (message.statusText) {
              this.setStatus('live-audio', message.statusText);
            }
          }
        }
        sendResponse({ ok: true });
        return false;
      }

      if (message.type === 'SELECT_TRACK') {
        const found = this.tracks.find((t) => t.id === message.trackId);
        if (found) {
          this.setLiveMode('cc');
          void this.loadTrack(found).then(() => sendResponse({ ok: true }));
          return true;
        }
        sendResponse({ ok: false, error: 'Faixa não encontrada.' });
        return false;
      }

      if (message.type === 'REFRESH_SUBTITLES') {
        if (this.liveMode === 'hardsub') {
          this.hardsubReader.triggerImmediateCapture();
          sendResponse({ ok: true });
          return false;
        }
        void this.detectAndLoadForCurrentPage(true).then(() => sendResponse({ ok: true }));
        return true;
      }

      if (message.type === 'EXPORT_SUBTITLES') {
        if (this.cues.length === 0) {
          sendResponse({ ok: false, error: 'Nenhuma legenda CC/IA carregada para exportar.' });
          return false;
        }
        const safeBase = (this.videoContext?.videoId || 'bilibili-subtitles').replace(
          /[^a-zA-Z0-9_-]/g,
          '_'
        );
        const content =
          message.format === 'srt'
            ? exportToSrt(this.cues, message.mode)
            : exportToVtt(this.cues, message.mode);
        const resp: ExportSubtitlesResponse = {
          ok: true,
          filename: `${safeBase}.${this.settings.targetLang}.${message.format}`,
          content,
        };
        sendResponse(resp);
        return false;
      }

      return false;
    });
  }

  dispose(): void {
    if (this.rafId !== null) window.cancelAnimationFrame(this.rafId);
    this.scheduler.cancel();
    this.hardsubReader.stop();
    this.domObserver.stop();
    this.provider.stop();
    this.overlay.unmount();
  }
}

const currentSite = detectSite();
if (currentSite) {
  const controller = new BilibiliSubtitleController(currentSite);
  void controller.init();
}
