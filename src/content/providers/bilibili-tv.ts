import { detectAndParseSubtitle } from '../../core/parsers/subtitle-parser';
import type {
  SubtitleCue,
  SubtitleSourceProvider,
  SubtitleTrack,
  VideoContext,
} from '../../core/types';
import {
  downloadSubtitleText,
  normalizeSubtitleUrl,
  PageNetworkBridge,
  rankSubtitleTracks,
} from './bridge';

export class BilibiliTvProvider implements SubtitleSourceProvider {
  readonly name = 'Bilibili.tv CC Provider';
  readonly site = 'bilibili.tv' as const;

  private readonly bridge: PageNetworkBridge;
  private unsubscribeBridge: (() => void) | null = null;
  private onTracksCallback: ((context: VideoContext, tracks: SubtitleTrack[]) => void) | null =
    null;
  private lastTracks: SubtitleTrack[] = [];

  constructor(bridge: PageNetworkBridge) {
    this.bridge = bridge;
  }

  start(onTracksUpdated: (context: VideoContext, tracks: SubtitleTrack[]) => void): void {
    this.onTracksCallback = onTracksUpdated;
    this.bridge.start();
    this.unsubscribeBridge = this.bridge.onTracksIntercepted((ev) => {
      if (ev.site !== 'bilibili.tv') return;
      const ranked = rankSubtitleTracks(ev.tracks);
      this.lastTracks = ranked;
      this.onTracksCallback?.(this.parseUrlContext(), ranked);
    });
  }

  stop(): void {
    this.unsubscribeBridge?.();
    this.unsubscribeBridge = null;
    this.onTracksCallback = null;
  }

  parseUrlContext(): VideoContext {
    const url = new URL(window.location.href);
    const playMatch = url.pathname.match(/\/play\/(\d+)(?:\/(\d+))?/);
    const videoMatch = url.pathname.match(/\/video\/(\d+)/);
    const videoId = playMatch?.[2] || playMatch?.[1] || videoMatch?.[1] || '';

    return {
      site: 'bilibili.tv',
      videoId,
      title: document.title.replace(/\s*-\s*Bilibili$/i, '').trim(),
      url: window.location.href,
    };
  }

  async refresh(context?: VideoContext): Promise<SubtitleTrack[]> {
    if (this.lastTracks.length > 0) {
      return this.lastTracks;
    }

    const ctx = context ?? this.parseUrlContext();
    if (!ctx.videoId) return [];

    // Fallback: query bilibili.tv international gateway subtitle endpoint
    const isEpisode = window.location.pathname.includes('/play/');
    const paramKey = isEpisode ? 'episode_id' : 'aid';
    const endpoint = `https://api.bilibili.tv/intl/gateway/web/v2/subtitle?s_locale=en_US&platform=web&${paramKey}=${encodeURIComponent(ctx.videoId)}`;

    try {
      const res = await fetch(endpoint, { credentials: 'include' });
      if (!res.ok) return [];
      const json = (await res.json()) as {
        data?: {
          subtitles?: Array<{
            id?: number | string;
            key?: string;
            lang?: string;
            title?: string;
            url?: string;
          }>;
        };
      };

      const raw = json.data?.subtitles ?? [];
      const tracks: SubtitleTrack[] = raw
        .filter((s) => Boolean(s.url))
        .map((s, idx) => {
          const url = normalizeSubtitleUrl(s.url ?? '');
          const lang = s.key || s.lang || `tv-${idx}`;
          return {
            id: String(s.id || `${lang}-${idx}`),
            lang,
            label: s.title || s.lang || lang,
            url,
            format: url.endsWith('.srt') ? 'srt' : url.endsWith('.ass') ? 'ass' : 'bcc',
          };
        });

      const ranked = rankSubtitleTracks(tracks);
      this.lastTracks = ranked;
      return ranked;
    } catch {
      return [];
    }
  }

  async fetchTrackCues(track: SubtitleTrack): Promise<SubtitleCue[]> {
    if (track.rawPayload) {
      return detectAndParseSubtitle(track.rawPayload, track.url);
    }
    const text = await downloadSubtitleText(track.url, this.bridge);
    return detectAndParseSubtitle(text, track.url);
  }
}
