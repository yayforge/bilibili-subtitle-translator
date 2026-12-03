import {
  buildLlmSystemPrompt,
  fetchWithRetry,
  parseLlmStructuredResponse,
  type TranslationContext,
  type TranslationProvider,
} from './base';

export class OpenAITranslator implements TranslationProvider {
  readonly id = 'openai' as const;
  readonly name = 'OpenAI / Compatível (Ollama, DeepSeek, Groq)';

  async translateBatch(texts: string[], ctx: TranslationContext): Promise<string[]> {
    if (texts.length === 0) return [];
    const baseUrl = (ctx.credentials.openaiBaseUrl.trim() || 'https://api.openai.com/v1').replace(
      /\/+$/,
      ''
    );
    const apiKey = ctx.credentials.openaiApiKey.trim();
    const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i.test(baseUrl);

    if (!apiKey && !isLocal) {
      throw new Error('Chave de API OpenAI/compatível não configurada nas Opções.');
    }

    const model = ctx.credentials.openaiModel.trim() || 'gpt-4o-mini';
    const endpoint = `${baseUrl}/chat/completions`;
    const payloadItems = texts.map((text, id) => ({ id, text }));
    const systemPrompt = buildLlmSystemPrompt(ctx.targetLang, ctx.credentials.customGlossary);

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    const response = await fetchWithRetry(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        temperature: 0.2,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: JSON.stringify({ subtitles: payloadItems }) },
        ],
      }),
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      throw new Error(`OpenAI API HTTP ${response.status}: ${errText.slice(0, 180)}`);
    }

    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const raw = data.choices?.[0]?.message?.content;
    if (!raw) {
      throw new Error('API OpenAI retornou conteúdo vazio.');
    }

    return parseLlmStructuredResponse(raw, texts.length);
  }
}
