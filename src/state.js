import { CONFIG, SELECTORS, STATUS_STATES, PROVIDERS } from './config.js';
import { debugLog } from './utils.js';
import * as api from './api.js';
import { ErrorManager } from './errorManager.js';
import { ERROR_TYPES } from './constants/errorTypes.js';

class TranslationState {
    constructor(config = null) {
        this.translationEnabled = false; // Start disabled by default
        this.currentStatus = STATUS_STATES.UNKNOWN;
        this.usageData = null;
        this.apiStatus = 'unknown'; // Three-state API status: 'unknown', 'success', 'error'

        // Store reference to the config object from UIManager
        this.config = config || CONFIG;

        // Initialize error manager
        this.errorManager = new ErrorManager();
        this.errorManager.setCurrentProvider(this.config.TRANSLATION_PROVIDER);

        // Callback for error notifications (set by UIManager)
        this.onErrorCallback = null;

        // Callback for status changes (set by UIManager)
        this.onStatusChangeCallback = null;

        // --- DEPRECATED / MOVED ---
        // Observers and UI elements are now managed exclusively by UIManager
        this.statusIndicator = null;
        this.statusDropdown = null;
        this.chatObserver = null;

        // This flag is now managed within the DOM module to avoid state complexity
        this.recoveryAttempted = false;
    }

    // Method to set error notification callback
    setErrorCallback(callback) {
        this.onErrorCallback = callback;
    }

    // Method to set status change notification callback
    setStatusChangeCallback(callback) {
        this.onStatusChangeCallback = callback;
    }

    // Method to update config reference (called by UIManager after loading settings)
    updateConfig(config) {
        debugLog('🔄 [STATE] Updating config reference', {
            previousProvider: this.config?.TRANSLATION_PROVIDER,
            nextProvider: config?.TRANSLATION_PROVIDER,
            manualTranslationsOnly: config?.MANUAL_TRANSLATIONS_ONLY
        });
        this.config = config;
        this.errorManager.setCurrentProvider(config.TRANSLATION_PROVIDER);
    }

    /**
     * Reset error state for the current provider
     * This is called when errors are resolved or when manually reset
     */
    resetErrorState() {
        debugLog('Resetting error state');
        const currentProvider = this.config.TRANSLATION_PROVIDER;
        this.errorManager.resetConsecutiveErrors(currentProvider);
        this.errorManager.clearAllErrors(currentProvider);
        this.recoveryAttempted = false;

        // Update status based on current state
        this.updateStatus();
    }

    /**
     * Handle API error - this is the single point of entry for all API errors
     * @param {string} errorType - The type of error from ERROR_TYPES
     * @param {string} errorMessage - Human-readable error message
     * @param {Object} metadata - Additional error metadata
     */
    handleApiError(errorType, errorMessage, metadata = {}) {
        const currentProvider = this.config.TRANSLATION_PROVIDER;

        // Set the error in the error manager
        this.errorManager.setError(currentProvider, errorType, errorMessage, metadata);

        const consecutiveErrors = this.errorManager.getConsecutiveErrorCount(currentProvider);
        debugLog(`❌ API Error (${consecutiveErrors}/${this.config.MAX_CONSECUTIVE_ERRORS}):`, errorType, errorMessage);

        // Update API status to error
        this.apiStatus = 'error';

        // Check if we should disable translation due to too many consecutive errors
        const isMaxErrorsReached = consecutiveErrors >= this.config.MAX_CONSECUTIVE_ERRORS;

        if (isMaxErrorsReached) {
            this.currentStatus = STATUS_STATES.DISABLED;
            this.translationEnabled = false;
            debugLog(`🚫 Translation disabled after ${this.config.MAX_CONSECUTIVE_ERRORS} consecutive errors`);
        } else {
            this.currentStatus = STATUS_STATES.ERROR;
        }

        // Trigger error notification callback if set
        if (this.onErrorCallback) {
            this.onErrorCallback({
                errorType,
                errorMessage,
                consecutiveErrors,
                maxErrors: this.config.MAX_CONSECUTIVE_ERRORS,
                isMaxErrorsReached,
                provider: currentProvider
            });
        }

        // Trigger status change callback if set
        if (this.onStatusChangeCallback) {
            this.onStatusChangeCallback({
                currentStatus: this.currentStatus,
                apiStatus: this.apiStatus,
                translationEnabled: this.translationEnabled
            });
        }
    }

    /**
     * Handle successful API operation - resets error counters for current provider
     * @param {string} operationType - Type of successful operation (e.g., 'translation', 'connection_test')
     */
    handleApiSuccess(operationType = 'translation') {
        const currentProvider = this.config.TRANSLATION_PROVIDER;

        debugLog(`✅ API Success (${operationType}): Resetting error counters for ${currentProvider}`);

        // Reset consecutive error count for current provider
        this.errorManager.resetConsecutiveErrors(currentProvider);

        // Clear connection-related errors on success
        this.errorManager.clearConnectionErrors(currentProvider);

        // Update status to success
        this.apiStatus = 'success';

        // If translation was disabled due to errors, re-enable it
        if (this.currentStatus === STATUS_STATES.DISABLED) {
            this.currentStatus = STATUS_STATES.ONLINE;
            this.translationEnabled = true;
            debugLog(`🔄 Translation re-enabled after successful API operation`);
        } else if (this.currentStatus === STATUS_STATES.ERROR) {
            this.currentStatus = STATUS_STATES.ONLINE;
        }

        // Trigger status change callback if set
        if (this.onStatusChangeCallback) {
            this.onStatusChangeCallback({
                currentStatus: this.currentStatus,
                apiStatus: this.apiStatus,
                translationEnabled: this.translationEnabled
            });
        }
    }

    /**
     * Update status based on current error state and translation enabled state
     */
    updateStatus() {
        const currentProvider = this.config.TRANSLATION_PROVIDER;
        const hasErrors = this.errorManager.hasErrors(currentProvider);
        const consecutiveErrors = this.errorManager.getConsecutiveErrorCount(currentProvider);

        if (!this.translationEnabled) {
            this.currentStatus = STATUS_STATES.USER_DISABLED;
            this.apiStatus = 'unknown';
        } else if (consecutiveErrors >= this.config.MAX_CONSECUTIVE_ERRORS) {
            this.currentStatus = STATUS_STATES.DISABLED;
            this.apiStatus = 'error';
        } else if (hasErrors) {
            this.currentStatus = STATUS_STATES.ERROR;
            this.apiStatus = 'error';
        } else {
            this.currentStatus = STATUS_STATES.ONLINE;
            this.apiStatus = 'success';
        }
    }

    /**
 * Change the current translation provider
 * @param {string} newProvider - The new provider to switch to
 */
    changeProvider(newProvider) {
        debugLog(`🔄 Changing provider from ${this.config.TRANSLATION_PROVIDER} to ${newProvider}`);

        // Update the config's translation provider
        this.config.TRANSLATION_PROVIDER = newProvider;

        // Update the error manager's current provider
        this.errorManager.setCurrentProvider(newProvider);

        // Reset API status to unknown when changing providers
        this.apiStatus = 'unknown';

        // Update status based on new provider's error state
        this.updateStatus();
    }

    // --- Helper delegates required by DOM layer ---
    isDeepLProvider() {
        return api.isDeepLProvider(this.config);
    }

    isLibreTranslateProvider() {
        return api.isLibreTranslateProvider(this.config);
    }

    async detectLanguage(text) {
        return api.detectLanguage(text, this.config);
    }

    async translateText(text, language, options = {}) {
        return api.translateText(text, language, this.config, options);
    }

    getProviderName() {
        const provider = PROVIDERS[this.config.TRANSLATION_PROVIDER];
        return provider ? provider.name : 'Unknown Provider';
    }

    // Error management methods
    setProvider(provider) {
        this.errorManager.setCurrentProvider(provider);
    }

    getCurrentErrors() {
        return this.errorManager.getActiveErrors(this.config.TRANSLATION_PROVIDER);
    }

    getHighestPriorityError() {
        return this.errorManager.getHighestPriorityError(this.config.TRANSLATION_PROVIDER);
    }

    hasErrors() {
        return this.errorManager.hasErrors(this.config.TRANSLATION_PROVIDER);
    }

    clearProviderErrors(provider) {
        this.errorManager.clearAllErrors(provider);
    }

    clearCurrentProviderErrors() {
        this.errorManager.clearAllErrors(this.config.TRANSLATION_PROVIDER);
    }

    clearConnectionErrors() {
        this.errorManager.clearConnectionErrors(this.config.TRANSLATION_PROVIDER);
    }

    clearValidationErrors() {
        this.errorManager.clearValidationErrors(this.config.TRANSLATION_PROVIDER);
    }

    clearAuthenticationErrors() {
        this.errorManager.clearAuthenticationErrors(this.config.TRANSLATION_PROVIDER);
    }

    clearConfigurationErrors() {
        this.errorManager.clearConfigurationErrors(this.config.TRANSLATION_PROVIDER);
    }

    getLastError() {
        const highestPriorityError = this.getHighestPriorityError();
        return highestPriorityError ? highestPriorityError.message : null;
    }

    getConsecutiveErrorCount() {
        return this.errorManager.getConsecutiveErrorCount(this.config.TRANSLATION_PROVIDER);
    }

    /**
     * Get the current API status for UI display
     * @returns {string} - 'unknown', 'success', or 'error'
     */
    getApiStatus() {
        return this.apiStatus;
    }

    /**
     * Check if the current provider has any active errors
     * @returns {boolean}
     */
    hasCurrentProviderErrors() {
        return this.errorManager.hasErrors(this.config.TRANSLATION_PROVIDER);
    }

    /**
     * Get error summary for the current provider
     * @returns {Object} - Error summary object
     */
    getCurrentProviderErrorSummary() {
        const currentProvider = this.config.TRANSLATION_PROVIDER;
        const errorState = this.errorManager.providerErrors.get(currentProvider);

        if (!errorState) {
            return {
                errorCount: 0,
                consecutiveErrors: 0,
                errors: []
            };
        }

        return {
            errorCount: errorState.errors.size,
            consecutiveErrors: errorState.consecutiveErrors,
            errors: Array.from(errorState.errors.values())
        };
    }
}

export { TranslationState }; 
