// src/dom/pure.js
// Stateless helpers shared by the DOM translation flow.

import { CONFIG } from '../config.js';
import { debugLog, validateLanguageCode } from '../utils.js';

// -----------------------------------------------------------------------------
// Cache helpers
// -----------------------------------------------------------------------------

function manageCacheSize(cache, maxSize, nodeId = 'TEST') {
    if (cache.size >= maxSize) {
        const oldestKey = cache.keys().next().value;
        cache.delete(oldestKey);
        debugLog(`🧹 [${nodeId}] Removed oldest translation due to cache size limit`);
        return oldestKey;
    }
    return null;
}

function addToCache(cache, key, value, maxSize, nodeId = 'TEST') {
    const removedKey = manageCacheSize(cache, maxSize, nodeId);
    cache.set(key, value);
    debugLog(`💾 [${nodeId}] Cached translation for "${key}" (${cache.size}/${maxSize})`);
    return removedKey;
}

function cleanupCache(cache, maxAge) {
    // Handle null/undefined cache
    if (!cache || typeof cache.entries !== 'function') {
        return 0;
    }

    const now = Date.now();
    let cleanedCount = 0;

    for (const [key, value] of cache.entries()) {
        if (now - value.timestamp > maxAge) {
            cache.delete(key);
            cleanedCount++;
        }
    }

    if (cleanedCount > 0) {
        debugLog(`🧹 Cleaned up ${cleanedCount} old translation cache entries`);
    }
    return cleanedCount;
}

function cleanupRecentMessages(recentMessages, maxAge) {
    // Handle null/undefined recentMessages
    if (!recentMessages || typeof recentMessages.entries !== 'function') {
        return 0;
    }

    const now = Date.now();
    let cleanedCount = 0;

    for (const [message, timestamp] of recentMessages.entries()) {
        if (now - timestamp > maxAge) {
            recentMessages.delete(message);
            cleanedCount++;
        }
    }

    if (cleanedCount > 0) {
        debugLog(`🧹 Cleaned up ${cleanedCount} old recent messages`);
    }
    return cleanedCount;
}

// -----------------------------------------------------------------------------
// Translation result / text helpers
// -----------------------------------------------------------------------------

function parseTranslationResult(translationResult, isDeepLProvider) {
    if (!translationResult) {
        return null;
    }

    // Handle DeepL style object { text, detectedLanguage }
    if (isDeepLProvider && typeof translationResult === 'object' && (translationResult.text || translationResult.translatedText)) {
        return {
            translatedText: translationResult.text || translationResult.translatedText,
            detectedLanguage: translationResult.detectedLanguage || translationResult.detectedSourceLanguage || null
        };
    }

    // Handle LibreTranslate style string response
    if (typeof translationResult === 'string') {
        return {
            translatedText: translationResult,
            detectedLanguage: null
        };
    }

    // Handle LibreTranslate style object { translatedText }
    if (typeof translationResult === 'object' && typeof translationResult.translatedText === 'string') {
        return {
            translatedText: translationResult.translatedText,
            detectedLanguage: translationResult.detectedLanguage || null
        };
    }

    return null;
}

/**
 * Normalize string for "same text" comparison: Unicode NFC, collapse whitespace,
 * canonical apostrophes, trim, lower case. So "you'd" and "you'd" (curly apostrophe) match.
 */
function normalizeForSameTextCompare(str) {
    if (typeof str !== 'string') return '';
    return str
        .normalize('NFC')
        .replace(/[\u2018\u2019\u201A\u201B\u2032]/g, "'")  // curly/smart apostrophes -> straight
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
}

function shouldSkipTranslation(originalText, translatedText) {
    const a = normalizeForSameTextCompare(originalText);
    const b = normalizeForSameTextCompare(translatedText);
    return a === b;
}

// -----------------------------------------------------------------------------
// Text formatting helpers
// -----------------------------------------------------------------------------

function createTruncatedText(text, maxLength) {
    if (text.length > maxLength) {
        // Truncate to maxLength and add "..."
        return {
            truncated: text.substring(0, maxLength) + '...',
            full: text,
            shouldTruncate: true
        };
    }
    return {
        truncated: text,
        full: text,
        shouldTruncate: false
    };
}

function formatTranslationText(translatedText, detectedLanguage) {
    if (!detectedLanguage) {
        return translatedText;
    }

    const normalizedLanguageCode = detectedLanguage.toLowerCase();
    if (!validateLanguageCode(normalizedLanguageCode)) {
        return translatedText;
    }

    const languagePrefix = `[${normalizedLanguageCode.toUpperCase()}] `;
    return languagePrefix + translatedText;
}

export {
    manageCacheSize,
    addToCache,
    cleanupCache,
    cleanupRecentMessages,
    parseTranslationResult,
    shouldSkipTranslation,
    createTruncatedText,
    formatTranslationText
}; 