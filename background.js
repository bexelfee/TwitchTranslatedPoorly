import { debugLog, sanitizeForAPI, validateLanguageCode } from './src/utils.js';
import * as LibreTranslateApi from './src/background/libreTranslateApi.js';

const DEEPL_ENDPOINTS = {
    free: {
        usage: 'https://api-free.deepl.com/v2/usage',
        translate: 'https://api-free.deepl.com/v2/translate'
    },
    paid: {
        usage: 'https://api.deepl.com/v2/usage',
        translate: 'https://api.deepl.com/v2/translate'
    }
};

function debugBackgroundLog(...args) {
    debugLog('[background]', ...args);
}

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === 'getSettings') {
        debugBackgroundLog('Received getSettings request');
        chrome.storage.local.get(null, (settings) => {
            sendResponse(settings);
        });
        return true;
    }

    if (request.action === 'saveSettings') {
        debugBackgroundLog('Received saveSettings request', request.settings);
        chrome.storage.local.set(request.settings, () => {
            sendResponse({ success: true });
        });
        return true;
    }

    if (request.action === 'testConnection') {
        debugBackgroundLog('Received testConnection request', request.provider);
        testApiConnection(request.provider, request.apiKey)
            .then((status) => sendResponse(status))
            .catch((error) => sendResponse({ success: false, error: error.message }));
        return true;
    }

    if (request.action === 'getUsage') {
        debugBackgroundLog('Received getUsage request', request.provider);
        getDeepLUsage(request.apiKey, request.provider)
            .then((usage) => sendResponse(usage))
            .catch((error) => sendResponse({ error: error.message }));
        return true;
    }

    if (request.action === 'translateWithDeepL') {
        debugBackgroundLog('Received translateWithDeepL request', request.provider);
        translateWithDeepL(
            request.text,
            request.language,
            request.targetLang,
            request.apiKey,
            request.provider,
            request.options
        ).then((result) => sendResponse(result));
        return true;
    }

    if (request.action === 'libreTranslatePing') {
        debugBackgroundLog('Received libreTranslatePing request', request.endpoint);
        LibreTranslateApi.ping(request.endpoint)
            .then((result) => sendResponse(result))
            .catch((error) => sendResponse({ error: error.message }));
        return true;
    }

    if (request.action === 'libreTranslateGetSupportedLanguages') {
        debugBackgroundLog('Received libreTranslateGetSupportedLanguages request', request.endpoint);
        LibreTranslateApi.getSupportedLanguages(request.endpoint)
            .then((result) => sendResponse(result))
            .catch((error) => sendResponse({ error: error.message }));
        return true;
    }

    if (request.action === 'libreTranslateDetectLanguage') {
        debugBackgroundLog('Received libreTranslateDetectLanguage request', request.endpoint);
        LibreTranslateApi.detectLanguage(request.endpoint, sanitizeForAPI(request.text))
            .then((result) => sendResponse(result))
            .catch((error) => sendResponse({ error: error.message }));
        return true;
    }

    if (request.action === 'libreTranslateTranslate') {
        debugBackgroundLog('Received libreTranslateTranslate request', request.endpoint, request.source, request.target);
        LibreTranslateApi.translate(
            request.endpoint,
            sanitizeForAPI(request.text),
            validateLanguageCode(request.source) ? request.source : 'auto',
            validateLanguageCode(request.target) ? request.target : 'en'
        ).then((result) => sendResponse(result))
            .catch((error) => sendResponse({ error: error.message }));
        return true;
    }

    return false;
});

async function getDeepLUsage(apiKey, provider) {
    debugBackgroundLog(`Fetching DeepL usage for ${provider}`);
    const endpoint = provider === 'deepl-free' ? DEEPL_ENDPOINTS.free.usage : DEEPL_ENDPOINTS.paid.usage;

    try {
        const response = await fetch(endpoint, {
            method: 'GET',
            headers: {
                Authorization: `DeepL-Auth-Key ${apiKey}`
            }
        });

        if (!response.ok) {
            debugBackgroundLog(`DeepL API error: ${response.status}`);
            return { error: `API Error: ${response.status}` };
        }

        const data = await response.json();
        debugBackgroundLog('DeepL usage data:', data);
        return data;
    } catch (error) {
        debugBackgroundLog('Network or other error fetching DeepL usage:', error);
        return { error: error.message };
    }
}

async function translateWithDeepL(text, language, targetLang, apiKey, provider, options = {}) {
    const sanitizedText = sanitizeForAPI(text);
    const sanitizedLanguage = validateLanguageCode(language) ? language : null;
    const sanitizedTargetLang = validateLanguageCode(targetLang) ? targetLang : 'en';
    const requestId = Math.random().toString(36).slice(2, 11);

    debugBackgroundLog(`🚀 [${requestId}] DeepL translation request started`);
    debugBackgroundLog(`🚀 [${requestId}] Provider: ${provider}`);
    debugBackgroundLog(`🚀 [${requestId}] Source language: ${sanitizedLanguage || 'auto'}`);
    debugBackgroundLog(`🚀 [${requestId}] Target language: ${sanitizedTargetLang}`);

    const endpoint = provider === 'deepl-free' ? DEEPL_ENDPOINTS.free.translate : DEEPL_ENDPOINTS.paid.translate;

    try {
        const requestBody = {
            text: [sanitizedText],
            target_lang: sanitizedTargetLang.toUpperCase(),
            ...(sanitizedLanguage && { source_lang: sanitizedLanguage.toUpperCase() }),
            ...(typeof options.context === 'string' && options.context.trim().length > 0 && { context: sanitizeForAPI(options.context) }),
            ...(options.formality && { formality: options.formality }),
            ...(options.split_sentences !== undefined && { split_sentences: options.split_sentences }),
            ...(Array.isArray(options.custom_instructions) && options.custom_instructions.length > 0 && {
                custom_instructions: options.custom_instructions
            })
        };

        const response = await fetch(endpoint, {
            method: 'POST',
            headers: {
                Authorization: `DeepL-Auth-Key ${apiKey}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(requestBody)
        });

        if (!response.ok) {
            const errorText = await response.text();
            debugBackgroundLog(`❌ [${requestId}] DeepL translation API error: ${response.status} - ${errorText}`);
            return { error: `API Error: ${response.status} - ${errorText}` };
        }

        const data = await response.json();
        return {
            success: true,
            text: data.translations[0].text,
            detectedSourceLanguage: data.translations[0].detected_source_language
        };
    } catch (error) {
        debugBackgroundLog(`❌ [${requestId}] Network or other error translating with DeepL:`, error);
        return { error: error.message };
    }
}

async function testApiConnection(provider, apiKey) {
    debugBackgroundLog(`Testing connection for ${provider}`);
    try {
        if (provider?.startsWith('deepl')) {
            const usage = await getDeepLUsage(apiKey, provider);
            return { success: !usage.error };
        }
    } catch (error) {
        debugBackgroundLog('Connection test failed:', error);
        return { success: false, error: error.message };
    }

    return { success: false };
}

debugBackgroundLog('Background script initialized');
