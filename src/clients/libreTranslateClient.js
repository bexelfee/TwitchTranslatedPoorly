// libreTranslateClient.js - transport layer for LibreTranslate via background messaging

/**
 * Detect language using LibreTranslate /detect endpoint via background script.
 * @param {string} endpoint Base URL of the LibreTranslate instance (no trailing slash)
 * @param {string} text Sanitised text to detect
 * @param {chrome.runtime} chromeRuntime Runtime transport, defaults to global chrome.runtime
 * @returns {Promise<string|null>} Detected language code or null when not detected
 */
export async function detectLanguage(endpoint, text, chromeRuntime = (typeof chrome !== 'undefined' ? chrome.runtime : undefined)) {
    if (!chromeRuntime?.sendMessage) {
        throw new Error('chrome.runtime.sendMessage not available');
    }

    const response = await chromeRuntime.sendMessage({
        action: 'libreTranslateDetectLanguage',
        endpoint,
        text
    });

    if (response?.error) {
        throw new Error(response.error);
    }

    return response?.language ?? null;
}

/**
 * Translate text using LibreTranslate /translate endpoint via background script.
 * @param {string} endpoint Base URL of the LibreTranslate instance (no trailing slash)
 * @param {string} text Sanitised text to translate
 * @param {string} source Source language code or 'auto'
 * @param {string} target Target language code
 * @param {chrome.runtime} chromeRuntime Runtime transport, defaults to global chrome.runtime
 * @returns {Promise<string>} translated text
 */
export async function translate(endpoint, text, source, target, chromeRuntime = (typeof chrome !== 'undefined' ? chrome.runtime : undefined)) {
    if (!chromeRuntime?.sendMessage) {
        throw new Error('chrome.runtime.sendMessage not available');
    }

    const response = await chromeRuntime.sendMessage({
        action: 'libreTranslateTranslate',
        endpoint,
        text,
        source,
        target
    });

    if (response?.error) {
        throw new Error(response.error);
    }

    return response?.translatedText;
}

/**
 * Fetch list of supported languages from /languages endpoint via background script.
 * @param {string} endpoint Base URL of the LibreTranslate instance (no trailing slash)
 * @param {chrome.runtime} chromeRuntime Runtime transport, defaults to global chrome.runtime
 * @returns {Promise<Array<{code: string, name: string}>>}
 */
export async function getSupportedLanguages(endpoint, chromeRuntime = (typeof chrome !== 'undefined' ? chrome.runtime : undefined)) {
    if (!chromeRuntime?.sendMessage) {
        throw new Error('chrome.runtime.sendMessage not available');
    }

    const response = await chromeRuntime.sendMessage({
        action: 'libreTranslateGetSupportedLanguages',
        endpoint
    });

    if (response?.error) {
        throw new Error(response.error);
    }

    return response?.languages || [];
}

/**
 * Simple connectivity check via background script.
 * @param {string} endpoint Base URL of the LibreTranslate instance (no trailing slash)
 * @param {chrome.runtime} chromeRuntime Runtime transport, defaults to global chrome.runtime
 * @returns {Promise<boolean>} true if HTTP status 2xx, else false
 */
export async function ping(endpoint, chromeRuntime = (typeof chrome !== 'undefined' ? chrome.runtime : undefined)) {
    if (!chromeRuntime?.sendMessage) {
        throw new Error('chrome.runtime.sendMessage not available');
    }

    const response = await chromeRuntime.sendMessage({
        action: 'libreTranslatePing',
        endpoint
    });

    if (response?.error) {
        throw new Error(response.error);
    }

    return Boolean(response?.success);
} 
