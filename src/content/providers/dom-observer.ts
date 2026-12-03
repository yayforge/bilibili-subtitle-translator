/**
 * Fallback observer that watches Bilibili's native CC subtitle DOM nodes.
 * If the player renders native soft subtitles from an endpoint we didn't intercept,
 * this catches text updates cleanly so we can translate them live.
 */

const NATIVE_SUBTITLE_SELECTORS = [
  '.bpx-player-subtitle-panel-text',
  '.bpx-player-subtitle-wrap .bpx-player-subtitle-panel-major-group',
  '.bilibili-player-video-subtitle .subtitle-item-text',
  '.bstar-subtitle-wrap',
];

export class NativeDomSubtitleObserver {
  private observer: MutationObserver | null = null;
  private lastText = '';
  private debounceTimer: number | null = null;
  private active = false;

  start(onTextChange: (text: string) => void): void {
    if (this.active) return;
    this.active = true;

    const readNativeText = (): string => {
      for (const selector of NATIVE_SUBTITLE_SELECTORS) {
        const nodes = document.querySelectorAll<HTMLElement>(selector);
        if (nodes.length === 0) continue;
        const lines: string[] = [];
        for (const node of nodes) {
          const t = (node.textContent ?? '').trim();
          if (t) lines.push(t);
        }
        if (lines.length > 0) return lines.join('\n');
      }
      return '';
    };

    const scheduleCheck = () => {
      if (this.debounceTimer !== null) window.clearTimeout(this.debounceTimer);
      this.debounceTimer = window.setTimeout(() => {
        const current = readNativeText();
        if (current !== this.lastText) {
          this.lastText = current;
          onTextChange(current);
        }
      }, 90);
    };

    this.observer = new MutationObserver(scheduleCheck);
    this.observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  }

  stop(): void {
    this.active = false;
    this.observer?.disconnect();
    this.observer = null;
    if (this.debounceTimer !== null) {
      window.clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    this.lastText = '';
  }
}
