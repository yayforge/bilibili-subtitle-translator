import type {
  DisplayMode,
  HardsubRegion,
  LiveMode,
  OverlayStyleSettings,
  SubtitleCue,
  SubtitleStatusKind,
} from '../../core/types';

export interface OverlayCallbacks {
  onToggleEnabled: () => void;
  onCycleMode: () => void;
  onToggleHardsub: () => void;
  onPositionChanged: (bottomOffsetPercent: number) => void;
  onRefresh: () => void;
}

const NATIVE_HIDE_STYLE_ID = 'bili-sub-translator-hide-native';

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const r = parseInt(full.slice(0, 2), 16) || 0;
  const g = parseInt(full.slice(2, 4), 16) || 0;
  const b = parseInt(full.slice(4, 6), 16) || 0;
  const a = Math.max(0, Math.min(1, alpha));
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

export class SubtitleOverlay {
  private host: HTMLDivElement;
  private shadow: ShadowRoot;
  private wrapper: HTMLDivElement;
  private cueBox: HTMLDivElement;
  private dragHandle: HTMLDivElement;
  private captureBox: HTMLDivElement;
  private pill: HTMLDivElement;
  private statusDot: HTMLSpanElement;
  private statusTextEl: HTMLSpanElement;
  private hardsubBtn: HTMLButtonElement;
  private modeBtn: HTMLButtonElement;
  private toggleBtn: HTMLButtonElement;

  private container: HTMLElement | null = null;
  private styleSettings: OverlayStyleSettings;
  private displayMode: DisplayMode = 'dual';
  private liveMode: LiveMode = 'cc';
  private enabled = true;
  private currentCues: SubtitleCue[] = [];
  private callbacks: OverlayCallbacks;

  private isDragging = false;
  private dragStartY = 0;
  private dragStartPercent = 14;

  private readonly onFullscreenChange = () => {
    this.reattachToBestContainer();
  };

  constructor(initialStyle: OverlayStyleSettings, callbacks: OverlayCallbacks) {
    this.styleSettings = { ...initialStyle };
    this.callbacks = callbacks;

    this.host = document.createElement('div');
    this.host.id = 'bili-sub-translator-host';
    this.host.style.cssText =
      'position:absolute;inset:0;pointer-events:none;z-index:2147483640;overflow:hidden;';

    this.shadow = this.host.attachShadow({ mode: 'open' });
    this.shadow.innerHTML = `
      <style>
        :host {
          all: initial;
          position: absolute;
          inset: 0;
          pointer-events: none;
          font-family: "Inter", "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
        }
        .overlay-root {
          position: relative;
          width: 100%;
          height: 100%;
          pointer-events: none;
        }
        .capture-box {
          position: absolute;
          border: 2px dashed rgba(0, 161, 214, 0.9);
          background: rgba(0, 161, 214, 0.08);
          border-radius: 8px;
          pointer-events: none;
          display: none;
        }
        .capture-box.visible {
          display: block;
        }
        .capture-box-label {
          position: absolute;
          top: -20px;
          left: 4px;
          font-size: 11px;
          font-weight: 700;
          color: #7ee4ff;
          background: rgba(12, 16, 26, 0.85);
          padding: 1px 7px;
          border-radius: 4px;
        }
        .subtitle-track-wrapper {
          position: absolute;
          left: 50%;
          transform: translateX(-50%);
          max-width: 88%;
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 4px;
          pointer-events: auto;
          user-select: text;
          transition: opacity 120ms ease;
        }
        .subtitle-track-wrapper.empty {
          pointer-events: none;
          opacity: 0;
        }
        .drag-handle {
          opacity: 0;
          cursor: ns-resize;
          font-size: 11px;
          color: rgba(255, 255, 255, 0.85);
          background: rgba(18, 22, 32, 0.78);
          padding: 2px 10px;
          border-radius: 999px;
          border: 1px solid rgba(255, 255, 255, 0.16);
          transition: opacity 150ms ease;
          user-select: none;
        }
        .subtitle-track-wrapper:hover .drag-handle,
        .subtitle-track-wrapper.dragging .drag-handle {
          opacity: 1;
        }
        .cue-box {
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 4px;
          padding: 6px 14px;
          border-radius: 8px;
          text-align: center;
          line-height: 1.32;
          max-width: 100%;
          word-break: break-word;
          white-space: pre-wrap;
        }
        .cue-line {
          display: block;
          font-weight: 600;
        }
        .cue-line.secondary {
          font-weight: 500;
          opacity: 0.94;
        }
        .control-pill {
          position: absolute;
          top: 12px;
          right: 12px;
          display: inline-flex;
          align-items: center;
          gap: 6px;
          padding: 5px 10px;
          border-radius: 999px;
          background: rgba(16, 19, 28, 0.82);
          backdrop-filter: blur(8px);
          border: 1px solid rgba(255, 255, 255, 0.16);
          color: #f4f6fb;
          font-size: 12px;
          pointer-events: auto;
          opacity: 0.18;
          transition: opacity 180ms ease;
          user-select: none;
        }
        .control-pill:hover,
        .control-pill.visible {
          opacity: 0.98;
        }
        .status-dot {
          width: 8px;
          height: 8px;
          border-radius: 50%;
          background: #fb7299;
          flex-shrink: 0;
        }
        .status-dot.ready { background: #38d996; }
        .status-dot.live { background: #00d2ff; }
        .status-dot.translating { background: #ffd166; }
        .status-dot.warning { background: #ff9f43; }
        .status-dot.error { background: #ff5c7c; }
        .status-text {
          max-width: 240px;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .pill-btn {
          background: rgba(255, 255, 255, 0.14);
          color: #ffffff;
          border: none;
          border-radius: 6px;
          padding: 2px 7px;
          font-size: 11px;
          font-weight: 600;
          cursor: pointer;
          transition: background 120ms ease;
        }
        .pill-btn:hover {
          background: rgba(251, 114, 153, 0.85);
        }
        .pill-btn.active {
          background: #00a1d6;
          color: #fff;
        }
      </style>
      <div class="overlay-root">
        <div class="capture-box">
          <span class="capture-box-label">Área de leitura da legenda (Hardsub)</span>
        </div>
        <div class="control-pill" part="control-pill">
          <span class="status-dot"></span>
          <span class="status-text">BiliSub</span>
          <button class="pill-btn" data-action="hardsub" title="Ler e traduzir legenda queimada na tela (Hardsub)">Ler Tela</button>
          <button class="pill-btn" data-action="mode" title="Alternar modo (Alt+D)">Dupla</button>
          <button class="pill-btn" data-action="toggle" title="Ligar/Desligar (Alt+T)">ON</button>
          <button class="pill-btn" data-action="refresh" title="Recarregar legendas">↻</button>
        </div>
        <div class="subtitle-track-wrapper empty">
          <div class="drag-handle" title="Arraste para reposicionar a legenda">⋮⋮ Mover legenda</div>
          <div class="cue-box"></div>
        </div>
      </div>
    `;

    this.wrapper = this.shadow.querySelector('.subtitle-track-wrapper') as HTMLDivElement;
    this.cueBox = this.shadow.querySelector('.cue-box') as HTMLDivElement;
    this.dragHandle = this.shadow.querySelector('.drag-handle') as HTMLDivElement;
    this.captureBox = this.shadow.querySelector('.capture-box') as HTMLDivElement;
    this.pill = this.shadow.querySelector('.control-pill') as HTMLDivElement;
    this.statusDot = this.shadow.querySelector('.status-dot') as HTMLSpanElement;
    this.statusTextEl = this.shadow.querySelector('.status-text') as HTMLSpanElement;
    this.hardsubBtn = this.shadow.querySelector('[data-action="hardsub"]') as HTMLButtonElement;
    this.modeBtn = this.shadow.querySelector('[data-action="mode"]') as HTMLButtonElement;
    this.toggleBtn = this.shadow.querySelector('[data-action="toggle"]') as HTMLButtonElement;
    const refreshBtn = this.shadow.querySelector('[data-action="refresh"]') as HTMLButtonElement;

    this.hardsubBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onToggleHardsub();
    });
    this.modeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onCycleMode();
    });
    this.toggleBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onToggleEnabled();
    });
    refreshBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onRefresh();
    });

    this.setupDragHandlers();
    document.addEventListener('fullscreenchange', this.onFullscreenChange);
    document.addEventListener('webkitfullscreenchange', this.onFullscreenChange);

    this.applyStyles();
  }

  mount(videoElement?: HTMLVideoElement | null): void {
    const target = this.findPlayerContainer(videoElement);
    if (!target) return;
    if (this.container === target && this.host.parentElement === target) return;

    this.container = target;
    const computed = window.getComputedStyle(target);
    if (computed.position === 'static') {
      target.style.position = 'relative';
    }
    target.appendChild(this.host);
  }

  reattachToBestContainer(videoElement?: HTMLVideoElement | null): void {
    this.mount(videoElement);
  }

  unmount(): void {
    document.removeEventListener('fullscreenchange', this.onFullscreenChange);
    document.removeEventListener('webkitfullscreenchange', this.onFullscreenChange);
    this.host.remove();
    this.setNativeSubtitleHidden(false);
  }

  updateSettings(
    style: OverlayStyleSettings,
    displayMode: DisplayMode,
    enabled: boolean,
    hasActiveTrack: boolean,
    liveMode: LiveMode = 'cc',
    captureRegion?: HardsubRegion,
    showCaptureBox = false
  ): void {
    this.styleSettings = { ...style };
    this.displayMode = displayMode;
    this.enabled = enabled;
    this.liveMode = liveMode;
    this.applyStyles();
    this.updatePillButtons();
    this.updateCaptureBox(captureRegion, showCaptureBox && liveMode === 'hardsub');
    this.setNativeSubtitleHidden(
      enabled &&
        displayMode !== 'off' &&
        style.hideNativeSubtitles &&
        hasActiveTrack &&
        liveMode === 'cc'
    );
    this.renderCues(this.currentCues);
  }

  setStatus(kind: SubtitleStatusKind, message: string): void {
    this.statusTextEl.textContent = message;
    this.statusDot.className = 'status-dot';
    if (kind === 'ready') this.statusDot.classList.add('ready');
    else if (kind === 'live-hardsub' || kind === 'live-audio') {
      this.statusDot.classList.add('live');
    } else if (kind === 'translating' || kind === 'loading-track' || kind === 'detecting') {
      this.statusDot.classList.add('translating');
    } else if (kind === 'no-subtitles' || kind === 'login-required') {
      this.statusDot.classList.add('warning');
    } else if (kind === 'error') {
      this.statusDot.classList.add('error');
    }

    const highlight =
      kind === 'translating' ||
      kind === 'no-subtitles' ||
      kind === 'login-required' ||
      kind === 'error';
    this.pill.classList.toggle('visible', highlight);
  }

  renderCues(cues: SubtitleCue[]): void {
    this.currentCues = cues;

    if (!this.enabled || this.displayMode === 'off' || cues.length === 0) {
      this.wrapper.classList.add('empty');
      this.cueBox.replaceChildren();
      return;
    }

    const fragment = document.createDocumentFragment();
    let hasVisibleText = false;

    for (const cue of cues) {
      const originalText = cue.original.trim();
      const translatedText = (cue.translated ?? '').trim();

      const lines: Array<{ text: string; isTranslated: boolean }> = [];
      if (this.displayMode === 'original') {
        if (originalText) lines.push({ text: originalText, isTranslated: false });
      } else if (this.displayMode === 'translated') {
        lines.push({ text: translatedText || originalText, isTranslated: Boolean(translatedText) });
      } else {
        const first =
          this.styleSettings.dualOrder === 'translated-first'
            ? { text: translatedText || '…', isTranslated: true }
            : { text: originalText, isTranslated: false };
        const second =
          this.styleSettings.dualOrder === 'translated-first'
            ? { text: originalText, isTranslated: false }
            : { text: translatedText || '…', isTranslated: true };

        if (first.text) lines.push(first);
        if (second.text && second.text !== first.text) lines.push(second);
      }

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!line.text) continue;
        hasVisibleText = true;
        const span = document.createElement('span');
        span.className = i === 0 ? 'cue-line primary' : 'cue-line secondary';
        span.textContent = line.text;

        const baseSize = this.styleSettings.fontSize;
        span.style.fontSize =
          i === 0 ? `${baseSize}px` : `${Math.round(baseSize * this.styleSettings.secondaryScale)}px`;
        span.style.color = line.isTranslated
          ? this.styleSettings.translatedColor
          : this.styleSettings.originalColor;

        fragment.appendChild(span);
      }
    }

    if (!hasVisibleText) {
      this.wrapper.classList.add('empty');
      this.cueBox.replaceChildren();
      return;
    }

    this.cueBox.replaceChildren(fragment);
    this.wrapper.classList.remove('empty');
  }

  private updateCaptureBox(region?: HardsubRegion, visible = false): void {
    if (!region || !visible) {
      this.captureBox.classList.remove('visible');
      return;
    }
    this.captureBox.style.top = `${region.topPercent}%`;
    this.captureBox.style.height = `${region.heightPercent}%`;
    this.captureBox.style.left = `${region.leftPercent}%`;
    this.captureBox.style.width = `${region.widthPercent}%`;
    this.captureBox.classList.add('visible');
  }

  private applyStyles(): void {
    this.wrapper.style.bottom = `${this.styleSettings.bottomOffsetPercent}%`;
    this.cueBox.style.backgroundColor = hexToRgba(
      this.styleSettings.backgroundColor,
      this.styleSettings.backgroundOpacity
    );
    this.cueBox.style.fontFamily = this.styleSettings.fontFamily;
    this.cueBox.style.textShadow = this.styleSettings.textShadow
      ? '0 1px 3px rgba(0,0,0,0.95), 0 0 8px rgba(0,0,0,0.85)'
      : 'none';
  }

  private updatePillButtons(): void {
    this.toggleBtn.textContent = this.enabled ? 'ON' : 'OFF';
    this.hardsubBtn.classList.toggle('active', this.liveMode === 'hardsub');
    this.hardsubBtn.textContent = this.liveMode === 'hardsub' ? 'OCR ON' : 'Ler Tela';

    const modeLabels: Record<DisplayMode, string> = {
      dual: 'Dupla',
      translated: 'Trad.',
      original: 'Orig.',
      off: 'Oculta',
    };
    this.modeBtn.textContent = modeLabels[this.displayMode];
  }

  private setNativeSubtitleHidden(hide: boolean): void {
    let styleEl = document.getElementById(NATIVE_HIDE_STYLE_ID) as HTMLStyleElement | null;
    if (!hide) {
      styleEl?.remove();
      return;
    }
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = NATIVE_HIDE_STYLE_ID;
      styleEl.textContent = `
        .bpx-player-subtitle-wrap,
        .bpx-player-subtitle-panel-text,
        .bilibili-player-video-subtitle,
        .bstar-subtitle-wrap,
        .subtitle-item-text {
          opacity: 0 !important;
          pointer-events: none !important;
        }
      `;
      document.head.appendChild(styleEl);
    }
  }

  private findPlayerContainer(videoElement?: HTMLVideoElement | null): HTMLElement | null {
    const fsEl = document.fullscreenElement as HTMLElement | null;
    if (fsEl && fsEl.querySelector('video')) {
      return fsEl;
    }

    const candidates = [
      '.bpx-player-video-area',
      '.bpx-player-container',
      '#bilibili-player .bpx-player-primary-area',
      '.bstar-video-player',
      '.player-container',
      '.video-container',
    ];
    for (const selector of candidates) {
      const el = document.querySelector<HTMLElement>(selector);
      if (el) return el;
    }

    const video = videoElement ?? document.querySelector('video');
    return (video?.parentElement as HTMLElement | null) ?? null;
  }

  private setupDragHandlers(): void {
    const onPointerMove = (e: PointerEvent) => {
      if (!this.isDragging || !this.container) return;
      const rect = this.container.getBoundingClientRect();
      if (rect.height <= 0) return;
      const deltaY = this.dragStartY - e.clientY;
      const deltaPercent = (deltaY / rect.height) * 100;
      const next = Math.max(2, Math.min(82, Math.round(this.dragStartPercent + deltaPercent)));
      this.styleSettings.bottomOffsetPercent = next;
      this.wrapper.style.bottom = `${next}%`;
    };

    const onPointerUp = () => {
      if (!this.isDragging) return;
      this.isDragging = false;
      this.wrapper.classList.remove('dragging');
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      this.callbacks.onPositionChanged(this.styleSettings.bottomOffsetPercent);
    };

    this.dragHandle.addEventListener('pointerdown', (e: PointerEvent) => {
      e.preventDefault();
      e.stopPropagation();
      this.isDragging = true;
      this.dragStartY = e.clientY;
      this.dragStartPercent = this.styleSettings.bottomOffsetPercent;
      this.wrapper.classList.add('dragging');
      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
    });
  }
}
