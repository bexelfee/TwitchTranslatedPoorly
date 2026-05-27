import { jest } from '@jest/globals';
import { loadSettings, isDeepLProvider, isLibreTranslateProvider } from '../../src/api.js';
import { CONFIG } from '../../src/config.js';
import { encryptApiKey } from '../../src/utils.js';

function createConfig() {
  return JSON.parse(JSON.stringify(CONFIG));
}

function mockChromeStorage(settings = {}) {
  global.chrome = {
    i18n: {
      getUILanguage: jest.fn(() => 'en-US')
    },
    storage: {
      local: {
        get: jest.fn().mockResolvedValue(settings),
        set: jest.fn().mockResolvedValue(undefined),
        remove: jest.fn().mockResolvedValue(undefined)
      }
    }
  };
}

describe('api settings', () => {
  test('loads safe defaults when extension storage is unavailable', async () => {
    await expect(loadSettings(createConfig())).resolves.toEqual({ translationEnabled: false });
  });

  test('loads encrypted keys and provider configuration', async () => {
    mockChromeStorage({
      translationProvider: 'deepl-paid',
      encryptedDeepLPaidApiKey: encryptApiKey('paid-key'),
      targetLanguage: 'fi',
      chatLanguages: ['es'],
      manualTranslationsOnly: true
    });
    const config = createConfig();

    const settings = await loadSettings(config);

    expect(settings.translationProvider).toBe('deepl-paid');
    expect(settings.deepLPaidApiKey).toBe('paid-key');
    expect(settings.targetLanguage).toBe('fi');
    expect(settings.chatLanguages).toEqual(['es']);
    expect(settings.manualTranslationsOnly).toBe(true);
    expect(config.DEEPL_PAID_API_KEY).toBe('paid-key');
  });

  test('migrates legacy plaintext keys and auto-translate setting', async () => {
    mockChromeStorage({
      deepLFreeApiKey: 'free-key',
      autoTranslate: false
    });

    const settings = await loadSettings(createConfig());

    expect(settings.deepLFreeApiKey).toBe('free-key');
    expect(settings.manualTranslationsOnly).toBe(true);
    expect(global.chrome.storage.local.set).toHaveBeenCalledWith({
      encryptedDeepLFreeApiKey: expect.any(String)
    });
    expect(global.chrome.storage.local.remove).toHaveBeenCalledWith(['deepLFreeApiKey']);
    expect(global.chrome.storage.local.remove).toHaveBeenCalledWith(['autoTranslate']);
  });

  test('identifies configured providers', () => {
    expect(isDeepLProvider({ TRANSLATION_PROVIDER: 'deepl-free' })).toBe(true);
    expect(isDeepLProvider({ TRANSLATION_PROVIDER: 'libretranslate' })).toBe(false);
    expect(isLibreTranslateProvider({ TRANSLATION_PROVIDER: 'libretranslate' })).toBe(true);
  });
});
