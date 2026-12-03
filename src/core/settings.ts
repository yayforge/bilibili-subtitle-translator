import type { UserSettings } from './types';

export const SETTINGS_STORAGE_KEY = 'biliSubTranslatorSettings';

export const DEFAULT_SETTINGS: UserSettings = {
  enabled: true,
  targetLang: 'pt-BR',
  sourceLangHint: 'auto',
  displayMode: 'dual',
  providerId: 'google-free',
  style: {
    fontSize: 22,
    secondaryScale: 0.8,
    translatedColor: '#FFE066',
    originalColor: '#FFFFFF',
    backgroundColor: '#000000',
    backgroundOpacity: 0.68,
    fontFamily: '"Inter", "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif',
    bottomOffsetPercent: 14,
    dualOrder: 'translated-first',
    hideNativeSubtitles: true,
    textShadow: true,
  },
  credentials: {
    geminiApiKey: '',
    geminiModel: 'gemini-2.5-flash',
    openaiApiKey: '',
    openaiBaseUrl: 'https://api.openai.com/v1',
    openaiModel: 'gpt-4o-mini',
    whisperModel: 'whisper-1',
    deeplApiKey: '',
    customGlossary: '',
  },
  live: {
    hardsubEngine: 'auto',
    audioEngine: 'auto',
    ocrLang: 'chi_sim',
    hardsubRegion: {
      topPercent: 77,
      heightPercent: 19,
      leftPercent: 8,
      widthPercent: 84,
    },
    showCaptureBox: false,
    audioChunkSeconds: 4,
  },
};

export function mergeSettings(partial?: Partial<UserSettings> | null): UserSettings {
  if (!partial) return structuredClone(DEFAULT_SETTINGS);
  return {
    ...DEFAULT_SETTINGS,
    ...partial,
    style: {
      ...DEFAULT_SETTINGS.style,
      ...(partial.style ?? {}),
    },
    credentials: {
      ...DEFAULT_SETTINGS.credentials,
      ...(partial.credentials ?? {}),
    },
    live: {
      ...DEFAULT_SETTINGS.live,
      ...(partial.live ?? {}),
      hardsubRegion: {
        ...DEFAULT_SETTINGS.live.hardsubRegion,
        ...(partial.live?.hardsubRegion ?? {}),
      },
    },
  };
}

export async function loadSettings(): Promise<UserSettings> {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) {
    return structuredClone(DEFAULT_SETTINGS);
  }
  const result = await chrome.storage.local.get(SETTINGS_STORAGE_KEY);
  return mergeSettings(result[SETTINGS_STORAGE_KEY] as Partial<UserSettings> | undefined);
}

export async function saveSettings(next: UserSettings): Promise<void> {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) return;
  await chrome.storage.local.set({ [SETTINGS_STORAGE_KEY]: next });
}

export async function updateSettings(
  patch: Omit<Partial<UserSettings>, 'style' | 'credentials' | 'live'> & {
    style?: Partial<UserSettings['style']>;
    credentials?: Partial<UserSettings['credentials']>;
    live?: Omit<Partial<UserSettings['live']>, 'hardsubRegion'> & {
      hardsubRegion?: Partial<UserSettings['live']['hardsubRegion']>;
    };
  }
): Promise<UserSettings> {
  const current = await loadSettings();
  const merged: UserSettings = {
    ...current,
    ...patch,
    style: {
      ...current.style,
      ...(patch.style ?? {}),
    },
    credentials: {
      ...current.credentials,
      ...(patch.credentials ?? {}),
    },
    live: {
      ...current.live,
      ...(patch.live ?? {}),
      hardsubRegion: {
        ...current.live.hardsubRegion,
        ...(patch.live?.hardsubRegion ?? {}),
      },
    },
  };
  await saveSettings(merged);
  return merged;
}

export function onSettingsChanged(callback: (settings: UserSettings) => void): () => void {
  if (typeof chrome === 'undefined' || !chrome.storage?.onChanged) {
    return () => {};
  }
  const listener = (
    changes: Record<string, chrome.storage.StorageChange>,
    areaName: string
  ) => {
    if (areaName !== 'local') return;
    if (changes[SETTINGS_STORAGE_KEY]) {
      callback(mergeSettings(changes[SETTINGS_STORAGE_KEY].newValue as Partial<UserSettings>));
    }
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}
