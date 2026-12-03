import type {
  AudioEngine,
  HardsubEngine,
  ProviderCredentials,
  UserSettings,
} from '../core/types';
import { fetchWithRetry, getLanguageDisplayName } from './translators/base';

export interface LiveRecognitionResult {
  original: string;
  translated: string;
}

export function resolveHardsubEngine(
  requested: HardsubEngine | undefined,
  settings: UserSettings
): 'gemini' | 'openai' | 'local-ocr' {
  const mode = requested ?? settings.live.hardsubEngine ?? 'auto';
  if (mode !== 'auto') return mode;

  if (settings.credentials.geminiApiKey.trim()) return 'gemini';
  const baseUrl = settings.credentials.openaiBaseUrl.trim();
  const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i.test(baseUrl);
  if (settings.credentials.openaiApiKey.trim() || (baseUrl && isLocal)) {
    return 'openai';
  }
  return 'local-ocr';
}

export function resolveAudioEngine(
  requested: AudioEngine | undefined,
  settings: UserSettings
): 'gemini' | 'openai-whisper' | null {
  const mode = requested ?? settings.live.audioEngine ?? 'auto';
  if (mode === 'gemini') {
    return settings.credentials.geminiApiKey.trim() ? 'gemini' : null;
  }
  if (mode === 'openai-whisper') {
    const baseUrl = settings.credentials.openaiBaseUrl.trim();
    const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i.test(baseUrl);
    return settings.credentials.openaiApiKey.trim() || isLocal ? 'openai-whisper' : null;
  }

  // auto
  if (settings.credentials.geminiApiKey.trim()) return 'gemini';
  const baseUrl = settings.credentials.openaiBaseUrl.trim();
  const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i.test(baseUrl);
  if (settings.credentials.openaiApiKey.trim() || (baseUrl && isLocal)) {
    return 'openai-whisper';
  }
  return null;
}

export function parseDualJsonResponse(rawText: string): LiveRecognitionResult {
  const cleaned = rawText
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const parsed = JSON.parse(cleaned) as { original?: string; translated?: string };
  return {
    original: typeof parsed.original === 'string' ? parsed.original.trim() : '',
    translated: typeof parsed.translated === 'string' ? parsed.translated.trim() : '',
  };
}

function stripDataUrlPrefix(dataUrl: string): { mimeType: string; base64: string } {
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (match) {
    return { mimeType: match[1], base64: match[2] };
  }
  return { mimeType: 'image/jpeg', base64: dataUrl };
}

function base64ToBlob(base64: string, mimeType: string): Blob {
  const binStr = atob(base64);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) {
    bytes[i] = binStr.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

export async function recognizeHardsubWithGemini(
  imageDataUrl: string,
  targetLang: string,
  credentials: ProviderCredentials
): Promise<LiveRecognitionResult> {
  const apiKey = credentials.geminiApiKey.trim();
  if (!apiKey) {
    throw new Error('Configure sua chave Gemini nas Opções para usar Gemini Vision.');
  }

  const model = credentials.geminiModel.trim() || 'gemini-2.5-flash';
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const { mimeType, base64 } = stripDataUrlPrefix(imageDataUrl);
  const langName = getLanguageDisplayName(targetLang);
  const glossary = credentials.customGlossary.trim()
    ? `\nGlossary: ${credentials.customGlossary.trim()}`
    : '';

  const prompt = [
    'This cropped image is from the bottom subtitle area of a Bilibili video.',
    'Extract ONLY the burned-in subtitle caption text (ignore watermarks, UI buttons, timestamps, or background slides).',
    `Translate the extracted subtitle naturally and concisely into ${langName} (${targetLang}).`,
    'If there is NO subtitle text visible, return {"original":"","translated":""}.',
    'Return ONLY valid JSON: {"original":"...","translated":"..."}.',
    glossary,
  ]
    .filter(Boolean)
    .join('\n');

  const res = await fetchWithRetry(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [
        {
          role: 'user',
          parts: [
            { text: prompt },
            { inlineData: { mimeType, data: base64 } },
          ],
        },
      ],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json',
      },
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Gemini Vision HTTP ${res.status}: ${errText.slice(0, 140)}`);
  }

  const data = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const raw = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!raw) return { original: '', translated: '' };
  return parseDualJsonResponse(raw);
}

export async function recognizeHardsubWithOpenAI(
  imageDataUrl: string,
  targetLang: string,
  credentials: ProviderCredentials
): Promise<LiveRecognitionResult> {
  const baseUrl = (credentials.openaiBaseUrl.trim() || 'https://api.openai.com/v1').replace(
    /\/+$/,
    ''
  );
  const apiKey = credentials.openaiApiKey.trim();
  const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i.test(baseUrl);
  if (!apiKey && !isLocal) {
    throw new Error('Configure a API Key OpenAI ou um endpoint local (Ollama) nas Opções.');
  }

  const model = credentials.openaiModel.trim() || 'gpt-4o-mini';
  const langName = getLanguageDisplayName(targetLang);

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const res = await fetchWithRetry(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model,
      temperature: 0.1,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text: `Read ONLY the subtitle caption text from this cropped Bilibili video frame and translate it naturally into ${langName} (${targetLang}). If there is no subtitle, return {"original":"","translated":""}. Return ONLY JSON: {"original":"...","translated":"..."}.`,
            },
            {
              type: 'image_url',
              image_url: { url: imageDataUrl, detail: 'low' },
            },
          ],
        },
      ],
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Vision API HTTP ${res.status}: ${errText.slice(0, 140)}`);
  }

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const raw = data.choices?.[0]?.message?.content;
  if (!raw) return { original: '', translated: '' };
  return parseDualJsonResponse(raw);
}

export async function transcribeAudioWithGemini(
  wavBase64: string,
  targetLang: string,
  credentials: ProviderCredentials
): Promise<LiveRecognitionResult> {
  const apiKey = credentials.geminiApiKey.trim();
  if (!apiKey) {
    throw new Error('Configure sua chave Gemini nas Opções para transcrição de áudio.');
  }

  const model = credentials.geminiModel.trim() || 'gemini-2.5-flash';
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const langName = getLanguageDisplayName(targetLang);
  const glossary = credentials.customGlossary.trim()
    ? `\nGlossary: ${credentials.customGlossary.trim()}`
    : '';

  const prompt = [
    'Listen to this short audio clip from a Bilibili video.',
    'Transcribe the spoken speech accurately and translate it naturally and concisely as subtitles into ' +
      `${langName} (${targetLang}).`,
    'If the clip contains only silence, background music, or unintelligible noise, return {"original":"","translated":""}.',
    'Return ONLY valid JSON: {"original":"...","translated":"..."}.',
    glossary,
  ]
    .filter(Boolean)
    .join('\n');

  const res = await fetchWithRetry(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [
        {
          role: 'user',
          parts: [
            { text: prompt },
            { inlineData: { mimeType: 'audio/wav', data: wavBase64 } },
          ],
        },
      ],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json',
      },
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Gemini Audio HTTP ${res.status}: ${errText.slice(0, 140)}`);
  }

  const data = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const raw = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!raw) return { original: '', translated: '' };
  return parseDualJsonResponse(raw);
}

export async function transcribeAudioWithOpenAIWhisper(
  wavBase64: string,
  credentials: ProviderCredentials
): Promise<string> {
  const baseUrl = (credentials.openaiBaseUrl.trim() || 'https://api.openai.com/v1').replace(
    /\/+$/,
    ''
  );
  const apiKey = credentials.openaiApiKey.trim();
  const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i.test(baseUrl);
  if (!apiKey && !isLocal) {
    throw new Error('Configure a API Key OpenAI ou servidor Whisper local nas Opções.');
  }

  const form = new FormData();
  form.append('file', base64ToBlob(wavBase64, 'audio/wav'), 'chunk.wav');
  form.append('model', credentials.whisperModel.trim() || 'whisper-1');

  const headers: Record<string, string> = {};
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const res = await fetchWithRetry(`${baseUrl}/audio/transcriptions`, {
    method: 'POST',
    headers,
    body: form,
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Whisper API HTTP ${res.status}: ${errText.slice(0, 140)}`);
  }

  const data = (await res.json()) as { text?: string };
  return (data.text ?? '').trim();
}
