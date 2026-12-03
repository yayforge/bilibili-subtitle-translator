import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildCacheKey, TranslationCache } from '../src/background/cache';
import { DeepLTranslator } from '../src/background/translators/deepl';
import { GeminiTranslator } from '../src/background/translators/gemini';
import {
  GoogleFreeTranslator,
  packTextsWithDelimiters,
  unpackDelimitedTranslation,
} from '../src/background/translators/google-free';
import { OpenAITranslator } from '../src/background/translators/openai';
import { DEFAULT_SETTINGS } from '../src/core/settings';

const baseCtx = {
  sourceLang: 'zh-CN',
  targetLang: 'pt-BR',
  credentials: { ...DEFAULT_SETTINGS.credentials },
};

describe('Translators & Cache', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('packs and unpacks Google Free delimiters even with inserted whitespace', () => {
    const packed = packTextsWithDelimiters(['你好', '再见']);
    expect(packed).toContain('[[[0]]]');
    expect(packed).toContain('[[[1]]]');

    const unpacked = unpackDelimitedTranslation('[ [ [ 0 ] ] ]\nOlá\n[[[1]]]\nTchau', 2);
    expect(unpacked).toEqual(['Olá', 'Tchau']);
  });

  it('GoogleFreeTranslator splits batch recursively when delimiters are corrupted', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const bodyStr = String(init?.body ?? '');
      const decoded = decodeURIComponent(bodyStr.replace(/^q=/, '').replace(/\+/g, ' '));
      // Simulate corrupted delimiter only when batch has >1 item
      if (decoded.includes('[[[1]]]')) {
        return new Response(JSON.stringify([[['CORRUPTED OUTPUT']]]), { status: 200 });
      }
      const map: Record<string, string> = {
        '你好': 'Olá',
        '世界': 'Mundo',
      };
      return new Response(JSON.stringify([[[map[decoded] ?? decoded]]]), { status: 200 });
    });

    const translator = new GoogleFreeTranslator();
    const res = await translator.translateBatch(['你好', '世界'], baseCtx);
    expect(res).toEqual(['Olá', 'Mundo']);
    expect(fetchMock).toHaveBeenCalledTimes(3); // 1 failed batch + 2 single fallback calls
  });

  it('GeminiTranslator sends structured JSON prompt and parses response', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      translations: [
                        { id: 0, text: 'Bem-vindo ao canal' },
                        { id: 1, text: 'Deixe seu like' },
                      ],
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200 }
      )
    );

    const translator = new GeminiTranslator();
    const res = await translator.translateBatch(['欢迎来到频道', '请点赞'], {
      ...baseCtx,
      credentials: { ...baseCtx.credentials, geminiApiKey: 'test-key' },
    });
    expect(res).toEqual(['Bem-vindo ao canal', 'Deixe seu like']);
  });

  it('OpenAITranslator supports local Ollama without API key', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: '```json\n{"translations":[{"id":0,"text":"Teste local"}]}\n```',
              },
            },
          ],
        }),
        { status: 200 }
      )
    );

    const translator = new OpenAITranslator();
    const res = await translator.translateBatch(['本地测试'], {
      ...baseCtx,
      credentials: {
        ...baseCtx.credentials,
        openaiBaseUrl: 'http://localhost:11434/v1',
        openaiApiKey: '',
        openaiModel: 'qwen2.5:7b',
      },
    });
    expect(res).toEqual(['Teste local']);
    expect(fetchMock.mock.calls[0][0]).toBe('http://localhost:11434/v1/chat/completions');
  });

  it('DeepLTranslator detects Free (:fx) vs Pro endpoint automatically', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ translations: [{ text: 'Olá mundo' }] }), { status: 200 })
    );

    const translator = new DeepLTranslator();
    const res = await translator.translateBatch(['你好世界'], {
      ...baseCtx,
      credentials: { ...baseCtx.credentials, deeplApiKey: 'abc-123:fx' },
    });
    expect(res).toEqual(['Olá mundo']);
    expect(fetchMock.mock.calls[0][0]).toBe('https://api-free.deepl.com/v2/translate');
  });

  it('TranslationCache stores, retrieves, reports stats, and clears entries', async () => {
    const cache = new TranslationCache();
    const key = buildCacheKey('google-free', 'pt-BR', '你好');
    await cache.setMany([{ key, value: 'Olá' }]);

    const found = await cache.getMany([key, 'missing-key']);
    expect(found.get(key)).toBe('Olá');
    expect(found.has('missing-key')).toBe(false);

    const stats = await cache.getStats();
    expect(stats.entries).toBe(1);

    await cache.clear();
    expect((await cache.getStats()).entries).toBe(0);
  });
});
