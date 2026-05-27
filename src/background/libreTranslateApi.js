import { validateLocalLibreTranslateEndpoint } from '../utils.js';

function getLocalLibreTranslateBaseUrl(endpoint) {
    const validation = validateLocalLibreTranslateEndpoint(endpoint);
    if (!validation.valid) {
        throw new Error(validation.error);
    }

    return validation.url.href.replace(/\/+$/, '');
}

export async function request(endpoint, path, options = {}) {
    const baseUrl = getLocalLibreTranslateBaseUrl(endpoint);
    const response = await fetch(`${baseUrl}${path}`, options);
    if (!response.ok) {
        throw new Error(`API error: ${response.status}`);
    }

    return response;
}

export async function ping(endpoint) {
    const response = await fetch(getLocalLibreTranslateBaseUrl(endpoint));
    return { success: response.ok };
}

export async function getSupportedLanguages(endpoint) {
    const response = await request(endpoint, '/languages');
    return {
        languages: await response.json()
    };
}

export async function detectLanguage(endpoint, text) {
    const response = await request(endpoint, '/detect', {
        method: 'POST',
        body: JSON.stringify({ q: text }),
        headers: { 'Content-Type': 'application/json' }
    });

    const data = await response.json();
    return {
        language: Array.isArray(data) && data.length > 0 ? data[0].language : null
    };
}

export async function translate(endpoint, text, source, target) {
    const response = await request(endpoint, '/translate', {
        method: 'POST',
        body: JSON.stringify({
            q: text,
            source,
            target
        }),
        headers: { 'Content-Type': 'application/json' }
    });

    const data = await response.json();
    return {
        translatedText: data.translatedText
    };
}
