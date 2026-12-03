import type { ProviderId } from '../../core/types';
import type { TranslationProvider } from './base';
import { DeepLTranslator } from './deepl';
import { GeminiTranslator } from './gemini';
import { GoogleFreeTranslator } from './google-free';
import { OpenAITranslator } from './openai';

const registry: Record<ProviderId, TranslationProvider> = {
  'google-free': new GoogleFreeTranslator(),
  gemini: new GeminiTranslator(),
  openai: new OpenAITranslator(),
  deepl: new DeepLTranslator(),
};

export function getTranslator(providerId: ProviderId): TranslationProvider {
  return registry[providerId] ?? registry['google-free'];
}
