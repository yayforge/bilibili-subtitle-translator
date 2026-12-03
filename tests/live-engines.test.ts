import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  recognizeHardsubWithGemini,
  recognizeHardsubWithOpenAI,
  resolveAudioEngine,
  resolveHardsubEngine,
  transcribeAudioWithGemini,
  transcribeAudioWithOpenAIWhisper,
} from '../src/background/live-engines';
import { computeSignatureDiff } from '../src/content/hardsub/hardsub-reader';
import {
  cleanCjkOcrText,
  computeRms,
  downsampleAndEncodeWav,
  uint8ArrayToBase64,
} from '../src/core/audio-wav';
import { DEFAULT_SETTINGS, mergeSettings } from '../src/core/settings';

describe('Phase 2: Hardsub OCR/Vision & Live Audio Engines', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('encodes valid 16kHz mono RIFF/WAVE PCM header and computes RMS energy', () => {
    const silence = new Float32Array(4800).fill(0);
    expect(computeRms(silence)).toBe(0);

    const tone = new Float32Array(48000); // 1s at 48kHz
    for (let i = 0; i < tone.length; i++) {
      tone[i] = Math.sin((2 * Math.PI * 440 * i) / 48000) * 0.5;
    }
    expect(computeRms(tone)).toBeGreaterThan(0.3);

    const wav = downsampleAndEncodeWav(tone, 48000, 16000);
    const header = String.fromCharCode(...wav.slice(0, 4));
    const wave = String.fromCharCode(...wav.slice(8, 12));
    expect(header).toBe('RIFF');
    expect(wave).toBe('WAVE');
    // 1 second at 16kHz * 2 bytes/sample + 44 header bytes = 32044 bytes
    expect(wav.byteLength).toBe(32044);
    expect(uint8ArrayToBase64(wav.slice(0, 4))).toBe(btoa('RIFF'));
  });

  it('cleans spurious spaces Tesseract inserts between CJK characters', () => {
    expect(cleanCjkOcrText('接 下 来 我 们 再 看 一 下')).toBe('接下来我们再看一下');
    expect(cleanCjkOcrText('给 DeepSeek 加上 全 模 态')).toBe('给 DeepSeek 加上全模态');
    expect(cleanCjkOcrText('___\n...\n')).toBe('');
  });

  it('computes normalized signature pixel differences accurately', () => {
    const a = new Uint8Array([0, 0, 255, 255]);
    const b = new Uint8Array([0, 0, 255, 255]);
    const c = new Uint8Array([255, 255, 0, 0]);
    expect(computeSignatureDiff(a, b)).toBe(0);
    expect(computeSignatureDiff(a, c)).toBe(1);
  });

  it('resolves auto engines cleanly based on configured keys', () => {
    expect(resolveHardsubEngine('auto', DEFAULT_SETTINGS)).toBe('local-ocr');
    expect(resolveAudioEngine('auto', DEFAULT_SETTINGS)).toBeNull();

    const withGemini = mergeSettings({
      credentials: { ...DEFAULT_SETTINGS.credentials, geminiApiKey: 'AIzaTest' },
    });
    expect(resolveHardsubEngine('auto', withGemini)).toBe('gemini');
    expect(resolveAudioEngine('auto', withGemini)).toBe('gemini');

    const withOllama = mergeSettings({
      credentials: {
        ...DEFAULT_SETTINGS.credentials,
        openaiBaseUrl: 'http://localhost:11434/v1',
      },
    });
    expect(resolveHardsubEngine('auto', withOllama)).toBe('openai');
    expect(resolveAudioEngine('auto', withOllama)).toBe('openai-whisper');
  });

  it('parses Gemini Vision & Audio JSON responses', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      original: '接下来我们再看一下',
                      translated: 'Agora vamos dar uma olhada',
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

    const visionRes = await recognizeHardsubWithGemini('data:image/jpeg;base64,AAAA', 'pt-BR', {
      ...DEFAULT_SETTINGS.credentials,
      geminiApiKey: 'AIzaTest',
    });
    expect(visionRes).toEqual({
      original: '接下来我们再看一下',
      translated: 'Agora vamos dar uma olhada',
    });

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: '{"original":"大家好","translated":"Olá pessoal"}',
                  },
                ],
              },
            },
          ],
        }),
        { status: 200 }
      )
    );

    const audioRes = await transcribeAudioWithGemini(btoa('RIFF'), 'pt-BR', {
      ...DEFAULT_SETTINGS.credentials,
      geminiApiKey: 'AIzaTest',
    });
    expect(audioRes).toEqual({ original: '大家好', translated: 'Olá pessoal' });
  });

  it('calls OpenAI Vision and Whisper transcription endpoints cleanly', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: '{"original":"看图","translated":"Visualizar imagem"}',
              },
            },
          ],
        }),
        { status: 200 }
      )
    );

    const visionRes = await recognizeHardsubWithOpenAI('data:image/jpeg;base64,AAAA', 'pt-BR', {
      ...DEFAULT_SETTINGS.credentials,
      openaiApiKey: 'sk-test',
    });
    expect(visionRes.translated).toBe('Visualizar imagem');

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ text: '测试语音识别' }), { status: 200 })
    );

    const whisperText = await transcribeAudioWithOpenAIWhisper(btoa('RIFF'), {
      ...DEFAULT_SETTINGS.credentials,
      openaiApiKey: 'sk-test',
    });
    expect(whisperText).toBe('测试语音识别');
  });
});
