import {
  SUPPORTED_TARGET_LANGUAGES,
  type ProviderCredentials,
  type ProviderId,
} from '../../core/types';

export interface TranslationContext {
  sourceLang: string;
  targetLang: string;
  credentials: ProviderCredentials;
}

export interface TranslationProvider {
  readonly id: ProviderId;
  readonly name: string;
  translateBatch(texts: string[], ctx: TranslationContext): Promise<string[]>;
}

export function getLanguageDisplayName(code: string): string {
  const found = SUPPORTED_TARGET_LANGUAGES.find(
    (l) => l.code.toLowerCase() === code.toLowerCase()
  );
  return found ? found.label : code;
}

export function getDeepLTargetCode(code: string): string {
  const found = SUPPORTED_TARGET_LANGUAGES.find(
    (l) => l.code.toLowerCase() === code.toLowerCase()
  );
  if (found) return found.deeplCode;
  return code.toUpperCase();
}

export function buildLlmSystemPrompt(targetLang: string, customGlossary?: string): string {
  const langName = getLanguageDisplayName(targetLang);
  const glossarySection = customGlossary?.trim()
    ? `\nUser glossary / terminology rules:\n${customGlossary.trim()}\n`
    : '';

  return [
    `You are an expert subtitle translator for Bilibili videos (primarily Chinese/Japanese/English video content, internet slang, gaming, anime, and tech commentary).`,
    `Translate each numbered subtitle cue naturally and concisely into ${langName} (${targetLang}).`,
    `Preserve Bilibili cultural nuance (e.g., UP主 -> criador/UP, 弹幕 -> danmaku/comentários na tela, 一键三连 -> curtir/moeda/favoritar) so it reads smoothly as real subtitles.`,
    `Keep each translation concise enough to read quickly on screen.`,
    `Return ONLY valid JSON in the exact format: {"translations":[{"id":0,"text":"..."}, ...]}.`,
    `You MUST return the exact same number of items with matching numeric "id" values in order.`,
    glossarySection,
  ]
    .filter(Boolean)
    .join('\n');
}

export function parseLlmStructuredResponse(
  rawText: string,
  expectedCount: number
): string[] {
  const cleaned = rawText
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const parsed = JSON.parse(cleaned) as
    | { translations?: Array<{ id?: number; text?: string }> }
    | Array<{ id?: number; text?: string } | string>;

  const result = new Array<string>(expectedCount).fill('');

  const list = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.translations)
      ? parsed.translations
      : null;

  if (!list) {
    throw new Error('Resposta JSON do modelo não contém a lista "translations".');
  }

  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (typeof item === 'string') {
      if (i < expectedCount) result[i] = item.trim();
    } else if (item && typeof item === 'object') {
      const idx = typeof item.id === 'number' ? item.id : i;
      if (idx >= 0 && idx < expectedCount && typeof item.text === 'string') {
        result[idx] = item.text.trim();
      }
    }
  }

  if (result.some((s) => s.length === 0)) {
    throw new Error('Resposta do modelo retornou itens vazios ou fora de índice.');
  }

  return result;
}

export async function fetchWithRetry(
  url: string,
  init: RequestInit,
  maxRetries = 2,
  baseDelayMs = 450
): Promise<Response> {
  let lastError: Error | null = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const response = await fetch(url, init);
      if (response.ok) return response;

      const isRetryable = response.status === 429 || response.status >= 500;
      if (!isRetryable || attempt === maxRetries) {
        return response;
      }
      await sleep(baseDelayMs * Math.pow(2, attempt));
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      if (attempt === maxRetries) throw lastError;
      await sleep(baseDelayMs * Math.pow(2, attempt));
    }
  }
  throw lastError ?? new Error('Falha de rede na requisição.');
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
