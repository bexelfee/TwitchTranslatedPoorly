import { ERROR_TYPES, ERROR_DISPLAY_PRIORITY } from './constants/errorTypes.js';
import { debugLog } from './utils.js';

class ErrorManager {
    constructor() {
        this.providerErrors = new Map(); // provider -> ErrorState
        this.currentProvider = null;
    }

    setCurrentProvider(provider) {
        this.currentProvider = provider;
        debugLog(`ErrorManager: Set current provider to ${provider}`);
    }

    createErrorState() {
        return {
            errors: new Map(), // errorType -> ErrorInfo
            consecutiveErrors: 0,
            lastErrorTime: null
        };
    }

    getCurrentProviderErrors() {
        if (!this.currentProvider) {
            debugLog('ErrorManager: No current provider set');
            return this.createErrorState();
        }
        return this.providerErrors.get(this.currentProvider) || this.createErrorState();
    }

    setError(provider, errorType, message, metadata = {}) {
        if (!this.providerErrors.has(provider)) {
            this.providerErrors.set(provider, this.createErrorState());
        }

        const errorState = this.providerErrors.get(provider);
        errorState.errors.set(errorType, {
            type: errorType,
            message,
            timestamp: Date.now(),
            metadata
        });

        errorState.lastErrorTime = Date.now();
        errorState.consecutiveErrors++;

        debugLog(`ErrorManager: Set error for ${provider} - ${errorType}: ${message}`);
    }

    clearError(provider, errorType) {
        const errorState = this.providerErrors.get(provider);
        if (errorState && errorState.errors.has(errorType)) {
            errorState.errors.delete(errorType);
            debugLog(`ErrorManager: Cleared error ${errorType} for ${provider}`);
        }
    }

    clearAllErrors(provider) {
        if (this.providerErrors.has(provider)) {
            this.providerErrors.delete(provider);
            debugLog(`ErrorManager: Cleared all errors for ${provider}`);
        }
    }

    hasErrors(provider) {
        const errorState = this.providerErrors.get(provider);
        return errorState ? errorState.errors.size > 0 : false;
    }

    getActiveErrors(provider) {
        const errorState = this.providerErrors.get(provider);
        if (!errorState) return [];

        return Array.from(errorState.errors.values());
    }

    getHighestPriorityError(provider) {
        const errors = this.getActiveErrors(provider);
        if (errors.length === 0) return null;

        // Sort by priority (lower index = higher priority)
        errors.sort((a, b) => {
            const aIndex = ERROR_DISPLAY_PRIORITY.indexOf(a.type);
            const bIndex = ERROR_DISPLAY_PRIORITY.indexOf(b.type);

            // If error type not in priority list, put it at the end
            const aPriority = aIndex === -1 ? ERROR_DISPLAY_PRIORITY.length : aIndex;
            const bPriority = bIndex === -1 ? ERROR_DISPLAY_PRIORITY.length : bIndex;

            return aPriority - bPriority;
        });

        return errors[0];
    }

    getConsecutiveErrorCount(provider) {
        const errorState = this.providerErrors.get(provider);
        return errorState ? errorState.consecutiveErrors : 0;
    }

    resetConsecutiveErrors(provider) {
        const errorState = this.providerErrors.get(provider);
        if (errorState) {
            errorState.consecutiveErrors = 0;
            debugLog(`ErrorManager: Reset consecutive errors for ${provider}`);
        }
    }

    // Clear errors that should be automatically cleared when conditions improve
    clearConnectionErrors(provider) {
        this.clearError(provider, ERROR_TYPES.CONNECTION_FAILED);
        this.clearError(provider, ERROR_TYPES.TIMEOUT);
        this.clearError(provider, ERROR_TYPES.NETWORK_ERROR);
        this.clearError(provider, ERROR_TYPES.SERVICE_UNAVAILABLE);
    }

    clearValidationErrors(provider) {
        this.clearError(provider, ERROR_TYPES.VALIDATION_ERROR);
        this.clearError(provider, ERROR_TYPES.SOURCE_LANGUAGE_MISMATCH);
    }

    clearAuthenticationErrors(provider) {
        this.clearError(provider, ERROR_TYPES.INVALID_API_KEY);
        this.clearError(provider, ERROR_TYPES.MISSING_API_KEY);
        this.clearError(provider, ERROR_TYPES.UNAUTHORIZED);
    }

    clearConfigurationErrors(provider) {
        this.clearError(provider, ERROR_TYPES.INVALID_ENDPOINT);
        this.clearError(provider, ERROR_TYPES.INVALID_LANGUAGE);
        this.clearError(provider, ERROR_TYPES.MISSING_TARGET_LANGUAGE);
        this.clearError(provider, ERROR_TYPES.UNSUPPORTED_LANGUAGE);
    }

    // Get all providers that have errors
    getProvidersWithErrors() {
        return Array.from(this.providerErrors.keys()).filter(provider =>
            this.hasErrors(provider)
        );
    }

    // Get summary of all errors across providers
    getAllErrorsSummary() {
        const summary = {};
        for (const [provider, errorState] of this.providerErrors) {
            summary[provider] = {
                errorCount: errorState.errors.size,
                consecutiveErrors: errorState.consecutiveErrors,
                errors: Array.from(errorState.errors.values())
            };
        }
        return summary;
    }
}

export { ErrorManager }; 