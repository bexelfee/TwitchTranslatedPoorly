import { SELECTORS } from './config.js';
import { TranslationState } from './state.js';
import { debugLog } from './utils.js';
import * as api from './api.js';
import { startObservingChat, findWelcomeMessage } from './dom.js';
import { UIManager } from './ui.js';

let currentUrl = typeof window !== 'undefined' && window.location ? window.location.href : '';
let initializationPromise = null;

/** @type {((changes: object, areaName: string) => void) | null} */
let storageChangeListener = null;

/**
 * When chrome.storage.local changes (e.g. another Twitch tab saved settings), reload
 * config and refresh UI on this tab. Removes any previous listener from prior inits.
 */
function attachStorageSync(uiManager) {
    if (typeof chrome === 'undefined' || !chrome.storage?.onChanged?.addListener) {
        return;
    }
    if (storageChangeListener) {
        try {
            chrome.storage.onChanged.removeListener(storageChangeListener);
        } catch (_) {
            /* ignore */
        }
        storageChangeListener = null;
    }
    storageChangeListener = (changes, areaName) => {
        if (areaName !== 'local' || !changes || typeof changes !== 'object') {
            return;
        }
        if (Object.keys(changes).length === 0) {
            return;
        }
        uiManager.scheduleReloadFromStorage();
    };
    chrome.storage.onChanged.addListener(storageChangeListener);
}

async function initialize() {
    debugLog('🚀 Initializing Twitch Translator');

    // 1. Create UI manager first (it will create its own config)
    const uiManager = new UIManager(null, api);

    // 2. Create state container with reference to UI manager's config
    const state = new TranslationState(uiManager.config);

    // 3. Update UI manager with the state
    uiManager.state = state;

    // Set up error notification callback
    state.setErrorCallback((errorInfo) => uiManager.handleErrorNotification(errorInfo));

    // Set up status change notification callback
    state.setStatusChangeCallback((statusInfo) => uiManager.handleStatusChangeNotification(statusInfo));

    // 4. Load settings and prepare UI manager (but don't create status indicator yet)
    await uiManager.loadStoredSettings();
    await uiManager.handleTestConnection();
    uiManager.handleUpdateUsage();

    // 5. Update state with the loaded config
    state.updateConfig(uiManager.config);

    attachStorageSync(uiManager);

    // 6. Set up chat observer and create status indicator after chat is ready
    findWelcomeMessage().then(() => {
        // Try to find chat container, supporting both regular and mod view
        const chatContainer = document.querySelector(SELECTORS.CHAT_CONTAINER_MOD) || document.querySelector(SELECTORS.CHAT_CONTAINER);
        if (chatContainer) {
            debugLog(`✅ Found chat container: ${chatContainer.className}`);

            // Now that chat is ready, create the status indicator
            uiManager.createStatusIndicator();
            uiManager.updateStatusIndicator();
            uiManager.flashEnableDisableButton();

            debugLog('🚀 [MAIN] Starting chat observer', {
                provider: uiManager.config.TRANSLATION_PROVIDER,
                manualTranslationsOnly: uiManager.config.MANUAL_TRANSLATIONS_ONLY,
                translationEnabled: state.translationEnabled
            });
            startObservingChat(chatContainer, state, uiManager.config); // Pass current config to DOM observer
        } else {
            debugLog('❌ Chat container not found even after welcome message appeared');
        }
    });

    // 7. Update usage data periodically
    setInterval(() => uiManager.handleUpdateUsage(), 5 * 60 * 1000);

    return { state, uiManager };
}

// Handle navigation events for Twitch's client-side routing
function handleNavigation() {
    if (!window.location) return;

    const newUrl = window.location.href;
    if (newUrl !== currentUrl) {
        debugLog(`🔄 Navigation detected: ${currentUrl} -> ${newUrl}`);
        currentUrl = newUrl;

        // Reinitialize after a short delay to allow DOM to update
        setTimeout(() => {
            if (initializationPromise) {
                initializationPromise.then(({ state }) => {
                    if (state && state.chatObserver) {
                        debugLog('🔄 Reinitializing after navigation');
                        state.chatObserver.disconnect();
                        initialize().then((result) => {
                            initializationPromise = Promise.resolve(result);
                        });
                    }
                });
            }
        }, 1000);
    }
}

// Set up navigation monitoring
if (typeof window !== 'undefined' && window.location) {
    // Monitor for URL changes
    let lastUrl = window.location.href;
    const urlObserver = new MutationObserver(() => {
        if (window.location && window.location.href !== lastUrl) {
            lastUrl = window.location.href;
            handleNavigation();
        }
    });

    // Observe the document for URL changes
    urlObserver.observe(document, { subtree: true, childList: true });

    // Also listen for popstate events
    window.addEventListener('popstate', handleNavigation);

    // Monitor for pushState/replaceState calls
    const originalPushState = history.pushState;
    const originalReplaceState = history.replaceState;

    history.pushState = function (...args) {
        originalPushState.apply(history, args);
        handleNavigation();
    };

    history.replaceState = function (...args) {
        originalReplaceState.apply(history, args);
        handleNavigation();
    };
}

if (typeof window !== 'undefined' && window.location) {
    initializationPromise = initialize();
}
