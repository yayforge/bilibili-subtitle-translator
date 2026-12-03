/**
 * Runs in the page MAIN world at document_start.
 * Passively intercepts Bilibili subtitle metadata & payload responses from fetch/XHR
 * (supporting both text and JSON responseType), buffers recent results until the
 * isolated content script signals BRIDGE_READY, and exposes read-only video metadata.
 */

const CHANNEL = 'BILI_SUB_TRANSLATOR_BRIDGE';

interface InterceptedTrack {
  id: string;
  lang: string;
  label: string;
  url: string;
  isAiGenerated?: boolean;
  format?: 'bcc' | 'srt' | 'vtt' | 'ass' | 'unknown';
}

interface TracksMessage {
  channel: typeof CHANNEL;
  kind: 'TRACKS_INTERCEPTED';
  site: 'bilibili.com' | 'bilibili.tv';
  bvid?: string;
  aid?: string;
  cid?: string;
  needLoginSubtitle?: boolean;
  hasUserSession?: boolean;
  tracks: InterceptedTrack[];
}

interface PayloadMessage {
  channel: typeof CHANNEL;
  kind: 'PAYLOAD_INTERCEPTED';
  url: string;
  text: string;
}

declare global {
  interface Window {
    __BILI_SUB_HOOK_INSTALLED__?: boolean;
    __INITIAL_STATE__?: Record<string, unknown>;
  }
}

export {};

(function installBilibiliNetworkHook() {
  if (window.__BILI_SUB_HOOK_INSTALLED__) return;
  window.__BILI_SUB_HOOK_INSTALLED__ = true;

  let bridgeReady = false;
  const pendingTrackMessages: TracksMessage[] = [];
  const pendingPayloadMessages: PayloadMessage[] = [];
  const MAX_BUFFER = 8;

  function normalizeUrl(raw: string): string {
    if (!raw) return '';
    if (raw.startsWith('//')) return `https:${raw}`;
    return raw;
  }

  function guessFormat(url: string): InterceptedTrack['format'] {
    const lower = url.toLowerCase();
    if (lower.includes('.json') || lower.includes('hdslb.com') || lower.includes('ai_subtitle')) {
      return 'bcc';
    }
    if (lower.includes('.srt')) return 'srt';
    if (lower.includes('.vtt')) return 'vtt';
    if (lower.includes('.ass') || lower.includes('.ssa')) return 'ass';
    return 'unknown';
  }

  function emitTracks(msg: TracksMessage): void {
    pendingTrackMessages.push(msg);
    if (pendingTrackMessages.length > MAX_BUFFER) pendingTrackMessages.shift();
    if (bridgeReady) {
      window.postMessage(msg, '*');
    }
  }

  function emitPayload(msg: PayloadMessage): void {
    pendingPayloadMessages.push(msg);
    if (pendingPayloadMessages.length > MAX_BUFFER) pendingPayloadMessages.shift();
    if (bridgeReady) {
      window.postMessage(msg, '*');
    }
  }

  function isBilibiliComPlayerApi(url: string): boolean {
    return (
      url.includes('api.bilibili.com/x/player/wbi/v2') ||
      url.includes('api.bilibili.com/x/player/v2')
    );
  }

  function isBilibiliTvSubtitleApi(url: string): boolean {
    return (
      url.includes('api.bilibili.tv') &&
      (url.includes('/subtitle') || url.includes('/playurl') || url.includes('/v2/subtitle'))
    );
  }

  function isDirectSubtitleAsset(url: string): boolean {
    const lower = url.toLowerCase();
    return (
      lower.includes('aisubtitle.hdslb.com') ||
      lower.includes('/bfs/subtitle/') ||
      lower.includes('/bfs/ai_subtitle/') ||
      (lower.includes('bstarstatic.com') &&
        (lower.includes('subtitle') ||
          lower.endsWith('.json') ||
          lower.endsWith('.srt') ||
          lower.endsWith('.ass') ||
          lower.endsWith('.vtt')))
    );
  }

  function parseBilibiliComPlayerResponse(raw: unknown): void {
    try {
      const json = (typeof raw === 'string' ? JSON.parse(raw) : raw) as {
        code?: number;
        data?: {
          aid?: number | string;
          bvid?: string;
          cid?: number | string;
          need_login_subtitle?: boolean;
          subtitle?: {
            subtitles?: Array<{
              id?: number | string;
              id_str?: string;
              lan?: string;
              lan_doc?: string;
              subtitle_url?: string;
              type?: number;
              ai_type?: number;
            }>;
          };
        };
      };
      if (!json || json.code !== 0 || !json.data) return;
      const rawSubs = json.data.subtitle?.subtitles ?? [];
      const tracks: InterceptedTrack[] = rawSubs
        .filter((s) => Boolean(s.subtitle_url))
        .map((s, idx) => {
          const url = normalizeUrl(s.subtitle_url ?? '');
          const lang = s.lan || `track-${idx}`;
          return {
            id: String(s.id_str || s.id || `${lang}-${idx}`),
            lang,
            label: s.lan_doc || lang,
            url,
            isAiGenerated: lang.startsWith('ai-') || s.type === 1,
            format: guessFormat(url),
          };
        });

      emitTracks({
        channel: CHANNEL,
        kind: 'TRACKS_INTERCEPTED',
        site: 'bilibili.com',
        bvid: json.data.bvid,
        aid: json.data.aid ? String(json.data.aid) : undefined,
        cid: json.data.cid ? String(json.data.cid) : undefined,
        needLoginSubtitle: Boolean(json.data.need_login_subtitle),
        hasUserSession: document.cookie.includes('DedeUserID='),
        tracks,
      });
    } catch {
      // Ignore malformed responses
    }
  }

  function parseBilibiliTvSubtitleResponse(raw: unknown): void {
    try {
      const json = (typeof raw === 'string' ? JSON.parse(raw) : raw) as {
        code?: number;
        data?: {
          subtitles?: Array<{
            id?: number | string;
            key?: string;
            lang?: string;
            lang_key?: string;
            title?: string;
            url?: string;
          }>;
          video_subtitle?: Array<{
            lang?: string;
            lang_key?: string;
            srt?: { url?: string; subtitle_id?: number | string };
            ass?: { url?: string; subtitle_id?: number | string };
          }>;
        };
      };
      if (!json || !json.data) return;

      const tracks: InterceptedTrack[] = [];

      if (Array.isArray(json.data.subtitles)) {
        for (let i = 0; i < json.data.subtitles.length; i++) {
          const item = json.data.subtitles[i];
          if (!item?.url) continue;
          const url = normalizeUrl(item.url);
          const lang = item.key || item.lang_key || item.lang || `tv-${i}`;
          tracks.push({
            id: String(item.id || `${lang}-${i}`),
            lang,
            label: item.title || item.lang || lang,
            url,
            format: guessFormat(url),
          });
        }
      }

      if (Array.isArray(json.data.video_subtitle)) {
        for (let i = 0; i < json.data.video_subtitle.length; i++) {
          const item = json.data.video_subtitle[i];
          const chosenUrl = item?.srt?.url || item?.ass?.url;
          if (!chosenUrl) continue;
          const url = normalizeUrl(chosenUrl);
          const lang = item.lang_key || item.lang || `tv-vs-${i}`;
          tracks.push({
            id: String(item.srt?.subtitle_id || item.ass?.subtitle_id || `${lang}-${i}`),
            lang,
            label: item.lang || lang,
            url,
            format: guessFormat(url),
          });
        }
      }

      if (tracks.length > 0) {
        emitTracks({
          channel: CHANNEL,
          kind: 'TRACKS_INTERCEPTED',
          site: 'bilibili.tv',
          tracks,
        });
      }
    } catch {
      // Ignore malformed responses
    }
  }

  function handleInterceptedResponse(url: string, body: unknown): void {
    if (!url || body === null || body === undefined) return;
    if (isBilibiliComPlayerApi(url)) {
      parseBilibiliComPlayerResponse(body);
    } else if (isBilibiliTvSubtitleApi(url)) {
      parseBilibiliTvSubtitleResponse(body);
    } else if (isDirectSubtitleAsset(url)) {
      const text = typeof body === 'string' ? body : JSON.stringify(body);
      if (text) {
        emitPayload({
          channel: CHANNEL,
          kind: 'PAYLOAD_INTERCEPTED',
          url: normalizeUrl(url),
          text,
        });
      }
    }
  }

  // Hook window.fetch
  const originalFetch = window.fetch.bind(window);
  window.fetch = async function patchedFetch(
    input: RequestInfo | URL,
    init?: RequestInit
  ): Promise<Response> {
    const response = await originalFetch(input, init);
    try {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      if (
        isBilibiliComPlayerApi(url) ||
        isBilibiliTvSubtitleApi(url) ||
        isDirectSubtitleAsset(url)
      ) {
        const cloned = response.clone();
        void cloned.text().then((bodyText) => handleInterceptedResponse(url, bodyText)).catch(() => {});
      }
    } catch {
      // Never interfere with Bilibili's own network calls
    }
    return response;
  };

  // Hook XMLHttpRequest (supports text, default, and json responseType)
  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function patchedOpen(
    method: string,
    url: string | URL,
    async?: boolean,
    username?: string | null,
    password?: string | null
  ): void {
    (this as XMLHttpRequest & { __biliSubUrl?: string }).__biliSubUrl =
      typeof url === 'string' ? url : url.href;
    origOpen.call(this, method, url, async ?? true, username ?? null, password ?? null);
  };

  XMLHttpRequest.prototype.send = function patchedSend(
    body?: Document | XMLHttpRequestBodyInit | null
  ): void {
    const reqUrl = (this as XMLHttpRequest & { __biliSubUrl?: string }).__biliSubUrl ?? '';
    if (
      isBilibiliComPlayerApi(reqUrl) ||
      isBilibiliTvSubtitleApi(reqUrl) ||
      isDirectSubtitleAsset(reqUrl)
    ) {
      this.addEventListener('load', () => {
        try {
          if (this.responseType === '' || this.responseType === 'text') {
            handleInterceptedResponse(reqUrl, this.responseText);
          } else if (this.responseType === 'json' && this.response) {
            handleInterceptedResponse(reqUrl, this.response);
          }
        } catch {
          // Ignore unreadable response types
        }
      });
    }
    origSend.call(this, body);
  };

  function readPageContext(): Record<string, unknown> {
    const state = window.__INITIAL_STATE__ as Record<string, unknown> | undefined;
    const videoData = state?.videoData as Record<string, unknown> | undefined;
    const epInfo = state?.epInfo as Record<string, unknown> | undefined;
    const pages = Array.isArray(videoData?.pages)
      ? (videoData.pages as Array<{ page?: number; cid?: number | string }>)
      : [];

    const urlParams = new URLSearchParams(window.location.search);
    const pParam = Number(urlParams.get('p') || '1');
    const matchedPage = pages.find((pg) => pg.page === pParam) ?? pages[0];

    const cid =
      (epInfo?.cid ? String(epInfo.cid) : undefined) ??
      (matchedPage?.cid ? String(matchedPage.cid) : undefined) ??
      (videoData?.cid ? String(videoData.cid) : undefined);

    const bvid =
      (epInfo?.bvid ? String(epInfo.bvid) : undefined) ??
      (videoData?.bvid ? String(videoData.bvid) : undefined);

    const aid =
      (epInfo?.aid ? String(epInfo.aid) : undefined) ??
      (videoData?.aid ? String(videoData.aid) : undefined);

    const title =
      (typeof videoData?.title === 'string' ? videoData.title : undefined) ??
      (typeof epInfo?.longTitle === 'string' && epInfo.longTitle ? epInfo.longTitle : undefined) ??
      document.title;

    const hasUserSession = document.cookie.includes('DedeUserID=');

    return { bvid, aid, cid, title, hasUserSession };
  }

  window.addEventListener('message', (event: MessageEvent) => {
    if (event.source !== window || !event.data || event.data.channel !== CHANNEL) return;
    if (event.data.kind === 'BRIDGE_READY') {
      bridgeReady = true;
      for (const msg of pendingTrackMessages) {
        window.postMessage(msg, '*');
      }
      for (const msg of pendingPayloadMessages) {
        window.postMessage(msg, '*');
      }
    } else if (event.data.kind === 'REQUEST_PAGE_CONTEXT') {
      window.postMessage(
        {
          channel: CHANNEL,
          kind: 'PAGE_CONTEXT_RESPONSE',
          requestId: event.data.requestId,
          context: readPageContext(),
        },
        '*'
      );
    }
  });
})();
