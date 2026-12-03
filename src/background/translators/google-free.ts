import { fetchWithRetry, type TranslationContext, type TranslationProvider } from './base';

const DELIMITER_REGEX = /\[\s*\[\s*\[\s*(\d+)\s*\]\s*\]\s*\]/g;

function normalizeGoogleLang(lang: string): string {
  if (!lang || lang === 'auto') return 'auto';
  const lower = lang.toLowerCase();
  if (lower === 'ai-zh' || lower === 'zh' || lower === 'zh-hans') return 'zh-CN';
  if (lower === 'zh-hant' || lower === 'zh-hk' || lower === 'zh-tw') return 'zh-TW';
  if (lower === 'pt-br') return 'pt';
  return lang;
}

export function packTextsWithDelimiters(texts: string[]): string {
  return texts.map((t, i) => `[[[${i}]]]\n${t}`).join('\n');
}

export function unpackDelimitedTranslation(
  translatedBlob: string,
  expectedCount: number
): string[] | null {
  const matches = Array.from(translatedBlob.matchAll(DELIMITER_REGEX));
  if (matches.length !== expectedCount) return null;

  const result = new Array<string>(expectedCount).fill('');
  const seen = new Set<number>();

  for (let i = 0; i < matches.length; i++) {
    const match = matches[i];
    const idx = Number(match[1]);
    if (!Number.isInteger(idx) || idx < 0 || idx >= expectedCount || seen.has(idx)) {
      return null;
    }
    seen.add(idx);

    const contentStart = (match.index ?? 0) + match[0].length;
    const contentEnd = i + 1 < matches.length ? (matches[i + 1].index ?? translatedBlob.length) : translatedBlob.length;
    result[idx] = translatedBlob.slice(contentStart, contentEnd).trim();
  }

  return seen.size === expectedCount ? result : null;
}

export class GoogleFreeTranslator implements TranslationProvider {
  readonly id = 'google-free' as const;
  readonly name = 'Google Translate (Gratuito)';

  async translateBatch(texts: string[], ctx: TranslationContext): Promise<string[]> {
    if (texts.length === 0) return [];
    if (texts.length === 1) {
      const single = await this.callGoogle(texts[0], ctx);
      return [single.trim()];
    }

    const packed = packTextsWithDelimiters(texts);
    try {
      const translatedBlob = await this.callGoogle(packed, ctx);
      const unpacked = unpackDelimitedTranslation(translatedBlob, texts.length);
      if (unpacked) {
        return unpacked;
      }
    } catch (err) {
      if (texts.length <= 2) throw err;
    }

    // Fallback: split batch in half if delimiter alignment failed or payload was too large
    const mid = Math.ceil(texts.length / 2);
    const left = await this.translateBatch(texts.slice(0, mid), ctx);
    const right = await this.translateBatch(texts.slice(mid), ctx);
    return [...left, ...right];
  }

  private async callGoogle(queryText: string, ctx: TranslationContext): Promise<string> {
    const sl = normalizeGoogleLang(ctx.sourceLang);
    const tl = normalizeGoogleLang(ctx.targetLang);

    const url = new URL('https://translate.googleapis.com/translate_a/single');
    url.searchParams.set('client', 'gtx');
    url.searchParams.set('sl', sl);
    url.searchParams.set('tl', tl);
    url.searchParams.set('dt', 't');

    const body = new URLSearchParams({ q: queryText });
    const response = await fetchWithRetry(url.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
      },
      body: body.toString(),
    });

    if (!response.ok) {
      throw new Error(`Google Translate retornou HTTP ${response.status}`);
    }

    const data = (await response.json()) as unknown[];
    if (!Array.isArray(data) || !Array.isArray(data[0])) {
      throw new Error('Formato inesperado na resposta do Google Translate.');
    }

    return (data[0] as unknown[])
      .map((segment) => (Array.isArray(segment) && typeof segment[0] === 'string' ? segment[0] : ''))
      .join('');
  }
}
