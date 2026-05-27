import { CONFIG as DEFAULT_CONFIG, SELECTORS, STATUS_STATES, PROVIDERS } from './config.js';
import { debugLog, sanitizeText, validateLanguageCode, encryptApiKey, escapeHtml } from './utils.js';
import { LANGUAGE_NAMES, STATUS_STYLE_CONFIG, DEEPL_SOURCE_LANGUAGE_CODES, DEEPL_TARGET_LANGUAGE_CODES } from './ui/constants.js';
import { getUiMessages, UI_LANGUAGE_OPTIONS } from './ui/i18n.js';
import { validateConfigurationValues, validateSourceLanguageSelection } from './ui/validation.js';
import { LOCATORS } from './constants/locators.js';
import { STRINGS } from './constants/strings.js';
import * as LibreClient from './clients/libreTranslateClient.js';
import * as DeepLClient from './clients/deepLClient.js';

const safeHtml = (value) => escapeHtml(String(value ?? ''));

/**
 * UI Manager class for handling all UI-related operations
 * Accepts dependencies through constructor injection so storage and API behavior stay isolated.
 */
export class UIManager {
    constructor(state, api, config = null) {
        this.state = state;
        this.api = api;
        // Create a proper copy of the default config to avoid mutating the original
        this.config = config ? { ...config } : JSON.parse(JSON.stringify(DEFAULT_CONFIG));
        this.selectors = SELECTORS;
        this.statusStates = STATUS_STATES;

        // UI elements
        this.statusIndicator = null;
        this.statusDropdown = null;

        // Operation flags
        this.isTesting = false;

        // Track if popup is open to pause translation
        this.popupOpen = false;
        // Store previous translation state to restore on close
        this.previousTranslationState = null;
        this.configurationWarningMessage = null;
        this.powerButtonFlashTimeouts = [];

        // Bind methods that are used as event handlers
        this.toggleDropdown = this.toggleDropdown.bind(this);
        this.closeDropdown = this.closeDropdown.bind(this);
        this.handleTranslationEnabledToggle = this.handleTranslationEnabledToggle.bind(this);
        this.handleTestConnection = this.handleTestConnection.bind(this);
        this.handleUpdateUsage = this.handleUpdateUsage.bind(this);
        this.saveFormChanges = this.saveFormChanges.bind(this);
    }

    getMessages() {
        return getUiMessages(this.config.UI_LANGUAGE);
    }

    t(key) {
        const messages = this.getMessages();
        return messages[key] || getUiMessages('en')[key] || key;
    }

    getStatusTitle(status) {
        if (status === 'error' && this.configurationWarningMessage) return this.configurationWarningMessage;
        if (status === 'success') return this.t('statusSuccess');
        if (status === 'error') return this.t('statusError');
        return this.t('statusUnknown');
    }

    isManualTranslationsOnlyEnabled(useFormState = false) {
        if (!useFormState) {
            return !!this.config.MANUAL_TRANSLATIONS_ONLY;
        }

        return document.querySelector(LOCATORS.MANUAL_TRANSLATIONS_ONLY_CHECKBOX)?.checked
            ?? this.config.MANUAL_TRANSLATIONS_ONLY
            ?? false;
    }

    getBlockingConfigurationMessage(useFormState = false) {
        const provider = useFormState
            ? document.querySelector(LOCATORS.PROVIDER_SELECT)?.value || this.config.TRANSLATION_PROVIDER
            : this.config.TRANSLATION_PROVIDER;
        const translateAll = useFormState
            ? document.querySelector(LOCATORS.TRANSLATE_ALL_CHECKBOX)?.checked ?? this.config.TRANSLATE_ALL ?? false
            : this.config.TRANSLATE_ALL ?? false;
        const manualTranslationsOnly = this.isManualTranslationsOnlyEnabled(useFormState);

        let chatLanguages = this.config.CHAT_LANGUAGES || [];
        if (useFormState) {
            const chatLanguagesValueEl = document.querySelector(LOCATORS.CHAT_LANGUAGES_VALUE);
            chatLanguages = chatLanguagesValueEl && typeof chatLanguagesValueEl.value === 'string'
                ? chatLanguagesValueEl.value.split(',').map(s => s.trim().toLowerCase()).filter(validateLanguageCode)
                : (this.config.CHAT_LANGUAGES || []);
        }

        if (provider && !manualTranslationsOnly && !translateAll && chatLanguages.length === 0) {
            return this.t('invalidConfiguration');
        }

        return null;
    }

    applyConfigurationWarning(message) {
        this.configurationWarningMessage = message || this.t('invalidConfiguration');
        if (this.state) {
            this.state.translationEnabled = false;
            this.state.currentStatus = this.statusStates.ERROR;
            this.state.apiStatus = 'error';
        }
    }

    clearConfigurationWarning() {
        this.configurationWarningMessage = null;
    }

    tryEnableTranslation(useFormState = false) {
        if (!this.state) return false;

        const configurationError = this.getBlockingConfigurationMessage(useFormState);
        if (configurationError) {
            this.applyConfigurationWarning(configurationError);
            return false;
        }

        this.clearConfigurationWarning();
        this.state.translationEnabled = true;
        return true;
    }

    hasProviderConnectionConfig() {
        if (this.config.TRANSLATION_PROVIDER === 'libretranslate') {
            return Boolean(this.config.LIBRETRANSLATE_ENDPOINT && this.config.LIBRETRANSLATE_ENDPOINT.trim());
        }

        if (this.config.TRANSLATION_PROVIDER === 'deepl-free') {
            return Boolean(this.config.DEEPL_FREE_API_KEY && this.config.DEEPL_FREE_API_KEY.trim());
        }

        if (this.config.TRANSLATION_PROVIDER === 'deepl-paid') {
            return Boolean(this.config.DEEPL_PAID_API_KEY && this.config.DEEPL_PAID_API_KEY.trim());
        }

        return false;
    }

    async refreshStatusAfterDropdownClose() {
        if (!this.state) return;

        const configurationError = this.getBlockingConfigurationMessage(false);
        if (configurationError) {
            this.applyConfigurationWarning(configurationError);
            this.updateStatusIndicator();
            this.updateDropdownStatusSection();
            return;
        }

        this.clearConfigurationWarning();

        if (!this.state.translationEnabled && this.state.currentStatus === this.statusStates.ERROR) {
            this.state.currentStatus = this.statusStates.USER_DISABLED;
        }

        if (!this.hasProviderConnectionConfig()) {
            this.state.apiStatus = 'unknown';
            this.updateStatusIndicator();
            this.updateDropdownStatusSection();
            return;
        }

        this.updateStatusIndicator();
        this.updateDropdownStatusSection();
        await this.handleTestConnection();
    }

    /**
     * Initializes the UI, loads settings, and creates the status indicator.
     */
    async initialize() {
        // Load stored settings into the config object
        const settings = await this.api.loadSettings(this.config);
        Object.assign(this.config, settings);

        // Update state with the loaded config if state exists
        if (this.state && this.state.updateConfig) {
            this.state.updateConfig(this.config);
        }

        this.createStatusIndicator();
        this.updateStatusIndicator();

        const hasDeepLApiKey = (this.config.TRANSLATION_PROVIDER === 'deepl-free' && this.config.DEEPL_FREE_API_KEY)
            || (this.config.TRANSLATION_PROVIDER === 'deepl-paid' && this.config.DEEPL_PAID_API_KEY);
        const hasLibreConfig = this.config.TRANSLATION_PROVIDER === 'libretranslate' && this.config.LIBRETRANSLATE_ENDPOINT;

        if (hasDeepLApiKey || hasLibreConfig) {
            await this.handleTestConnection();
            this.handleUpdateUsage();
        }
    }

    // --- Status and State Accessors ---

    getProviderName() {
        const provider = PROVIDERS[this.config.TRANSLATION_PROVIDER];
        return provider ? provider.name : 'Unknown Provider';
    }

    isDeepLProvider() {
        return this.api.isDeepLProvider(this.config);
    }

    isLibreTranslateProvider() {
        return this.api.isLibreTranslateProvider(this.config);
    }

    getLibreLanguagePairs() {
        return Array.isArray(this.config.LIBRE_LANGUAGE_PAIRS) ? this.config.LIBRE_LANGUAGE_PAIRS : [];
    }

    getLibreTargetLanguageEntries() {
        if (this.getLibreLanguagePairs().length === 0) {
            return (this.config.SOURCE_LANGUAGES || [])
                .map(code => ({
                    code,
                    name: LANGUAGE_NAMES[code] || code.toUpperCase()
                }))
                .sort((a, b) => a.name.localeCompare(b.name));
        }

        const entriesByCode = new Map();

        this.getLibreLanguagePairs().forEach(language => {
            const code = validateLanguageCode(language?.code) ? language.code.toLowerCase() : null;
            if (!code) return;

            const name = language?.name || LANGUAGE_NAMES[code] || code.toUpperCase();
            if (!entriesByCode.has(code)) {
                entriesByCode.set(code, { code, name });
            }

            if (Array.isArray(language?.targets)) {
                language.targets.forEach(target => {
                    const targetCode = validateLanguageCode(target) ? target.toLowerCase() : null;
                    if (!targetCode || entriesByCode.has(targetCode)) return;
                    entriesByCode.set(targetCode, {
                        code: targetCode,
                        name: LANGUAGE_NAMES[targetCode] || targetCode.toUpperCase()
                    });
                });
            }
        });

        return [...entriesByCode.values()].sort((a, b) => a.name.localeCompare(b.name));
    }

    getLibreChatLanguageEntries(targetLanguage = this.config.TARGET_LANGUAGE) {
        const normalizedTarget = validateLanguageCode(targetLanguage) ? targetLanguage.toLowerCase() : null;
        const pairs = this.getLibreLanguagePairs();

        if (pairs.length === 0) {
            return (this.config.SOURCE_LANGUAGES || [])
                .map(code => (code || '').toLowerCase())
                .filter(code => validateLanguageCode(code) && code !== normalizedTarget)
                .map(code => ({
                    code,
                    name: LANGUAGE_NAMES[code] || code.toUpperCase()
                }))
                .sort((a, b) => a.name.localeCompare(b.name));
        }

        return pairs
            .filter(language => {
                const code = validateLanguageCode(language?.code) ? language.code.toLowerCase() : null;
                if (!code || code === normalizedTarget) return false;
                if (!normalizedTarget || !Array.isArray(language?.targets) || language.targets.length === 0) return true;
                return language.targets.includes(normalizedTarget);
            })
            .map(language => ({
                code: language.code.toLowerCase(),
                name: language.name || LANGUAGE_NAMES[language.code.toLowerCase()] || language.code.toUpperCase()
            }))
            .sort((a, b) => a.name.localeCompare(b.name));
    }

    getCurrentChatLanguageEntries() {
        if (this.isLibreTranslateProvider()) {
            return this.getLibreChatLanguageEntries();
        }

        return Object.entries(LANGUAGE_NAMES)
            .filter(([code]) => DEEPL_SOURCE_LANGUAGE_CODES.includes(code))
            .sort(([, nameA], [, nameB]) => nameA.localeCompare(nameB))
            .map(([code, name]) => ({ code, name }));
    }

    pruneLibreChatLanguagesForTarget(targetLanguage = this.config.TARGET_LANGUAGE, selectedLanguages = this.config.CHAT_LANGUAGES || []) {
        if (!this.isLibreTranslateProvider()) {
            return Array.isArray(selectedLanguages) ? selectedLanguages : [];
        }

        const allowedCodes = new Set(this.getLibreChatLanguageEntries(targetLanguage).map(language => language.code));
        return (Array.isArray(selectedLanguages) ? selectedLanguages : [])
            .map(code => (code || '').toLowerCase())
            .filter(code => allowedCodes.has(code));
    }

    getCurrentStatus() {
        return this.state?.currentStatus;
    }

    isTranslationEnabled() {
        return this.state?.translationEnabled;
    }

    getLastError() {
        return this.state?.getLastError();
    }

    getUsageData() {
        return this.state?.usageData;
    }

    // --- DOM Element Management ---

    getStatusIndicator() {
        return this.statusIndicator;
    }

    getStatusDropdown() {
        return this.statusDropdown;
    }

    setStatusIndicator(indicator) {
        this.statusIndicator = indicator;
    }

    setStatusDropdown(dropdown) {
        this.statusDropdown = dropdown;
    }

    /**
     * Get operation flags
     */
    getOperationFlags() {
        return {
            isTesting: this.isTesting
        };
    }

    /**
     * Set operation flags
     */
    setOperationFlags(flags) {
        if (flags.isTesting !== undefined) this.isTesting = flags.isTesting;
    }

    /**
     * Update the status indicator with current status
     */
    updateStatusIndicator() {
        if (!this.config.SHOW_STATUS_INDICATOR) return;

        const indicator = this.createStatusIndicator();
        if (!indicator) return;

        // Shortened provider names
        const providerMap = {
            'LibreTranslate': 'Libre',
            'DeepL (Free)': 'DL Free',
            'DeepL (Paid)': 'DL Paid',
        };
        let providerName = this.getProviderName();
        providerName = providerMap[providerName] || providerName;

        // Get API status using the new method from state
        const displayStatus = this.state.getApiStatus() || 'unknown';

        // Get icon config from STATUS_STYLE_CONFIG
        const iconConfig = STATUS_STYLE_CONFIG[displayStatus];
        if (!iconConfig) return;

        // Set background color based on enabled/disabled state only
        if (this.isTranslationEnabled()) {
            indicator.style.background = `linear-gradient(135deg, ${STRINGS.TWITCH_PURPLE} 0%, ${STRINGS.TWITCH_PURPLE_DARK} 100%)`;
            indicator.style.boxShadow = `0 2px 8px rgba(145, 71, 255, 0.3)`;
        } else {
            indicator.style.background = 'linear-gradient(135deg, #bdbdbd 0%, #757575 100%)';
            indicator.style.boxShadow = '0 2px 8px rgba(189,189,189,0.3)';
        }

        indicator.title = this.getStatusTitle(displayStatus);

        // Preserve dropdown before we wipe the node
        const existingDropdown = indicator.querySelector(LOCATORS.TWITCH_TRANSLATOR_DROPDOWN);

        indicator.innerHTML = '';
        indicator.style.display = 'inline-flex';
        indicator.style.alignItems = 'center';
        indicator.style.gap = '2px';
        indicator.style.minWidth = '0';
        indicator.style.padding = '0 4px';
        indicator.style.height = '26px';

        // Icon
        const statusIcon = document.createElement('span');
        statusIcon.className = 'status-icon';
        statusIcon.textContent = iconConfig.text;
        indicator.appendChild(statusIcon);

        // Provider label (centered, no fixed width)
        const providerContainer = document.createElement('span');
        providerContainer.className = 'provider-name-short';
        providerContainer.title = providerName;
        providerContainer.textContent = providerName;
        providerContainer.style.flex = '1';
        providerContainer.style.textAlign = 'center';
        indicator.appendChild(providerContainer);

        // Spacer
        const spacer = document.createElement('span');
        spacer.className = 'status-spacer';
        spacer.textContent = '|';
        spacer.style.margin = '0 2px';
        spacer.style.opacity = '0.5';
        indicator.appendChild(spacer);

        // Add enable/disable button next to the status indicator
        const toggleButton = this.createEnableDisableButton();
        indicator.appendChild(toggleButton);

        // Restore dropdown if it was open
        if (existingDropdown) {
            indicator.appendChild(existingDropdown);
        }
    }

    setApiStatus(status) {
        if (this.state) {
            this.state.apiStatus = status;
        }
    }

    resetApiStatus() {
        if (this.state) {
            this.state.apiStatus = 'unknown';
        }
    }

    createEnableDisableButton() {
        const button = document.createElement('button');
        button.className = 'translation-toggle-btn';
        button.style.cssText = `
            margin-left: 2px;
            padding: 0 5px;
            border-radius: 4px;
            border: none;
            font-size: 14px;
            font-weight: 600;
            cursor: pointer;
            background: #333;
            color: #fff;
            transition: background 0.2s;
            display: flex;
            align-items: center;
            justify-content: center;
            height: 22px;
        `;
        if (this.isTranslationEnabled()) {
            button.textContent = '⏼'; // Power off icon
            button.title = 'Turn off translation';
            button.style.background = '#44aa44'; // Green button on purple background
        } else {
            button.textContent = '⏻'; // Power on icon
            button.title = 'Turn on translation';
            button.style.background = STRINGS.TWITCH_PURPLE; // Purple button on grey background
        }
        button.onclick = (e) => {
            e.stopPropagation();
            this.handleTranslationEnabledButton();
        };
        return button;
    }

    flashEnableDisableButton() {
        if (!this.state || this.isTranslationEnabled()) return;

        this.powerButtonFlashTimeouts.forEach(timeoutId => clearTimeout(timeoutId));
        this.powerButtonFlashTimeouts = [];

        const applyFlashState = (isActive) => {
            const button = this.statusIndicator?.querySelector('.translation-toggle-btn');
            if (!button) return;

            button.style.transition = 'background 0.4s ease, transform 0.4s ease, box-shadow 0.4s ease, filter 0.4s ease';
            button.style.transform = isActive ? 'scale(1.04)' : 'scale(1)';
            button.style.boxShadow = isActive
                ? '0 0 0 2px rgba(255, 159, 28, 0.35), 0 6px 12px rgba(255, 159, 28, 0.28)'
                : 'none';
            button.style.filter = isActive ? 'brightness(1.08)' : 'brightness(1)';
            button.style.background = isActive ? '#ff9f1c' : STRINGS.TWITCH_PURPLE;
        };

        const pulseSchedule = [
            { delay: 300, active: true },
            { delay: 820, active: false },
            { delay: 1440, active: true },
            { delay: 1960, active: false },
            { delay: 2580, active: true },
            { delay: 3100, active: false },
        ];

        pulseSchedule.forEach(({ delay, active }) => {
            const timeoutId = setTimeout(() => {
                applyFlashState(active);
                this.powerButtonFlashTimeouts = this.powerButtonFlashTimeouts.filter(id => id !== timeoutId);
            }, delay);
            this.powerButtonFlashTimeouts.push(timeoutId);
        });
    }

    handleTranslationEnabledButton() {
        if (!this.state) return;

        const previousState = this.state.translationEnabled;
        const nextState = !this.state.translationEnabled;

        if (nextState) {
            const enabled = this.tryEnableTranslation(false);
            debugLog(`🔌 [POWER BUTTON] Translation enabled changed from ${previousState} to ${enabled}`);

            this.updateStatusIndicator();
            this.updateDropdownStatusSection();
            if (enabled) {
                debugLog('🔌 [POWER BUTTON] Translation enabled, checking connection');
                this.handleTestConnection();
            } else {
                debugLog('🔌 [POWER BUTTON] Translation blocked due to invalid configuration');
                this.showMessage(this.configurationWarningMessage || this.t('invalidConfiguration'), 'warning');
            }
            return;
        }

        this.clearConfigurationWarning();
        this.state.translationEnabled = false;
        debugLog(`🔌 [POWER BUTTON] Translation enabled changed from ${previousState} to ${this.state.translationEnabled}`);

        this.updateStatusIndicator();
        this.updateDropdownStatusSection();
        if (this.state.translationEnabled) {
            debugLog('🔌 [POWER BUTTON] Translation enabled, checking connection');
            this.handleTestConnection();
        } else {
            debugLog('🔌 [POWER BUTTON] Translation disabled');
        }
    }

    /**
     * Create or get the status indicator element
     */
    createStatusIndicator() {
        // Always prefer reusing an existing indicator in the DOM to avoid duplicates.
        const existingIndicators = document.querySelectorAll('#twitch-translator-status');
        if (existingIndicators.length > 0) {
            const primaryIndicator = existingIndicators[0];

            // Remove any accidental duplicate nodes that might already exist
            if (existingIndicators.length > 1) {
                for (let i = 1; i < existingIndicators.length; i++) {
                    const duplicate = existingIndicators[i];
                    if (duplicate.parentElement) {
                        duplicate.parentElement.removeChild(duplicate);
                    }
                }
            }

            // Ensure we keep our instance field in sync with the live DOM node
            this.statusIndicator = primaryIndicator;

            // Ensure the indicator lives inside the current chat header
            const chatHeaderForExisting = document.querySelector(this.selectors.CHAT_HEADER) ||
                document.querySelector(this.selectors.CHAT_HEADER_MOD);
            if (chatHeaderForExisting && primaryIndicator.parentElement !== chatHeaderForExisting) {
                chatHeaderForExisting.insertBefore(primaryIndicator, chatHeaderForExisting.firstChild);
            }

            // Ensure click handler is set even if indicator already exists
            if (!this.statusIndicator.onclick) {
                this.statusIndicator.onclick = (e) => {
                    e.stopPropagation();
                    this.toggleDropdown();
                };
            }
            return this.statusIndicator;
        }

        // No existing indicator found, create a new one and attach it to the chat header (regular or mod view)
        const chatHeader = document.querySelector(this.selectors.CHAT_HEADER) || document.querySelector(this.selectors.CHAT_HEADER_MOD);
        if (!chatHeader) {
            debugLog("❌ Chat header not found (neither regular nor mod view)");
            return null;
        }

        this.statusIndicator = document.createElement('div');
        this.statusIndicator.id = 'twitch-translator-status';
        this.statusIndicator.style.cssText = `
            display: inline-flex;
            align-items: center;
            gap: 6px;
            padding: 5px 10px;
            border-radius: 6px;
            font-size: 12px;
            font-weight: 600;
            color: white;
            margin-right: 8px;
            transition: all 0.2s ease;
            cursor: pointer;
            user-select: none;
            vertical-align: middle;
            position: relative;
            border: 1px solid transparent;
            background: linear-gradient(135deg, ${STRINGS.TWITCH_PURPLE} 0%, ${STRINGS.TWITCH_PURPLE_DARK} 100%);
            box-shadow: 0 2px 8px rgba(145, 71, 255, 0.3);
        `;

        chatHeader.insertBefore(this.statusIndicator, chatHeader.firstChild);

        // Set up click handler for the status indicator
        this.statusIndicator.onclick = (e) => {
            e.stopPropagation();
            this.toggleDropdown();
        };

        // Add click outside listener to close dropdown
        document.addEventListener('mousedown', (e) => {
            // Only close if clicking outside both the indicator and dropdown
            if (this.statusDropdown && !this.statusIndicator.contains(e.target) && !this.statusDropdown.contains(e.target)) {
                this.closeDropdown();
            }
        });

        return this.statusIndicator;
    }

    // --- Dropdown Management ---

    /**
     * Toggle dropdown open/closed state
     */
    toggleDropdown() {
        debugLog('🔄 toggleDropdown: Called');
        // Check if dropdown exists and is actually in the DOM
        const dropdownExists = this.statusDropdown && this.statusDropdown.parentElement;
        debugLog('🔄 toggleDropdown: Dropdown exists:', dropdownExists);

        if (dropdownExists) {
            debugLog('🔄 toggleDropdown: Closing dropdown');
            this.closeDropdown();
        } else {
            debugLog('🔄 toggleDropdown: Opening dropdown');
            this.openDropdown();
        }
    }

    /**
     * Open the settings dropdown
     */
    async openDropdown() {
        debugLog('🔄 openDropdown: Called');
        debugLog('🔄 openDropdown: statusDropdown exists:', !!this.statusDropdown);
        debugLog('🔄 openDropdown: statusIndicator exists:', !!this.statusIndicator);

        if (this.statusDropdown || !this.statusIndicator) {
            debugLog('🔄 openDropdown: Early return - dropdown exists or no indicator');
            return;
        }

        // Pause translation while popup is open
        this.popupOpen = true;
        this.previousTranslationState = {
            enabled: this.isTranslationEnabled(),
            status: this.getCurrentStatus()
        };
        if (this.state) {
            this.state.translationEnabled = false;
        }
        this.updateStatusIndicator();

        // Create the dropdown
        debugLog('🔧 [CREATE DROPDOWN] Creating dropdown');
        const dropdown = document.createElement('div');
        dropdown.id = LOCATORS.TWITCH_TRANSLATOR_DROPDOWN.substring(1); // Remove '#' for ID
        dropdown.setAttribute('role', 'dialog');
        dropdown.setAttribute('aria-labelledby', 'dropdown-title');
        dropdown.setAttribute('aria-modal', 'true');
        // Calculate position relative to viewport
        const indicatorRect = this.statusIndicator.getBoundingClientRect();
        const viewportWidth = window.innerWidth;
        const viewportHeight = window.innerHeight;
        const dropdownWidth = 320;
        const dropdownHeight = 400; // Approximate height, will adjust based on content

        // Position dropdown below the indicator, aligned to the right edge
        let top = indicatorRect.bottom + 8; // 8px gap
        let left = indicatorRect.right - dropdownWidth; // Right-align with indicator

        // Ensure dropdown doesn't go off-screen
        if (left < 8) left = 8; // Minimum 8px from left edge
        if (left + dropdownWidth > viewportWidth - 8) {
            left = viewportWidth - dropdownWidth - 8; // Minimum 8px from right edge
        }

        // If dropdown would go off bottom of screen, position it above the indicator
        if (top + dropdownHeight > viewportHeight - 8) {
            top = indicatorRect.top - dropdownHeight - 8; // Position above with 8px gap
        }

        dropdown.style.cssText = `
            position: fixed;
            top: ${top}px;
            left: ${left}px;
            width: ${dropdownWidth}px;
            cursor: default;
            z-index: 2147483647;
            background: ${STRINGS.DARK_MODE_BACKGROUND};
            border: 1px solid ${STRINGS.DARK_MODE_BORDER};
            border-radius: 6px;
            padding: 12px;
            box-shadow: 0 4px 12px rgba(0,0,0,0.2);
            color: ${STRINGS.DARK_MODE_TEXT};
            font-family: Arial, sans-serif;
            font-size: 13px;
            max-height: ${viewportHeight - top - 16}px;
            overflow-y: auto;
            overflow-x: hidden;
        `;

        this.statusDropdown = dropdown;
        // Append to document body instead of status indicator to escape mosaic tile constraints
        document.body.appendChild(this.statusDropdown);
        this.statusIndicator.style.border = `1px solid ${STRINGS.TWITCH_PURPLE}`;

        // Populate dropdown content, which now handles its own event listeners
        this.populateDropdown();
        debugLog('🔧 [CREATE DROPDOWN] Dropdown created and populated');
        this.updateDropdownStatusSection(); // Ensure the dropdown is properly synchronized with current config

        // Focus management: Focus the first focusable element in the dropdown
        setTimeout(() => {
            if (!this.statusDropdown) {
                return;
            }
            const firstFocusable = this.statusDropdown.querySelector(LOCATORS.FOCUSABLE_ELEMENTS);
            if (firstFocusable) {
                firstFocusable.focus();
            }
        }, 100);

        // Handle window resize to reposition dropdown if needed
        this.resizeHandler = () => {
            if (this.statusDropdown && this.statusIndicator) {
                const indicatorRect = this.statusIndicator.getBoundingClientRect();
                const viewportWidth = window.innerWidth;
                const viewportHeight = window.innerHeight;
                const dropdownWidth = 320;

                let top = indicatorRect.bottom + 8;
                let left = indicatorRect.right - dropdownWidth;

                if (left < 8) left = 8;
                if (left + dropdownWidth > viewportWidth - 8) {
                    left = viewportWidth - dropdownWidth - 8;
                }

                this.statusDropdown.style.top = `${top}px`;
                this.statusDropdown.style.left = `${left}px`;
                this.statusDropdown.style.maxHeight = `${viewportHeight - top - 16}px`;
            }
        };

        window.addEventListener('resize', this.resizeHandler);
    }

    /**
     * Close the settings dropdown
     */
    async closeDropdown() {
        // Store reference to status indicator for focus return
        const statusIndicator = this.statusIndicator;
        const previousPopupState = typeof this.previousTranslationState === 'object' && this.previousTranslationState !== null
            ? this.previousTranslationState
            : {
                enabled: !!this.previousTranslationState,
                status: null
            };
        const shouldRestoreTranslation = this.popupOpen
            && this.state
            && (previousPopupState.enabled || previousPopupState.status === this.statusStates.ONLINE);

        if (this.statusDropdown) {
            // Remove from DOM if it exists
            if (this.statusDropdown.parentElement) {
                this.statusDropdown.remove();
            }
            this.statusDropdown = null;
        }

        // Remove resize event listener
        if (this.resizeHandler) {
            window.removeEventListener('resize', this.resizeHandler);
            this.resizeHandler = null;
        }

        // Remove visual indicator if status indicator still exists
        if (this.statusIndicator) {
            this.statusIndicator.style.border = '1px solid transparent';
        }

        // Focus management: Return focus to the status indicator
        if (statusIndicator) {
            statusIndicator.focus();
        }

        this.popupOpen = false;
        this.previousTranslationState = null;

        // Resume translation if it was enabled before opening the popup
        if (shouldRestoreTranslation) {
            const enabled = this.tryEnableTranslation(false);
            if (!enabled) {
                this.showMessage(this.configurationWarningMessage || this.t('invalidConfiguration'), 'warning');
            }
        }

        await this.refreshStatusAfterDropdownClose();
    }

    /**
     * Load settings from chrome storage
     */
    async loadStoredSettings() {
        const settings = await this.api.loadSettings(this.config);
        Object.assign(this.config, settings);
        debugLog("UIManager: Settings loaded and applied to config.");
    }

    /**
     * Debounced handler for chrome.storage.onChanged — reload settings when another tab
     * (or the background) updates storage so all Twitch tabs stay in sync.
     */
    scheduleReloadFromStorage() {
        if (this._storageReloadTimer != null) {
            clearTimeout(this._storageReloadTimer);
        }
        this._storageReloadTimer = setTimeout(() => {
            this._storageReloadTimer = null;
            this.applyReloadFromStorage().catch((err) => {
                debugLog('UIManager: applyReloadFromStorage failed', err);
            });
        }, 200);
    }

    /**
     * Load settings from storage into this.config, sync state, refresh visible UI.
     */
    async applyReloadFromStorage() {
        await this.loadStoredSettings();
        if (this.state?.updateConfig) {
            this.state.updateConfig(this.config);
        }
        if (this.statusDropdown?.parentElement) {
            this.applyConfigToUI();
            this.updateErrorDisplay();
            this.setChatLanguagesSectionDisabled(this.isLibreTranslateProvider() ? false : !!this.config.TRANSLATE_ALL);
            this.refreshTargetLanguageDropdown();
            this.refreshChatLanguagesTypeahead();
            this.refreshAvailableLanguagesSection();
        }
        this.updateStatusIndicator();
        this.updateDropdownStatusSection();
        debugLog('UIManager: Applied settings from storage sync (multi-tab).');
    }

    /**
     * Populate the dropdown with form content
     */
    populateDropdown() {
        // Safety check - don't populate if dropdown doesn't exist or if we're in the middle of save/test operations
        if (!this.statusDropdown || !this.statusDropdown.parentElement) {
            debugLog("Skipping dropdown population - dropdown not ready or operation in progress");
            return;
        }

        // Source languages are now read-only, so no need to update

        const providerName = this.getProviderName();

        // Get descriptive error message
        let errorMessage = this.getCurrentStatus();
        if (this.getCurrentStatus() === this.statusStates.ERROR) {
            if (this.config.TRANSLATION_PROVIDER === 'libretranslate') {
                errorMessage = 'LibreTranslate is currently unreachable';
            } else if (this.config.TRANSLATION_PROVIDER.startsWith('deepl')) {
                errorMessage = 'DeepL API connection failed';
            } else {
                errorMessage = 'Translation service error';
            }
        } else if (this.getCurrentStatus() === this.statusStates.OFFLINE) {
            if (this.config.TRANSLATION_PROVIDER === 'libretranslate') {
                errorMessage = 'LibreTranslate is offline';
            } else if (this.config.TRANSLATION_PROVIDER.startsWith('deepl')) {
                errorMessage = 'DeepL API is unavailable';
            } else {
                errorMessage = 'Translation service is offline';
            }
        } else if (this.getCurrentStatus() === this.statusStates.DISABLED) {
            errorMessage = 'Translation disabled due to errors';
        } else if (this.popupOpen) {
            errorMessage = 'Translation paused while settings open';
        } else if (!this.isTranslationEnabled()) {
            errorMessage = 'Translation disabled';
        } else if (this.getCurrentStatus() === this.statusStates.UNKNOWN) {
            errorMessage = 'Translation service status unknown';
        }

        const messages = this.getMessages();

        // Use stored settings for form values (excluding translationEnabled)
        const formSettings = {
            translationProvider: this.config.TRANSLATION_PROVIDER,
            libreTranslateEndpoint: this.config.LIBRETRANSLATE_ENDPOINT,
            targetLanguage: this.config.TARGET_LANGUAGE,
            sourceLanguages: this.config.SOURCE_LANGUAGES || [],
            chatLanguages: this.config.CHAT_LANGUAGES || [],
            translateAll: this.config.TRANSLATE_ALL ?? false,
            deeplPreserveSlang: this.config.DEEPL_PRESERVE_SLANG ?? false,
            uiLanguage: this.config.UI_LANGUAGE ?? 'en',
            originalTextColor: this.config.ORIGINAL_TEXT_COLOR,
            originalTextFontSize: parseFloat((this.config.ORIGINAL_TEXT_FONT_SIZE || '1.0em').replace('em', '')).toFixed(1) + 'em',
            translatedTextColor: this.config.TRANSLATED_TEXT_COLOR,
            translatedTextFontSize: parseFloat((this.config.TRANSLATED_TEXT_FONT_SIZE || '1.0em').replace('em', '')).toFixed(1) + 'em',
            manualTranslationsOnly: this.config.MANUAL_TRANSLATIONS_ONLY ?? false,
            displayManualTranslateButton: this.config.DISPLAY_MANUAL_TRANSLATE_BUTTON,
            ...this.previousTranslationState
        };

        const isDeepL = formSettings.translationProvider === 'deepl-free' || formSettings.translationProvider === 'deepl-paid';
        const isLibre = formSettings.translationProvider === 'libretranslate';
        if (isLibre) {
            formSettings.chatLanguages = this.pruneLibreChatLanguagesForTarget(formSettings.targetLanguage, formSettings.chatLanguages);
        }

        const deeplChatLanguageEntries = Object.entries(LANGUAGE_NAMES)
            .filter(([code]) => DEEPL_SOURCE_LANGUAGE_CODES.includes(code))
            .sort(([, a], [, b]) => a.localeCompare(b));
        const libreTargetLanguageEntries = this.getLibreTargetLanguageEntries();
        const currentChatLanguageEntries = this.getCurrentChatLanguageEntries();
        const uiLanguageOptions = UI_LANGUAGE_OPTIONS
            .map(option => `<option value="${option.value}" ${formSettings.uiLanguage === option.value ? 'selected' : ''}>${option.label}</option>`)
            .join('');
        const providerKeySectionsHtml = `
            <div class="provider-settings" data-provider="deepl-free" style="display: ${formSettings.translationProvider === 'deepl-free' ? 'block' : 'none'};">
                <label for="${LOCATORS.DEEPL_FREE_KEY_INPUT.substring(1)}" style="display: block; margin-bottom: 6px; font-size: 12px; color: ${STRINGS.TWITCH_PURPLE}; font-weight: bold;">${messages.deepLFreeApiKey}</label>
                <input type="password" id="${LOCATORS.DEEPL_FREE_KEY_INPUT.substring(1)}" value="${safeHtml(this.config.DEEPL_FREE_API_KEY)}" style="width: 100%; padding: 6px 8px; border: 1px solid ${STRINGS.DARK_MODE_BORDER}; border-radius: 4px; background: ${STRINGS.DARK_MODE_INPUT_BACKGROUND}; color: ${STRINGS.DARK_MODE_TEXT}; font-size: 12px;"
                       autocomplete="new-password" autocapitalize="off" autocorrect="off" spellcheck="false" data-form-type="other" data-lpignore="true" data-1p-ignore="true" />
                <div style="margin-top: 6px;">
                    <a id="${LOCATORS.DEEPL_API_KEY_LINK.substring(1)}" href="https://www.deepl.com/your-account/keys" target="_blank" rel="noopener noreferrer" style="font-size: 11px; color: ${STRINGS.TWITCH_PURPLE}; text-decoration: underline;">${messages.getDeepLApiKeyHere}</a>
                </div>
            </div>
            <div class="provider-settings" data-provider="deepl-paid" style="display: ${formSettings.translationProvider === 'deepl-paid' ? 'block' : 'none'};">
                <label for="${LOCATORS.DEEPL_PAID_KEY_INPUT.substring(1)}" style="display: block; margin-bottom: 6px; font-size: 12px; color: ${STRINGS.TWITCH_PURPLE}; font-weight: bold;">${messages.deepLPaidApiKey}</label>
                <input type="password" id="${LOCATORS.DEEPL_PAID_KEY_INPUT.substring(1)}" value="${safeHtml(this.config.DEEPL_PAID_API_KEY)}" style="width: 100%; padding: 6px 8px; border: 1px solid ${STRINGS.DARK_MODE_BORDER}; border-radius: 4px; background: ${STRINGS.DARK_MODE_INPUT_BACKGROUND}; color: ${STRINGS.DARK_MODE_TEXT}; font-size: 12px;"
                       autocomplete="new-password" autocapitalize="off" autocorrect="off" spellcheck="false" data-form-type="other" data-lpignore="true" data-1p-ignore="true" />
                <div style="margin-top: 6px;">
                    <a href="https://www.deepl.com/your-account/keys" target="_blank" rel="noopener noreferrer" style="font-size: 11px; color: ${STRINGS.TWITCH_PURPLE}; text-decoration: underline;">${messages.getDeepLApiKeyHere}</a>
                </div>
            </div>
        `;

        // Helper function to get target language options based on provider
        const getTargetLanguageOptions = () => {
            if (isLibre) {
                if (libreTargetLanguageEntries.length === 0) {
                    return `<option value="" disabled selected>${messages.availableLanguagesPrompt}</option>`;
                }
                return libreTargetLanguageEntries.map(({ code, name }) => {
                    return `<option value="${code}" ${formSettings.targetLanguage === code ? 'selected' : ''}>${safeHtml(name)}</option>`;
                }).join('');
            } else {
                // For DeepL, only show supported target languages
                return Object.entries(LANGUAGE_NAMES)
                    .filter(([code]) => DEEPL_TARGET_LANGUAGE_CODES.includes(code))
                    .sort(([, nameA], [, nameB]) => nameA.localeCompare(nameB))
                    .map(([code, name]) =>
                        `<option value="${code}" ${formSettings.targetLanguage === code ? 'selected' : ''}>${safeHtml(name)}</option>`
                    ).join('');
            }
        };

        const chatLanguagesSelectedPills = (formSettings.chatLanguages || [])
            .filter(code => currentChatLanguageEntries.some(entry => entry.code === code))
            .map(code => {
                const language = currentChatLanguageEntries.find(entry => entry.code === code);
                return `<span class="chat-language-pill" data-code="${code}" style="display: inline-flex; align-items: center; gap: 4px; padding: 2px 6px; margin: 2px; border-radius: 4px; background: ${STRINGS.TWITCH_PURPLE}; color: white; font-size: 11px;">${safeHtml(language?.name || code.toUpperCase())} <button type="button" class="chat-language-remove" aria-label="Remove" data-code="${code}" style="background: none; border: none; color: white; cursor: pointer; padding: 0 2px; font-size: 14px; line-height: 1;">×</button></span>`;
            })
            .join('');
        const chatLanguagesOptionsList = currentChatLanguageEntries
            .map(({ code, name }) => `<div class="chat-language-option" data-code="${code}" data-name="${safeHtml(name)}" role="option" tabindex="-1" style="padding: 6px 8px; cursor: pointer; font-size: 12px; color: ${STRINGS.DARK_MODE_TEXT};" tabindex="-1">${safeHtml(name)}</div>`)
            .join('');

        const advancedSection = `
            <details id="${LOCATORS.ADVANCED_SETTINGS_DETAILS.substring(1)}" class="dropdown-section" style="margin-bottom: 12px; border: 1px solid ${STRINGS.DARK_MODE_BORDER}; border-radius: 6px; background: ${STRINGS.DARK_MODE_INPUT_BACKGROUND};">
                <summary style="cursor: pointer; list-style: none; padding: 10px 12px; font-size: 12px; font-weight: bold; color: ${STRINGS.TWITCH_PURPLE};">${messages.advancedSettings}</summary>
                <div style="padding: 0 12px 12px 12px; border-top: 1px solid ${STRINGS.DARK_MODE_BORDER};">
                    <div style="margin-top: 12px;">
                        <label for="${LOCATORS.UI_LANGUAGE_SELECT.substring(1)}" style="display: block; margin-bottom: 6px; font-size: 12px; color: ${STRINGS.TWITCH_PURPLE}; font-weight: bold;">${messages.uiLanguageLabel}</label>
                        <select id="${LOCATORS.UI_LANGUAGE_SELECT.substring(1)}" style="width: 100%; padding: 6px 8px; border: 1px solid ${STRINGS.DARK_MODE_BORDER}; border-radius: 4px; background: ${STRINGS.DARK_MODE_BACKGROUND}; color: ${STRINGS.DARK_MODE_TEXT}; font-size: 12px;">
                            ${uiLanguageOptions}
                        </select>
                        <div style="font-size: 11px; color: ${STRINGS.LIGHT_GREY_TEXT}; margin-top: 4px;">${messages.uiLanguageHelp}</div>
                    </div>

                    <div style="margin-top: 12px;">
                        <label style="display: flex; align-items: center; gap: 8px; cursor: pointer;">
                            <input type="checkbox" id="${LOCATORS.MANUAL_TRANSLATIONS_ONLY_CHECKBOX.substring(1)}" ${formSettings.manualTranslationsOnly ? 'checked' : ''} style="width: auto;" />
                            <span style="font-size: 12px; font-weight: bold; color: ${STRINGS.TWITCH_PURPLE};">${messages.manualTranslationsOnlyLabel}</span>
                        </label>
                        <div class="tt-field-shell" style="font-size: 11px; color: ${STRINGS.LIGHT_GREY_TEXT}; margin-top: 4px; margin-left: 24px;">${messages.manualTranslationsOnlyHelp}</div>
                    </div>

                    <div style="margin-top: 12px;">
                        <h3 style="margin: 0 0 8px 0; font-size: 14px; font-weight: bold; color: ${STRINGS.TWITCH_PURPLE};">${messages.displayOptions}</h3>
                        <fieldset style="border: 1px solid ${STRINGS.DARK_MODE_BORDER}; border-radius: 4px; padding: 8px; margin-bottom: 8px; min-width: 0; box-sizing: border-box;">
                            <legend style="font-size: 12px; color: ${STRINGS.TWITCH_PURPLE}; font-weight: bold; padding: 0 4px;">${messages.originalMessageStyle}</legend>
                            <div class="tt-style-controls">
                                <div class="tt-style-main">
                                    <span style="font-size: 14px; color: ${STRINGS.LIGHT_GREY_TEXT}; flex: 0 0 auto;" aria-label="Font size">🔤</span>
                                    <label for="${LOCATORS.ORIGINAL_FONT_SIZE_INPUT.substring(1)}" style="display: none;">Font Size</label>
                                    <input type="range" 
                                           id="${LOCATORS.ORIGINAL_FONT_SIZE_INPUT.substring(1)}" 
                                           min="0.6" 
                                           max="2.0" 
                                           step="0.1" 
                                           value="${parseFloat((formSettings.originalTextFontSize || '1.0em').replace('em', ''))}" 
                                           aria-label="Original message font size"
                                           tabindex="0"
                                           class="tt-style-slider"
                                           style="height: 4px; background: ${STRINGS.DARK_MODE_BORDER}; border-radius: 2px; outline: none;" />
                                    <span class="tt-style-value" style="font-size: 10px; color: ${STRINGS.LIGHT_GREY_TEXT};" aria-live="polite">${formSettings.originalTextFontSize || '1.0em'}</span>
                                </div>
                                <div class="tt-style-actions">
                                    <span style="font-size: 14px; color: ${STRINGS.LIGHT_GREY_TEXT};" aria-label="Text color">🎨</span>
                                    <label for="${LOCATORS.ORIGINAL_COLOR_INPUT.substring(1)}" style="display: none;">Text Color</label>
                                    <input type="color" 
                                           id="${LOCATORS.ORIGINAL_COLOR_INPUT.substring(1)}" 
                                           value="${formSettings.originalTextColor}" 
                                           aria-label="Original message text color"
                                           tabindex="0"
                                           style="width: 28px; min-width: 28px; height: 20px; border: 1px solid ${STRINGS.DARK_MODE_BORDER}; border-radius: 3px; background: ${STRINGS.DARK_MODE_INPUT_BACKGROUND}; cursor: pointer; padding: 0;" />
                                    <button id="${LOCATORS.ORIGINAL_RESET_BUTTON.substring(1)}" 
                                            aria-label="Reset original message style to default values"
                                            tabindex="0"
                                            style="background: ${STRINGS.BUTTON_BACKGROUND}; color: white; border: none; padding: 4px 6px; border-radius: 3px; cursor: pointer; font-size: 10px; font-weight: bold; min-width: 28px;">↺</button>
                                </div>
                            </div>
                        </fieldset>

                        <fieldset style="border: 1px solid ${STRINGS.DARK_MODE_BORDER}; border-radius: 4px; padding: 8px; margin-bottom: 8px; min-width: 0; box-sizing: border-box;">
                            <legend style="font-size: 12px; color: ${STRINGS.TWITCH_PURPLE}; font-weight: bold; padding: 0 4px;">${messages.translatedMessageStyle}</legend>
                            <div class="tt-style-controls">
                                <div class="tt-style-main">
                                    <span style="font-size: 14px; color: ${STRINGS.LIGHT_GREY_TEXT}; flex: 0 0 auto;" aria-label="Font size">🔤</span>
                                    <label for="${LOCATORS.TRANSLATED_FONT_SIZE_INPUT.substring(1)}" style="display: none;">Font Size</label>
                                    <input type="range" 
                                           id="${LOCATORS.TRANSLATED_FONT_SIZE_INPUT.substring(1)}" 
                                           min="0.6" 
                                           max="2.0" 
                                           step="0.1" 
                                           value="${parseFloat((formSettings.translatedTextFontSize || '1.0em').replace('em', ''))}" 
                                           aria-label="Translated message font size"
                                           tabindex="0"
                                           class="tt-style-slider"
                                           style="height: 4px; background: ${STRINGS.DARK_MODE_BORDER}; border-radius: 2px; outline: none;" />
                                    <span class="tt-style-value" style="font-size: 10px; color: ${STRINGS.LIGHT_GREY_TEXT};" aria-live="polite">${formSettings.translatedTextFontSize || '1.0em'}</span>
                                </div>
                                <div class="tt-style-actions">
                                    <span style="font-size: 14px; color: ${STRINGS.LIGHT_GREY_TEXT};" aria-label="Text color">🎨</span>
                                    <label for="${LOCATORS.TRANSLATED_COLOR_INPUT.substring(1)}" style="display: none;">Text Color</label>
                                    <input type="color" 
                                           id="${LOCATORS.TRANSLATED_COLOR_INPUT.substring(1)}" 
                                           value="${formSettings.translatedTextColor}" 
                                           aria-label="Translated message text color"
                                           tabindex="0"
                                           style="width: 28px; min-width: 28px; height: 20px; border: 1px solid ${STRINGS.DARK_MODE_BORDER}; border-radius: 3px; background: ${STRINGS.DARK_MODE_INPUT_BACKGROUND}; cursor: pointer; padding: 0;" />
                                    <button id="${LOCATORS.TRANSLATED_RESET_BUTTON.substring(1)}" 
                                            aria-label="Reset translated message style to default values"
                                            tabindex="0"
                                            style="background: ${STRINGS.BUTTON_BACKGROUND}; color: white; border: none; padding: 4px 6px; border-radius: 3px; cursor: pointer; font-size: 10px; font-weight: bold; min-width: 28px;">↺</button>
                                </div>
                            </div>
                        </fieldset>
                    </div>

                    ${isDeepL ? `
                    <div style="margin-top: 12px;">
                        <button id="${LOCATORS.TEST_CONNECTION_BUTTON.substring(1)}" 
                                aria-label="Test translation service connection"
                                tabindex="0"
                                style="width: 100%; background: ${STRINGS.TWITCH_PURPLE}; color: white; border: none; padding: 8px 12px; border-radius: 4px; cursor: pointer; font-size: 12px; font-weight: bold;">${messages.testConnectionButton}</button>
                    </div>
                    ` : ''}
                </div>
            </details>
        `;

        this.statusDropdown.innerHTML = `
            <div style="position: relative;">
                <button id="${LOCATORS.CLOSE_DROPDOWN_BUTTON.substring(1)}" 
                        aria-label="${messages.closeSettings}" 
                        role="button"
                        tabindex="0"
                        style="position: absolute; top: -8px; right: -8px; background: ${STRINGS.BUTTON_BACKGROUND}; color: white; border: none; border-radius: 50%; width: 20px; height: 20px; min-width: 20px; min-height: 20px; cursor: pointer; font-size: 18px; font-weight: 300; display: flex; align-items: center; justify-content: center; padding: 0; z-index: 2147483647; transition: background-color 0.2s ease; line-height: 0; box-sizing: border-box;" 
                        onmouseover="this.style.background='${STRINGS.BUTTON_HOVER_BACKGROUND}'" 
                        onmouseout="this.style.background='${STRINGS.BUTTON_BACKGROUND}'"><span style="display: block; line-height: 0; text-align: center;">&times;</span></button>
            </div>
            
            <h2 id="dropdown-title" style="margin: 0 0 12px 0; font-size: 16px; font-weight: bold; color: ${STRINGS.TWITCH_PURPLE};">${messages.settingsTitle}</h2>
            
            <div class="dropdown-section" style="margin-bottom: 12px; padding-bottom: 12px; border-bottom: 1px solid ${STRINGS.DARK_MODE_BORDER};">
                <div style="display: flex; align-items: center; gap: 8px;">
                    <span style="font-size: 14px;" role="status" aria-live="polite">${messages.settingsPaused}</span>
                </div>
            </div>
            
            <div class="dropdown-section" style="margin-bottom: 12px;">
                <label for="${LOCATORS.TARGET_LANGUAGE_SELECT.substring(1)}" style="display: block; margin-bottom: 6px; font-size: 12px; color: ${STRINGS.TWITCH_PURPLE}; font-weight: bold;">${messages.targetLanguageLabel}</label>
                <select id="${LOCATORS.TARGET_LANGUAGE_SELECT.substring(1)}" 
                        aria-describedby="target-language-help"
                        tabindex="0"
                        class="tt-field-shell"
                        style="padding: 6px 8px; border: 1px solid ${STRINGS.DARK_MODE_BORDER}; border-radius: 4px; background: ${STRINGS.DARK_MODE_INPUT_BACKGROUND}; color: ${STRINGS.DARK_MODE_TEXT}; font-size: 12px;">
                    ${getTargetLanguageOptions()}
                </select>
                <div id="target-language-help" class="tt-field-shell" style="font-size: 11px; color: ${STRINGS.LIGHT_GREY_TEXT}; margin-top: 4px;">${isLibre ? (messages.libreTargetLanguageHelp || messages.targetLanguageHelp) : messages.targetLanguageHelp}</div>
                ${isLibre ? `
                <button id="${LOCATORS.LOAD_LANGUAGES_BUTTON.substring(1)}"
                        aria-label="${messages.loadLanguagesButton || messages.testConnectionButton}"
                        tabindex="0"
                        class="tt-field-shell tt-attention-target"
                        style="margin-top: 8px; background: ${STRINGS.TWITCH_PURPLE}; color: white; border: none; padding: 8px 12px; border-radius: 4px; cursor: pointer; font-size: 12px; font-weight: bold;">${messages.loadLanguagesButton || messages.testConnectionButton}</button>
                ` : ''}
            </div>

            ${(isDeepL || isLibre) ? `
            <div class="dropdown-section" style="margin-bottom: 12px;">
                <label style="display: flex; align-items: center; gap: 8px; cursor: pointer;">
                    <input type="checkbox" id="${LOCATORS.TRANSLATE_ALL_CHECKBOX.substring(1)}" ${formSettings.translateAll ? 'checked' : ''} style="width: auto;" />
                    <span id="translate-all-label" style="font-size: 12px; font-weight: bold; color: ${STRINGS.TWITCH_PURPLE};">${messages.translateAllLabel}</span>
                </label>
                <div class="tt-field-shell" style="font-size: 11px; color: ${STRINGS.LIGHT_GREY_TEXT}; margin-top: 4px; margin-left: 24px;">${messages.translateAllHelp}</div>
            </div>
            ` : ''}

            ${(isDeepL || isLibre) ? `
            <div id="chat-languages-section" class="dropdown-section${formSettings.translateAll ? ' chat-languages-ignored' : ''}" style="margin-bottom: 12px;">
                <label id="chat-languages-label" for="${LOCATORS.CHAT_LANGUAGES_INPUT.substring(1)}" style="display: block; margin-bottom: 6px; font-size: 12px; color: ${STRINGS.TWITCH_PURPLE}; font-weight: bold;">${messages.chatLanguagesLabel}</label>
                <div id="${LOCATORS.CHAT_LANGUAGES_CONTAINER.substring(1)}" class="chat-languages-typeahead tt-field-shell" style="position: relative;">
                    <input type="hidden" id="${LOCATORS.CHAT_LANGUAGES_VALUE.substring(1)}" value="${(formSettings.chatLanguages || []).filter(code => currentChatLanguageEntries.some(entry => entry.code === code)).join(',')}" />
                    <input type="text" id="${LOCATORS.CHAT_LANGUAGES_INPUT.substring(1)}" autocomplete="off" placeholder="${messages.chatLanguagesPlaceholder || 'Choose languages...'}" style="width: 100%; padding: 6px 8px; border: 1px solid ${STRINGS.DARK_MODE_BORDER}; border-radius: 4px; background: ${STRINGS.DARK_MODE_INPUT_BACKGROUND}; color: ${STRINGS.DARK_MODE_TEXT}; font-size: 12px; margin-bottom: 0;" />
                    <div class="chat-languages-dropdown" style="display: none; max-height: 180px; overflow-y: auto; border: 1px solid ${STRINGS.DARK_MODE_BORDER}; border-radius: 4px; background: ${STRINGS.DARK_MODE_BACKGROUND}; margin-top: 2px; z-index: 10;">${chatLanguagesOptionsList}</div>
                    <div class="chat-languages-selected" style="display: flex; flex-wrap: wrap; gap: 2px; margin-top: 6px; min-height: 24px;">${chatLanguagesSelectedPills}</div>
                </div>
                <div class="tt-field-shell" style="font-size: 11px; color: ${STRINGS.LIGHT_GREY_TEXT}; margin-top: 4px;">${isLibre ? (messages.libreChatLanguagesHelp || messages.chatLanguagesHelp) : messages.chatLanguagesHelp}</div>
            </div>
            ` : ''}

            <div class="dropdown-section" style="margin-bottom: 12px;">
                <label style="display: flex; align-items: center; gap: 8px; cursor: pointer;">
                    <input type="checkbox" id="${LOCATORS.DISPLAY_MANUAL_TRANSLATE_BUTTON_CHECKBOX.substring(1)}" ${formSettings.displayManualTranslateButton ? 'checked' : ''} style="width: auto;" />
                    <span style="font-size: 12px; font-weight: bold; color: ${STRINGS.TWITCH_PURPLE};">${messages.displayManualTranslateButtonLabel}</span>
                </label>
                <div class="tt-field-shell" style="font-size: 11px; color: ${STRINGS.LIGHT_GREY_TEXT}; margin-top: 4px; margin-left: 24px;">${messages.displayManualTranslateButtonHelp}</div>
            </div>

            <div class="dropdown-section" style="margin-bottom: 12px;">
                <label for="${LOCATORS.PROVIDER_SELECT.substring(1)}" style="display: block; margin-bottom: 6px; font-size: 12px; color: ${STRINGS.TWITCH_PURPLE}; font-weight: bold;">${messages.providerLabel}</label>
                <select id="${LOCATORS.PROVIDER_SELECT.substring(1)}" 
                        aria-describedby="provider-help"
                        tabindex="0"
                        class="tt-field-shell"
                        style="padding: 6px 8px; border: 1px solid ${STRINGS.DARK_MODE_BORDER}; border-radius: 4px; background: ${STRINGS.DARK_MODE_INPUT_BACKGROUND}; color: ${STRINGS.DARK_MODE_TEXT}; font-size: 12px;">
                    <option value="libretranslate" ${formSettings.translationProvider === 'libretranslate' ? 'selected' : ''}>LibreTranslate</option>
                    <option value="deepl-free" ${formSettings.translationProvider === 'deepl-free' ? 'selected' : ''}>DeepL (Free)</option>
                    <option value="deepl-paid" ${formSettings.translationProvider === 'deepl-paid' ? 'selected' : ''}>DeepL (Paid)</option>
                </select>
                <div id="provider-help" class="tt-field-shell" style="font-size: 11px; color: ${STRINGS.LIGHT_GREY_TEXT}; margin-top: 4px;">${messages.providerHelp}</div>
            </div>

            ${isLibre ? `
            <div class="dropdown-section libretranslate-section" style="margin-bottom: 12px;">
                <label for="${LOCATORS.LIBRE_ENDPOINT_INPUT.substring(1)}" style="display: block; margin-bottom: 6px; font-size: 12px; color: ${STRINGS.TWITCH_PURPLE}; font-weight: bold;">${messages.libreEndpointLabel}</label>
                <div class="tt-field-shell tt-field-row" style="display: flex; gap: 8px; align-items: center;">
                    <input type="text" id="${LOCATORS.LIBRE_ENDPOINT_INPUT.substring(1)}" value="${safeHtml(formSettings.libreTranslateEndpoint || this.config.LIBRETRANSLATE_ENDPOINT)}" autocomplete="off" spellcheck="false" style="flex: 1; min-width: 0; padding: 6px 8px; border: 1px solid ${STRINGS.DARK_MODE_BORDER}; border-radius: 4px; background: ${STRINGS.DARK_MODE_INPUT_BACKGROUND}; color: ${STRINGS.DARK_MODE_TEXT}; font-size: 12px;" />
                    <button id="${LOCATORS.SAVE_LIBRE_ENDPOINT_BUTTON.substring(1)}" aria-label="${messages.saveButton || 'Save'}" tabindex="0" style="background: ${STRINGS.BUTTON_BACKGROUND}; color: white; border: none; padding: 8px 12px; border-radius: 4px; cursor: pointer; font-size: 12px; font-weight: bold; white-space: nowrap;">${messages.saveButton || 'Save'}</button>
                </div>
                <div class="tt-field-shell" style="font-size: 11px; color: ${STRINGS.LIGHT_GREY_TEXT}; margin-top: 4px;">${messages.libreEndpointHelp || ''}</div>
            </div>
            ` : ''}
            
            ${isDeepL ? `
            <div class="dropdown-section" style="margin-bottom: 12px;">
                ${providerKeySectionsHtml}
            </div>
            ` : ''}

            ${advancedSection}
            
            <div id="${LOCATORS.USAGE_DISPLAY.substring(1)}" 
                 class="dropdown-section" 
                 role="status" 
                 aria-live="polite"
                 style="display: none; margin-bottom: 12px; padding: 8px; background: ${STRINGS.DARK_MODE_INPUT_BACKGROUND}; border-radius: 4px;"></div>
            <div id="${LOCATORS.ERROR_DISPLAY.substring(1)}" 
                 class="dropdown-section" 
                 role="alert" 
                 aria-live="assertive"
                 style="display: none; margin-bottom: 12px; padding: 8px; background: ${STRINGS.ERROR_RED_BACKGROUND}; border-radius: 4px; color: ${STRINGS.ERROR_RED_TEXT};"></div>
            
            <div id="error-details-section" 
                 class="dropdown-section" 
                 style="display: none; margin-bottom: 12px; padding: 8px; background: ${STRINGS.DARK_MODE_INPUT_BACKGROUND}; border-radius: 4px; border: 1px solid ${STRINGS.DARK_MODE_BORDER};">
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
                    <span style="font-weight: bold; color: ${STRINGS.ERROR_RED_TEXT}; font-size: 12px;">${messages.errorDetails}</span>
                    <button id="error-details-toggle" 
                            style="background: none; border: none; color: ${STRINGS.DARK_MODE_TEXT}; cursor: pointer; font-size: 12px; text-decoration: underline;">
                        ${messages.showDetails}
                    </button>
                </div>
                <div id="error-details-content" style="display: none; font-family: monospace; font-size: 11px; color: ${STRINGS.DARK_MODE_TEXT}; white-space: pre-wrap; max-height: 200px; overflow-y: auto; background: ${STRINGS.DARK_MODE_BACKGROUND}; padding: 8px; border-radius: 3px; border: 1px solid ${STRINGS.DARK_MODE_BORDER};"></div>
            </div>

            <div class="dropdown-section" style="margin-top: 12px; padding-top: 12px; border-top: 1px solid ${STRINGS.DARK_MODE_BORDER};">
                <a id="${LOCATORS.REPORT_BUG_LINK.substring(1)}"
                   href="${STRINGS.BUG_REPORT_URL}"
                   target="_blank"
                   rel="noopener noreferrer"
                   title="${messages.reportBugButtonTitle}"
                   aria-label="${messages.reportBugButton}"
                   style="display: block; width: 100%; max-width: 100%; box-sizing: border-box; text-align: center; background: ${STRINGS.BUTTON_BACKGROUND}; color: white; border: none; padding: 8px 12px; border-radius: 4px; cursor: pointer; font-size: 12px; font-weight: bold; text-decoration: none;">
                    ${messages.reportBugButton}
                </a>
            </div>
        `;

        // Source languages are now read-only, so no need to update checkboxes

        this.setupDropdownEventListeners();
        this.updateUsageDisplay();
        this.updateErrorDisplay();
        this.updateToggleSwitch();

        // Refresh target language dropdown to ensure it shows correct options
        this.refreshTargetLanguageDropdown();

        // Refresh available languages section to ensure it shows current state
        this.refreshAvailableLanguagesSection();
    }

    /**
     * Setup event listeners for dropdown elements
     */
    setupDropdownEventListeners() {
        // Safety check - don't setup listeners if dropdown doesn't exist or is not a valid element
        if (!this.statusDropdown || typeof this.statusDropdown.addEventListener !== 'function') {
            debugLog("setupDropdownEventListeners: No valid status dropdown available");
            return;
        }

        const testButton = document.querySelector(LOCATORS.TEST_CONNECTION_BUTTON);
        const loadLanguagesButton = document.querySelector(LOCATORS.LOAD_LANGUAGES_BUTTON);
        const providerSelect = document.querySelector(LOCATORS.PROVIDER_SELECT);
        const targetLanguageSelect = document.querySelector(LOCATORS.TARGET_LANGUAGE_SELECT);
        const saveLibreEndpointButton = document.querySelector(LOCATORS.SAVE_LIBRE_ENDPOINT_BUTTON);
        const closeDropdownButton = document.querySelector(LOCATORS.CLOSE_DROPDOWN_BUTTON);

        // Prevent dropdown from closing when clicking anywhere inside it
        this.statusDropdown.addEventListener('click', (e) => {
            e.stopPropagation();
        });

        // Add ESC key handling to close dropdown
        this.statusDropdown.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                e.stopPropagation();
                this.closeDropdown();
            }
        });

        // Function to save changes immediately
        const saveChanges = async () => {
            await this.saveFormChanges();
        };

        // Function to update error display in real-time
        const updateErrors = () => {
            this.updateErrorDisplay();
        };

        // Add change listeners to form elements
        const formElements = this.statusDropdown.querySelectorAll(LOCATORS.FORM_ELEMENTS);
        formElements.forEach(element => {
            element.addEventListener('click', (e) => e.stopPropagation());
            element.addEventListener('change', (e) => {
                e.stopPropagation();
                saveChanges();
                // Update error display for source language checkboxes
                if (element.type === 'checkbox' && element.value) {
                    updateErrors();
                }
            });
            element.addEventListener('input', (e) => {
                e.stopPropagation();
                saveChanges();
            });
            element.addEventListener('keydown', (e) => e.stopPropagation());
        });

        // Add specific listeners for font size sliders to update display values
        const originalFontSlider = document.querySelector(LOCATORS.ORIGINAL_FONT_SIZE_INPUT);
        const translatedFontSlider = document.querySelector(LOCATORS.TRANSLATED_FONT_SIZE_INPUT);

        if (originalFontSlider) {
            originalFontSlider.addEventListener('input', (e) => {
                e.stopPropagation();
                const value = e.target.value;
                const displaySpan = originalFontSlider.parentElement.querySelector('span[style*="text-align: right"]');
                if (displaySpan) {
                    displaySpan.textContent = value + 'em';
                }
                saveChanges();
            });
        }

        if (translatedFontSlider) {
            translatedFontSlider.addEventListener('input', (e) => {
                e.stopPropagation();
                const value = e.target.value;
                const displaySpan = translatedFontSlider.parentElement.querySelector('span[style*="text-align: right"]');
                if (displaySpan) {
                    displaySpan.textContent = value + 'em';
                }
                saveChanges();
            });
        }

        // Add event listeners for reset buttons
        const originalResetButton = this.statusDropdown?.querySelector(LOCATORS.ORIGINAL_RESET_BUTTON);
        const translatedResetButton = this.statusDropdown?.querySelector(LOCATORS.TRANSLATED_RESET_BUTTON);

        if (originalResetButton) {
            originalResetButton.addEventListener('click', (e) => {
                e.stopPropagation();
                this.resetOriginalTextSettings();
            });
        }

        if (translatedResetButton) {
            translatedResetButton.addEventListener('click', (e) => {
                e.stopPropagation();
                this.resetTranslatedTextSettings();
            });
        }

        const translateAllCheckbox = this.statusDropdown.querySelector(LOCATORS.TRANSLATE_ALL_CHECKBOX);
        if (translateAllCheckbox) {
            translateAllCheckbox.addEventListener('change', (e) => {
                e.stopPropagation();
                this.setChatLanguagesSectionDisabled(!!translateAllCheckbox.checked);
            });
        }

        const triggerLanguageReload = async (event) => {
            event?.stopPropagation?.();
            await this.handleTestConnection();
        };

        if (testButton) {
            testButton.onclick = triggerLanguageReload;
        }

        if (loadLanguagesButton) {
            loadLanguagesButton.onclick = triggerLanguageReload;
        }

        if (saveLibreEndpointButton) {
            saveLibreEndpointButton.onclick = async (e) => {
                e.stopPropagation();
                await this.saveFormChanges();
                await this.handleTestConnection();
            };
        }

        if (providerSelect) {
            providerSelect.onchange = async (e) => {
                e.stopPropagation();
                const newProvider = e.target.value;
                this.onProviderChange(newProvider);
                await this.saveFormChanges();
                this.populateDropdown();
                this.resetApiStatus(); // Reset to unknown when changing providers
                this.updateStatusIndicator(); // Immediate feedback for provider change

                // Clear usage data when provider changes and fetch new data if it's a DeepL provider
                this.state.usageData = null;
                this.updateUsageDisplay(); // Clear the display immediately
                if (newProvider === 'deepl-free' || newProvider === 'deepl-paid') {
                    this.handleUpdateUsage(); // Fetch new usage data
                }

                // Auto-test connection for LibreTranslate to load available languages
                if (newProvider === 'libretranslate') {
                    debugLog('🔄 Auto-testing LibreTranslate connection to load available languages');
                    await this.handleTestConnection();
                }
            };
        }

        if (targetLanguageSelect) {
            targetLanguageSelect.onchange = async (e) => {
                e.stopPropagation();
                const newTarget = e.target.value;
                this.config.TARGET_LANGUAGE = newTarget;
                if (this.isLibreTranslateProvider()) {
                    this.config.CHAT_LANGUAGES = this.pruneLibreChatLanguagesForTarget(newTarget, this.config.CHAT_LANGUAGES || []);
                    this.refreshChatLanguagesTypeahead();
                }
                await saveChanges();
                debugLog(`Target language changed to: ${newTarget}`);
                this.handleTargetLanguageChange(newTarget);
                this.updateErrorDisplay();
                if (!this.isLibreTranslateProvider()) {
                    this.handleTestConnection();
                }
            };
        }

        if (closeDropdownButton) {
            closeDropdownButton.onclick = (e) => {
                e.stopPropagation();
                this.closeDropdown();
            };
        }

        // Add event listener for error details toggle button
        const errorDetailsToggle = document.getElementById('error-details-toggle');
        if (errorDetailsToggle) {
            errorDetailsToggle.addEventListener('click', (e) => {
                e.stopPropagation();
                this.toggleErrorDetails();
            });
        }

        // Chat languages typeahead: filter, add on option click, remove on pill button click
        const chatLanguagesContainer = this.statusDropdown.querySelector(LOCATORS.CHAT_LANGUAGES_CONTAINER);
        const chatLanguagesInput = this.statusDropdown.querySelector(LOCATORS.CHAT_LANGUAGES_INPUT);
        const chatLanguagesValue = this.statusDropdown.querySelector(LOCATORS.CHAT_LANGUAGES_VALUE);
        const chatLanguagesDropdown = chatLanguagesContainer?.querySelector('.chat-languages-dropdown');

        if (chatLanguagesContainer && chatLanguagesInput && chatLanguagesValue && chatLanguagesDropdown) {
            const updatePillsFromValue = () => {
                const codes = chatLanguagesValue.value.split(',').map(s => s.trim().toLowerCase()).filter(validateLanguageCode);
                const selectedEl = chatLanguagesContainer.querySelector('.chat-languages-selected');
                if (!selectedEl) return;
                const availableEntries = this.getCurrentChatLanguageEntries();
                selectedEl.innerHTML = codes.map(code => {
                    const language = availableEntries.find(entry => entry.code === code);
                    return language ? `<span class="chat-language-pill" data-code="${code}" style="display: inline-flex; align-items: center; gap: 4px; padding: 2px 6px; margin: 2px; border-radius: 4px; background: ${STRINGS.TWITCH_PURPLE}; color: white; font-size: 11px;">${safeHtml(language.name)} <button type="button" class="chat-language-remove" aria-label="Remove" data-code="${code}" style="background: none; border: none; color: white; cursor: pointer; padding: 0 2px; font-size: 14px; line-height: 1;">×</button></span>` : '';
                }).join('');
            };

            chatLanguagesInput.addEventListener('input', (e) => {
                e.stopPropagation();
                const q = (e.target.value || '').toLowerCase().trim();
                chatLanguagesContainer.querySelectorAll('.chat-language-option').forEach(opt => {
                    const name = (opt.getAttribute('data-name') || '').toLowerCase();
                    const code = (opt.getAttribute('data-code') || '').toLowerCase();
                    const show = !q || name.includes(q) || code.includes(q);
                    opt.style.display = show ? 'block' : 'none';
                });
                chatLanguagesDropdown.style.display = 'block';
            });
            chatLanguagesInput.addEventListener('focus', () => { chatLanguagesDropdown.style.display = 'block'; });
            chatLanguagesInput.addEventListener('blur', () => {
                setTimeout(() => { chatLanguagesDropdown.style.display = 'none'; }, 150);
            });

            chatLanguagesContainer.addEventListener('click', (e) => {
                const option = e.target.closest('.chat-language-option');
                if (option) {
                    e.stopPropagation();
                    const code = option.getAttribute('data-code');
                    if (!code) return;
                    const current = chatLanguagesValue.value.split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
                    if (current.includes(code)) return;
                    chatLanguagesValue.value = [...current, code].join(',');
                    this.config.CHAT_LANGUAGES = [...new Set(chatLanguagesValue.value.split(',').map(s => s.trim().toLowerCase()).filter(validateLanguageCode))];
                    updatePillsFromValue();
                    chatLanguagesInput.value = '';
                    chatLanguagesDropdown.style.display = 'none';
                    saveChanges();
                    return;
                }

                const removeBtn = e.target.closest('.chat-language-remove');
                if (!removeBtn) return;
                e.preventDefault();
                e.stopPropagation();
                const code = removeBtn.getAttribute('data-code');
                if (!code) return;
                const current = chatLanguagesValue.value.split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
                chatLanguagesValue.value = current.filter(c => c !== code).join(',');
                this.config.CHAT_LANGUAGES = chatLanguagesValue.value.split(',').map(s => s.trim().toLowerCase()).filter(validateLanguageCode);
                updatePillsFromValue();
                saveChanges();
            });
        }
    }

    /**
     * Save form changes immediately to storage and CONFIG
     */
    onProviderChange(newProvider) {
        // Use the new changeProvider method which handles error state properly
        this.state.changeProvider(newProvider);
        this.updateErrorDisplay();
    }

    async saveFormChanges(skipUIRead = false) {
        if (!this.statusDropdown) {
            return;
        }

        let formValues;
        if (skipUIRead) {
            // Use config values directly instead of reading from UI
            formValues = {
                translationProvider: this.config.TRANSLATION_PROVIDER,
                libreTranslateEndpoint: this.config.LIBRETRANSLATE_ENDPOINT,
                deepLFreeApiKey: this.config.DEEPL_FREE_API_KEY,
                deepLPaidApiKey: this.config.DEEPL_PAID_API_KEY,
                targetLanguage: this.config.TARGET_LANGUAGE,
                sourceLanguages: this.config.SOURCE_LANGUAGES,
                chatLanguages: this.config.CHAT_LANGUAGES,
                uiLanguage: this.config.UI_LANGUAGE,
                originalTextFontSize: this.config.ORIGINAL_TEXT_FONT_SIZE,
                originalTextColor: this.config.ORIGINAL_TEXT_COLOR,
                translatedTextFontSize: this.config.TRANSLATED_TEXT_FONT_SIZE,
                translatedTextColor: this.config.TRANSLATED_TEXT_COLOR,
                manualTranslationsOnly: this.config.MANUAL_TRANSLATIONS_ONLY ?? false,
                displayManualTranslateButton: this.config.DISPLAY_MANUAL_TRANSLATE_BUTTON,
                deeplPreserveSlang: true
            };
        } else {
            // Read from UI as normal
            formValues = this.getCurrentFormValues();
        }

        if (formValues.translationProvider === 'libretranslate') {
            formValues.chatLanguages = this.pruneLibreChatLanguagesForTarget(formValues.targetLanguage, formValues.chatLanguages || []);
        }

        // Update local CONFIG object
        this.config.TRANSLATION_PROVIDER = formValues.translationProvider;
        this.config.LIBRETRANSLATE_ENDPOINT = formValues.libreTranslateEndpoint;
        this.config.DEEPL_FREE_API_KEY = formValues.deepLFreeApiKey;
        this.config.DEEPL_PAID_API_KEY = formValues.deepLPaidApiKey;
        const previousUiLanguage = this.config.UI_LANGUAGE;
        this.config.TARGET_LANGUAGE = formValues.targetLanguage;
        this.config.SOURCE_LANGUAGES = formValues.sourceLanguages;
        this.config.CHAT_LANGUAGES = formValues.chatLanguages;
        this.config.TRANSLATE_ALL = formValues.translateAll ?? false;
        this.config.DEEPL_PRESERVE_SLANG = true;
        this.config.UI_LANGUAGE = formValues.uiLanguage;
        this.config.ORIGINAL_TEXT_COLOR = formValues.originalTextColor;
        this.config.ORIGINAL_TEXT_FONT_SIZE = formValues.originalTextFontSize;
        this.config.TRANSLATED_TEXT_COLOR = formValues.translatedTextColor;
        this.config.TRANSLATED_TEXT_FONT_SIZE = formValues.translatedTextFontSize;
        this.config.MANUAL_TRANSLATIONS_ONLY = formValues.manualTranslationsOnly ?? this.config.MANUAL_TRANSLATIONS_ONLY ?? false;
        this.config.DISPLAY_MANUAL_TRANSLATE_BUTTON = formValues.displayManualTranslateButton ?? this.config.DISPLAY_MANUAL_TRANSLATE_BUTTON;
        this.clearConfigurationWarning();

        // Prepare storage values with encrypted API keys
        const storageValues = {
            translationProvider: formValues.translationProvider,
            libreTranslateEndpoint: formValues.libreTranslateEndpoint,
            encryptedDeepLFreeApiKey: encryptApiKey(formValues.deepLFreeApiKey),
            encryptedDeepLPaidApiKey: encryptApiKey(formValues.deepLPaidApiKey),
            targetLanguage: formValues.targetLanguage,
            sourceLanguages: formValues.sourceLanguages,
            chatLanguages: formValues.chatLanguages,
            translateAll: formValues.translateAll ?? false,
            deeplPreserveSlang: true,
            uiLanguage: formValues.uiLanguage,
            originalTextFontSize: formValues.originalTextFontSize,
            originalTextColor: formValues.originalTextColor,
            translatedTextFontSize: formValues.translatedTextFontSize,
            translatedTextColor: formValues.translatedTextColor,
            manualTranslationsOnly: formValues.manualTranslationsOnly ?? this.config.MANUAL_TRANSLATIONS_ONLY ?? false,
            displayManualTranslateButton: formValues.displayManualTranslateButton ?? this.config.DISPLAY_MANUAL_TRANSLATE_BUTTON
        };

        // Persist to chrome.storage.local
        await chrome.storage.local.set(storageValues);

        if (previousUiLanguage !== this.config.UI_LANGUAGE) {
            this.populateDropdown();
            this.updateStatusIndicator();
        }
    }

    async handleTestConnection() {
        if (this.isTesting) return;

        debugLog('🔄 handleTestConnection: Starting connection test');
        this.isTesting = true;
        this.showTestingState();

        try {
            const result = await this.api.testConnection(this.config);
            debugLog('🔄 handleTestConnection: Test result received:', result);

            if (Array.isArray(result.languages)) {
                this.config.SOURCE_LANGUAGES = result.languages;
            }

            if (Array.isArray(result.supportedLanguages)) {
                this.config.LIBRE_LANGUAGE_PAIRS = result.supportedLanguages;
            }

            if (this.isLibreTranslateProvider()) {
                this.refreshTargetLanguageDropdown();
                this.config.CHAT_LANGUAGES = this.pruneLibreChatLanguagesForTarget(this.config.TARGET_LANGUAGE, this.config.CHAT_LANGUAGES || []);
                this.refreshChatLanguagesTypeahead();
            }

            // Update API status based on test result
            if (result.status === 'online') {
                // Use the new handleApiSuccess method for proper error state management
                if (this.state) {
                    this.state.handleApiSuccess('connection_test');
                }
            } else if (result.status === 'offline') {
                this.setApiStatus('error');
                // Set appropriate error message for offline status
                if (this.state) {
                    const errorMessage = this.isLibreTranslateProvider()
                        ? 'LibreTranslate is offline or unreachable'
                        : 'DeepL API is offline or unreachable';
                    this.state.handleApiError('service_unavailable', errorMessage);
                }
            } else if (result.status === 'error') {
                this.setApiStatus('error');
                // Handle specific error messages from API validation
                if (this.state) {
                    if (result.error) {
                        // Map error messages to appropriate error types
                        let errorType = 'connection_failed';
                        let errorMessage = result.error;

                        if (result.error.includes('API key is required')) {
                            errorType = 'missing_api_key';
                        } else if (result.error.includes('API key is invalid')) {
                            errorType = 'invalid_api_key';
                        } else if (result.error.includes('endpoint URL is required') || result.error.includes('Invalid LibreTranslate endpoint')) {
                            errorType = 'invalid_endpoint';
                        } else if (result.error.includes('rate limit exceeded')) {
                            errorType = 'rate_limited';
                        } else if (result.error.includes('quota exceeded')) {
                            errorType = 'quota_exceeded';
                        } else if (result.error.includes('service is temporarily unavailable') || result.error.includes('offline or unreachable')) {
                            errorType = 'service_unavailable';
                        } else if (result.error.includes('connection timeout') || result.error.includes('network')) {
                            errorType = 'timeout';
                        } else if (result.error.includes('requires authentication')) {
                            errorType = 'unauthorized';
                        } else if (result.error.includes('does not support target language') || result.error.includes('language combination')) {
                            errorType = 'unsupported_language';
                        } else if (result.error.includes('LibreTranslate instance does not support target language')) {
                            errorType = 'unsupported_language';
                        }

                        this.state.handleApiError(errorType, errorMessage);
                    } else {
                        // Fallback to generic error message
                        const errorMessage = this.isLibreTranslateProvider()
                            ? 'LibreTranslate connection failed'
                            : 'DeepL API connection failed';
                        this.state.handleApiError('connection_failed', errorMessage);
                    }
                }
            }

            // Update UI elements
            this.updateErrorDisplay();
            this.updateUsageDisplay();
            this.refreshAvailableLanguagesSection();

        } catch (error) {
            debugLog('❌ handleTestConnection: Error during test:', error);
            this.setApiStatus('error');
            if (this.state) {
                this.state.handleApiError('connection_failed', 'Connection test failed. Please try again.');
            }
            this.updateErrorDisplay();
        } finally {
            this.isTesting = false;
            this.hideTestingState();
        }
    }

    /**
     * Refresh the available languages section based on current source languages
     */
    refreshAvailableLanguagesSection() {
        if (!this.statusDropdown) {
            debugLog('❌ refreshAvailableLanguagesSection: No status dropdown available');
            return;
        }

        const sourceLanguagesContainer = this.statusDropdown.querySelector(LOCATORS.SOURCE_LANGUAGES_CONTAINER);
        if (!sourceLanguagesContainer) {
            debugLog('ℹ️ refreshAvailableLanguagesSection: Source languages container not rendered in current layout');
            return;
        }

        debugLog('✅ refreshAvailableLanguagesSection: Found container, updating with languages:', this.config.SOURCE_LANGUAGES);

        // Generate new content for the available languages section
        const availableLanguageEntries = this.isLibreTranslateProvider()
            ? this.getLibreTargetLanguageEntries()
            : (this.config.SOURCE_LANGUAGES || []).map(code => ({
                code,
                name: LANGUAGE_NAMES[code] || code.toUpperCase()
            }));

        let newContent = '';
        if (availableLanguageEntries.length === 0) {
            newContent = `<div style="color: ${STRINGS.LIGHT_GREY_TEXT}; font-size: 11px; text-align: center; padding: 20px 0;">${this.t('availableLanguagesPrompt')}</div>`;
        } else {
            const libreChatCodes = new Set(this.getLibreChatLanguageEntries(this.config.TARGET_LANGUAGE).map(language => language.code));
            newContent = availableLanguageEntries
                .map(({ code, name }) => {
                    const isTargetLanguage = code === this.config.TARGET_LANGUAGE;
                    const indicator = isTargetLanguage ? '🎯' : (this.isLibreTranslateProvider() ? (libreChatCodes.has(code) ? '✓' : '•') : '✓');
                    const color = isTargetLanguage ? STRINGS.TWITCH_PURPLE : STRINGS.DARK_MODE_TEXT;

                    return `<div style="display: flex; align-items: center; gap: 6px; margin-bottom: 4px; font-size: 11px; color: ${color};">
                            <span style="font-size: 12px;">${indicator}</span>
                            <span>${safeHtml(name)}</span>
                        </div>`;
                }).join('');
        }

        // Update the container content
        sourceLanguagesContainer.innerHTML = newContent;
        debugLog('✅ refreshAvailableLanguagesSection: Updated container content');
    }

    /**
     * Refresh the target language dropdown based on current provider and available languages
     */
    refreshTargetLanguageDropdown() {
        debugLog('🔄 refreshTargetLanguageDropdown: Starting refresh');

        if (!this.statusDropdown) {
            debugLog('❌ refreshTargetLanguageDropdown: No status dropdown available');
            return;
        }

        const targetLanguageSelect = this.statusDropdown.querySelector(LOCATORS.TARGET_LANGUAGE_SELECT);
        if (!targetLanguageSelect) {
            debugLog('❌ refreshTargetLanguageDropdown: Target language select not found');
            return;
        }

        debugLog('✅ refreshTargetLanguageDropdown: Found target language select, updating options');
        debugLog('🔄 refreshTargetLanguageDropdown: Current SOURCE_LANGUAGES:', this.config.SOURCE_LANGUAGES);
        debugLog('🔄 refreshTargetLanguageDropdown: Is LibreTranslate provider:', this.isLibreTranslateProvider());

        // Get current target language
        const currentTargetLanguage = this.config.TARGET_LANGUAGE;

        // Generate new options
        let newOptions = '';
        if (this.isLibreTranslateProvider()) {
            const libreTargetEntries = this.getLibreTargetLanguageEntries();
            if (libreTargetEntries.length === 0) {
                newOptions = `<option value="" disabled selected>${this.t('availableLanguagesPrompt')}</option>`;
                debugLog('🔄 refreshTargetLanguageDropdown: No source languages, setting placeholder option');
            } else {
                newOptions = libreTargetEntries.map(({ code, name }) => {
                    return `<option value="${code}" ${currentTargetLanguage === code ? 'selected' : ''}>${safeHtml(name)}</option>`;
                }).join('');
                debugLog('🔄 refreshTargetLanguageDropdown: Generated options for LibreTranslate:', newOptions);
            }
        } else {
            // For DeepL, only show supported target languages
            newOptions = Object.entries(LANGUAGE_NAMES)
                .filter(([code]) => DEEPL_TARGET_LANGUAGE_CODES.includes(code))
                .sort(([, nameA], [, nameB]) => nameA.localeCompare(nameB))
                .map(([code, name]) =>
                    `<option value="${code}" ${currentTargetLanguage === code ? 'selected' : ''}>${safeHtml(name)}</option>`
                ).join('');
            debugLog('🔄 refreshTargetLanguageDropdown: Generated options for DeepL (supported only)');
        }

        // Update the dropdown
        targetLanguageSelect.innerHTML = newOptions;
        debugLog('✅ refreshTargetLanguageDropdown: Updated dropdown content');

        // If current target language is no longer available, reset to first available option
        if (this.isLibreTranslateProvider()) {
            const availableOptions = targetLanguageSelect.querySelectorAll('option');
            const currentOption = targetLanguageSelect.querySelector(`option[value="${currentTargetLanguage}"]`);

            if (!currentOption && availableOptions.length > 0) {
                const firstOption = availableOptions[0];
                firstOption.selected = true;
                this.config.TARGET_LANGUAGE = firstOption.value;
                debugLog(`Target language reset to: ${firstOption.value} (previous selection no longer available)`);
            }
        }
    }

    refreshChatLanguagesTypeahead() {
        if (!this.statusDropdown) return;

        const chatLanguagesContainer = this.statusDropdown.querySelector(LOCATORS.CHAT_LANGUAGES_CONTAINER);
        const chatLanguagesValueInput = this.statusDropdown.querySelector(LOCATORS.CHAT_LANGUAGES_VALUE);
        const chatLanguagesInput = this.statusDropdown.querySelector(LOCATORS.CHAT_LANGUAGES_INPUT);
        const chatLanguagesDropdown = chatLanguagesContainer?.querySelector('.chat-languages-dropdown');
        const chatLanguagesSelectedEl = chatLanguagesContainer?.querySelector('.chat-languages-selected');

        if (!chatLanguagesContainer || !chatLanguagesValueInput || !chatLanguagesDropdown || !chatLanguagesSelectedEl) {
            return;
        }

        const availableEntries = this.getCurrentChatLanguageEntries();
        const availableCodes = new Set(availableEntries.map(entry => entry.code));
        const selectedCodes = (this.isLibreTranslateProvider()
            ? this.pruneLibreChatLanguagesForTarget(this.config.TARGET_LANGUAGE, this.config.CHAT_LANGUAGES || [])
            : (this.config.CHAT_LANGUAGES || []).map(code => (code || '').toLowerCase()).filter(code => availableCodes.has(code)));

        this.config.CHAT_LANGUAGES = selectedCodes;
        chatLanguagesValueInput.value = selectedCodes.join(',');

        if (chatLanguagesInput) {
            chatLanguagesInput.placeholder = availableEntries.length > 0
                ? (this.t('chatLanguagesPlaceholder') || 'Choose languages...')
                : this.t('availableLanguagesPrompt');
        }

        chatLanguagesDropdown.innerHTML = availableEntries
            .map(({ code, name }) => `<div class="chat-language-option" data-code="${code}" data-name="${safeHtml(name)}" role="option" tabindex="-1" style="padding: 6px 8px; cursor: pointer; font-size: 12px; color: ${STRINGS.DARK_MODE_TEXT};">${safeHtml(name)}</div>`)
            .join('');

        chatLanguagesSelectedEl.innerHTML = selectedCodes
            .map(code => {
                const language = availableEntries.find(entry => entry.code === code);
                if (!language) return '';

                return `<span class="chat-language-pill" data-code="${code}" style="display: inline-flex; align-items: center; gap: 4px; padding: 2px 6px; margin: 2px; border-radius: 4px; background: ${STRINGS.TWITCH_PURPLE}; color: white; font-size: 11px;">${safeHtml(language.name)} <button type="button" class="chat-language-remove" aria-label="Remove" data-code="${code}" style="background: none; border: none; color: white; cursor: pointer; padding: 0 2px; font-size: 14px; line-height: 1;">×</button></span>`;
            })
            .join('');
    }

    async handleUpdateUsage() {
        const usageData = await this.api.updateUsageData(this.config);
        if (usageData) {
            this.state.usageData = usageData;
            this.updateUsageDisplay();
        }
    }

    updateUsageDisplay() {
        const usageDisplay = document.querySelector(LOCATORS.USAGE_DISPLAY);
        if (!usageDisplay) return;

        // Hide by default
        usageDisplay.style.display = 'none';

        // Only show for DeepL providers
        if (this.config.TRANSLATION_PROVIDER === 'deepl-free' || this.config.TRANSLATION_PROVIDER === 'deepl-paid') {
            const usage = this.getUsageData();
            // Check if usage data exists and has the required fields
            if (usage && !usage.error && (usage.character_count || usage.character_count === 0)) {
                const percent = Math.round((usage.character_count / usage.character_limit) * 100);
                const label = this.config.TRANSLATION_PROVIDER === 'deepl-free' ? 'DeepL Free Usage' : 'DeepL Paid Usage';

                // Create usage text and progress bar
                usageDisplay.innerHTML = `
                    <div style="margin-bottom: 6px; font-size: 12px; color: ${STRINGS.DARK_MODE_TEXT};">
                        ${label}: ${usage.character_count.toLocaleString()}/${usage.character_limit.toLocaleString()} (${percent}%)
                    </div>
                    <div style="width: 100%; height: 6px; background: ${STRINGS.DARK_MODE_BORDER}; border-radius: 3px; overflow: hidden;">
                        <div style="width: ${Math.min(percent, 100)}%; height: 100%; background: ${percent > 90 ? STRINGS.ERROR_RED_TEXT : percent > 75 ? STRINGS.TOAST_WARNING_BACKGROUND : STRINGS.SUCCESS_GREEN}; border-radius: 3px; transition: width 0.3s ease;"></div>
                    </div>
                `;
                usageDisplay.style.display = 'block';
            } else {
                usageDisplay.textContent = 'Usage data not available for this provider.';
                usageDisplay.style.display = 'block';
            }
        } else {
            usageDisplay.textContent = '';
            usageDisplay.style.display = 'none';
        }
    }

    updateErrorDisplay() {
        const errorDisplay = document.querySelector(LOCATORS.ERROR_DISPLAY);
        if (!errorDisplay) return;

        // Check for configuration errors first (they're most actionable)
        let errorMessage = this.validateConfiguration();

        // Then check for source language validation errors
        if (!errorMessage && this.isLibreTranslateProvider()) {
            errorMessage = this.validateSourceLanguages();
        }

        if (errorMessage) {
            errorDisplay.textContent = errorMessage;
            errorDisplay.style.display = 'block';
        } else if (this.state?.hasErrors()) {
            const highestPriorityError = this.state.getHighestPriorityError();
            if (highestPriorityError) {
                errorDisplay.textContent = `Error: ${highestPriorityError.message}`;
                errorDisplay.style.display = 'block';
            } else {
                errorDisplay.style.display = 'none';
            }
        } else {
            errorDisplay.style.display = 'none';
        }

        // Update error details section
        this.updateErrorDetailsDisplay();
        this.updateAttentionHighlights();
    }

    updateErrorDetailsDisplay() {
        const errorDetailsSection = document.getElementById('error-details-section');
        const errorDetailsContent = document.getElementById('error-details-content');
        const errorDetailsToggle = document.getElementById('error-details-toggle');

        if (!errorDetailsSection || !errorDetailsContent || !errorDetailsToggle) return;

        // Check if there are any errors to display
        const hasErrors = this.state?.hasErrors() && this.state.getCurrentErrors().length > 0;

        if (hasErrors) {
            errorDetailsSection.style.display = 'block';
            this.populateErrorDetails();
        } else {
            errorDetailsSection.style.display = 'none';
        }
    }

    populateErrorDetails() {
        const errorDetailsContent = document.getElementById('error-details-content');
        const errorDetailsToggle = document.getElementById('error-details-toggle');

        if (!errorDetailsContent || !errorDetailsToggle) return;

        const errors = this.state.getCurrentErrors();
        if (errors.length === 0) return;

        // Create error details text
        let errorText = '';
        errors.forEach((error, index) => {
            if (index > 0) errorText += '\n\n---\n\n';
            errorText += `Error ${index + 1}:\n`;
            errorText += `Time: ${new Date(error.timestamp).toLocaleString()}\n`;
            errorText += `Type: ${error.type || 'Unknown'}\n`;
            errorText += `Message: ${error.message}\n`;
            if (error.rawError) {
                errorText += `Raw Error: ${JSON.stringify(error.rawError, null, 2)}`;
            }
        });

        errorDetailsContent.textContent = errorText;

        // Reset toggle button state
        errorDetailsContent.style.display = 'none';
        errorDetailsToggle.textContent = this.t('showDetails');
    }

    toggleErrorDetails() {
        const errorDetailsContent = document.getElementById('error-details-content');
        const errorDetailsToggle = document.getElementById('error-details-toggle');

        if (!errorDetailsContent || !errorDetailsToggle) return;

        const isVisible = errorDetailsContent.style.display !== 'none';

        if (isVisible) {
            errorDetailsContent.style.display = 'none';
            errorDetailsToggle.textContent = this.t('showDetails');
        } else {
            errorDetailsContent.style.display = 'block';
            errorDetailsToggle.textContent = this.t('hideDetails');
        }
    }

    showMessage(message, type) {
        // This function can be simplified or removed, as toast is more specific
        this.showToastMessage(message, type);
    }

    showDropdownError(message) {
        const errorDisplay = document.querySelector(LOCATORS.ERROR_DISPLAY);
        if (errorDisplay) {
            errorDisplay.textContent = message;
            errorDisplay.style.display = 'block';
        }
    }

    showToastMessage(message, type) {
        const toast = document.createElement('div');
        toast.className = `toast-message ${type}`;

        // Determine styling based on type
        let background, textColor, borderColor;
        switch (type) {
            case 'error':
                background = STRINGS.TOAST_ERROR_BACKGROUND;
                textColor = STRINGS.TOAST_ERROR_TEXT;
                borderColor = STRINGS.TOAST_ERROR_BORDER;
                break;
            case 'warning':
                background = STRINGS.TOAST_WARNING_BACKGROUND;
                textColor = STRINGS.TOAST_WARNING_TEXT;
                borderColor = STRINGS.TOAST_WARNING_BORDER;
                break;
            case 'success':
            default:
                background = STRINGS.TOAST_SUCCESS_BACKGROUND;
                textColor = STRINGS.TOAST_SUCCESS_TEXT;
                borderColor = STRINGS.TOAST_SUCCESS_TEXT;
                break;
        }

        toast.style.cssText = `
            position: fixed;
            bottom: 20px;
            right: 20px;
            background: ${background};
            color: ${textColor};
            padding: 12px 16px;
            border-radius: 6px;
            z-index: 2147483647;
            max-width: 300px;
            box-shadow: 0 4px 12px rgba(0,0,0,0.3);
            font-family: inherit;
            font-size: 13px;
            font-weight: 500;
            border: 1px solid ${borderColor};
        `;
        toast.textContent = message;

        const closeButton = document.createElement('button');
        closeButton.innerHTML = '&times;';
        closeButton.style.cssText = `
            background: none;
            border: none;
            color: ${textColor};
            font-size: 20px;
            cursor: pointer;
            padding: 0 5px;
        `;
        closeButton.onclick = () => document.body.removeChild(toast);
        toast.appendChild(closeButton);

        document.body.appendChild(toast);

        setTimeout(() => {
            if (document.body.contains(toast)) {
                document.body.removeChild(toast);
            }
        }, 5000);
    }

    showErrorNotification() {
        const notification = document.createElement('div');
        notification.className = 'error-notification';
        notification.style.cssText = `
            position: fixed;
            top: 20px;
            right: 20px;
            background: ${STRINGS.BUTTON_HOVER_BACKGROUND};
            color: white;
            padding: 15px;
            border-radius: 5px;
            z-index: 2147483647;
            max-width: 300px;
            box-shadow: 0 4px 8px rgba(0,0,0,0.3);
            font-family: Arial, sans-serif;
            font-size: 14px;
        `;

        const messageDiv = document.createElement('div');
        messageDiv.innerHTML = `
            <div style="font-weight: bold; margin-bottom: 8px;">⚠️ Translation Service Error</div>
            <div style="margin-bottom: 10px;">${this.getProviderName()} has encountered multiple errors and has been temporarily disabled.</div>
            <div style="font-size: 12px; margin-bottom: 10px;">Check your configuration and click the status indicator to re-enable.</div>
            <button onclick="this.parentElement.remove()" style="background: white; color: ${STRINGS.BUTTON_HOVER_BACKGROUND}; border: none; padding: 5px 10px; border-radius: 3px; cursor: pointer;">${STRINGS.UI_DISMISS_BUTTON}</button>
        `;

        const dismissButton = document.createElement('button');
        dismissButton.textContent = STRINGS.UI_DISMISS_BUTTON;
        dismissButton.style.cssText = `
            margin-top: 8px;
            background: white;
            color: ${STRINGS.BUTTON_HOVER_BACKGROUND};
            border: none;
            padding: 5px 10px;
            border-radius: 3px;
            cursor: pointer;
        `;
        dismissButton.onclick = () => document.body.removeChild(notification);

        notification.appendChild(messageDiv);
        notification.appendChild(dismissButton);

        document.body.appendChild(notification);
    }

    showDropdownMessage(message, type) {
        this.showToastMessage(message, type); // Re-route to toast
    }

    getCurrentFormValues() {
        if (!this.statusDropdown) return {};

        // Helper to get value from a selector, providing a fallback
        const getValue = (selector, fallback) => {
            const element = this.statusDropdown.querySelector(selector);
            return element ? element.value : fallback;
        };

        const getSelectedValues = (selector, fallback) => {
            const element = this.statusDropdown.querySelector(selector);
            if (!element || !('selectedOptions' in element)) {
                return fallback;
            }

            return Array.from(element.selectedOptions)
                .map(option => option.value)
                .filter(validateLanguageCode);
        };

        const getChatLanguagesFromTypeahead = (fallback) => {
            const valueInput = this.statusDropdown.querySelector(LOCATORS.CHAT_LANGUAGES_VALUE);
            if (!valueInput || typeof valueInput.value !== 'string') return fallback;
            const codes = valueInput.value.split(',').map(s => s.trim().toLowerCase()).filter(validateLanguageCode);
            return [...new Set(codes)];
        };

        // Source languages are now read-only, so use config values directly
        const sourceLanguages = this.config.SOURCE_LANGUAGES || [];
        const translationProvider = getValue(LOCATORS.PROVIDER_SELECT, this.config.TRANSLATION_PROVIDER);
        const targetLanguage = getValue(LOCATORS.TARGET_LANGUAGE_SELECT, this.config.TARGET_LANGUAGE);
        const rawChatLanguages = getChatLanguagesFromTypeahead(this.config.CHAT_LANGUAGES || []);
        const chatLanguages = translationProvider === 'libretranslate'
            ? this.pruneLibreChatLanguagesForTarget(targetLanguage, rawChatLanguages)
            : rawChatLanguages;

        return {
            translationProvider,
            libreTranslateEndpoint: sanitizeText(getValue(LOCATORS.LIBRE_ENDPOINT_INPUT, this.config.LIBRETRANSLATE_ENDPOINT), 200),
            deepLFreeApiKey: sanitizeText(getValue(LOCATORS.DEEPL_FREE_KEY_INPUT, this.config.DEEPL_FREE_API_KEY), 100),
            deepLPaidApiKey: sanitizeText(getValue(LOCATORS.DEEPL_PAID_KEY_INPUT, this.config.DEEPL_PAID_API_KEY), 100),
            targetLanguage,
            sourceLanguages: sourceLanguages,
            chatLanguages,
            translateAll: this.statusDropdown.querySelector(LOCATORS.TRANSLATE_ALL_CHECKBOX)?.checked ?? this.config.TRANSLATE_ALL ?? false,
            deeplPreserveSlang: true,
            uiLanguage: getValue(LOCATORS.UI_LANGUAGE_SELECT, this.config.UI_LANGUAGE || 'en'),
            originalTextFontSize: getValue(LOCATORS.ORIGINAL_FONT_SIZE_INPUT, this.config.ORIGINAL_TEXT_FONT_SIZE) + 'em',
            originalTextColor: getValue(LOCATORS.ORIGINAL_COLOR_INPUT, this.config.ORIGINAL_TEXT_COLOR),
            translatedTextFontSize: getValue(LOCATORS.TRANSLATED_FONT_SIZE_INPUT, this.config.TRANSLATED_TEXT_FONT_SIZE) + 'em',
            translatedTextColor: getValue(LOCATORS.TRANSLATED_COLOR_INPUT, this.config.TRANSLATED_TEXT_COLOR),
            manualTranslationsOnly: this.statusDropdown.querySelector(LOCATORS.MANUAL_TRANSLATIONS_ONLY_CHECKBOX)?.checked ?? this.config.MANUAL_TRANSLATIONS_ONLY ?? false,
            displayManualTranslateButton: this.statusDropdown.querySelector(LOCATORS.DISPLAY_MANUAL_TRANSLATE_BUTTON_CHECKBOX)?.checked ?? this.config.DISPLAY_MANUAL_TRANSLATE_BUTTON
        };
    }

    hasFormChanged() {
        if (!this.previousTranslationState) {
            debugLog("hasFormChanged: No stored settings");
            return false;
        }

        const currentValues = this.getCurrentFormValues();
        const storedValues = {
            translationProvider: this.config.TRANSLATION_PROVIDER,
            libreTranslateEndpoint: this.config.LIBRETRANSLATE_ENDPOINT,
            deepLFreeApiKey: this.config.DEEPL_FREE_API_KEY,
            deepLPaidApiKey: this.config.DEEPL_PAID_API_KEY,
            targetLanguage: this.config.TARGET_LANGUAGE,
            sourceLanguages: this.config.SOURCE_LANGUAGES,
            chatLanguages: this.config.CHAT_LANGUAGES || [],
            translateAll: this.config.TRANSLATE_ALL ?? false,
            deeplPreserveSlang: this.config.DEEPL_PRESERVE_SLANG ?? false,
            uiLanguage: this.config.UI_LANGUAGE ?? 'en',
            originalTextFontSize: this.config.ORIGINAL_TEXT_FONT_SIZE,
            originalTextColor: this.config.ORIGINAL_TEXT_COLOR,
            translatedTextFontSize: this.config.TRANSLATED_TEXT_FONT_SIZE,
            translatedTextColor: this.config.TRANSLATED_TEXT_COLOR,
            manualTranslationsOnly: this.config.MANUAL_TRANSLATIONS_ONLY ?? false,
            displayManualTranslateButton: this.config.DISPLAY_MANUAL_TRANSLATE_BUTTON
        };

        // Compare all keys
        for (const key of Object.keys(currentValues)) {
            // Special handling for source languages array
            if (key === 'sourceLanguages' || key === 'chatLanguages') {
                const sortedCurrent = [...currentValues[key]].sort();
                const sortedStored = [...(storedValues[key] || [])].sort();
                if (JSON.stringify(sortedCurrent) !== JSON.stringify(sortedStored)) {
                    debugLog(`Form changed due to ${key}:`, sortedCurrent, sortedStored);
                    return true;
                }
            } else if (currentValues[key] !== storedValues[key]) {
                debugLog(`Form changed due to ${key}:`, currentValues[key], '!==', storedValues[key]);
                return true;
            }
        }

        return false;
    }

    validateConfiguration(useFormState = false) {
        const provider = useFormState ? document.querySelector(LOCATORS.PROVIDER_SELECT)?.value : this.config.TRANSLATION_PROVIDER;
        const libreTranslateEndpoint = useFormState ? document.querySelector(LOCATORS.LIBRE_ENDPOINT_INPUT)?.value : this.config.LIBRETRANSLATE_ENDPOINT;
        const deepLFreeApiKey = useFormState ? document.querySelector(LOCATORS.DEEPL_FREE_KEY_INPUT)?.value : this.config.DEEPL_FREE_API_KEY;
        const deepLPaidApiKey = useFormState ? document.querySelector(LOCATORS.DEEPL_PAID_KEY_INPUT)?.value : this.config.DEEPL_PAID_API_KEY;
        const targetLanguage = useFormState ? document.querySelector(LOCATORS.TARGET_LANGUAGE_SELECT)?.value : this.config.TARGET_LANGUAGE;

        const errorMessage = validateConfigurationValues({
            provider,
            libreTranslateEndpoint,
            deepLFreeApiKey,
            deepLPaidApiKey,
            targetLanguage
        });

        if (errorMessage) {
            return errorMessage;
        }

        // Clear configuration errors when validation passes
        this.state?.clearAuthenticationErrors();
        this.state?.clearConfigurationErrors();

        return null;
    }

    validateSourceLanguages(useFormState = false) {
        const provider = useFormState ? document.querySelector(LOCATORS.PROVIDER_SELECT)?.value : this.config.TRANSLATION_PROVIDER;
        let sourceLanguages = this.config.SOURCE_LANGUAGES || [];
        let chatLanguages = this.config.CHAT_LANGUAGES || [];
        let targetLanguage = useFormState ? document.querySelector(LOCATORS.TARGET_LANGUAGE_SELECT)?.value : this.config.TARGET_LANGUAGE;

        if (useFormState) {
            // Source languages are now read-only, so use config values
            sourceLanguages = this.config.SOURCE_LANGUAGES || [];
            const chatLanguagesValueEl = document.querySelector(LOCATORS.CHAT_LANGUAGES_VALUE);
            chatLanguages = chatLanguagesValueEl && typeof chatLanguagesValueEl.value === 'string'
                ? chatLanguagesValueEl.value.split(',').map(s => s.trim().toLowerCase()).filter(validateLanguageCode)
                : (this.config.CHAT_LANGUAGES || []);
            targetLanguage = document.querySelector(LOCATORS.TARGET_LANGUAGE_SELECT)?.value;
        }

        const translateAll = useFormState
            ? (document.querySelector(LOCATORS.TRANSLATE_ALL_CHECKBOX)?.checked ?? this.config.TRANSLATE_ALL ?? false)
            : (this.config.TRANSLATE_ALL ?? false);
        const manualTranslationsOnly = this.isManualTranslationsOnlyEnabled(useFormState);

        const errorMessage = validateSourceLanguageSelection({
            provider,
            targetLanguage,
            chatLanguages,
            translateAll,
            manualTranslationsOnly,
            libreTargetLanguages: this.getLibreTargetLanguageEntries().map(language => language.code),
            libreChatLanguages: this.getLibreChatLanguageEntries(targetLanguage).map(language => language.code),
            chatLanguagesRequiredMessage: this.t('chatLanguagesRequired')
        });

        if (errorMessage) {
            return errorMessage;
        }

        // Clear validation errors when validation passes
        this.state?.clearValidationErrors();
        return null;
    }

    /**
     * Handle translation enabled toggle event
     */
    async handleTranslationEnabledToggle(event) {
        if (!this.state) return;

        const isChecked = event.target.checked;
        if (isChecked) {
            const enabled = this.tryEnableTranslation(true);
            if (!enabled) {
                event.target.checked = false;
                this.showMessage(this.configurationWarningMessage || this.t('invalidConfiguration'), 'warning');
            }
        } else {
            this.clearConfigurationWarning();
            this.state.translationEnabled = false;
        }
        this.updateToggleSwitch();
        this.updateStatusIndicator();
        this.updateDropdownStatusSection();
    }

    /**
     * Update the toggle switch state
     */
    updateToggleSwitch() {
        const toggleSwitch = document.querySelector(LOCATORS.TRANSLATION_TOGGLE_SWITCH);
        if (toggleSwitch && this.state) {
            // Update background color
            toggleSwitch.style.background = this.state.translationEnabled ? STRINGS.TWITCH_PURPLE : STRINGS.BUTTON_BACKGROUND;
            // Update slider position
            const slider = toggleSwitch.querySelector(LOCATORS.TOGGLE_SWITCH_SLIDER);
            if (slider) {
                slider.style.left = this.state.translationEnabled ? '22px' : '2px';
            }
        }
    }

    /**
     * Handle target language change (receives new target language code string).
     * @param {string} newTargetLanguage - New target language code
     */
    handleTargetLanguageChange(newTargetLanguage) {
        if (!newTargetLanguage) return;
        this.config.TARGET_LANGUAGE = newTargetLanguage;

        // Update source languages to exclude the new target language
        this.config.SOURCE_LANGUAGES = this.config.SOURCE_LANGUAGES.filter(lang => lang !== newTargetLanguage);

        // No need to update UI since source languages are now read-only
    }

    /**
     * Update the dropdown status section
     */
    updateDropdownStatusSection() {
        if (!this.statusDropdown) return;

        const statusSection = this.statusDropdown.querySelector(LOCATORS.STATUS_SECTION);
        if (!statusSection) return;

        let errorMessage = '';

        if (this.popupOpen) {
            errorMessage = 'Translation paused while settings open';
        } else if (this.configurationWarningMessage) {
            errorMessage = this.configurationWarningMessage;
        } else if (!this.isTranslationEnabled()) {
            if (this.getCurrentStatus() === this.statusStates.DISABLED) {
                errorMessage = 'Translation disabled due to repeated errors. Click "Test Connection" to re-enable.';
            } else {
                errorMessage = 'Translation disabled';
            }
        } else if (this.getCurrentStatus() === this.statusStates.UNKNOWN) {
            errorMessage = 'Click "Test Connection" to check provider status';
        } else if (this.getCurrentStatus() === this.statusStates.OFFLINE) {
            errorMessage = 'Provider is offline. Check your connection and settings.';
        } else if (this.getCurrentStatus() === this.statusStates.ERROR) {
            const highestPriorityError = this.state?.getHighestPriorityError();
            errorMessage = highestPriorityError ? highestPriorityError.message : 'An error occurred';
        }

        const errorElement = statusSection.querySelector(LOCATORS.ERROR_MESSAGE);
        if (errorElement) {
            if (errorMessage) {
                errorElement.textContent = errorMessage;
                errorElement.style.display = 'block';
            } else {
                errorElement.style.display = 'none';
            }
        }
    }

    /**
     * Toggle dropdown provider settings visibility
     */
    toggleDropdownProviderSettings(selectedProvider = null) {
        if (!this.statusDropdown) return;

        // If no provider specified, get from select element
        if (!selectedProvider) {
            const providerSelect = document.querySelector(LOCATORS.PROVIDER_SELECT);
            if (!providerSelect) return;
            selectedProvider = providerSelect.value;
        }

        const isDeepL = selectedProvider === 'deepl-free' || selectedProvider === 'deepl-paid';

        // Hide all provider settings sections
        const allSettingsSections = this.statusDropdown.querySelectorAll(LOCATORS.PROVIDER_SETTINGS);
        allSettingsSections.forEach(section => {
            section.style.display = 'none';
        });

        this.statusDropdown.querySelectorAll('.deepl-only-section').forEach(section => {
            section.style.display = isDeepL ? 'block' : 'none';
        });

        // Show the selected provider's key section
        if (isDeepL) {
            const selectedSettingsSection = this.statusDropdown.querySelector(`${LOCATORS.PROVIDER_SETTINGS}[data-provider="${selectedProvider}"]`);
            if (selectedSettingsSection) {
                selectedSettingsSection.style.display = 'block';
            }
        }
    }

    /**
 * Apply current config values to UI elements
 * This ensures UI elements match the config state
 */
    applyConfigToUI() {
        if (!this.statusDropdown) return;

        // Update provider select
        const providerSelect = this.statusDropdown.querySelector(LOCATORS.PROVIDER_SELECT);
        if (providerSelect) {
            providerSelect.value = this.config.TRANSLATION_PROVIDER;
        }

        // Update target language select
        const targetLanguageSelect = this.statusDropdown.querySelector(LOCATORS.TARGET_LANGUAGE_SELECT);
        if (targetLanguageSelect) {
            targetLanguageSelect.value = this.config.TARGET_LANGUAGE;
        }

        const translateAllCheckbox = this.statusDropdown.querySelector(LOCATORS.TRANSLATE_ALL_CHECKBOX);
        if (translateAllCheckbox) {
            translateAllCheckbox.checked = !!this.config.TRANSLATE_ALL;
        }
        this.setChatLanguagesSectionDisabled(!!this.config.TRANSLATE_ALL);

        // Update LibreTranslate endpoint
        const libreEndpointInput = this.statusDropdown.querySelector(LOCATORS.LIBRE_ENDPOINT_INPUT);
        if (libreEndpointInput) {
            libreEndpointInput.value = this.config.LIBRETRANSLATE_ENDPOINT;
        }

        // Update DeepL API keys
        const deepLFreeKeyInput = this.statusDropdown.querySelector(LOCATORS.DEEPL_FREE_KEY_INPUT);
        const deepLPaidKeyInput = this.statusDropdown.querySelector(LOCATORS.DEEPL_PAID_KEY_INPUT);

        if (deepLFreeKeyInput) {
            deepLFreeKeyInput.value = this.config.DEEPL_FREE_API_KEY || '';
        }

        if (deepLPaidKeyInput) {
            deepLPaidKeyInput.value = this.config.DEEPL_PAID_API_KEY || '';
        }

        const chatLanguagesValueInput = this.statusDropdown.querySelector(LOCATORS.CHAT_LANGUAGES_VALUE);
        if (chatLanguagesValueInput) {
            chatLanguagesValueInput.value = (this.config.CHAT_LANGUAGES || []).join(',');
        }
        this.refreshChatLanguagesTypeahead();
        const deeplPreserveSlangCheckbox = this.statusDropdown.querySelector(LOCATORS.DEEPL_PRESERVE_SLANG_CHECKBOX);
        if (deeplPreserveSlangCheckbox) {
            deeplPreserveSlangCheckbox.checked = !!this.config.DEEPL_PRESERVE_SLANG;
        }
        const uiLanguageSelect = this.statusDropdown.querySelector(LOCATORS.UI_LANGUAGE_SELECT);
        if (uiLanguageSelect) {
            uiLanguageSelect.value = this.config.UI_LANGUAGE || 'en';
        }

        const manualTranslationsOnlyCheckbox = this.statusDropdown.querySelector(LOCATORS.MANUAL_TRANSLATIONS_ONLY_CHECKBOX);
        if (manualTranslationsOnlyCheckbox) {
            manualTranslationsOnlyCheckbox.checked = !!this.config.MANUAL_TRANSLATIONS_ONLY;
        }

        // Update original text settings
        const originalColorInput = this.statusDropdown.querySelector(LOCATORS.ORIGINAL_COLOR_INPUT);
        const originalFontSlider = this.statusDropdown.querySelector(LOCATORS.ORIGINAL_FONT_SIZE_INPUT);

        if (originalColorInput) {
            originalColorInput.value = this.config.ORIGINAL_TEXT_COLOR;
        }

        if (originalFontSlider) {
            const fontSizeValue = parseFloat(this.config.ORIGINAL_TEXT_FONT_SIZE.replace('em', ''));
            originalFontSlider.value = fontSizeValue;

            // Update the display span
            const parentDiv = originalFontSlider.closest('div');
            if (parentDiv) {
                const displaySpan = parentDiv.querySelector('span[style*="text-align: right"]');
                if (displaySpan) {
                    displaySpan.textContent = this.config.ORIGINAL_TEXT_FONT_SIZE;
                }
            }
        }

        // Update translated text settings
        const translatedColorInput = this.statusDropdown.querySelector(LOCATORS.TRANSLATED_COLOR_INPUT);
        const translatedFontSlider = this.statusDropdown.querySelector(LOCATORS.TRANSLATED_FONT_SIZE_INPUT);

        if (translatedColorInput) {
            translatedColorInput.value = this.config.TRANSLATED_TEXT_COLOR;
        }

        if (translatedFontSlider) {
            const fontSizeValue = parseFloat(this.config.TRANSLATED_TEXT_FONT_SIZE.replace('em', ''));
            translatedFontSlider.value = fontSizeValue;

            // Update the display span
            const parentDiv = translatedFontSlider.closest('div');
            if (parentDiv) {
                const displaySpan = parentDiv.querySelector('span[style*="text-align: right"]');
                if (displaySpan) {
                    displaySpan.textContent = this.config.TRANSLATED_TEXT_FONT_SIZE;
                }
            }
        }

        // Source languages are now read-only, so no need to update
    }

    /**
     * Reset original text settings to default values
     */
    resetOriginalTextSettings() {
        // Set config to default values
        this.config.ORIGINAL_TEXT_COLOR = DEFAULT_CONFIG.ORIGINAL_TEXT_COLOR;
        this.config.ORIGINAL_TEXT_FONT_SIZE = DEFAULT_CONFIG.ORIGINAL_TEXT_FONT_SIZE;

        if (!this.statusDropdown) {
            return;
        }

        // Update UI elements directly
        const colorInput = this.statusDropdown.querySelector(LOCATORS.ORIGINAL_COLOR_INPUT);
        const fontSlider = this.statusDropdown.querySelector(LOCATORS.ORIGINAL_FONT_SIZE_INPUT);

        if (colorInput) {
            colorInput.value = DEFAULT_CONFIG.ORIGINAL_TEXT_COLOR;
        }

        if (fontSlider) {
            const fontSizeValue = parseFloat(DEFAULT_CONFIG.ORIGINAL_TEXT_FONT_SIZE.replace('em', ''));
            fontSlider.value = fontSizeValue;

            // Update the display span
            const parentDiv = fontSlider.closest('div');
            if (parentDiv) {
                const displaySpan = parentDiv.querySelector('span[style*="text-align: right"]');
                if (displaySpan) {
                    displaySpan.textContent = DEFAULT_CONFIG.ORIGINAL_TEXT_FONT_SIZE;
                }
            }
        }

        // Save to storage
        this.saveFormChanges();
    }

    /**
     * Reset translated text settings to default values
     */
    resetTranslatedTextSettings() {
        // Set config to default values
        this.config.TRANSLATED_TEXT_COLOR = DEFAULT_CONFIG.TRANSLATED_TEXT_COLOR;
        this.config.TRANSLATED_TEXT_FONT_SIZE = DEFAULT_CONFIG.TRANSLATED_TEXT_FONT_SIZE;

        if (!this.statusDropdown) {
            return;
        }

        // Update UI elements directly
        const colorInput = this.statusDropdown.querySelector(LOCATORS.TRANSLATED_COLOR_INPUT);
        const fontSlider = this.statusDropdown.querySelector(LOCATORS.TRANSLATED_FONT_SIZE_INPUT);

        if (colorInput) {
            colorInput.value = DEFAULT_CONFIG.TRANSLATED_TEXT_COLOR;
        }

        if (fontSlider) {
            const fontSizeValue = parseFloat(DEFAULT_CONFIG.TRANSLATED_TEXT_FONT_SIZE.replace('em', ''));
            fontSlider.value = fontSizeValue;

            // Update the display span
            const parentDiv = fontSlider.closest('div');
            if (parentDiv) {
                const displaySpan = parentDiv.querySelector('span[style*="text-align: right"]');
                if (displaySpan) {
                    displaySpan.textContent = DEFAULT_CONFIG.TRANSLATED_TEXT_FONT_SIZE;
                }
            }
        }

        // Save to storage
        this.saveFormChanges();
    }

    showTestingState() {
        const testButton = document.querySelector(LOCATORS.TEST_CONNECTION_BUTTON);
        if (testButton) {
            testButton.textContent = this.t('testingButton');
            testButton.disabled = true;
            testButton.style.opacity = '0.7';
        }

        const loadLanguagesButton = document.querySelector(LOCATORS.LOAD_LANGUAGES_BUTTON);
        if (loadLanguagesButton) {
            loadLanguagesButton.textContent = this.t('loadingButton') || this.t('testingButton');
            loadLanguagesButton.disabled = true;
            loadLanguagesButton.style.opacity = '0.7';
        }

        const saveLibreEndpointButton = document.querySelector(LOCATORS.SAVE_LIBRE_ENDPOINT_BUTTON);
        if (saveLibreEndpointButton) {
            saveLibreEndpointButton.disabled = true;
            saveLibreEndpointButton.style.opacity = '0.7';
        }

        // Extension button (status indicator): show buffering/testing state
        if (this.config.SHOW_STATUS_INDICATOR) {
            const indicator = this.createStatusIndicator();
            if (indicator) {
                indicator.style.background = `linear-gradient(135deg, ${STRINGS.TWITCH_PURPLE} 0%, ${STRINGS.TWITCH_PURPLE_DARK} 100%)`;
                indicator.title = 'Testing in progress...';
                const existingDropdown = indicator.querySelector(LOCATORS.TWITCH_TRANSLATOR_DROPDOWN);
                indicator.innerHTML = '';
                indicator.style.display = 'inline-flex';
                indicator.style.alignItems = 'center';
                indicator.style.gap = '2px';
                indicator.style.minWidth = '0';
                indicator.style.padding = '0 4px';
                indicator.style.height = '26px';
                const testingIcon = document.createElement('span');
                testingIcon.className = 'status-icon status-icon--spinning';
                testingIcon.textContent = '⚙️';
                indicator.appendChild(testingIcon);
                const providerMap = { 'LibreTranslate': 'Libre', 'DeepL (Free)': 'DL Free', 'DeepL (Paid)': 'DL Paid' };
                let providerName = this.getProviderName();
                providerName = providerMap[providerName] || providerName;
                const providerContainer = document.createElement('span');
                providerContainer.className = 'provider-name-short';
                providerContainer.title = providerName;
                providerContainer.textContent = providerName;
                providerContainer.style.flex = '1';
                providerContainer.style.textAlign = 'center';
                indicator.appendChild(providerContainer);
                const spacer = document.createElement('span');
                spacer.className = 'status-spacer';
                spacer.textContent = '|';
                spacer.style.margin = '0 2px';
                spacer.style.opacity = '0.5';
                indicator.appendChild(spacer);
                indicator.appendChild(this.createEnableDisableButton());
                if (existingDropdown) indicator.appendChild(existingDropdown);
            }
        }

        this.updateAttentionHighlights();
    }

    hideTestingState() {
        const testButton = document.querySelector(LOCATORS.TEST_CONNECTION_BUTTON);
        if (testButton) {
            testButton.textContent = this.t('testConnectionButton');
            testButton.disabled = false;
            testButton.style.opacity = '1';
        }

        const loadLanguagesButton = document.querySelector(LOCATORS.LOAD_LANGUAGES_BUTTON);
        if (loadLanguagesButton) {
            loadLanguagesButton.textContent = this.t('loadLanguagesButton') || this.t('testConnectionButton');
            loadLanguagesButton.disabled = false;
            loadLanguagesButton.style.opacity = '1';
        }

        const saveLibreEndpointButton = document.querySelector(LOCATORS.SAVE_LIBRE_ENDPOINT_BUTTON);
        if (saveLibreEndpointButton) {
            saveLibreEndpointButton.disabled = false;
            saveLibreEndpointButton.style.opacity = '1';
        }
        this.updateStatusIndicator();
        this.updateDropdownStatusSection();
        this.updateAttentionHighlights();
    }

    // Method to set error notification callback
    setErrorCallback(callback) {
        this.onErrorCallback = callback;
    }

    /**
     * Handle error notifications from the state
     * @param {Object} errorInfo - Error information from state
     */
    handleErrorNotification(errorInfo) {
        const { errorType, errorMessage, consecutiveErrors, maxErrors, isMaxErrorsReached, provider } = errorInfo;

        if (isMaxErrorsReached) {
            // Show special toast for max errors reached
            const providerName = this.getProviderName();
            this.showToastMessage(
                `Translation disabled: ${providerName} has encountered ${maxErrors} consecutive errors. Click the status indicator to re-enable.`,
                'error'
            );
        } else {
            // Show regular error toast
            const providerName = this.getProviderName();
            this.showToastMessage(
                `${providerName} error (${consecutiveErrors}/${maxErrors}): ${errorMessage}`,
                'error'
            );
        }
    }

    /**
     * Handle status change notifications from the state
     * @param {Object} statusInfo - Status information from state
     */
    handleStatusChangeNotification(statusInfo) {
        // Update the status indicator when the state changes
        this.updateStatusIndicator();
    }

    /**
     * Grey out and disable the Chat Languages section when Translate All is on.
     * @param {boolean} disabled - true when Translate All is enabled
     */
    setChatLanguagesSectionDisabled(disabled) {
        const section = this.statusDropdown?.querySelector?.('#chat-languages-section') ?? document.getElementById('chat-languages-section');
        if (!section) return;
        if (disabled) {
            section.classList.add('chat-languages-ignored');
        } else {
            section.classList.remove('chat-languages-ignored');
        }
    }

    hasLibreLanguagesLoaded() {
        return this.getLibreTargetLanguageEntries().length > 0;
    }

    shouldHighlightDeepLConfigurationHeaders() {
        return this.getBlockingConfigurationMessage(true) !== null;
    }

    updateAttentionHighlights() {
        if (!this.statusDropdown?.parentElement) return;

        const loadLanguagesButton = this.statusDropdown.querySelector(LOCATORS.LOAD_LANGUAGES_BUTTON);
        const translateAllLabel = this.statusDropdown.querySelector('#translate-all-label');
        const chatLanguagesLabel = this.statusDropdown.querySelector('#chat-languages-label');

        const shouldHighlightLibreLoad = this.isLibreTranslateProvider() && !this.isTesting && !this.hasLibreLanguagesLoaded();
        loadLanguagesButton?.classList.toggle('tt-attention-pulse', shouldHighlightLibreLoad);

        const shouldHighlightDeepL = this.isDeepLProvider() && !this.isTesting && this.shouldHighlightDeepLConfigurationHeaders();
        translateAllLabel?.classList.toggle('tt-attention-pulse', shouldHighlightDeepL);
        chatLanguagesLabel?.classList.toggle('tt-attention-pulse', shouldHighlightDeepL);
    }
}

(function injectCustomStyles() {
    if (document.getElementById('twitch-translator-custom-styles')) return;
    const style = document.createElement('style');
    style.id = 'twitch-translator-custom-styles';
    style.textContent = `
        #twitch-translator-status {
            display: inline-flex;
            align-items: center;
            gap: 2px;
            min-width: 0;
            padding: 0 4px;
            height: 26px;
        }
        .translation-toggle-btn {
            margin-left: 2px;
            padding: 0 5px;
            border-radius: 4px;
            border: none;
            font-size: 14px;
            font-weight: 600;
            cursor: pointer;
            background: #333;
            color: #fff;
            transition: background 0.2s;
            display: flex;
            align-items: center;
            justify-content: center;
            height: 22px;
        }
        .translation-toggle-btn:hover {
            filter: brightness(1.25);
        }
        .translation-toggle-btn[disabled] {
            opacity: 0.6;
            cursor: not-allowed;
        }
        .status-icon {
            font-size: 14px;
            margin-right: 2px;
            line-height: 1;
        }
        .status-icon--spinning {
            display: inline-block;
            animation: twitch-translator-spin 1s linear infinite;
        }
        .provider-name-short {
            display: inline-block;
            min-width: 0;
            overflow: hidden;
            vertical-align: middle;
            font-size: 12px;
            font-weight: 600;
            text-align: center;
            line-height: 1;
            flex: 1;
        }
        #chat-languages-section.chat-languages-ignored {
            opacity: 0.55;
            pointer-events: none;
        }
        .status-spacer {
            margin: 0 2px;
            opacity: 0.5;
        }
        .tt-field-shell {
            width: 100%;
            max-width: 100%;
            box-sizing: border-box;
        }
        .tt-field-row {
            display: flex;
            align-items: center;
            gap: 8px;
        }
        .tt-style-controls {
            display: flex;
            flex-wrap: wrap;
            align-items: center;
            gap: 8px;
            width: 100%;
            min-width: 0;
            box-sizing: border-box;
        }
        .tt-style-main {
            display: flex;
            align-items: center;
            gap: 6px;
            flex: 1 1 140px;
            min-width: 0;
        }
        .tt-style-slider {
            flex: 1 1 auto;
            width: 100%;
            min-width: 0;
            box-sizing: border-box;
        }
        .tt-style-value {
            flex: 0 0 auto;
            min-width: 32px;
            text-align: right;
        }
        .tt-style-actions {
            display: inline-flex;
            align-items: center;
            gap: 6px;
            flex: 0 0 auto;
            margin-left: auto;
            max-width: 100%;
        }
        .tt-attention-pulse {
            position: relative;
            border-radius: 6px;
            animation: twitch-translator-attention-pulse 2.6s ease-in-out infinite;
        }
        @keyframes twitch-translator-spin {
            from { transform: rotate(0deg); }
            to { transform: rotate(360deg); }
        }
        @keyframes twitch-translator-attention-pulse {
            0%, 100% {
                box-shadow: 0 0 0 0 rgba(255, 159, 28, 0), 0 0 0 0 rgba(255, 159, 28, 0);
            }
            45% {
                box-shadow: 0 0 0 1px rgba(255, 159, 28, 0.38), 0 0 12px 2px rgba(255, 159, 28, 0.16);
            }
            70% {
                box-shadow: 0 0 0 1px rgba(255, 159, 28, 0.18), 0 0 6px 1px rgba(255, 159, 28, 0.08);
            }
        }
    `;
    document.head.appendChild(style);
})(); 
