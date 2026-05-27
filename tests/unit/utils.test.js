import {
  decryptApiKey,
  encryptApiKey,
  escapeHtml,
  validateLocalLibreTranslateEndpoint,
  sanitizeForAPI,
  sanitizeText,
  validateLanguageCode
} from '../../src/utils.js';

describe('utils', () => {
  test('sanitizes chat text safely', () => {
    expect(sanitizeText('  hello\u0000\u200B world  ')).toBe('hello world');
    expect(sanitizeText('abcdef', 3)).toBe('abc');
    expect(sanitizeText(null)).toBe('');
  });

  test('sanitizes API text with chat length limits', () => {
    expect(sanitizeForAPI('hello\u0001 world')).toBe('hello world');
    expect(sanitizeForAPI(undefined)).toBe('');
  });

  test('validates lower-case ISO-639-1 language codes', () => {
    expect(validateLanguageCode('en')).toBe(true);
    expect(validateLanguageCode('fi')).toBe(true);
    expect(validateLanguageCode('EN')).toBe(false);
    expect(validateLanguageCode('eng')).toBe(false);
  });

  test('escapes HTML for DOM display', () => {
    expect(escapeHtml('<script>alert("x")</script>')).toBe('&lt;script&gt;alert("x")&lt;/script&gt;');
    expect(escapeHtml(123)).toBe('');
  });

  test('allows only local LibreTranslate endpoints', () => {
    expect(validateLocalLibreTranslateEndpoint('http://localhost:5000').valid).toBe(true);
    expect(validateLocalLibreTranslateEndpoint('http://127.0.0.1:5000').valid).toBe(true);
    expect(validateLocalLibreTranslateEndpoint('https://example.com').valid).toBe(false);
    expect(validateLocalLibreTranslateEndpoint('http://user:pass@localhost:5000').valid).toBe(false);
  });

  test('round-trips API key obfuscation', () => {
    const encrypted = encryptApiKey('secret-key');

    expect(encrypted).not.toBe('secret-key');
    expect(decryptApiKey(encrypted)).toBe('secret-key');
    expect(decryptApiKey('invalid-base64!@#')).toBe('');
  });
});
