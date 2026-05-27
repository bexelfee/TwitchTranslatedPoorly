import { CONFIG, STATUS_STATES } from './config.js';
import {
    debugLog,
    sanitizeForAPI,
    validateLanguageCode,
    encryptApiKey,
    decryptApiKey,
    validateLocalLibreTranslateEndpoint
} from './utils.js';
import * as LibreClient from './clients/libreTranslateClient.js';
import * as DeepLClient from './clients/deepLClient.js';
import { ERROR_TYPES } from './constants/errorTypes.js';

/** Supported UI language codes for the extension (used for default when locale is unsupported). */
const SUPPORTED_UI_LANGUAGE_CODES = ['en', 'es', 'de', 'fr', 'pt'];

function normalizeDeepLDetectedLanguage(detectedLanguage) {
    const normalizedDetected = (detectedLanguage || '').toLowerCase();
    return validateLanguageCode(normalizedDetected) ? normalizedDetected : null;
}

function normalizeForSimilarityCompare(str) {
    if (typeof str !== 'string') {
        return '';
    }

    return str
        .normalize('NFC')
        .replace(/[\u2018\u2019\u201A\u201B\u2032]/g, "'")
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
}

function computeLevenshteinDistance(a, b) {
    const source = normalizeForSimilarityCompare(a);
    const target = normalizeForSimilarityCompare(b);

    if (source === target) {
        return 0;
    }

    if (source.length === 0) {
        return target.length;
    }

    if (target.length === 0) {
        return source.length;
    }

    const previousRow = Array.from({ length: target.length + 1 }, (_, index) => index);

    for (let i = 1; i <= source.length; i++) {
        let previousDiagonal = previousRow[0];
        previousRow[0] = i;

        for (let j = 1; j <= target.length; j++) {
            const temp = previousRow[j];
            const substitutionCost = source[i - 1] === target[j - 1] ? 0 : 1;

            previousRow[j] = Math.min(
                previousRow[j] + 1,
                previousRow[j - 1] + 1,
                previousDiagonal + substitutionCost
            );

            previousDiagonal = temp;
        }
    }

    return previousRow[target.length];
}

function calculateTextSimilarity(a, b) {
    const source = normalizeForSimilarityCompare(a);
    const target = normalizeForSimilarityCompare(b);
    const maxLength = Math.max(source.length, target.length);

    if (maxLength === 0) {
        return 1;
    }

    const distance = computeLevenshteinDistance(source, target);
    return 1 - (distance / maxLength);
}

function shouldSkipNearDuplicateDeepLTranslation(originalText, translatedText, threshold = 0.95) {
    const source = normalizeForSimilarityCompare(originalText);
    const target = normalizeForSimilarityCompare(translatedText);
    const longestLength = Math.max(source.length, target.length);

    if (longestLength < 12) {
        return false;
    }

    return calculateTextSimilarity(source, target) >= threshold;
}

function appendDeepLTokenPreservationInstructions(text, options = {}) {
    const preservedTokenPattern = /TTX(?:[A-Z0-9]{6})?(?:EM|LK|MN)\d+X/g;
    const tokens = typeof text === 'string' ? text.match(preservedTokenPattern) || [] : [];

    if (tokens.length === 0) {
        return options;
    }

    const instruction = 'Do not translate, alter, split, reorder, or remove any token matching TTX(OPTIONAL6ALNUM)(EM|LK|MN)<number>X, such as TTXEM0X or TTXABC123EM0X. Copy each token exactly as-is.';
    const customInstructions = Array.isArray(options.custom_instructions)
        ? [...options.custom_instructions]
        : [];

    if (!customInstructions.includes(instruction)) {
        customInstructions.push(instruction);
    }

    return {
        ...options,
        custom_instructions: customInstructions
    };
}

/**
 * Derive default target language from browser locale (e.g. en-US -> en).
 * @returns {string} Two-letter ISO 639-1 code, or 'en' if invalid
 */
function getDefaultTargetLanguageFromLocale() {
    let locale = 'en';
    try {
        if (typeof chrome !== 'undefined' && chrome.i18n?.getUILanguage) {
            locale = chrome.i18n.getUILanguage();
        } else if (typeof navigator !== 'undefined' && navigator.language) {
            locale = navigator.language;
        }
    } catch (_) { /* ignore */ }
    const code = (locale || 'en').split(/[-_]/)[0].toLowerCase();
    return validateLanguageCode(code) ? code : 'en';
}

/**
 * Derive default UI language from browser locale; only allow supported UI codes, else 'en'.
 * @returns {string}
 */
function getDefaultUiLanguageFromLocale() {
    const code = getDefaultTargetLanguageFromLocale();
    return SUPPORTED_UI_LANGUAGE_CODES.includes(code) ? code : 'en';
}

export async function loadSettings(config = CONFIG) {
    // If the Chrome extension storage API is not available, return safe defaults
    // so the extension modules can still import without throwing runtime errors.
    if (typeof chrome === 'undefined' || !chrome?.storage?.local?.get) {
        debugLog('⚙️ loadSettings: chrome.storage unavailable – using default settings');
        return {
            translationEnabled: false
        };
    }

    let settings = await chrome.storage.local.get([
        'translationProvider',
        'libreTranslateEndpoint',
        'libreLanguagePairs',
        'deepLFreeApiKey',
        'deepLPaidApiKey',
        'encryptedDeepLFreeApiKey',
        'encryptedDeepLPaidApiKey',
        'targetLanguage',
        'sourceLanguages',
        'chatLanguages',
        'deeplAssumedSourceLang',
        'translateAll',
        'uiLanguage',
        'debugLogging',
        'showStatusIndicator',
        'originalTextColor',
        'originalTextFontSize',
        'translatedTextColor',
        'translatedTextFontSize',
        'manualTranslationsOnly',
        'autoTranslate',
        'displayManualTranslateButton'
        // Remove 'translationEnabled' from storage - it should not persist
    ]);

    // If the call returned null/undefined (possible in non-extension environments),
    // normalise to an empty object so that property access below is safe.
    if (!settings || typeof settings !== 'object') {
        settings = {};
    }

    // Handle API key decryption with backward compatibility
    let deepLFreeApiKey = '';
    let deepLPaidApiKey = '';

    // Try encrypted keys first, fall back to plaintext for backward compatibility
    if (settings.encryptedDeepLFreeApiKey) {
        deepLFreeApiKey = decryptApiKey(settings.encryptedDeepLFreeApiKey);
    } else if (settings.deepLFreeApiKey) {
        deepLFreeApiKey = settings.deepLFreeApiKey;
        // Migrate to encrypted storage
        await chrome.storage.local.set({ encryptedDeepLFreeApiKey: encryptApiKey(settings.deepLFreeApiKey) });
        await chrome.storage.local.remove(['deepLFreeApiKey']);
    }

    if (settings.encryptedDeepLPaidApiKey) {
        deepLPaidApiKey = decryptApiKey(settings.encryptedDeepLPaidApiKey);
    } else if (settings.deepLPaidApiKey) {
        deepLPaidApiKey = settings.deepLPaidApiKey;
        // Migrate to encrypted storage
        await chrome.storage.local.set({ encryptedDeepLPaidApiKey: encryptApiKey(settings.deepLPaidApiKey) });
        await chrome.storage.local.remove(['deepLPaidApiKey']);
    }

    const translationProvider = settings.translationProvider || config.TRANSLATION_PROVIDER;

    // Default target and UI language from browser locale when not stored
    const defaultTargetFromLocale = getDefaultTargetLanguageFromLocale();
    const targetLanguage = settings.targetLanguage || defaultTargetFromLocale;
    const uiLanguage = settings.uiLanguage || getDefaultUiLanguageFromLocale();

    // Migrate legacy deeplAssumedSourceLang into chatLanguages when chatLanguages not set
    let chatLanguages = Array.isArray(settings.chatLanguages) ? settings.chatLanguages : config.CHAT_LANGUAGES;
    if (chatLanguages.length === 0 && settings.deeplAssumedSourceLang && validateLanguageCode(settings.deeplAssumedSourceLang)) {
        chatLanguages = [settings.deeplAssumedSourceLang];
    }

    const translateAll = settings.translateAll ?? config.TRANSLATE_ALL;
    const manualTranslationsOnly = settings.manualTranslationsOnly
        ?? (typeof settings.autoTranslate === 'boolean' ? !settings.autoTranslate : config.MANUAL_TRANSLATIONS_ONLY);
    const displayManualTranslateButton = settings.displayManualTranslateButton ?? config.DISPLAY_MANUAL_TRANSLATE_BUTTON;
    const deeplPreserveSlang = true;

    if (settings.manualTranslationsOnly === undefined && typeof settings.autoTranslate === 'boolean') {
        await chrome.storage.local.set({ manualTranslationsOnly });
        await chrome.storage.local.remove(['autoTranslate']);
    }

    Object.assign(config, {
        TRANSLATION_PROVIDER: translationProvider,
        LIBRETRANSLATE_ENDPOINT: settings.libreTranslateEndpoint || config.LIBRETRANSLATE_ENDPOINT,
        DEEPL_FREE_API_KEY: deepLFreeApiKey,
        DEEPL_PAID_API_KEY: deepLPaidApiKey,
        TARGET_LANGUAGE: targetLanguage,
        SOURCE_LANGUAGES: Array.isArray(settings.sourceLanguages) ? settings.sourceLanguages : config.SOURCE_LANGUAGES,
        LIBRE_LANGUAGE_PAIRS: Array.isArray(settings.libreLanguagePairs) ? settings.libreLanguagePairs : config.LIBRE_LANGUAGE_PAIRS,
        CHAT_LANGUAGES: chatLanguages,
        TRANSLATE_ALL: translateAll,
        UI_LANGUAGE: uiLanguage,
        DEBUG_LOGGING: settings.debugLogging ?? config.DEBUG_LOGGING,
        SHOW_STATUS_INDICATOR: settings.showStatusIndicator ?? config.SHOW_STATUS_INDICATOR,
        ORIGINAL_TEXT_COLOR: settings.originalTextColor || config.ORIGINAL_TEXT_COLOR,
        ORIGINAL_TEXT_FONT_SIZE: settings.originalTextFontSize || config.ORIGINAL_TEXT_FONT_SIZE,
        TRANSLATED_TEXT_COLOR: settings.translatedTextColor || config.TRANSLATED_TEXT_COLOR,
        TRANSLATED_TEXT_FONT_SIZE: settings.translatedTextFontSize || config.TRANSLATED_TEXT_FONT_SIZE,
        MANUAL_TRANSLATIONS_ONLY: manualTranslationsOnly,
        DISPLAY_MANUAL_TRANSLATE_BUTTON: displayManualTranslateButton,
        DEEPL_PRESERVE_SLANG: deeplPreserveSlang
    });

    debugLog('⚙️ Loaded settings:', config);

    return {
        translationProvider: translationProvider,
        libreTranslateEndpoint: settings.libreTranslateEndpoint || config.LIBRETRANSLATE_ENDPOINT,
        deepLFreeApiKey: deepLFreeApiKey,
        deepLPaidApiKey: deepLPaidApiKey,
        targetLanguage: targetLanguage,
        sourceLanguages: Array.isArray(settings.sourceLanguages) ? settings.sourceLanguages : config.SOURCE_LANGUAGES,
        libreLanguagePairs: Array.isArray(settings.libreLanguagePairs) ? settings.libreLanguagePairs : config.LIBRE_LANGUAGE_PAIRS,
        chatLanguages: chatLanguages,
        translateAll: translateAll,
        uiLanguage: uiLanguage,
        debugLogging: settings.debugLogging ?? config.DEBUG_LOGGING,
        showStatusIndicator: settings.showStatusIndicator ?? config.SHOW_STATUS_INDICATOR,
        originalTextColor: settings.originalTextColor || config.ORIGINAL_TEXT_COLOR,
        originalTextFontSize: settings.originalTextFontSize || config.ORIGINAL_TEXT_FONT_SIZE,
        translatedTextColor: settings.translatedTextColor || config.TRANSLATED_TEXT_COLOR,
        translatedTextFontSize: settings.translatedTextFontSize || config.TRANSLATED_TEXT_FONT_SIZE,
        manualTranslationsOnly: manualTranslationsOnly,
        displayManualTranslateButton: displayManualTranslateButton,
        deeplPreserveSlang: deeplPreserveSlang,
        translationEnabled: false // Always start with translation disabled on page load/navigation
    };
}

export async function detectLanguage(text, config = CONFIG) {
    if (isLibreTranslateProvider(config)) {
        return await detectLanguageWithLibreTranslate(text, config);
    }
    // DeepL handles language detection automatically, no need for separate detection
    return null;
}

async function detectLanguageWithLibreTranslate(text, config = CONFIG) {
    try {
        // Sanitize text for API call
        const sanitizedText = sanitizeForAPI(text);

        // Delegate actual HTTP request to the transport layer
        return await LibreClient.detectLanguage(config.LIBRETRANSLATE_ENDPOINT, sanitizedText);
    } catch (error) {
        console.error('LibreTranslate detection error:', error);
        return null;
    }
}

function normalizeLibreLanguagePairs(supportedLanguages = []) {
    if (!Array.isArray(supportedLanguages)) return [];

    return supportedLanguages
        .map(language => {
            const code = validateLanguageCode(language?.code) ? language.code.toLowerCase() : null;
            if (!code) return null;

            const targets = Array.isArray(language?.targets)
                ? [...new Set(language.targets.map(target => (target || '').toLowerCase()).filter(validateLanguageCode))]
                : [];

            return {
                code,
                name: typeof language?.name === 'string' && language.name.trim() ? language.name.trim() : code.toUpperCase(),
                targets
            };
        })
        .filter(Boolean);
}

function getLibreSupportedTargetCodes(config = CONFIG) {
    const pairs = Array.isArray(config.LIBRE_LANGUAGE_PAIRS) ? config.LIBRE_LANGUAGE_PAIRS : [];
    const codes = new Set();

    pairs.forEach(language => {
        if (validateLanguageCode(language?.code)) {
            codes.add(language.code.toLowerCase());
        }

        if (Array.isArray(language?.targets)) {
            language.targets.forEach(target => {
                if (validateLanguageCode(target)) {
                    codes.add(target.toLowerCase());
                }
            });
        }
    });

    if (codes.size === 0 && Array.isArray(config.SOURCE_LANGUAGES)) {
        config.SOURCE_LANGUAGES.forEach(code => {
            if (validateLanguageCode(code)) {
                codes.add(code.toLowerCase());
            }
        });
    }

    return [...codes];
}

function getLibreSupportedSourceCodesForTarget(config = CONFIG, targetLanguage = null) {
    const normalizedTarget = validateLanguageCode(targetLanguage) ? targetLanguage.toLowerCase() : null;
    const pairs = Array.isArray(config.LIBRE_LANGUAGE_PAIRS) ? config.LIBRE_LANGUAGE_PAIRS : [];

    if (pairs.length === 0) {
        return Array.isArray(config.SOURCE_LANGUAGES)
            ? config.SOURCE_LANGUAGES.map(code => (code || '').toLowerCase()).filter(validateLanguageCode)
            : [];
    }

    return pairs
        .filter(language => {
            if (!normalizedTarget) return true;
            if (!Array.isArray(language.targets) || language.targets.length === 0) return true;
            return language.targets.includes(normalizedTarget);
        })
        .map(language => language.code)
        .filter(validateLanguageCode);
}

export async function translateText(text, language, config = CONFIG, options = {}) {
    if (isDeepLProvider(config)) {
        return await translateWithDeepL(text, language, config, options);
    } else {
        return await translateWithLibreTranslate(text, language, config);
    }
}

async function translateWithDeepL(text, language, config = CONFIG, options = {}) {
    const requestId = Math.random().toString(36).substr(2, 9);
    debugLog(`🌐 [${requestId}] translateText called with text: "${text.substring(0, 50)}"`);
    debugLog(`🌐 [${requestId}] Language: ${language || 'auto'}`);
    debugLog(`🌐 [${requestId}] Provider: ${config.TRANSLATION_PROVIDER}`);

    try {
        // Validate API key first
        const apiKey = config.TRANSLATION_PROVIDER === 'deepl-free' ? config.DEEPL_FREE_API_KEY : config.DEEPL_PAID_API_KEY;
        if (!apiKey || apiKey.trim() === '') {
            const providerName = config.TRANSLATION_PROVIDER === 'deepl-free' ? 'DeepL Free' : 'DeepL Paid';
            throw new Error(`${providerName} API key is required`);
        }

        // Sanitize inputs for API call. For automatic DeepL translations we prefer
        // DeepL's own language detection over forcing the sole configured chat language.
        const sanitizedText = sanitizeForAPI(text);
        const effectiveLanguage = validateLanguageCode(language) ? language : null;
        const sanitizedTargetLang = validateLanguageCode(config.TARGET_LANGUAGE) ? config.TARGET_LANGUAGE : 'en';

        const deeplOptions = appendDeepLTokenPreservationInstructions(sanitizedText, options);

        debugLog(`🚀 [${requestId}] Sending message to DeepL client`);
        const response = await DeepLClient.translate(
            sanitizedText,
            effectiveLanguage,
            sanitizedTargetLang,
            apiKey,
            config.TRANSLATION_PROVIDER,
            deeplOptions
        );

        debugLog(`🚀 [${requestId}] DeepL translation response:`, response);

        if (response.error) {
            // Handle specific DeepL API errors
            if (response.error.includes('403') || response.error.includes('401')) {
                const providerName = config.TRANSLATION_PROVIDER === 'deepl-free' ? 'DeepL Free' : 'DeepL Paid';
                throw new Error(`${providerName} API key is invalid. Please check your API key in the settings.`);
            } else if (response.error.includes('429')) {
                throw new Error('DeepL API rate limit exceeded. Please wait a moment before trying again.');
            } else if (response.error.includes('456') || response.error.includes('quota')) {
                throw new Error('DeepL API quota exceeded. Please check your usage limits.');
            } else if (response.error.includes('503') || response.error.includes('unavailable')) {
                throw new Error('DeepL API service is temporarily unavailable. Please try again later.');
            } else {
                throw new Error(`DeepL API error: ${response.error}`);
            }
        }

        if (response.success && response.text) {
            const rawDetected = typeof response.detectedSourceLanguage === 'string'
                ? response.detectedSourceLanguage.trim().toLowerCase()
                : null;
            const detected = normalizeDeepLDetectedLanguage(response.detectedSourceLanguage);
            const resolvedDetected = detected || rawDetected;
            const target = (config.TARGET_LANGUAGE || 'en').toLowerCase();
            const shouldBypassChatLanguageFilter = options.allowDisallowedDetectedLanguage === true;

            if (shouldSkipNearDuplicateDeepLTranslation(sanitizedText, response.text)) {
                return {
                    skipped: true,
                    reason: 'near_duplicate_translation',
                    detectedLanguage: resolvedDetected
                };
            }

            if (config.TRANSLATE_ALL) {
                // Translate All: only skip when message is already in target language
                if (detected && target && detected === target) {
                    return { skipped: true, reason: 'already_target_language', detectedLanguage: resolvedDetected };
                }
                return {
                    translatedText: response.text,
                    detectedLanguage: resolvedDetected,
                    error: null
                };
            }

            // Not Translate All: require detected language to be in CHAT_LANGUAGES
            const chatLangs = Array.isArray(config.CHAT_LANGUAGES) ? config.CHAT_LANGUAGES : [];
            if (!shouldBypassChatLanguageFilter && chatLangs.length > 0) {
                if (!detected) {
                    return {
                        skipped: true,
                        reason: 'unknown_detected_language',
                        detectedLanguage: resolvedDetected
                    };
                }

                const allowed = new Set(chatLangs.map(c => (c || '').toLowerCase()));
                if (!allowed.has(detected)) {
                    return {
                        skipped: true,
                        reason: 'disallowed_detected_language',
                        detectedLanguage: resolvedDetected
                    };
                }
            }

            return {
                translatedText: response.text,
                detectedLanguage: resolvedDetected,
                error: null
            };
        } else {
            throw new Error('Invalid response from DeepL API');
        }

    } catch (error) {
        console.error('DeepL translation error:', error);

        // Return structured error object instead of just error message
        let errorType = 'unknown_error';
        const errorMessage = error.message || 'Failed to translate';

        // Categorize error based on message content
        if (errorMessage.includes('API key is required') || errorMessage.includes('API key is invalid')) {
            errorType = 'invalid_api_key';
        } else if (errorMessage.includes('rate limit') || errorMessage.includes('429')) {
            errorType = 'rate_limited';
        } else if (errorMessage.includes('quota exceeded') || errorMessage.includes('456')) {
            errorType = 'quota_exceeded';
        } else if (errorMessage.includes('unavailable') || errorMessage.includes('503')) {
            errorType = 'service_unavailable';
        } else if (errorMessage.includes('timeout') || errorMessage.includes('network')) {
            errorType = 'timeout';
        } else if (errorMessage.includes('authentication') || errorMessage.includes('401') || errorMessage.includes('403')) {
            errorType = 'unauthorized';
        }

        return {
            translatedText: null,
            error: errorMessage,
            errorType: errorType
        };
    }
}

async function translateWithLibreTranslate(text, language, config = CONFIG) {
    try {
        // Validate endpoint first
        if (!config.LIBRETRANSLATE_ENDPOINT || config.LIBRETRANSLATE_ENDPOINT.trim() === '') {
            throw new Error('LibreTranslate endpoint URL is required');
        }

        const endpointValidation = validateLocalLibreTranslateEndpoint(config.LIBRETRANSLATE_ENDPOINT);
        if (!endpointValidation.valid) {
            throw new Error(endpointValidation.error);
        }

        // Sanitize inputs for API call
        const sanitizedText = sanitizeForAPI(text);
        const sanitizedLanguage = validateLanguageCode(language) ? language : null;

        // First detect the language if not provided
        let detectedLanguage = sanitizedLanguage;
        if (!detectedLanguage) {
            try {
                detectedLanguage = await detectLanguageWithLibreTranslate(sanitizedText, config);
                debugLog('🔍 LibreTranslate detected language:', detectedLanguage);
            } catch (error) {
                // Handle specific LibreTranslate detection errors
                if (error.message.includes('401') || error.message.includes('403')) {
                    throw new Error('LibreTranslate requires authentication. Please check if your instance requires an API key.');
                } else if (error.message.includes('429')) {
                    throw new Error('LibreTranslate rate limit exceeded. Please wait a moment before trying again.');
                } else if (error.message.includes('503') || error.message.includes('unavailable')) {
                    throw new Error('LibreTranslate service is temporarily unavailable. Please try again later.');
                } else if (error.message.includes('timeout') || error.message.includes('network')) {
                    throw new Error('LibreTranslate connection timeout. Please check your network connection and endpoint URL.');
                } else {
                    throw new Error(`LibreTranslate detection error: ${error.message}`);
                }
            }
        }

        const targetLang = (config.TARGET_LANGUAGE || 'en').toLowerCase();
        const detectedNorm = detectedLanguage ? detectedLanguage.toLowerCase() : null;
        const configuredChatLanguages = Array.isArray(config.CHAT_LANGUAGES)
            ? [...new Set(config.CHAT_LANGUAGES.map(code => (code || '').toLowerCase()).filter(validateLanguageCode))]
            : [];
        const supportedSourceCodes = getLibreSupportedSourceCodesForTarget(config, targetLang);
        const hasConfiguredChatLanguages = configuredChatLanguages.length > 0;
        const translateAll = config.TRANSLATE_ALL === true;

        if (!translateAll && !hasConfiguredChatLanguages) {
            debugLog('🚫 No LibreTranslate chat languages configured; skipping translation');
            return { translatedText: null, error: null, skipped: true, reason: 'no_configured_chat_languages' };
        }

        // Skip anything that already matches the target language.
        if (detectedNorm && targetLang && detectedNorm === targetLang) {
            return { translatedText: null, error: null, skipped: true, reason: 'already_target_language', detectedLanguage: detectedLanguage };
        }

        if (!translateAll && detectedNorm && !configuredChatLanguages.includes(detectedNorm)) {
            debugLog(`🚫 Detected language "${detectedLanguage}" is not in selected LibreTranslate chat languages: ${configuredChatLanguages.join(', ')}`);
            return { translatedText: null, error: null, skipped: true, reason: 'disallowed_detected_language', detectedLanguage: detectedLanguage };
        }

        if (detectedNorm && supportedSourceCodes.length > 0 && !supportedSourceCodes.includes(detectedNorm)) {
            debugLog(`🚫 Detected language "${detectedLanguage}" is not supported for target "${targetLang}" by this LibreTranslate instance`);
            return { translatedText: null, error: null, skipped: true, reason: 'unsupported_language_pair', detectedLanguage: detectedLanguage };
        }

        const singleChatLanguage = !translateAll && configuredChatLanguages.length === 1 ? configuredChatLanguages[0] : null;
        const sourceParam = detectedNorm
            ? detectedNorm
            : (singleChatLanguage && (supportedSourceCodes.length === 0 || supportedSourceCodes.includes(singleChatLanguage))
                ? singleChatLanguage
                : null);

        if (!sourceParam) {
            debugLog('🚫 Could not resolve a safe LibreTranslate source language; skipping translation');
            return { translatedText: null, error: null, skipped: true, reason: 'unable_to_resolve_source_language' };
        }

        debugLog(`✅ Using LibreTranslate source language: ${sourceParam}`);

        try {
            const translatedText = await LibreClient.translate(
                config.LIBRETRANSLATE_ENDPOINT,
                sanitizedText,
                sourceParam,
                config.TARGET_LANGUAGE
            );

            return {
                translatedText: translatedText,
                detectedLanguage: detectedLanguage,
                error: null
            };
        } catch (error) {
            // Handle specific LibreTranslate translation errors
            if (error.message.includes('401') || error.message.includes('403')) {
                throw new Error('LibreTranslate requires authentication. Please check if your instance requires an API key.');
            } else if (error.message.includes('429')) {
                throw new Error('LibreTranslate rate limit exceeded. Please wait a moment before trying again.');
            } else if (error.message.includes('503') || error.message.includes('unavailable')) {
                throw new Error('LibreTranslate service is temporarily unavailable. Please try again later.');
            } else if (error.message.includes('timeout') || error.message.includes('network')) {
                throw new Error('LibreTranslate connection timeout. Please check your network connection and endpoint URL.');
            } else if (error.message.includes('400') && error.message.includes('language')) {
                throw new Error('LibreTranslate does not support the requested language combination.');
            } else {
                throw new Error(`LibreTranslate translation error: ${error.message}`);
            }
        }

    } catch (error) {
        console.error('LibreTranslate translation error:', error);

        // Return structured error object instead of just error message
        let errorType = 'unknown_error';
        const errorMessage = error.message || 'Failed to translate';

        // Categorize error based on message content
        if (errorMessage.includes('API key is required') || errorMessage.includes('API key is invalid')) {
            errorType = 'invalid_api_key';
        } else if (errorMessage.includes('rate limit') || errorMessage.includes('429')) {
            errorType = 'rate_limited';
        } else if (errorMessage.includes('quota exceeded') || errorMessage.includes('456')) {
            errorType = 'quota_exceeded';
        } else if (errorMessage.includes('unavailable') || errorMessage.includes('503')) {
            errorType = 'service_unavailable';
        } else if (errorMessage.includes('timeout') || errorMessage.includes('network')) {
            errorType = 'timeout';
        } else if (errorMessage.includes('authentication') || errorMessage.includes('401') || errorMessage.includes('403')) {
            errorType = 'unauthorized';
        } else if (errorMessage.includes('endpoint URL') || errorMessage.includes('Invalid LibreTranslate endpoint')) {
            errorType = 'invalid_endpoint';
        } else if (errorMessage.includes('language') || errorMessage.includes('unsupported')) {
            errorType = 'unsupported_language';
        } else if (errorMessage.includes('connection') || errorMessage.includes('network')) {
            errorType = 'connection_failed';
        }

        return {
            translatedText: null,
            error: errorMessage,
            errorType: errorType
        };
    }
}

export async function testConnection(config = CONFIG) {
    const startTime = Date.now();
    let result;

    if (isDeepLProvider(config)) {
        result = await testDeepLConnection(config);
    } else if (isLibreTranslateProvider(config)) {
        result = await testLibreTranslateConnection(config);
    } else {
        result = {
            status: STATUS_STATES.ERROR,
            error: 'Unsupported translation provider'
        };
    }

        // Keep the visible connection state from flashing too quickly.
    const elapsed = Date.now() - startTime;
    if (elapsed < 1000) {
        await new Promise(resolve => setTimeout(resolve, 1000 - elapsed));
    }
    return result;
}

async function testDeepLConnection(config = CONFIG) {
    try {
        debugLog('Testing DeepL connection for provider:', config.TRANSLATION_PROVIDER);

        // Validate API key first
        const apiKey = config.TRANSLATION_PROVIDER === 'deepl-free' ? config.DEEPL_FREE_API_KEY : config.DEEPL_PAID_API_KEY;
        if (!apiKey || apiKey.trim() === '') {
            const providerName = config.TRANSLATION_PROVIDER === 'deepl-free' ? 'DeepL Free' : 'DeepL Paid';
            return {
                status: STATUS_STATES.ERROR,
                error: `${providerName} API key is required. Please enter your API key in the settings.`
            };
        }

        const response = await DeepLClient.testConnection(apiKey, config.TRANSLATION_PROVIDER);

        debugLog('DeepL connection test response:', response);

        if (response.error) {
            // Handle specific DeepL connection test errors
            if (response.error.includes('403') || response.error.includes('401')) {
                const providerName = config.TRANSLATION_PROVIDER === 'deepl-free' ? 'DeepL Free' : 'DeepL Paid';
                return {
                    status: STATUS_STATES.ERROR,
                    error: `${providerName} API key is invalid. Please check your API key in the settings.`
                };
            } else if (response.error.includes('429')) {
                return {
                    status: STATUS_STATES.ERROR,
                    error: 'DeepL API rate limit exceeded. Please wait a moment before trying again.'
                };
            } else if (response.error.includes('456') || response.error.includes('quota')) {
                return {
                    status: STATUS_STATES.ERROR,
                    error: 'DeepL API quota exceeded. Please check your usage limits.'
                };
            } else if (response.error.includes('503') || response.error.includes('unavailable')) {
                return {
                    status: STATUS_STATES.ERROR,
                    error: 'DeepL API service is temporarily unavailable. Please try again later.'
                };
            } else if (response.error.includes('timeout') || response.error.includes('network')) {
                return {
                    status: STATUS_STATES.ERROR,
                    error: 'DeepL API connection timeout. Please check your network connection.'
                };
            } else {
                return {
                    status: STATUS_STATES.ERROR,
                    error: `DeepL API error: ${response.error}`
                };
            }
        }

        if (response && response.success) {
            return { status: STATUS_STATES.ONLINE };
        } else {
            return { status: STATUS_STATES.OFFLINE };
        }
    } catch (error) {
        debugLog('DeepL connection test error:', error);
        return { status: STATUS_STATES.ERROR };
    }
}

async function testLibreTranslateConnection(config = CONFIG) {
    try {
        debugLog('Testing LibreTranslate connection to:', config.LIBRETRANSLATE_ENDPOINT);

        // Validate endpoint first
        if (!config.LIBRETRANSLATE_ENDPOINT || config.LIBRETRANSLATE_ENDPOINT.trim() === '') {
            return {
                status: STATUS_STATES.ERROR,
                error: 'LibreTranslate endpoint URL is required. Please enter the URL of your LibreTranslate instance.'
            };
        }

        const endpointValidation = validateLocalLibreTranslateEndpoint(config.LIBRETRANSLATE_ENDPOINT);
        if (!endpointValidation.valid) {
            return {
                status: STATUS_STATES.ERROR,
                error: endpointValidation.error
            };
        }

        // First test basic connectivity
        try {
            const online = await LibreClient.ping(config.LIBRETRANSLATE_ENDPOINT);
            debugLog('LibreTranslate connection test online:', online);

            if (!online) {
                return { status: STATUS_STATES.OFFLINE };
            }
        } catch (error) {
            // Handle specific ping errors
            if (error.message.includes('401') || error.message.includes('403')) {
                return {
                    status: STATUS_STATES.ERROR,
                    error: 'LibreTranslate requires authentication. Please check if your instance requires an API key.'
                };
            } else if (error.message.includes('timeout') || error.message.includes('network')) {
                return {
                    status: STATUS_STATES.ERROR,
                    error: 'LibreTranslate connection timeout. Please check your network connection and endpoint URL.'
                };
            } else {
                return {
                    status: STATUS_STATES.ERROR,
                    error: `LibreTranslate connection error: ${error.message}`
                };
            }
        }

        // Fetch supported languages
        try {
            const supportedLanguages = await LibreClient.getSupportedLanguages(config.LIBRETRANSLATE_ENDPOINT);
            const normalizedLanguages = normalizeLibreLanguagePairs(supportedLanguages);
            debugLog('LibreTranslate supported languages:', normalizedLanguages);

            const supportedCodes = [...new Set(normalizedLanguages.map(lang => lang.code))];
            const supportedTargetCodes = getLibreSupportedTargetCodes({ ...config, LIBRE_LANGUAGE_PAIRS: normalizedLanguages, SOURCE_LANGUAGES: supportedCodes });
            debugLog('Supported source language codes:', supportedCodes);
            debugLog('Supported target language codes:', supportedTargetCodes);

            config.SOURCE_LANGUAGES = [...supportedCodes];
            config.LIBRE_LANGUAGE_PAIRS = normalizedLanguages;
            debugLog('✅ Repopulated LibreTranslate language metadata from /languages');

            await chrome.storage.local.set({
                sourceLanguages: config.SOURCE_LANGUAGES,
                libreLanguagePairs: config.LIBRE_LANGUAGE_PAIRS
            });

            if (!supportedTargetCodes.includes((config.TARGET_LANGUAGE || '').toLowerCase())) {
                const errorMessage = `LibreTranslate instance does not support target language: ${config.TARGET_LANGUAGE}. Supported target languages: ${supportedTargetCodes.join(', ')}`;
                debugLog('❌ Target language validation error:', errorMessage);
                return {
                    status: STATUS_STATES.ERROR,
                    error: errorMessage,
                    languages: config.SOURCE_LANGUAGES,
                    supportedLanguages: config.LIBRE_LANGUAGE_PAIRS
                };
            }

            debugLog('✅ All configured languages are supported by LibreTranslate instance');
            return {
                status: STATUS_STATES.ONLINE,
                languages: config.SOURCE_LANGUAGES,
                supportedLanguages: config.LIBRE_LANGUAGE_PAIRS
            };
        } catch (error) {
            // Handle specific language fetch errors
            if (error.message.includes('401') || error.message.includes('403')) {
                return {
                    status: STATUS_STATES.ERROR,
                    error: 'LibreTranslate requires authentication. Please check if your instance requires an API key.'
                };
            } else if (error.message.includes('429')) {
                return {
                    status: STATUS_STATES.ERROR,
                    error: 'LibreTranslate rate limit exceeded. Please wait a moment before trying again.'
                };
            } else if (error.message.includes('503') || error.message.includes('unavailable')) {
                return {
                    status: STATUS_STATES.ERROR,
                    error: 'LibreTranslate service is temporarily unavailable. Please try again later.'
                };
            } else if (error.message.includes('timeout') || error.message.includes('network')) {
                return {
                    status: STATUS_STATES.ERROR,
                    error: 'LibreTranslate connection timeout. Please check your network connection and endpoint URL.'
                };
            } else {
                return {
                    status: STATUS_STATES.ERROR,
                    error: `LibreTranslate language fetch error: ${error.message}`
                };
            }
        }

    } catch (error) {
        debugLog('LibreTranslate connection test error:', error);
        return { status: STATUS_STATES.ERROR };
    }
}

export async function updateUsageData(config = CONFIG) {
    if (isDeepLProvider(config)) {
        try {
            // Validate API key first
            const apiKey = config.TRANSLATION_PROVIDER === 'deepl-free' ? config.DEEPL_FREE_API_KEY : config.DEEPL_PAID_API_KEY;
            if (!apiKey || apiKey.trim() === '') {
                const providerName = config.TRANSLATION_PROVIDER === 'deepl-free' ? 'DeepL Free' : 'DeepL Paid';
                throw new Error(`${providerName} API key is required`);
            }

            const usage = await DeepLClient.getUsage(apiKey, config.TRANSLATION_PROVIDER);
            return usage;
        } catch (error) {
            console.error("Failed to fetch DeepL usage:", error);
            return null;
        }
    }
    return null;
}

export function isDeepLProvider(config = CONFIG) {
    return config.TRANSLATION_PROVIDER.startsWith('deepl');
}

export function isLibreTranslateProvider(config = CONFIG) {
    return config.TRANSLATION_PROVIDER === 'libretranslate';
} 
