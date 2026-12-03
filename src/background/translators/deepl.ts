import {
  fetchWithRetry,
  getDeepLTargetCode,
  type TranslationContext,
  type TranslationProvider,
} from './base';

export class DeepLTranslator implements TranslationProvider {
  readonly id = 'deepl' as const;
  readonly name = 'DeepL API';

  async translateBatch(texts: string[], ctx: TranslationContext): Promise<string[]> {
    if (texts.length === 0) return [];
    const apiKey = ctx.credentials.deeplApiKey.trim();
    if (!apiKey) {
      throw new Error('Chave da API DeepL não configurada nas Opções.');
    }

    const isFreeKey = apiKey.endsWith(':fx');
    const endpoint = isFreeKey
      ? 'https://api-free.deepl.com/v2/translate'
      : 'https://api.deepl.com/v2/translate';

    const targetLang = getDeepLTargetCode(ctx.targetLang);

    const response = await fetchWithRetry(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `DeepL-Auth-Key ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        text: texts,
        target_lang: targetLang,
      }),
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      throw new Error(`DeepL API HTTP ${response.status}: ${errText.slice(0, 180)}`);
    }

    const data = (await response.json()) as {
      translations?: Array<{ text: string }>;
    };

    if (!Array.isArray(data.translations) || data.translations.length !== texts.length) {
      throw new Error('DeepL retornou número inesperado de traduções.');
    }

    return data.translations.map((t) => t.text.trim());
  }
}
