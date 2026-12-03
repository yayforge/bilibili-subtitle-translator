export type BilibiliSite = 'bilibili.com' | 'bilibili.tv';

export type DisplayMode = 'dual' | 'translated' | 'original' | 'off';

export type ProviderId = 'google-free' | 'gemini' | 'openai' | 'deepl';

export type DualOrder = 'translated-first' | 'original-first';

export type LiveMode = 'cc' | 'hardsub' | 'audio';

export type HardsubEngine = 'auto' | 'local-ocr' | 'gemini' | 'openai';

export type AudioEngine = 'auto' | 'gemini' | 'openai-whisper';

export interface HardsubRegion {
  topPercent: number; // 0..90
  heightPercent: number; // 8..45
  leftPercent: number; // 0..40
  widthPercent: number; // 20..100
}

export interface SubtitleCue {
  id: number;
  start: number; // seconds
  end: number; // seconds
  original: string;
  translated?: string;
}

export interface SubtitleTrack {
  id: string;
  lang: string; // e.g. 'ai-zh', 'zh-CN', 'en'
  label: string; // human-readable label
  url: string;
  isAiGenerated?: boolean;
  format?: 'bcc' | 'srt' | 'vtt' | 'ass' | 'unknown';
  /** Optional already-intercepted raw payload to avoid redundant network fetches */
  rawPayload?: unknown;
}

export interface VideoContext {
  site: BilibiliSite;
  videoId: string; // bvid/aid or bilibili.tv ep/video id
  cid?: string;
  part?: number;
  title?: string;
  url: string;
}

export type SubtitleStatusKind =
  | 'idle'
  | 'detecting'
  | 'loading-track'
  | 'translating'
  | 'ready'
  | 'live-hardsub'
  | 'live-audio'
  | 'no-subtitles'
  | 'login-required'
  | 'error';

export interface TabSubtitleState {
  site: BilibiliSite | null;
  videoContext: VideoContext | null;
  status: SubtitleStatusKind;
  statusMessage: string;
  liveMode: LiveMode;
  tracks: SubtitleTrack[];
  activeTrackId: string | null;
  totalCues: number;
  translatedCues: number;
  providerId: ProviderId;
  targetLang: string;
  displayMode: DisplayMode;
  enabled: boolean;
}

/**
 * Extensible contract for subtitle sources.
 */
export interface SubtitleSourceProvider {
  readonly name: string;
  readonly site: BilibiliSite | 'any';
  start(onTracksUpdated: (context: VideoContext, tracks: SubtitleTrack[]) => void): void;
  stop(): void;
  refresh(context?: VideoContext): Promise<SubtitleTrack[]>;
  fetchTrackCues(track: SubtitleTrack): Promise<SubtitleCue[]>;
}

export interface OverlayStyleSettings {
  fontSize: number; // px for primary line (14..42)
  secondaryScale: number; // ratio for secondary line (0.65..1.0)
  translatedColor: string;
  originalColor: string;
  backgroundColor: string;
  backgroundOpacity: number; // 0..1
  fontFamily: string;
  bottomOffsetPercent: number; // 2..85 (% from bottom of player)
  dualOrder: DualOrder;
  hideNativeSubtitles: boolean;
  textShadow: boolean;
}

export interface ProviderCredentials {
  geminiApiKey: string;
  geminiModel: string;
  openaiApiKey: string;
  openaiBaseUrl: string;
  openaiModel: string;
  whisperModel: string;
  deeplApiKey: string;
  customGlossary: string;
}

export interface LiveCaptureSettings {
  hardsubEngine: HardsubEngine;
  audioEngine: AudioEngine;
  ocrLang: string; // 'chi_sim' | 'chi_sim+eng' | 'jpn' | 'eng'
  hardsubRegion: HardsubRegion;
  showCaptureBox: boolean;
  audioChunkSeconds: number; // 3..8
}

export interface UserSettings {
  enabled: boolean;
  targetLang: string;
  sourceLangHint: string; // 'auto' | 'zh-CN' | 'ja' | 'en'
  displayMode: DisplayMode;
  providerId: ProviderId;
  style: OverlayStyleSettings;
  credentials: ProviderCredentials;
  live: LiveCaptureSettings;
}

export interface TranslateBatchRequest {
  type: 'TRANSLATE_BATCH';
  texts: string[];
  sourceLang: string;
  targetLang: string;
  providerId?: ProviderId;
}

export interface TranslateBatchResponse {
  ok: true;
  translations: string[];
  cachedCount: number;
}

export interface ErrorResponse {
  ok: false;
  error: string;
}

export interface TestProviderRequest {
  type: 'TEST_PROVIDER';
  providerId: ProviderId;
  targetLang: string;
  credentials?: ProviderCredentials;
}

export interface TestProviderResponse {
  ok: true;
  sampleInput: string;
  sampleOutput: string;
  latencyMs: number;
}

export interface FetchSubtitleUrlRequest {
  type: 'FETCH_SUBTITLE_URL';
  url: string;
}

export interface FetchSubtitleUrlResponse {
  ok: true;
  text: string;
  contentType: string;
}

export interface RecognizeHardsubRequest {
  type: 'RECOGNIZE_HARDSUB';
  imageDataUrl: string;
  targetLang: string;
  engine?: HardsubEngine;
  ocrLang?: string;
}

export interface RecognizeHardsubResponse {
  ok: true;
  original: string;
  translated: string;
  engineUsed: string;
}

export interface StartAudioTranslationRequest {
  type: 'START_AUDIO_TRANSLATION';
  tabId: number;
}

export interface StopAudioTranslationRequest {
  type: 'STOP_AUDIO_TRANSLATION';
  tabId?: number;
}

export interface GetAudioStatusRequest {
  type: 'GET_AUDIO_STATUS';
  tabId: number;
}

export interface AudioStatusResponse {
  ok: true;
  active: boolean;
  tabId: number | null;
}

export interface SetLiveModeRequest {
  type: 'SET_LIVE_MODE';
  mode: LiveMode;
}

export interface LiveSubtitleUpdateMessage {
  type: 'LIVE_SUBTITLE_UPDATE';
  source: 'audio' | 'hardsub';
  original: string;
  translated: string;
  statusText?: string;
  error?: string;
}

export interface GetCacheStatsRequest {
  type: 'GET_CACHE_STATS';
}

export interface CacheStatsResponse {
  ok: true;
  entries: number;
  approxBytes: number;
}

export interface ClearCacheRequest {
  type: 'CLEAR_CACHE';
}

export interface GetTabStateRequest {
  type: 'GET_TAB_STATE';
}

export interface SelectTrackRequest {
  type: 'SELECT_TRACK';
  trackId: string;
}

export interface ExportSubtitlesRequest {
  type: 'EXPORT_SUBTITLES';
  format: 'srt' | 'vtt';
  mode: 'dual' | 'translated' | 'original';
}

export interface ExportSubtitlesResponse {
  ok: true;
  filename: string;
  content: string;
}

export interface RefreshSubtitlesRequest {
  type: 'REFRESH_SUBTITLES';
}

// Internal messages routed between Service Worker and Offscreen Document
export interface OffscreenOcrRequest {
  target: 'offscreen';
  type: 'OFFSCREEN_OCR_IMAGE';
  imageDataUrl: string;
  ocrLang: string;
}

export interface OffscreenStartAudioRequest {
  target: 'offscreen';
  type: 'OFFSCREEN_START_AUDIO';
  streamId: string;
  tabId: number;
  chunkDurationMs: number;
}

export interface OffscreenStopAudioRequest {
  target: 'offscreen';
  type: 'OFFSCREEN_STOP_AUDIO';
}

export interface OffscreenAudioChunkMessage {
  type: 'OFFSCREEN_AUDIO_CHUNK';
  tabId: number;
  wavBase64: string;
  rms: number;
}

export type RuntimeMessage =
  | TranslateBatchRequest
  | TestProviderRequest
  | FetchSubtitleUrlRequest
  | RecognizeHardsubRequest
  | StartAudioTranslationRequest
  | StopAudioTranslationRequest
  | GetAudioStatusRequest
  | SetLiveModeRequest
  | LiveSubtitleUpdateMessage
  | GetCacheStatsRequest
  | ClearCacheRequest
  | GetTabStateRequest
  | SelectTrackRequest
  | ExportSubtitlesRequest
  | RefreshSubtitlesRequest
  | OffscreenOcrRequest
  | OffscreenStartAudioRequest
  | OffscreenStopAudioRequest
  | OffscreenAudioChunkMessage;

export interface SupportedLanguage {
  code: string;
  label: string;
  deeplCode: string;
}

export const SUPPORTED_TARGET_LANGUAGES: SupportedLanguage[] = [
  { code: 'pt-BR', label: 'Português (Brasil)', deeplCode: 'PT-BR' },
  { code: 'en', label: 'English', deeplCode: 'EN-US' },
  { code: 'es', label: 'Español', deeplCode: 'ES' },
  { code: 'fr', label: 'Français', deeplCode: 'FR' },
  { code: 'de', label: 'Deutsch', deeplCode: 'DE' },
  { code: 'it', label: 'Italiano', deeplCode: 'IT' },
  { code: 'ja', label: '日本語 (Japonês)', deeplCode: 'JA' },
  { code: 'ko', label: '한국어 (Coreano)', deeplCode: 'KO' },
  { code: 'zh-CN', label: '中文 (Chinês Simplificado)', deeplCode: 'ZH-HANS' },
];
