// src/constants/locators.js
export const LOCATORS = {
    TWITCH_TRANSLATOR_DROPDOWN: '#twitch-translator-dropdown',
    SOURCE_LANGUAGES_CONTAINER: '#source-languages-container',
    CLOSE_DROPDOWN_BUTTON: '#close-dropdown',
    TRANSLATION_ENABLED_CHECKBOX: '#translation-enabled',
    MANUAL_TRANSLATIONS_ONLY_CHECKBOX: '#manual-translations-only',
    DISPLAY_MANUAL_TRANSLATE_BUTTON_CHECKBOX: '#display-manual-translate-button',
    PROVIDER_SELECT: '#provider-select',
    TARGET_LANGUAGE_SELECT: '#target-language',
    SAVE_SETTINGS_BUTTON: '#save-settings',
    REPORT_BUG_LINK: '#report-bug-link',
    TEST_CONNECTION_BUTTON: '#test-connection',
    LOAD_LANGUAGES_BUTTON: '#load-languages',
    SAVE_LIBRE_ENDPOINT_BUTTON: '#save-libre-endpoint',
    USAGE_DISPLAY: '#usage-display',
    ERROR_DISPLAY: '#error-display',
    LIBRE_ENDPOINT_INPUT: '#libre-endpoint',
    DEEPL_FREE_KEY_INPUT: '#deepl-free-key',
    DEEPL_PAID_KEY_INPUT: '#deepl-paid-key',
    DEEPL_API_KEY_LINK: '#deepl-api-key-link',
    CHAT_LANGUAGES_SELECT: '#chat-languages',
    CHAT_LANGUAGES_VALUE: '#chat-languages-value',
    CHAT_LANGUAGES_INPUT: '#chat-languages-input',
    CHAT_LANGUAGES_CONTAINER: '#chat-languages-typeahead',
    DEEPL_PRESERVE_SLANG_CHECKBOX: '#deepl-preserve-slang',
    UI_LANGUAGE_SELECT: '#ui-language',
    ADVANCED_SETTINGS_DETAILS: '#advanced-settings',
    ORIGINAL_COLOR_INPUT: '#original-color',
    ORIGINAL_FONT_SIZE_INPUT: '#original-font-size',
    TRANSLATED_COLOR_INPUT: '#translated-color',
    TRANSLATED_FONT_SIZE_INPUT: '#translated-font-size',
    TRANSLATION_TOGGLE_SWITCH: 'div[id="auto-translate-toggle-switch"]',
    TRANSLATE_ALL_CHECKBOX: '#translate-all-enabled',
    ORIGINAL_RESET_BUTTON: '#original-reset',
    TRANSLATED_RESET_BUTTON: '#translated-reset',
    POWER_BUTTON: '.translation-toggle-btn',
    // Chat message locators
    // Support both real Twitch (.message) and test/simulated (.chat-line__message-body)
    // Also support Twitch's data-a-target attribute
    CHAT_MESSAGE_BODY: '.message, .chat-line__message-body, .chat-line__message-container, [data-a-target="chat-line-message-body"]',
    CHAT_MESSAGE_CONTENT_BODY: '.message, .chat-line__message-body, [data-a-target="chat-line-message-body"]',
    CHAT_MESSAGE_EMOTE: 'img.chat-line__message--emote',
    CHAT_MESSAGE_CONTAINER: '.chat-line__message',

    // Text fragment locators
    TEXT_FRAGMENT: '.text-fragment, [data-a-target="chat-message-text"]',
    USERNAME_ELEMENTS: '.username, .chat-author__display-name, .chat-line__username, [data-a-target="chat-message-username"], [data-test-selector="message-username"]',
    CHAT_ACTION_ELEMENTS: '.ffz--inline-actions, .chat-line__message-icons',

    // Manual translate button locators
    MANUAL_TRANSLATE_BUTTON: '.manual-translate-btn',
    MESSAGE_ACTIONS_CONTAINER: '.chat-line__message-icons',
    FFZ_HOVER_ACTIONS: '.ffz-hover-actions',

    // Translation element locators
    TRANSLATION_ELEMENTS: '.unified-original-message, .twitch-translator-translation, [data-twitch-translate-element]',
    DATA_TWITCH_TRANSLATE_ELEMENT: '[data-twitch-translate-element]',

    // Reply message locators
    REPLY_MESSAGE: '.ffz--fix-reply-line',
    REPLY_ELEMENTS: '.ffz--fix-reply-line p, .CoreText-sc-1txzju1-0',

    // Mention locators
    MENTION_ELEMENT: '.chat-line__message-mention',

    // Link and emote locators
    LINK_ELEMENTS: 'a[href]',
    EMOTE_BUTTON_CONTAINER: 'div[data-test-selector="emote-button"]',

    // UI dropdown locators
    STATUS_SECTION: '.status-section',
    ERROR_MESSAGE: '.error-message',
    PROVIDER_SETTINGS: '.provider-settings',
    LIBRETRANSLATE_SECTION: '.libretranslate-section',
    FOCUSABLE_ELEMENTS: 'button, input, select, textarea, [tabindex]:not([tabindex="-1"])',
    FORM_ELEMENTS: 'input, select',

    // Toggle switch locators
    TOGGLE_SWITCH_SLIDER: 'div'
}; 
