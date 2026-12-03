import type {
  BilibiliSite,
  ErrorResponse,
  FetchSubtitleUrlResponse,
  SubtitleTrack,
} from '../../core/types';

export const BRIDGE_CHANNEL = 'BILI_SUB_TRANSLATOR_BRIDGE';

export interface PageContextSnapshot {
  bvid?: string;
  aid?: string;
  cid?: string;
  title?: string;
  hasUserSession?: boolean;
}

export interface InterceptedTracksEvent {
  site: BilibiliSite;
  bvid?: string;
  aid?: string;
  cid?: string;
  needLoginSubtitle?: boolean;
  hasUserSession?: boolean;
  tracks: SubtitleTrack[];
}

export interface InterceptedPayloadEvent {
  url: string;
  text: string;
}

type TracksListener = (ev: InterceptedTracksEvent) => void;
type PayloadListener = (ev: InterceptedPayloadEvent) => void;

export class PageNetworkBridge {
  private trackListeners = new Set<TracksListener>();
  private payloadListeners = new Set<PayloadListener>();
  private payloadCache = new Map<string, string>();
  private pendingContextReqs = new Map<string, (ctx: PageContextSnapshot) => void>();
  private started = false;

  private readonly onMessage = (event: MessageEvent): void => {
    if (event.source !== window || !event.data || event.data.channel !== BRIDGE_CHANNEL) {
      return;
    }

    const data = event.data as Record<string, unknown>;
    if (data.kind === 'TRACKS_INTERCEPTED') {
      const ev: InterceptedTracksEvent = {
        site: data.site as BilibiliSite,
        bvid: typeof data.bvid === 'string' ? data.bvid : undefined,
        aid: typeof data.aid === 'string' ? data.aid : undefined,
        cid: typeof data.cid === 'string' ? data.cid : undefined,
        needLoginSubtitle:
          typeof data.needLoginSubtitle === 'boolean' ? data.needLoginSubtitle : undefined,
        hasUserSession:
          typeof data.hasUserSession === 'boolean' ? data.hasUserSession : undefined,
        tracks: Array.isArray(data.tracks) ? (data.tracks as SubtitleTrack[]) : [],
      };
      for (const listener of this.trackListeners) {
        listener(ev);
      }
    } else if (data.kind === 'PAYLOAD_INTERCEPTED') {
      const url = typeof data.url === 'string' ? data.url : '';
      const text = typeof data.text === 'string' ? data.text : '';
      if (url && text) {
        const normalized = normalizeSubtitleUrl(url);
        this.payloadCache.set(normalized, text);
        if (this.payloadCache.size > 20) {
          const oldest = this.payloadCache.keys().next().value;
          if (oldest) this.payloadCache.delete(oldest);
        }
        for (const listener of this.payloadListeners) {
          listener({ url: normalized, text });
        }
      }
    } else if (data.kind === 'PAGE_CONTEXT_RESPONSE') {
      const reqId = typeof data.requestId === 'string' ? data.requestId : '';
      const resolve = this.pendingContextReqs.get(reqId);
      if (resolve) {
        this.pendingContextReqs.delete(reqId);
        resolve((data.context as PageContextSnapshot) ?? {});
      }
    }
  };

  start(): void {
    if (this.started) return;
    this.started = true;
    window.addEventListener('message', this.onMessage);
    window.postMessage({ channel: BRIDGE_CHANNEL, kind: 'BRIDGE_READY' }, '*');
  }

  stop(): void {
    if (!this.started) return;
    this.started = false;
    window.removeEventListener('message', this.onMessage);
    this.trackListeners.clear();
    this.payloadListeners.clear();
  }

  onTracksIntercepted(listener: TracksListener): () => void {
    this.trackListeners.add(listener);
    return () => this.trackListeners.delete(listener);
  }

  onPayloadIntercepted(listener: PayloadListener): () => void {
    this.payloadListeners.add(listener);
    return () => this.payloadListeners.delete(listener);
  }

  getCachedPayload(url: string): string | undefined {
    return this.payloadCache.get(normalizeSubtitleUrl(url));
  }

  requestPageContext(timeoutMs = 500): Promise<PageContextSnapshot> {
    return new Promise((resolve) => {
      const requestId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const timer = window.setTimeout(() => {
        if (this.pendingContextReqs.has(requestId)) {
          this.pendingContextReqs.delete(requestId);
          resolve({});
        }
      }, timeoutMs);

      this.pendingContextReqs.set(requestId, (ctx) => {
        window.clearTimeout(timer);
        resolve(ctx);
      });

      window.postMessage(
        {
          channel: BRIDGE_CHANNEL,
          kind: 'REQUEST_PAGE_CONTEXT',
          requestId,
        },
        '*'
      );
    });
  }
}

export function normalizeSubtitleUrl(url: string): string {
  if (!url) return '';
  return url.startsWith('//') ? `https:${url}` : url;
}

export async function downloadSubtitleText(
  url: string,
  bridge?: PageNetworkBridge
): Promise<string> {
  const normalized = normalizeSubtitleUrl(url);
  const cached = bridge?.getCachedPayload(normalized);
  if (cached) return cached;

  try {
    const res = await fetch(normalized, { credentials: 'omit' });
    if (res.ok) {
      return await res.text();
    }
  } catch {
    // Fall through to background proxy
  }

  const response = (await chrome.runtime.sendMessage({
    type: 'FETCH_SUBTITLE_URL',
    url: normalized,
  })) as FetchSubtitleUrlResponse | ErrorResponse | undefined;

  if (response && response.ok) {
    return response.text;
  }

  throw new Error(response && !response.ok ? response.error : 'Falha ao baixar arquivo de legenda.');
}

export function rankSubtitleTracks(tracks: SubtitleTrack[]): SubtitleTrack[] {
  const scoreTrack = (t: SubtitleTrack): number => {
    const lang = t.lang.toLowerCase();
    if (lang === 'zh-cn' || lang === 'zh-hans') return 100;
    if (lang === 'zh-tw' || lang === 'zh-hk' || lang === 'zh-hant') return 90;
    if (lang === 'ai-zh') return 80;
    if (lang.startsWith('zh')) return 75;
    if (lang === 'ja' || lang === 'ai-ja') return 60;
    if (lang.startsWith('en')) return 50;
    return 10;
  };

  return [...tracks].sort((a, b) => scoreTrack(b) - scoreTrack(a));
}
