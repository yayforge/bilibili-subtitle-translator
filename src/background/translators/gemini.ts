import {
  buildLlmSystemPrompt,
  fetchWithRetry,
  parseLlmStructuredResponse,
  type TranslationContext,
  type TranslationProvider,
} from './base';

export class GeminiTranslator implements TranslationProvider {
  readonly id = 'gemini' as const;
  readonly name = 'Google Gemini API';

  async translateBatch(texts: string[], ctx: TranslationContext): Promise<string[]> {
    if (texts.length === 0) return [];
    const apiKey = ctx.credentials.geminiApiKey.trim();
    if (!apiKey) {
      throw new Error('Chave da API Gemini não configurada nas Opções.');
    }

    const model = ctx.credentials.geminiModel.trim() || 'gemini-2.5-flash';
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const payloadItems = texts.map((text, id) => ({ id, text }));
    const systemPrompt = buildLlmSystemPrompt(ctx.targetLang, ctx.credentials.customGlossary);

    const response = await fetchWithRetry(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: systemPrompt }],
        },
        contents: [
          {
            role: 'user',
            parts: [{ text: JSON.stringify({ subtitles: payloadItems }) }],
          },
        ],
        generationConfig: {
          temperature: 0.2,
          responseMimeType: 'application/json',
        },
      }),
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      throw new Error(`Gemini API HTTP ${response.status}: ${errText.slice(0, 180)}`);
    }

    const data = (await response.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const raw = data.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!raw) {
      throw new Error('Gemini API retornou resposta vazia.');
    }

    return parseLlmStructuredResponse(raw, texts.length);
  }
}
