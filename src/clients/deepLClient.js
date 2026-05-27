// deepLClient.js - transport layer for DeepL via background script messaging

/**
 * Send translation request through background script.
 * Mirrors previous chrome.runtime.sendMessage payload so existing background.js continues to work.
 * @param {string} text Sanitised text to translate
 * @param {string|null} language Detected / provided source language code
 * @param {string} targetLang Target language code
 * @param {string} apiKey DeepL API key
 * @param {string} provider Provider id (e.g. 'deepl-free')
 * @param {{ formality?: string, split_sentences?: string, custom_instructions?: string[], context?: string }} [options] Optional DeepL request options (preserve slang, context, etc.)
 * @param {chrome.runtime} chromeRuntime Runtime transport, defaults to global chrome.runtime
 * @returns {Promise<*>} Background script response
 */
export async function translate(text, language, targetLang, apiKey, provider, options = {}, chromeRuntime = (typeof chrome !== 'undefined' ? chrome.runtime : undefined)) {
    if (!chromeRuntime?.sendMessage) {
        throw new Error('chrome.runtime.sendMessage not available');
    }

    return await chromeRuntime.sendMessage({
        action: 'translateWithDeepL',
        text,
        language,
        targetLang,
        apiKey,
        provider,
        ...(options && (
            options.formality ||
            options.split_sentences !== undefined ||
            typeof options.context === 'string' ||
            (Array.isArray(options.custom_instructions) && options.custom_instructions.length > 0)
        ) ? { options } : {})
    });
}

/**
 * Test DeepL connection through background script.
 * @param {string} apiKey DeepL API key
 * @param {string} provider Provider id
 * @param {chrome.runtime} chromeRuntime Runtime transport, defaults to global chrome.runtime
 * @returns {Promise<*>}
 */
export async function testConnection(apiKey, provider, chromeRuntime = (typeof chrome !== 'undefined' ? chrome.runtime : undefined)) {
    if (!chromeRuntime?.sendMessage) {
        throw new Error('chrome.runtime.sendMessage not available');
    }

    return await chromeRuntime.sendMessage({
        action: 'testConnection',
        provider,
        apiKey
    });
}

/**
 * Retrieve usage / character count data for DeepL.
 * @param {string} apiKey DeepL API key
 * @param {string} provider Provider id
 * @param {chrome.runtime} chromeRuntime dependency
 * @returns {Promise<*>}
 */
export async function getUsage(apiKey, provider, chromeRuntime = (typeof chrome !== 'undefined' ? chrome.runtime : undefined)) {
    if (!chromeRuntime?.sendMessage) {
        throw new Error('chrome.runtime.sendMessage not available');
    }

    return await chromeRuntime.sendMessage({
        action: 'getUsage',
        provider,
        apiKey
    });
} 