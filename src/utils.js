import { CONFIG } from './config.js';

const SENSITIVE_FIELD_PATTERN = /(api[-_]?key|key|token|secret|password|authorization|credential)/i;
const LOCAL_LIBRETRANSLATE_HOSTS = new Set(['localhost', '127.0.0.1']);

function sanitizeDebugString(value) {
    if (SENSITIVE_FIELD_PATTERN.test(value)) {
        return '[REDACTED]';
    }

    return value
        .replace(/((?:message|text|content|original|translated)[^:]{0,40}:\s*)"[^"]*"/gi, '$1"[TEXT_REDACTED]"')
        .replace(/((?:for|from)\s*)"[^\"]{12,}"/gi, '$1"[TEXT_REDACTED]"');
}

function sanitizeDebugValue(value, seen = new WeakSet()) {
    if (typeof value === 'string') {
        return sanitizeDebugString(value);
    }

    if (value instanceof Error) {
        return {
            name: value.name,
            message: sanitizeDebugString(value.message)
        };
    }

    if (Array.isArray(value)) {
        return value.map(item => sanitizeDebugValue(item, seen));
    }

    if (value && typeof value === 'object') {
        if (seen.has(value)) {
            return '[Circular]';
        }

        seen.add(value);
        return Object.fromEntries(Object.entries(value).map(([key, nestedValue]) => [
            key,
            SENSITIVE_FIELD_PATTERN.test(key) ? '[REDACTED]' : sanitizeDebugValue(nestedValue, seen)
        ]));
    }

    return value;
}

function debugLog(...args) {
    if (CONFIG.DEBUG_LOGGING) {
        const sanitizedArgs = args.map(arg => sanitizeDebugValue(arg));
        console.log('[TwitchTranslator]', ...sanitizedArgs);
    }
}

export { debugLog };

export function validateLocalLibreTranslateEndpoint(endpoint) {
    if (!endpoint || typeof endpoint !== 'string' || endpoint.trim() === '') {
        return {
            valid: false,
            error: 'LibreTranslate endpoint URL is required'
        };
    }

    let url;
    try {
        url = new URL(endpoint);
    } catch (_) {
        return {
            valid: false,
            error: 'Invalid LibreTranslate endpoint URL. Please enter a valid local URL (e.g., http://localhost:5000).'
        };
    }

    if (!['http:', 'https:'].includes(url.protocol)) {
        return {
            valid: false,
            error: 'LibreTranslate endpoint must use http or https.'
        };
    }

    if (url.username || url.password) {
        return {
            valid: false,
            error: 'LibreTranslate endpoint must not include credentials in the URL.'
        };
    }

    if (!LOCAL_LIBRETRANSLATE_HOSTS.has(url.hostname.toLowerCase())) {
        return {
            valid: false,
            error: 'LibreTranslate endpoint must be local (localhost or 127.0.0.1).'
        };
    }

    return {
        valid: true,
        url
    };
}

export function isLocalLibreTranslateEndpoint(endpoint) {
    return validateLocalLibreTranslateEndpoint(endpoint).valid;
}

/**
 * Encrypts API keys for storage
 * @param {string} apiKey - API key to encrypt
 * @returns {string} Encrypted API key
 */
export function encryptApiKey(apiKey) {
    if (!apiKey) return '';
    const key = 'TwitchTranslate2024'; // Extension-specific key
    return btoa(apiKey.split('').map((char, i) =>
        char.charCodeAt(0) ^ key.charCodeAt(i % key.length)
    ).map(code => String.fromCharCode(code)).join(''));
}

/**
 * Decrypts API keys from storage
 * @param {string} encryptedKey - Encrypted API key
 * @returns {string} Decrypted API key
 */
export function decryptApiKey(encryptedKey) {
    if (!encryptedKey) return '';
    const key = 'TwitchTranslate2024';
    try {
        const decoded = atob(encryptedKey);
        return decoded.split('').map((char, i) =>
            String.fromCharCode(char.charCodeAt(0) ^ key.charCodeAt(i % key.length))
        ).join('');
    } catch (error) {
        // If decryption fails, return empty string (for backward compatibility)
        return '';
    }
}

/**
 * Sanitizes text input for safe processing and display
 * @param {string} text - Raw text input
 * @param {number} maxLength - Maximum allowed length (default: CONFIG.TWITCH_CHAT_CHAR_LIMIT)
 * @returns {string} Sanitized text
 */
export function sanitizeText(text, maxLength = CONFIG.TWITCH_CHAT_CHAR_LIMIT) {
    if (typeof text !== 'string') {
        return '';
    }

    // Remove null bytes and control characters (except newlines and tabs)
    let sanitized = text.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');

    // Normalize Unicode to prevent homograph attacks
    sanitized = sanitized.normalize('NFKC');

    // Remove zero-width characters and other invisible Unicode
    sanitized = sanitized.replace(/[\u200B-\u200D\uFEFF\u2060-\u2064\u206A-\u206F]/g, '');

    // Handle homograph attacks by replacing common Cyrillic/Greek characters with Latin equivalents
    const homographMap = {
        // Cyrillic letters that look like Latin
        '\u0430': 'a', // а
        '\u0432': 'b', // в
        '\u0435': 'e', // е
        '\u0437': '3', // з
        '\u0438': 'u', // и
        '\u043A': 'k', // к
        '\u043C': 'm', // м
        '\u043D': 'h', // н
        '\u043E': 'o', // о
        '\u043F': 'n', // п
        '\u0440': 'p', // р
        '\u0441': 'c', // с
        '\u0442': 't', // т
        '\u0443': 'y', // у
        '\u0445': 'x', // х
        // Greek letters that look like Latin
        '\u0391': 'A', // Α
        '\u0392': 'B', // Β
        '\u0395': 'E', // Ε
        '\u0396': 'Z', // Ζ
        '\u0397': 'H', // Η
        '\u0399': 'I', // Ι
        '\u039A': 'K', // Κ
        '\u039C': 'M', // Μ
        '\u039D': 'N', // Ν
        '\u039F': 'O', // Ο
        '\u03A1': 'P', // Ρ
        '\u03A4': 'T', // Τ
        '\u03A5': 'Y', // Υ
        '\u03A7': 'X', // Χ
        '\u03B1': 'a', // α
        '\u03B2': 'B', // β
        '\u03B5': 'e', // ε
        '\u03B7': 'n', // η
        '\u03B9': 'i', // ι
        '\u03BA': 'k', // κ
        '\u03BC': 'u', // μ
        '\u03BD': 'v', // ν
        '\u03BF': 'o', // ο
        '\u03C1': 'p', // ρ
        '\u03C4': 't', // τ
        '\u03C5': 'u', // υ
        '\u03C7': 'x', // χ
        // Other common homographs
        '\u00B7': '.', // middle dot
        '\u2022': '.', // bullet
        '\u2024': '.', // one dot leader
        '\u2025': '..', // two dot leader
        '\u2026': '...', // horizontal ellipsis
        '\u2219': '.', // bullet operator
        '\u22C5': '.', // dot operator
        '\u30FB': '.', // katakana middle dot
        '\uFF0E': '.', // fullwidth full stop
    };

    // Replace homograph characters
    for (const [cyrillic, latin] of Object.entries(homographMap)) {
        sanitized = sanitized.replace(new RegExp(cyrillic, 'g'), latin);
    }

    // Trim whitespace
    sanitized = sanitized.trim();

    // Limit length
    if (sanitized.length > maxLength) {
        sanitized = sanitized.substring(0, maxLength);
    }

    return sanitized;
}

/**
 * Sanitizes text specifically for API requests
 * @param {string} text - Raw text input
 * @returns {string} API-safe text
 */
export function sanitizeForAPI(text) {
    if (typeof text !== 'string') {
        return '';
    }

    let sanitized = sanitizeText(text, CONFIG.TWITCH_CHAT_CHAR_LIMIT);

    // Remove potentially problematic characters for JSON
    sanitized = sanitized.replace(/[\u0000-\u001F\u007F-\u009F]/g, '');

    return sanitized;
}

/**
 * Validates language code format
 * @param {string} langCode - Language code to validate
 * @returns {boolean} True if valid ISO 639-1 format
 */
export function validateLanguageCode(langCode) {
    if (typeof langCode !== 'string') {
        return false;
    }

    // ISO 639-1 format: 2 lowercase letters
    return /^[a-z]{2}$/.test(langCode);
}

/**
 * Escapes HTML entities for safe display
 * @param {string} text - Text to escape
 * @returns {string} HTML-escaped text
 */
export function escapeHtml(text) {
    if (typeof text !== 'string') {
        return '';
    }

    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}
