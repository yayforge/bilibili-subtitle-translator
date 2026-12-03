import { detectAndParseSubtitle } from '../../core/parsers/subtitle-parser';
import type {
  SubtitleCue,
  SubtitleSourceProvider,
  SubtitleTrack,
  VideoContext,
} from '../../core/types';
import { extractWbiKeyFromUrl, signWbiParams } from '../../core/wbi';
import {
  downloadSubtitleText,
  normalizeSubtitleUrl,
  PageNetworkBridge,
  rankSubtitleTracks,
} from './bridge';

interface CachedWbiKeys {
  imgKey: string;
  subKey: string;
  fetchedAt: number;
}

const WBI_CACHE_TTL_MS = 45 * 60 * 1000;

export class BilibiliComProvider implements SubtitleSourceProvider {
  readonly name = 'Bilibili.com CC/AI Provider';
  readonly site = 'bilibili.com' as const;

  private readonly bridge: PageNetworkBridge;
  private unsubscribeTracks: (() => void) | null = null;
  private unsubscribePayload: (() => void) | null = null;
  private onTracksCallback: ((context: VideoContext, tracks: SubtitleTrack[]) => void) | null =
    null;
  private wbiKeys: CachedWbiKeys | null = null;
  private lastInterceptedByKey = new Map<string, SubtitleTrack[]>();
  private lastHasUserSession = true;
  private lastNeedLoginSubtitle = false;

  constructor(bridge: PageNetworkBridge) {
    this.bridge = bridge;
  }

  hasUserSession(): boolean {
    return this.lastHasUserSession && !this.lastNeedLoginSubtitle;
  }

  start(onTracksUpdated: (context: VideoContext, tracks: SubtitleTrack[]) => void): void {
    this.onTracksCallback = onTracksUpdated;
    this.bridge.start();

    this.unsubscribeTracks = this.bridge.onTracksIntercepted((ev) => {
      if (ev.site !== 'bilibili.com') return;
      if (typeof ev.hasUserSession === 'boolean') {
        this.lastHasUserSession = ev.hasUserSession;
      }
      if (typeof ev.needLoginSubtitle === 'boolean') {
        this.lastNeedLoginSubtitle = ev.needLoginSubtitle;
      }

      const ranked = rankSubtitleTracks(ev.tracks);
      const urlCtx = this.parseUrlContext();
      const context: VideoContext = {
        site: 'bilibili.com',
        videoId: ev.bvid || ev.aid || urlCtx.videoId,
        cid: ev.cid || urlCtx.cid,
        part: urlCtx.part,
        title: document.title.replace(/_哔哩哔哩_bilibili$/i, '').trim(),
        url: window.location.href,
      };
      if (context.cid) {
        this.lastInterceptedByKey.set(context.cid, ranked);
      }
      if (context.videoId) {
        this.lastInterceptedByKey.set(context.videoId, ranked);
      }
      this.onTracksCallback?.(context, ranked);
    });

    // Auto-promote directly downloaded BCC payloads even if player/wbi/v2 wasn't intercepted
    this.unsubscribePayload = this.bridge.onPayloadIntercepted((ev) => {
      if (!ev.url.includes('hdslb.com')) return;
      const cues = detectAndParseSubtitle(ev.text, ev.url);
      if (cues.length === 0) return;

      const ctx = this.parseUrlContext();
      const existing = this.lastInterceptedByKey.get(ctx.videoId) ?? [];
      if (existing.some((t) => t.url === ev.url)) return;

      const syntheticTrack: SubtitleTrack = {
        id: `intercepted-${ev.url.slice(-16)}`,
        lang: ev.url.includes('ai_subtitle') ? 'ai-zh' : 'zh-CN',
        label: ev.url.includes('ai_subtitle') ? 'IA Detectada (Bilibili)' : 'CC Detectada (Bilibili)',
        url: ev.url,
        isAiGenerated: ev.url.includes('ai_subtitle'),
        format: 'bcc',
        rawPayload: ev.text,
      };

      const merged = rankSubtitleTracks([...existing, syntheticTrack]);
      if (ctx.videoId) this.lastInterceptedByKey.set(ctx.videoId, merged);
      this.onTracksCallback?.(ctx, merged);
    });
  }

  stop(): void {
    this.unsubscribeTracks?.();
    this.unsubscribePayload?.();
    this.unsubscribeTracks = null;
    this.unsubscribePayload = null;
    this.onTracksCallback = null;
  }

  parseUrlContext(): VideoContext {
    const url = new URL(window.location.href);
    const bvMatch = url.pathname.match(/\/video\/(BV[0-9A-Za-z]+)/i);
    const avMatch = url.pathname.match(/\/video\/av(\d+)/i);
    const epMatch = url.pathname.match(/\/bangumi\/play\/(ep\d+|ss\d+)/i);
    const part = Number(url.searchParams.get('p') || '1') || 1;

    return {
      site: 'bilibili.com',
      videoId: bvMatch?.[1] || (avMatch ? `av${avMatch[1]}` : '') || epMatch?.[1] || '',
      part,
      title: document.title.replace(/_哔哩哔哩_bilibili$/i, '').trim(),
      url: window.location.href,
    };
  }

  async refresh(context?: VideoContext): Promise<SubtitleTrack[]> {
    const ctx = context ?? this.parseUrlContext();
    const pageSnap = await this.bridge.requestPageContext();
    if (typeof pageSnap.hasUserSession === 'boolean') {
      this.lastHasUserSession = pageSnap.hasUserSession;
    }

    let bvid = ctx.videoId.startsWith('BV') ? ctx.videoId : pageSnap.bvid || '';
    let aid = ctx.videoId.startsWith('av') ? ctx.videoId.slice(2) : pageSnap.aid || '';
    let cid = ctx.cid || pageSnap.cid || '';

    if (cid && this.lastInterceptedByKey.has(cid)) {
      const cached = this.lastInterceptedByKey.get(cid)!;
      if (cached.length > 0) return cached;
    }

    if (!cid && (bvid || aid)) {
      const viewData = await this.fetchViewInfo(bvid, aid, ctx.part ?? 1);
      if (viewData) {
        bvid = viewData.bvid || bvid;
        aid = viewData.aid || aid;
        cid = viewData.cid || cid;
      }
    }

    if (!cid || (!bvid && !aid)) {
      return this.lastInterceptedByKey.get(ctx.videoId) ?? [];
    }

    const tracks = await this.fetchPlayerSubtitlesWbi(bvid, aid, cid);
    const ranked = rankSubtitleTracks(tracks);
    this.lastInterceptedByKey.set(cid, ranked);
    if (bvid) this.lastInterceptedByKey.set(bvid, ranked);
    return ranked;
  }

  async fetchTrackCues(track: SubtitleTrack): Promise<SubtitleCue[]> {
    if (track.rawPayload) {
      return detectAndParseSubtitle(track.rawPayload, track.url);
    }
    const text = await downloadSubtitleText(track.url, this.bridge);
    return detectAndParseSubtitle(text, track.url);
  }

  private async getWbiKeys(): Promise<CachedWbiKeys> {
    if (this.wbiKeys && Date.now() - this.wbiKeys.fetchedAt < WBI_CACHE_TTL_MS) {
      return this.wbiKeys;
    }

    const res = await fetch('https://api.bilibili.com/x/web-interface/nav', {
      credentials: 'include',
    });
    if (!res.ok) {
      throw new Error(`Falha ao obter chaves WBI (HTTP ${res.status})`);
    }
    const json = (await res.json()) as {
      data?: {
        isLogin?: boolean;
        wbi_img?: { img_url?: string; sub_url?: string };
      };
    };

    if (typeof json.data?.isLogin === 'boolean') {
      this.lastHasUserSession = json.data.isLogin;
    }

    const imgUrl = json.data?.wbi_img?.img_url;
    const subUrl = json.data?.wbi_img?.sub_url;
    if (!imgUrl || !subUrl) {
      throw new Error('Chaves WBI ausentes na resposta do Bilibili.');
    }

    this.wbiKeys = {
      imgKey: extractWbiKeyFromUrl(imgUrl),
      subKey: extractWbiKeyFromUrl(subUrl),
      fetchedAt: Date.now(),
    };
    return this.wbiKeys;
  }

  private async fetchViewInfo(
    bvid: string,
    aid: string,
    part: number
  ): Promise<{ bvid?: string; aid?: string; cid?: string } | null> {
    try {
      const qs = bvid ? `bvid=${encodeURIComponent(bvid)}` : `aid=${encodeURIComponent(aid)}`;
      const res = await fetch(`https://api.bilibili.com/x/web-interface/view?${qs}`, {
        credentials: 'include',
      });
      if (!res.ok) return null;
      const json = (await res.json()) as {
        code?: number;
        data?: {
          bvid?: string;
          aid?: number;
          cid?: number;
          pages?: Array<{ page: number; cid: number }>;
        };
      };
      if (json.code !== 0 || !json.data) return null;
      const matchedPage =
        json.data.pages?.find((p) => p.page === part) ?? json.data.pages?.[0];
      return {
        bvid: json.data.bvid,
        aid: json.data.aid ? String(json.data.aid) : undefined,
        cid: String(matchedPage?.cid ?? json.data.cid ?? ''),
      };
    } catch {
      return null;
    }
  }

  private async fetchPlayerSubtitlesWbi(
    bvid: string,
    aid: string,
    cid: string
  ): Promise<SubtitleTrack[]> {
    const keys = await this.getWbiKeys();
    const params: Record<string, string | number> = { cid };
    if (bvid) params.bvid = bvid;
    if (aid) params.aid = aid;

    const signedQuery = signWbiParams(params, keys.imgKey, keys.subKey);
    const res = await fetch(`https://api.bilibili.com/x/player/wbi/v2?${signedQuery}`, {
      credentials: 'include',
    });
    if (!res.ok) {
      throw new Error(`API de legendas do Bilibili retornou HTTP ${res.status}`);
    }

    const json = (await res.json()) as {
      code?: number;
      data?: {
        need_login_subtitle?: boolean;
        subtitle?: {
          subtitles?: Array<{
            id?: number | string;
            id_str?: string;
            lan?: string;
            lan_doc?: string;
            subtitle_url?: string;
            type?: number;
          }>;
        };
      };
    };

    if (typeof json.data?.need_login_subtitle === 'boolean') {
      this.lastNeedLoginSubtitle = json.data.need_login_subtitle;
    }

    if (json.code !== 0 || !json.data?.subtitle?.subtitles) {
      return [];
    }

    return json.data.subtitle.subtitles
      .filter((s) => Boolean(s.subtitle_url))
      .map((s, idx) => {
        const lang = s.lan || `sub-${idx}`;
        return {
          id: String(s.id_str || s.id || `${lang}-${idx}`),
          lang,
          label: s.lan_doc || lang,
          url: normalizeSubtitleUrl(s.subtitle_url ?? ''),
          isAiGenerated: lang.startsWith('ai-') || s.type === 1,
          format: 'bcc' as const,
        };
      });
  }
}
