// Error types for the translation service
export const ERROR_TYPES = {
    // Connection errors
    CONNECTION_FAILED: 'connection_failed',
    TIMEOUT: 'timeout',
    NETWORK_ERROR: 'network_error',

    // Authentication errors
    INVALID_API_KEY: 'invalid_api_key',
    MISSING_API_KEY: 'missing_api_key',
    UNAUTHORIZED: 'unauthorized',

    // Configuration errors
    INVALID_ENDPOINT: 'invalid_endpoint',
    INVALID_LANGUAGE: 'invalid_language',
    MISSING_TARGET_LANGUAGE: 'missing_target_language',
    UNSUPPORTED_LANGUAGE: 'unsupported_language',

    // Service errors
    SERVICE_UNAVAILABLE: 'service_unavailable',
    RATE_LIMITED: 'rate_limited',
    QUOTA_EXCEEDED: 'quota_exceeded',

    // Validation errors
    VALIDATION_ERROR: 'validation_error',
    SOURCE_LANGUAGE_MISMATCH: 'source_language_mismatch',

    // General errors
    UNKNOWN_ERROR: 'unknown_error'
};

// Priority order for error display (lower index = higher priority)
export const ERROR_DISPLAY_PRIORITY = [
    ERROR_TYPES.VALIDATION_ERROR,
    ERROR_TYPES.SOURCE_LANGUAGE_MISMATCH,
    ERROR_TYPES.MISSING_API_KEY,
    ERROR_TYPES.INVALID_API_KEY,
    ERROR_TYPES.MISSING_TARGET_LANGUAGE,
    ERROR_TYPES.INVALID_ENDPOINT,
    ERROR_TYPES.INVALID_LANGUAGE,
    ERROR_TYPES.UNSUPPORTED_LANGUAGE,
    ERROR_TYPES.CONNECTION_FAILED,
    ERROR_TYPES.SERVICE_UNAVAILABLE,
    ERROR_TYPES.RATE_LIMITED,
    ERROR_TYPES.QUOTA_EXCEEDED,
    ERROR_TYPES.TIMEOUT,
    ERROR_TYPES.NETWORK_ERROR,
    ERROR_TYPES.UNKNOWN_ERROR
]; 