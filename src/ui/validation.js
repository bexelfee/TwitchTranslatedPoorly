import { validateLocalLibreTranslateEndpoint } from '../utils.js';

export function validateConfigurationValues({
    provider,
    libreTranslateEndpoint,
    deepLFreeApiKey,
    deepLPaidApiKey,
    targetLanguage
}) {
    if (!targetLanguage || targetLanguage.trim() === '') {
        return 'Target language is required. Please select a target language.';
    }

    if (provider?.startsWith('deepl')) {
        const requiredApiKey = provider === 'deepl-free' ? deepLFreeApiKey : deepLPaidApiKey;
        const providerName = provider === 'deepl-free' ? 'DeepL Free' : 'DeepL Paid';

        if (!requiredApiKey || requiredApiKey.trim() === '') {
            return `${providerName} API key is required. Please enter your API key in the settings.`;
        }

        if (requiredApiKey.length < 10) {
            return `${providerName} API key appears to be invalid. Please check your API key format.`;
        }
    }

    if (provider === 'libretranslate') {
        if (!libreTranslateEndpoint || libreTranslateEndpoint.trim() === '') {
            return 'LibreTranslate endpoint URL is required. Please enter the URL of your LibreTranslate instance.';
        }

        const endpointValidation = validateLocalLibreTranslateEndpoint(libreTranslateEndpoint);
        if (!endpointValidation.valid) {
            return endpointValidation.error;
        }
    }

    return null;
}

export function validateSourceLanguageSelection({
    provider,
    targetLanguage,
    chatLanguages = [],
    translateAll = false,
    manualTranslationsOnly = false,
    libreTargetLanguages = [],
    libreChatLanguages = [],
    chatLanguagesRequiredMessage = 'Select at least one chat language or enable Translate All.'
}) {
    if (provider === 'libretranslate') {
        if (libreTargetLanguages.length === 0) {
            return 'No available languages loaded. Press "Load Languages" to load available languages from LibreTranslate.';
        }

        if (!libreTargetLanguages.includes(targetLanguage)) {
            return 'Target language is not supported by this LibreTranslate instance.';
        }

        const invalidChatLanguage = chatLanguages.find((code) => !libreChatLanguages.includes(code));
        if (invalidChatLanguage) {
            return 'One or more selected chat languages are not supported for the chosen LibreTranslate target language.';
        }
    }

    if (provider && !manualTranslationsOnly && !translateAll && chatLanguages.length === 0) {
        return chatLanguagesRequiredMessage;
    }

    return null;
}
