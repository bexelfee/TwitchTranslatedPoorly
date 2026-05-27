import { CONFIG, PROVIDERS, SELECTORS, STATUS_STATES } from '../../src/config.js';

describe('config', () => {
  test('uses release-safe defaults', () => {
    expect(CONFIG.TRANSLATION_PROVIDER).toBe('deepl-free');
    expect(CONFIG.LIBRETRANSLATE_ENDPOINT).toBe('http://localhost:5000');
    expect(CONFIG.DEBUG_LOGGING).toBe(false);
    expect(CONFIG.MANUAL_TRANSLATIONS_ONLY).toBe(false);
    expect(CONFIG.DISPLAY_MANUAL_TRANSLATE_BUTTON).toBe(true);
  });

  test('defines supported providers', () => {
    expect(Object.keys(PROVIDERS)).toEqual(['libretranslate', 'deepl-free', 'deepl-paid']);
    expect(PROVIDERS.libretranslate.requiresApiKey).toBe(false);
    expect(PROVIDERS['deepl-free'].requiresApiKey).toBe(true);
  });

  test('keeps expected runtime selectors and states', () => {
    expect(SELECTORS.CHAT_CONTAINER).toContain('chat-scrollable-area');
    expect(STATUS_STATES.ERROR).toBe('error');
    expect(STATUS_STATES.USER_DISABLED).toBe('user_disabled');
  });
});
