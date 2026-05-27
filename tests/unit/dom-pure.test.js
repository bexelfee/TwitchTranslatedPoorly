import {
  addToCache,
  cleanupCache,
  cleanupRecentMessages,
  createTruncatedText,
  formatTranslationText,
  parseTranslationResult,
  shouldSkipTranslation
} from '../../src/dom/pure.js';

describe('dom pure helpers', () => {
  test('parses provider translation results', () => {
    expect(parseTranslationResult({ text: 'hello', detectedSourceLanguage: 'es' }, true)).toEqual({
      translatedText: 'hello',
      detectedLanguage: 'es'
    });

    expect(parseTranslationResult('hello', false)).toEqual({
      translatedText: 'hello',
      detectedLanguage: null
    });

    expect(parseTranslationResult(null, false)).toBeNull();
  });

  test('manages cache size and cleanup', () => {
    const cache = new Map([
      ['old', { timestamp: Date.now() - 1000 }],
      ['fresh', { timestamp: Date.now() }]
    ]);

    expect(cleanupCache(cache, 500)).toBe(1);
    expect(cache.has('old')).toBe(false);

    const removedKey = addToCache(cache, 'newer', { timestamp: Date.now() }, 1);
    expect(removedKey).toBe('fresh');
    expect(cache.has('newer')).toBe(true);
  });

  test('cleans up recent message timestamps', () => {
    const recent = new Map([
      ['old message', Date.now() - 1000],
      ['fresh message', Date.now()]
    ]);

    expect(cleanupRecentMessages(recent, 500)).toBe(1);
    expect(recent.has('old message')).toBe(false);
  });

  test('formats and compares translated text', () => {
    expect(formatTranslationText('hello', 'es')).toBe('[ES] hello');
    expect(formatTranslationText('hello', 'invalid')).toBe('hello');
    expect(shouldSkipTranslation(' You\u2019d go ', "you'd go")).toBe(true);
  });

  test('creates truncated display metadata', () => {
    expect(createTruncatedText('abcdef', 3)).toEqual({
      truncated: 'abc...',
      full: 'abcdef',
      shouldTruncate: true
    });
  });
});
