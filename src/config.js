const CONFIG = {
    LIBRETRANSLATE_ENDPOINT: "http://localhost:5000",
    TARGET_LANGUAGE: "en",
    SOURCE_LANGUAGES: [], // LibreTranslate available languages loaded from the instance
    LIBRE_LANGUAGE_PAIRS: [], // Raw LibreTranslate /languages metadata for provider-specific UI and validation
    CHAT_LANGUAGES: [], // Languages to translate from (user-specified); empty when TRANSLATE_ALL is true
    TRANSLATE_ALL: false, // When true, translate all messages not already in target language (may be inaccurate)
    TRANSLATION_PROVIDER: "deepl-free",
    // When true, ask DeepL to preserve slang/abbreviations (formality + custom_instructions).
    DEEPL_PRESERVE_SLANG: true,
    UI_LANGUAGE: "en",
    DEBUG_LOGGING: false,
    SHOW_STATUS_INDICATOR: true,
    MAX_CONSECUTIVE_ERRORS: 3,
    ORIGINAL_TEXT_TRUNCATE_LENGTH: 3,
    CHAT_SCROLL_DISTANCE: 100,
    CHAT_SCROLL_DELAY: 250,
    TWITCH_CHAT_CHAR_LIMIT: 500,
    // When true, never send chat messages for automatic translation.
    MANUAL_TRANSLATIONS_ONLY: false,
    DISPLAY_MANUAL_TRANSLATE_BUTTON: true,
    // Memory management
    MAX_RECENT_MESSAGES: 1000, // Maximum number of recently processed messages to keep
    MAX_TRANSLATION_CACHE: 500, // Maximum number of cached translations to keep
    RECENT_MESSAGES_CLEANUP_INTERVAL: 5000, // Cleanup interval in milliseconds (5 seconds)
    TRANSLATION_CACHE_CLEANUP_INTERVAL: 5 * 60 * 1000, // 5 minutes
    RECENT_MESSAGES_MAX_AGE: 10000, // Maximum age of recent messages in milliseconds (10 seconds)
    TRANSLATION_CACHE_MAX_AGE: 5 * 60 * 1000, // Maximum age of cached translations (5 minutes)
    // Styling options
    ORIGINAL_TEXT_COLOR: "#9d9d9d",
    ORIGINAL_TEXT_FONT_SIZE: "1.0em",
    TRANSLATED_TEXT_COLOR: "#efeff1",
    TRANSLATED_TEXT_FONT_SIZE: "1.0em"
};

Object.freeze(CONFIG);

const SELECTORS = {
    WELCOME_MESSAGE: 'div[data-a-target="chat-welcome-message"]',
    CHAT_CONTAINER: '.chat-scrollable-area__message-container',
    CHAT_CONTAINER_MOD: '[data-highlight-selector="chat-modes"] .chat-scrollable-area__message-container, .chat-scrollable-area__message-container',
    CHAT_HEADER: '#chat-room-header-label',
    CHAT_HEADER_MOD: '[data-highlight-selector="chat-modes"]',
    CHAT_SCROLLABLE_AREA: '#live-page-chat .scrollable-area'
};

const STATUS_STATES = {
    UNKNOWN: 'unknown',
    ONLINE: 'online',
    OFFLINE: 'offline',
    ERROR: 'error',
    DISABLED: 'disabled',
    USER_DISABLED: 'user_disabled',
    PAUSED: 'paused'
};

const PROVIDERS = {
    'libretranslate': {
        name: 'LibreTranslate',
        requiresApiKey: false,
        supportsAutoDetection: true
    },
    'deepl-free': {
        name: 'DeepL (Free)',
        requiresApiKey: true,
        supportsAutoDetection: true
    },
    'deepl-paid': {
        name: 'DeepL (Paid)',
        requiresApiKey: true,
        supportsAutoDetection: true
    }
};

export { CONFIG, SELECTORS, STATUS_STATES, PROVIDERS }; 
