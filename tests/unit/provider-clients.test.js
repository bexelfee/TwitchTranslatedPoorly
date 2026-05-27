import { jest } from '@jest/globals';
import * as DeepLClient from '../../src/clients/deepLClient.js';
import * as LibreTranslateClient from '../../src/clients/libreTranslateClient.js';

function createRuntime(response) {
  return {
    sendMessage: jest.fn().mockResolvedValue(response)
  };
}

describe('provider clients', () => {
  test('sends DeepL translation payload through runtime messaging', async () => {
    const runtime = createRuntime({ success: true, text: 'hello' });

    await expect(DeepLClient.translate(
      'hola',
      'es',
      'en',
      'key',
      'deepl-free',
      { context: 'chat' },
      runtime
    )).resolves.toEqual({ success: true, text: 'hello' });

    expect(runtime.sendMessage).toHaveBeenCalledWith({
      action: 'translateWithDeepL',
      text: 'hola',
      language: 'es',
      targetLang: 'en',
      apiKey: 'key',
      provider: 'deepl-free',
      options: { context: 'chat' }
    });
  });

  test('sends DeepL connection and usage requests', async () => {
    const runtime = createRuntime({ success: true });

    await DeepLClient.testConnection('key', 'deepl-paid', runtime);
    await DeepLClient.getUsage('key', 'deepl-paid', runtime);

    expect(runtime.sendMessage).toHaveBeenNthCalledWith(1, {
      action: 'testConnection',
      provider: 'deepl-paid',
      apiKey: 'key'
    });
    expect(runtime.sendMessage).toHaveBeenNthCalledWith(2, {
      action: 'getUsage',
      provider: 'deepl-paid',
      apiKey: 'key'
    });
  });

  test('sends LibreTranslate requests and unwraps responses', async () => {
    const runtime = createRuntime({ language: 'es' });

    await expect(LibreTranslateClient.detectLanguage('http://localhost:5000', 'hola', runtime)).resolves.toBe('es');
    expect(runtime.sendMessage).toHaveBeenCalledWith({
      action: 'libreTranslateDetectLanguage',
      endpoint: 'http://localhost:5000',
      text: 'hola'
    });

    runtime.sendMessage.mockResolvedValueOnce({ translatedText: 'hello' });
    await expect(LibreTranslateClient.translate('http://localhost:5000', 'hola', 'es', 'en', runtime)).resolves.toBe('hello');
  });

  test('throws provider client errors when runtime is unavailable', async () => {
    await expect(DeepLClient.getUsage('key', 'deepl-free', null)).rejects.toThrow('chrome.runtime.sendMessage not available');
    await expect(LibreTranslateClient.ping('http://localhost:5000', null)).rejects.toThrow('chrome.runtime.sendMessage not available');
  });
});
