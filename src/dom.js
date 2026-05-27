import { CONFIG, SELECTORS, STATUS_STATES } from './config.js';
import { debugLog, sanitizeText, escapeHtml, validateLanguageCode } from './utils.js';
import { LANGUAGE_NAMES } from './ui/constants.js';
import { getUiMessages } from './ui/i18n.js';
import { LOCATORS } from './constants/locators.js';
import { manageCacheSize, addToCache, cleanupCache, cleanupRecentMessages, parseTranslationResult, shouldSkipTranslation, createTruncatedText, formatTranslationText } from './dom/pure.js';
import {
    extractAllTextFragments,
    isEmoteOnlyMessage,
    extractReplyContentOnly,
    extractReplyContext,
    extractAllContentInOrder,
    findMessageContainer,
    resolveMessageContext
} from './dom/messageContent.js';

// Track pending scroll operations to avoid multiple rapid scrolls
let pendingScrollTimeout = null;
let accumulatedScrollDistance = 0;

const PRESERVED_TOKEN_PREFIX = 'TTX';
const PRESERVED_TOKEN_PATTERN = /TTX(?:[A-Z0-9]{6})?(?:EM|LK|MN)\d+X/g;

function isPreservedToken(text) {
    return typeof text === 'string' && new RegExp(`^${PRESERVED_TOKEN_PATTERN.source}$`).test(text);
}

function stripPreservedTokens(text) {
    if (typeof text !== 'string') return '';
    return text.replace(PRESERVED_TOKEN_PATTERN, ' ').replace(/\s+/g, ' ').trim();
}

function isManualTranslationsOnly(config = CONFIG) {
    if (typeof config?.MANUAL_TRANSLATIONS_ONLY === 'boolean') {
        return config.MANUAL_TRANSLATIONS_ONLY;
    }

    if (typeof config?.AUTO_TRANSLATE === 'boolean') {
        return !config.AUTO_TRANSLATE;
    }

    return false;
}

function shouldAutoTranslateMessage(state, config = CONFIG) {
    if (isManualTranslationsOnly(config)) {
        return false;
    }

    return true;
}

function getDomMessages(config = CONFIG) {
    return getUiMessages(config?.UI_LANGUAGE || 'en');
}

function shouldSkipAutomaticDeepLAmbiguousShortMessage(messageText, state, options = {}) {
    if (options.manualOverride === true || !state.isDeepLProvider()) {
        return false;
    }

    const normalized = typeof messageText === 'string' ? messageText.trim() : '';
    if (!normalized) {
        return false;
    }

    return /^[A-Z]{3,8}[!?]*$/.test(normalized);
}

async function translateLibreMessageSegments(messageText, detectedLanguage, state, replyContext) {
    const parts = messageText.split(new RegExp(`(${PRESERVED_TOKEN_PATTERN.source})`, 'g'));
    const translatedParts = [];

    for (const part of parts) {
        if (!part) continue;

        if (isPreservedToken(part) || !part.trim()) {
            translatedParts.push(part);
            continue;
        }

        const leadingWhitespace = part.match(/^\s*/)?.[0] || '';
        const trailingWhitespace = part.match(/\s*$/)?.[0] || '';
        const coreText = part.trim();

        if (!coreText) {
            translatedParts.push(part);
            continue;
        }

        const translationResult = await state.translateText(coreText, detectedLanguage, {
            context: replyContext,
            allowDisallowedDetectedLanguage: false
        });

        if (!translationResult || translationResult.error || translationResult.skipped) {
            return translationResult;
        }

        const parsedResult = parseTranslationResult(translationResult, false);
        if (!parsedResult) {
            return { error: 'Unexpected translation result format', errorType: 'validation_error' };
        }

        translatedParts.push(`${leadingWhitespace}${parsedResult.translatedText}${trailingWhitespace}`);
    }

    return {
        translatedText: translatedParts.join(''),
        detectedLanguage,
        error: null
    };
}

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

function findManualTranslateButtonAnchor(messageNode, messageContainer) {
    const username = messageNode.querySelector(
        '.chat-line__username, [data-a-target="chat-message-username"], .username, .chat-author__display-name'
    );

    if (username?.parentElement) {
        return {
            host: username.parentElement,
            insertBefore: username
        };
    }

    const fallbackHost = messageContainer || findMessageContainer(messageNode);
    return {
        host: fallbackHost,
        insertBefore: fallbackHost?.firstChild || null
    };
}

function setManualTranslateButtonLoadingState(button, isLoading, config = CONFIG) {
    const messages = getDomMessages(config);
    if (!button) {
        return;
    }

    if (!isLoading) {
        if (button._spinnerAnimation) {
            button._spinnerAnimation.cancel();
            button._spinnerAnimation = null;
        }

        button.disabled = false;
        button.dataset.loading = 'false';
        button.title = messages.manualTranslateButtonLabel;
        button.setAttribute('aria-label', messages.manualTranslateButtonLabel);
        renderManualTranslateButtonIcon(button);
        button.style.cursor = 'pointer';
        button.style.color = '#9147ff';
        button.style.pointerEvents = 'auto';
        return;
    }

    button.disabled = true;
    button.dataset.loading = 'true';
    button.title = messages.manualTranslateButtonLoadingLabel;
    button.setAttribute('aria-label', messages.manualTranslateButtonLoadingLabel);
    button.style.cursor = 'progress';
    button.style.color = '#9147ff';
    button.innerHTML = '';

    const spinner = document.createElement('span');
    spinner.setAttribute('aria-hidden', 'true');
    spinner.style.cssText = `
        display: inline-block;
        width: 12px;
        height: 12px;
        border: 2px solid rgba(145, 71, 255, 0.25);
        border-top-color: #9147ff;
        border-radius: 50%;
        box-sizing: border-box;
    `;

    button.appendChild(spinner);

    if (typeof spinner.animate === 'function') {
        button._spinnerAnimation = spinner.animate(
            [
                { transform: 'rotate(0deg)' },
                { transform: 'rotate(360deg)' }
            ],
            {
                duration: 700,
                iterations: Infinity
            }
        );
    } else {
        button._spinnerAnimation = null;
    }
}

function setManualTranslateButtonSuccessState(button, config = CONFIG) {
    const messages = getDomMessages(config);
    if (!button) {
        return;
    }

    if (button._spinnerAnimation) {
        button._spinnerAnimation.cancel();
        button._spinnerAnimation = null;
    }

    button.disabled = true;
    button.dataset.loading = 'false';
    button.dataset.translationChecked = 'true';
    renderManualTranslateButtonIcon(button);
    button.title = messages.manualTranslateButtonSuccessLabel;
    button.setAttribute('aria-label', messages.manualTranslateButtonSuccessLabel);
    button.style.cursor = 'default';
    button.style.color = '#44aa44';
    button.style.pointerEvents = 'none';
}

function renderManualTranslateButtonIcon(button) {
    if (!button) {
        return;
    }

    button.innerHTML = `
        <svg aria-hidden="true" viewBox="0 0 16 16" width="12" height="12" focusable="false">
            <path
                fill="none"
                stroke="currentColor"
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="1.4"
                d="M8 1.5a6.5 6.5 0 1 0 0 13a6.5 6.5 0 0 0 0-13Zm0 0c1.65 1.7 2.5 4.08 2.5 6.5S9.65 12.8 8 14.5m0-13C6.35 3.2 5.5 5.58 5.5 8s.85 4.8 2.5 6.5M1.5 8h13M3.1 4.3h9.8M3.1 11.7h9.8"
            />
        </svg>
    `;
}

/**
 * Detects URLs in text and converts them to clickable links
 * @param {string} text - The text to process
 * @returns {DocumentFragment} - A document fragment with clickable links
 */
function createTextWithClickableLinks(text) {
    const fragment = document.createDocumentFragment();

    // Simple URL regex pattern
    const urlRegex = /(https?:\/\/[^\s]+)/g;
    let lastIndex = 0;
    let match;

    while ((match = urlRegex.exec(text)) !== null) {
        // Add text before the URL
        if (match.index > lastIndex) {
            const textNode = document.createTextNode(text.substring(lastIndex, match.index));
            fragment.appendChild(textNode);
        }

        // Create clickable link
        const link = document.createElement('a');
        link.href = match[0];
        link.textContent = match[0];
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.style.color = '#0066cc'; // Traditional hyperlink blue color
        link.style.textDecoration = 'underline';
        link.style.cursor = 'pointer';

        fragment.appendChild(link);
        lastIndex = match.index + match[0].length;
    }

    // Add remaining text after the last URL
    if (lastIndex < text.length) {
        const textNode = document.createTextNode(text.substring(lastIndex));
        fragment.appendChild(textNode);
    }

    return fragment;
}

/**
 * Creates a document fragment with clickable links and emote elements
 * @param {string} text - The text to process
 * @param {Array} originalEmotes - Array of original emote elements from the message
 * @returns {DocumentFragment} - A document fragment with clickable links and emotes
 */
function createTextWithClickableLinksAndEmotes(text, originalEmotes = []) {
    const fragment = document.createDocumentFragment();

    // Create a map of emote names to their original elements for easy lookup
    const emoteMap = new Map();
    originalEmotes.forEach(emote => {
        const altText = emote.alt || emote.textContent;
        if (altText) {
            emoteMap.set(altText, emote);
        }
    });

    // Simple URL regex pattern
    const urlRegex = /(https?:\/\/[^\s]+)/g;
    let lastIndex = 0;
    let match;

    while ((match = urlRegex.exec(text)) !== null) {
        // Add text before the URL
        if (match.index > lastIndex) {
            const textBefore = text.substring(lastIndex, match.index);
            const textFragment = createTextWithEmotes(textBefore, emoteMap);
            fragment.appendChild(textFragment);
        }

        // Create clickable link
        const link = document.createElement('a');
        link.href = match[0];
        link.textContent = match[0];
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.style.color = '#0066cc'; // Traditional hyperlink blue color
        link.style.textDecoration = 'underline';
        link.style.cursor = 'pointer';

        fragment.appendChild(link);
        lastIndex = match.index + match[0].length;
    }

    // Add remaining text after the last URL
    if (lastIndex < text.length) {
        const remainingText = text.substring(lastIndex);
        const textFragment = createTextWithEmotes(remainingText, emoteMap);
        fragment.appendChild(textFragment);
    }

    return fragment;
}

/**
 * Helper function to create text with emote elements
 * @param {string} text - The text to process
 * @param {Map} emoteMap - Map of emote names to original emote elements
 * @returns {DocumentFragment} - A document fragment with emotes
 */
function createTextWithEmotes(text, emoteMap) {
    const fragment = document.createDocumentFragment();

    // Split text by spaces to find potential emote names
    const words = text.split(/(\s+)/);

    for (const word of words) {
        if (word.trim() === '') {
            // Preserve whitespace
            fragment.appendChild(document.createTextNode(word));
        } else if (emoteMap.has(word)) {
            // This word matches an emote, create the emote element
            const originalEmote = emoteMap.get(word);
            const emoteClone = originalEmote.cloneNode(true);

            // Ensure the emote has proper styling
            emoteClone.style.verticalAlign = 'middle';
            emoteClone.style.margin = '0 1px';

            fragment.appendChild(emoteClone);
        } else {
            // Regular text
            fragment.appendChild(document.createTextNode(word));
        }
    }

    return fragment;
}

/**
 * Replaces index markers in translated text with original elements
 * @param {string} translatedText - The translated text with index markers
 * @param {Array} preservedElements - Array of preserved elements with their indices
 * @returns {DocumentFragment} - A document fragment with text and elements
 */
function replaceIndexMarkersWithElements(translatedText, preservedElements) {
    const fragment = document.createDocumentFragment();
    const safeText = typeof translatedText === 'string' ? translatedText : '';

    // Create a map for quick lookup
    const tokenMap = new Map();
    const legacyIndexMap = new Map();
    preservedElements.forEach(item => {
        if (item.token) {
            tokenMap.set(item.token, item);
        }
        legacyIndexMap.set(item.index, item);
    });

    // Keep backwards compatibility with older cached translations that still contain |*0*| markers.
    const normalizedText = safeText.replace(/\|\*+\s*(\d+)\s*\*+\|/g, '|*$1*|');

    // Split the text by preserved tokens and legacy markers, but preserve the matched placeholders in the result.
    const placeholderPattern = new RegExp(`(${PRESERVED_TOKEN_PATTERN.source}|\\|\\*\\d+\\*\\|)`, 'g');
    const parts = normalizedText.split(placeholderPattern);

    for (const part of parts) {
        const preservedItem = tokenMap.get(part) || (() => {
            const legacyMatch = part.match(/\|\*(\d+)\*\|/);
            if (!legacyMatch) return null;
            return legacyIndexMap.get(parseInt(legacyMatch[1], 10)) || null;
        })();
        if (preservedItem) {
            if (preservedItem.type === 'link') {
                // Create a new link element with the original properties
                const link = document.createElement('a');
                link.href = preservedItem.element.href;
                link.textContent = preservedItem.element.textContent;
                link.target = preservedItem.element.target || '_blank';
                link.rel = preservedItem.element.rel || 'noopener noreferrer';
                link.style.color = '#0066cc'; // Traditional hyperlink blue color
                link.style.textDecoration = 'underline';
                link.style.cursor = 'pointer';
                fragment.appendChild(link);
            } else if (preservedItem.type === 'emote') {
                // Clone the original emote element
                const emoteClone = preservedItem.element.cloneNode(true);
                fragment.appendChild(emoteClone);
            } else if (preservedItem.type === 'mention') {
                // Clone the original mention element
                const mentionClone = preservedItem.element.cloneNode(true);
                fragment.appendChild(mentionClone);
            }
        } else {
            // This is regular text - preserve whitespace
            fragment.appendChild(document.createTextNode(part));
        }
    }

    return fragment;
}

// ============================================================================
// UTILITY FUNCTIONS
// ============================================================================

/**
 * Creates a safe hash that can handle Unicode characters
 * @param {string} input - The string to hash
 * @returns {string} - A base64-like hash string
 */
function createSafeHash(input) {
    // Handle empty string case
    if (!input || input.length === 0) {
        return 'empty';
    }

    try {
        // First try to encode as UTF-8, then convert to base64
        const encoder = new TextEncoder();
        const data = encoder.encode(input);
        return btoa(String.fromCharCode(...data));
    } catch (error) {
        // Fallback: use a simple hash for non-UTF-8 characters
        let hash = 0;
        for (let i = 0; i < input.length; i++) {
            const char = input.charCodeAt(i);
            hash = ((hash << 5) - hash) + char;
            hash = hash & hash; // Convert to 32-bit integer
        }
        return Math.abs(hash).toString(36);
    }
}

function isMessageNodeStillCurrent(messageNode, expectedMessageText, expectedMessageHash = null) {
    if (!messageNode || !expectedMessageText) {
        return false;
    }

    if (expectedMessageHash && messageNode.dataset.messageHash !== expectedMessageHash) {
        return false;
    }

    const currentContext = resolveMessageContext(messageNode);
    const currentMessageText = currentContext?.extractionResult?.content;
    return currentMessageText === expectedMessageText;
}

// ============================================================================
// PURE FUNCTIONS are now located in './dom/pure.js'.
// This keeps this module focused on DOM side effects.
// ============================================================================

/**
 * Creates a unified display of the original message with proper truncation
 * This preserves the original DOM structure but shows it as a single element
 */
function createUnifiedOriginalDisplay(messageNode, originalText, config = CONFIG, extractionResult = null) {
    const nodeId = Math.random().toString(36).substr(2, 9);
    debugLog(`🎨 [${nodeId}] Creating unified original display for: "${originalText.substring(0, 50)}"`);

    // Find the actual message container (the message body that contains text fragments and emotes)
    const messageContainer = findMessageContainer(messageNode);
    if (!messageContainer) {
        debugLog(`⚠️ [${nodeId}] No message container found, using original text`);
        // Fallback to using the original text without preserved elements
        const { shouldTruncate, truncated } = createTruncatedText(originalText, config.ORIGINAL_TEXT_TRUNCATE_LENGTH);

        const originalContainer = document.createElement('div');
        originalContainer.className = 'unified-original-message';
        originalContainer.setAttribute('data-twitch-translate-element', 'true');
        originalContainer.setAttribute('data-original-full-text', originalText);
        originalContainer.setAttribute('data-original-truncated', truncated);
        originalContainer.setAttribute('data-is-expanded', shouldTruncate ? 'false' : 'true');

        if (shouldTruncate) {
            originalContainer.textContent = truncated;
            originalContainer.style.textDecoration = 'underline dotted';
            originalContainer.style.cursor = 'pointer';
            originalContainer.style.opacity = '0.7';
            originalContainer.style.color = config.ORIGINAL_TEXT_COLOR;
            originalContainer.style.fontSize = config.ORIGINAL_TEXT_FONT_SIZE;
            originalContainer.style.marginBottom = '4px';
            setupTextTruncation(originalContainer, originalText, shouldTruncate, truncated, config);
        } else {
            originalContainer.textContent = originalText;
            originalContainer.style.opacity = '0.7';
            originalContainer.style.color = config.ORIGINAL_TEXT_COLOR;
            originalContainer.style.fontSize = config.ORIGINAL_TEXT_FONT_SIZE;
            originalContainer.style.marginBottom = '4px';
        }

        return originalContainer;
    }

    // Use the new extraction method to get the full content and preserved elements
    const { content: fullContent, preservedElements } = extractionResult || extractAllContentInOrder(messageContainer) || { content: originalText, preservedElements: [] };

    // Build a text string that includes preserved elements (like mentions) for truncation
    const fullFragment = replaceIndexMarkersWithElements(fullContent, preservedElements);
    const fullText = fullFragment.textContent || fullContent;

    // Create truncated version including mentions so the @ shows in truncated original
    const { shouldTruncate, truncated } = createTruncatedText(fullText, config.ORIGINAL_TEXT_TRUNCATE_LENGTH);
    debugLog(`🔧 [createUnifiedOriginalDisplay] Should truncate: ${shouldTruncate}, truncated: "${truncated}"`);

    // Create the original container
    const originalContainer = document.createElement('div');
    originalContainer.className = 'unified-original-message';
    originalContainer.setAttribute('data-twitch-translate-element', 'true');
    originalContainer.setAttribute('data-original-full-text', fullText);
    originalContainer.setAttribute('data-original-full-text-with-markers', fullContent);
    originalContainer.setAttribute('data-original-truncated', truncated);
    originalContainer.setAttribute('data-is-expanded', shouldTruncate ? 'false' : 'true');

    if (shouldTruncate) {
        // For truncated display, use the simple truncated text approach
        originalContainer.textContent = truncated;
        originalContainer.style.textDecoration = 'underline dotted';
        originalContainer.style.cursor = 'pointer';
        originalContainer.style.opacity = '0.7';
        originalContainer.style.color = config.ORIGINAL_TEXT_COLOR;
        originalContainer.style.fontSize = config.ORIGINAL_TEXT_FONT_SIZE;
        originalContainer.style.marginBottom = '4px';

        // Store preserved elements for the click handler
        originalContainer.preservedElements = preservedElements;
        originalContainer.dataset.originalFullWithMarkers = fullContent;

        // Setup click handler to expand
        setupTextTruncation(originalContainer, fullText, shouldTruncate, truncated, config);
    } else {
        // Show full text including mentions as plain text
        originalContainer.textContent = fullText;
        originalContainer.style.opacity = '0.7';
        originalContainer.style.color = config.ORIGINAL_TEXT_COLOR;
        originalContainer.style.fontSize = config.ORIGINAL_TEXT_FONT_SIZE;
        originalContainer.style.marginBottom = '4px';
    }

    debugLog(`🎨 [${nodeId}] Unified original display created successfully`);
    return originalContainer;
}

// ============================================================================
// SCROLL MANAGEMENT
// ============================================================================

function scrollChatDown(scrollDistance, config = CONFIG) {
    // Use config's default if scrollDistance not provided
    if (scrollDistance === undefined) {
        scrollDistance = config.CHAT_SCROLL_DISTANCE;
    }

    try {
        const scrollableArea = document.querySelector(SELECTORS.CHAT_SCROLLABLE_AREA);
        if (scrollableArea) {
            scrollableArea.scrollTop += scrollDistance;
            debugLog(`📜 Scrolled chat down by ${scrollDistance}px`);
        } else {
            debugLog('❌ Chat scrollable area not found for scrolling');
        }
    } catch (error) {
        debugLog('❌ Error scrolling chat:', error);
    }
}

function debouncedScrollChatDown(additionalDistance, config = CONFIG) {
    // Cancel any pending scroll operation
    if (pendingScrollTimeout) {
        clearTimeout(pendingScrollTimeout);
        debugLog(`⏳ Cancelled pending scroll, adding ${additionalDistance}px to accumulated distance`);
    }

    // Add to accumulated distance
    accumulatedScrollDistance += additionalDistance;
    debugLog(`📊 Accumulated scroll distance: ${accumulatedScrollDistance}px`);

    // Set new timeout with the configured delay
    pendingScrollTimeout = setTimeout(() => {
        debugLog(`🎯 Executing final scroll of ${accumulatedScrollDistance}px after ${config.CHAT_SCROLL_DELAY}ms delay`);
        scrollChatDown(accumulatedScrollDistance, config);

        // Reset for next time
        accumulatedScrollDistance = 0;
        pendingScrollTimeout = null;
    }, config.CHAT_SCROLL_DELAY);
}

// ============================================================================
// UI COMPONENTS
// ============================================================================

function createTranslationElement(translatedText, detectedLanguage, config = CONFIG) {
    const translationElement = document.createElement('div');
    // Keep both historical and current class names for existing translated message styling.
    translationElement.className = 'twitch-translator-translation translation-text';
    // Mark this as our translation element to prevent infinite loops
    translationElement.dataset.twitchTranslateElement = 'true';

    // Format text with language code prefix if we have a detected language
    const formattedText = formatTranslationText(translatedText, detectedLanguage);
    const textFragment = createTextWithClickableLinks(formattedText);
    translationElement.appendChild(textFragment);

    translationElement.style.cssText = `
        color: ${config.TRANSLATED_TEXT_COLOR};
        font-size: ${config.TRANSLATED_TEXT_FONT_SIZE};
    `;

    return translationElement;
}

function createManualTranslateButton(messageNode, state, messageContext = null, config = CONFIG) {
    // Don't add button if already has one or is translated
    if (!config.DISPLAY_MANUAL_TRANSLATE_BUTTON ||
        messageNode.querySelector(LOCATORS.MANUAL_TRANSLATE_BUTTON) ||
        messageNode.dataset.isTranslated) {
        debugLog('🔇 Manual translate button already exists or message already translated');
        return null;
    }

    debugLog('🔧 Adding manual translate button to message:', messageNode);

    const { messageContainer, extractionResult } = resolveMessageContext(messageNode, messageContext);
    debugLog('🔧 Message container found:', messageContainer);
    debugLog('🔧 Using locator:', LOCATORS.CHAT_MESSAGE_BODY);
    if (!messageContainer) {
        debugLog('⚠️ No message container found for manual translate button');
        debugLog('⚠️ Available elements in message:', messageNode.querySelectorAll('*'));
        return null;
    }

    // Check if there's actually text content to translate
    const messageContent = extractionResult?.content;
    if (!messageContent || messageContent.trim().length === 0) {
        debugLog('⚠️ No text content found for manual translate button');
        return null;
    }

    const button = document.createElement('button');
    button.className = 'manual-translate-btn';
    button.type = 'button';
    renderManualTranslateButtonIcon(button);
    button.title = getDomMessages(config).manualTranslateButtonLabel;
    button.setAttribute('aria-label', getDomMessages(config).manualTranslateButtonLabel);
    // Mark this as our translation element to prevent infinite loops
    button.dataset.twitchTranslateElement = 'true';

    const { host, insertBefore } = findManualTranslateButtonAnchor(messageNode, messageContainer);
    if (!host) {
        debugLog('⚠️ No anchor found for manual translate button');
        return null;
    }

    button.style.cssText = `
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 18px;
        height: 18px;
        padding: 0;
        margin-right: 6px;
        background: transparent;
        color: #9147ff;
        border: none;
        border-radius: 50%;
        cursor: pointer;
        font-size: 12px;
        line-height: 1;
        opacity: 1;
        vertical-align: middle;
        flex-shrink: 0;
    `;

    setupButtonEventHandlers(button, host, messageNode, state, { config });

    if (insertBefore) {
        host.insertBefore(button, insertBefore);
    } else {
        host.appendChild(button);
    }
    debugLog('✅ Manual translate button successfully added to message');

    return button;
}

function setupButtonEventHandlers(button, hoverContainer, messageNode, state, options = {}) {
    const config = options.config || CONFIG;
    // Handle click
    button.addEventListener('click', async (e) => {
        e.preventDefault();
        e.stopPropagation();
        setManualTranslateButtonLoadingState(button, true, config);

        try {
            await manualTranslateMessage(messageNode, state, config);

            if (messageNode.dataset.isTranslated === 'true') {
                button.remove();
                return;
            }

            setManualTranslateButtonSuccessState(button, config);
        } catch (error) {
            debugLog('❌ Manual translation failed:', error);
            setManualTranslateButtonLoadingState(button, false, config);
        }
    });
}

function setupTextTruncation(originalTextNode, originalText, shouldTruncate, truncatedText, config = CONFIG) {
    if (shouldTruncate) {
        // Add data attributes to track state
        originalTextNode.dataset.originalFull = originalText;
        originalTextNode.dataset.originalTruncated = truncatedText;
        originalTextNode.dataset.isExpanded = 'false';

        // Set cursor style for clickable truncated text
        originalTextNode.style.cursor = 'pointer';

        // Add click handler for expand/collapse
        originalTextNode.addEventListener('click', function (e) {
            e.preventDefault();
            e.stopPropagation();

            const isExpanded = this.dataset.isExpanded === 'true';
            debugLog(`🔍 [EXPAND] Click event on expandable element, current state: ${isExpanded}`);

            if (isExpanded) {
                // Collapse: show truncated text
                debugLog(`🔍 [EXPAND] Collapsing element`);
                this.innerHTML = '';
                // The truncated text is already plain text without markers, so just set it
                this.textContent = this.dataset.originalTruncated;
                this.dataset.isExpanded = 'false';
            } else {
                // Expand: show full text with preserved elements
                debugLog(`🔍 [EXPAND] Expanding element`);
                this.innerHTML = '';
                if (this.preservedElements && this.preservedElements.length > 0) {
                    // We need to reconstruct the full content with elements
                    // Get the original content with markers from the preserved elements
                    const originalContentWithMarkers = this.dataset.originalFullWithMarkers || this.dataset.originalFull;
                    const fullFragment = replaceIndexMarkersWithElements(originalContentWithMarkers, this.preservedElements);
                    this.appendChild(fullFragment);
                } else {
                    // No preserved elements, just show the full text
                    this.textContent = this.dataset.originalFull;
                }
                this.dataset.isExpanded = 'true';
            }
            debugLog(`🔍 [EXPAND] Element state after click: ${this.dataset.isExpanded}`);
        });
    } else {
        // Text doesn't need truncation, just reduce opacity and apply styling
        originalTextNode.style.cssText = `
            opacity: 0.7;
            color: ${config.ORIGINAL_TEXT_COLOR};
            font-size: ${config.ORIGINAL_TEXT_FONT_SIZE};
        `;
    }
}

// ============================================================================
// MAIN TRANSLATION FUNCTIONS
// ============================================================================

function applyTranslation(messageNode, originalText, translatedText, detectedLanguage, state, config = CONFIG, messageContext = null) {
    const nodeId = Math.random().toString(36).substr(2, 9);
    debugLog(`🎨 [${nodeId}] Applying translation: "${originalText.substring(0, 50)}" -> "${translatedText.substring(0, 50)}"`);

    const resolvedContext = resolveMessageContext(messageNode, messageContext);
    const messageContainer = resolvedContext.messageContainer || messageNode;

    // Find the first text fragment to replace
    const allTextFragments = Array.from(messageContainer.querySelectorAll(LOCATORS.TEXT_FRAGMENT));
    if (allTextFragments.length === 0) {
        debugLog(`⚠️ [${nodeId}] No text fragments found, cannot apply translation`);
        return;
    }

    const firstTextFragment = allTextFragments[0];
    debugLog(`🎨 [${nodeId}] Found first text fragment:`, firstTextFragment.outerHTML.substring(0, 100));

    // Get the preserved elements from the original extraction
    const preservedElements = resolvedContext.extractionResult?.preservedElements || [];

    // Create unified original display
    const originalContainer = createUnifiedOriginalDisplay(messageNode, originalText, config, resolvedContext.extractionResult);
    debugLog(`🎨 [${nodeId}] Created unified original display`);

    // Create translation element with preserved elements
    const translationElement = createTranslationElement(translatedText, detectedLanguage, config);

    // Format the text with language code prefix
    const formattedText = formatTranslationText(translatedText, detectedLanguage);

    // Replace the text content with preserved elements, using the formatted text
    const translationFragment = replaceIndexMarkersWithElements(formattedText, preservedElements);

    // Clear the text content and add the new fragment
    translationElement.innerHTML = '';
    translationElement.appendChild(translationFragment);

    // Replace the first text fragment with the unified original display
    firstTextFragment.parentNode.replaceChild(originalContainer, firstTextFragment);
    debugLog(`🎨 [${nodeId}] Replaced first text fragment with unified original display`);

    // Remove all other text fragments (they're now included in the unified display)
    for (let i = 1; i < allTextFragments.length; i++) {
        const fragment = allTextFragments[i];
        debugLog(`🎨 [${nodeId}] Removing text fragment ${i}:`, fragment.outerHTML.substring(0, 100));
        fragment.parentNode.removeChild(fragment);
    }

    // Remove only media that belonged to the translated message body. AutoMod cards
    // keep moderation controls and badges elsewhere in the same outer message node.
    const cleanupScope = messageContainer || messageNode;
    const originalLinks = cleanupScope.querySelectorAll(LOCATORS.LINK_ELEMENTS);
    debugLog(`🎨 [${nodeId}] Found ${originalLinks.length} original link elements to remove`);
    originalLinks.forEach((link, index) => {
        debugLog(`🎨 [${nodeId}] Removing original link ${index}:`, link.outerHTML.substring(0, 100));
        link.parentNode.removeChild(link);
    });

    // Remove all original emote elements (they're now included in the unified display)
    const originalEmotes = cleanupScope.querySelectorAll(LOCATORS.CHAT_MESSAGE_EMOTE);
    debugLog(`🎨 [${nodeId}] Found ${originalEmotes.length} original emote elements to remove`);
    originalEmotes.forEach((emote, index) => {
        debugLog(`🎨 [${nodeId}] Removing original emote ${index}:`, emote.outerHTML.substring(0, 100));
        emote.parentNode.removeChild(emote);
    });

    // Remove all original emote container divs (they're now included in the unified display)
    const originalEmoteContainers = cleanupScope.querySelectorAll(LOCATORS.EMOTE_BUTTON_CONTAINER);
    debugLog(`🎨 [${nodeId}] Found ${originalEmoteContainers.length} original emote container divs to remove`);
    originalEmoteContainers.forEach((container, index) => {
        debugLog(`🎨 [${nodeId}] Removing original emote container ${index}:`, container.outerHTML.substring(0, 100));
        container.parentNode.removeChild(container);
    });

    // Add translation element inline with the original container
    // Insert the translation element as a sibling to the original container, not after it
    originalContainer.parentNode.insertBefore(translationElement, originalContainer.nextSibling);

    // Make both elements display inline to keep them on the same line
    originalContainer.style.display = 'inline';
    translationElement.style.display = 'inline';
    translationElement.style.marginLeft = '8px'; // Add some spacing between original and translation

    // Remove any leading standalone mention element to avoid triple '@'
    try {
        const messageBody = messageContainer || messageNode.querySelector(LOCATORS.CHAT_MESSAGE_BODY);
        const mentionEl = messageBody && messageBody.querySelector(LOCATORS.MENTION_ELEMENT);
        if (mentionEl) {
            mentionEl.remove();
        }
    } catch (_) { }

    // Mark as translated
    debugLog(`🏷️ [${nodeId}] Setting isTranslated flag to 'true'`);
    messageNode.dataset.originalTitle = messageNode.title;
    messageNode.title = `Translated from ${detectedLanguage || 'auto'}: ${sanitizeText(originalText, 100)}`;
    messageNode.dataset.isTranslated = 'true';
    debugLog(`🏷️ [${nodeId}] isTranslated flag set successfully`);
    debugLog(`📎 [${nodeId}] Translation element appended to DOM`);
    debugLog(`🎨 [${nodeId}] Final messageNode HTML:`, messageNode.outerHTML.substring(0, 300));
}

function restoreTranslation(messageNode, originalText, translatedText, detectedLanguage, state, config = CONFIG, messageContext = null) {
    const nodeId = Math.random().toString(36).substr(2, 9);
    debugLog(`🔄 [${nodeId}] Restoring translation for: "${originalText.substring(0, 50)}"`);

    // Check if translation is currently disabled - if so, don't restore cached translations
    if (!state.translationEnabled) {
        debugLog(`🔇 [${nodeId}] Translation disabled, skipping cached translation restoration`);
        return;
    }

    // Check if the translated text is the same as the original text (case-insensitive)
    if (shouldSkipTranslation(originalText, translatedText)) {
        debugLog(`🚫 [${nodeId}] Cached translation is identical to original text, skipping restoration`);
        debugLog(`🚫 [${nodeId}] Original: "${originalText}"`);
        debugLog(`🚫 [${nodeId}] Translated: "${translatedText}"`);
        return;
    }

    // Apply the translation without making a new API call
    applyTranslation(messageNode, originalText, translatedText, detectedLanguage, state, config, messageContext);

    debugLog(`✅ [${nodeId}] Translation restored successfully`);
}

function cleanupOldMessages(state, config) {
    const now = Date.now();

    // Clean up processed messages
    if (state.processedMessages) {
        for (const [message, timestamp] of state.processedMessages.entries()) {
            if (now - timestamp > config.RECENT_MESSAGES_MAX_AGE) {
                state.processedMessages.delete(message);
            }
        }
    }

    // Clean up translated messages
    if (state.translatedMessages) {
        for (const [message, timestamp] of state.translatedMessages.entries()) {
            if (now - timestamp > config.RECENT_MESSAGES_MAX_AGE) {
                state.translatedMessages.delete(message);
            }
        }
    }
}

async function processMessage(messageNode, state, config = CONFIG, messageContext = null) {
    // Generate a unique identifier for this message node for debugging
    const nodeId = Math.random().toString(36).substr(2, 9);
    const nodeText = messageNode.textContent?.trim().substring(0, 50) || 'NO_TEXT';

    const resolvedContext = resolveMessageContext(messageNode, messageContext);
    const { messageContainer, extractionResult } = resolvedContext;

    if (!messageContainer) {
        debugLog(`⏭️ [${nodeId}] No message container found, skipping`);
        return;
    }

    if (!state.translationEnabled) {
        debugLog(`🔇 [${nodeId}] Translation disabled, skipping message processing`);
        return;
    }

    if (messageNode.dataset.isTranslated === 'true') {
        debugLog(`⏭️ [${nodeId}] Message already translated, skipping`);
        return;
    }

    const messageContent = extractionResult?.content || nodeText;

    // Skip processing if no text fragments found (invalid message node)
    if (!messageContent || messageContent.trim().length === 0) {
        debugLog(`⏭️ [${nodeId}] No text fragments found, skipping invalid message node`);
        return;
    }

    // Skip processing if message consists only of emotes (emote-only messages)
    if (isEmoteOnlyMessage(messageContent, extractionResult?.emotes)) {
        debugLog(`⏭️ [${nodeId}] Message consists only of emotes, skipping translation: "${messageContent}"`);
        return;
    }

    // Create a unique message identifier based on content and timestamp to prevent duplicates
    // Use a safe hash function that can handle Unicode characters
    const messageHash = createSafeHash(messageContent + Date.now()).substring(0, 16);

    debugLog(`💬 [${nodeId}] Processing message: "${nodeText.substring(0, 30)}..."`);

    // Check if already being processed to prevent race conditions
    if (messageNode.dataset.processingTranslation === 'true') {
        debugLog(`⏭️ [${nodeId}] Message is already being processed, skipping`);
        return;
    }

    // Check if we've already processed this message content
    if (state.processedMessages && state.processedMessages.has(messageContent)) {
        const processedTime = state.processedMessages.get(messageContent);
        const timeSinceProcessed = Date.now() - processedTime;

        // Check if it was successfully translated
        if (state.translatedMessages && state.translatedMessages.has(messageContent)) {
            debugLog(`⏭️ [${nodeId}] Message content "${messageContent}" already translated, skipping`);
            return;
        } else if (timeSinceProcessed < 1000) { // 1 second delay for retries
            debugLog(`⏭️ [${nodeId}] Message content "${messageContent}" processed recently (${timeSinceProcessed}ms ago), skipping retry`);
            return;
        } else {
            debugLog(`🔄 [${nodeId}] Message content "${messageContent}" processed before but not translated, retrying after ${timeSinceProcessed}ms`);
            // Continue processing (retry the failed translation)
        }
    } else {
        debugLog(`🆕 [${nodeId}] New message content "${messageContent}", processing`);
        // Continue processing (new message)
    }

    // Translation disabled check is now handled at observer level for performance
    // Always add the manual translate button when automatic translation is disabled.
    if (!shouldAutoTranslateMessage(state, config)) {
        debugLog(`🔇 [${nodeId}] Automatic translation disabled for this configuration, adding manual translate button`);
        debugLog(`🔇 [${nodeId}] Config MANUAL_TRANSLATIONS_ONLY value: ${isManualTranslationsOnly(config)}`);
        debugLog(`🔇 [${nodeId}] Config TRANSLATE_ALL value: ${config.TRANSLATE_ALL}`);
        debugLog(`🔇 [${nodeId}] State translationEnabled: ${state.translationEnabled}`);
        createManualTranslateButton(messageNode, state, resolvedContext, config);
        return;
    }

    // Set a processing flag immediately to prevent duplicate processing
    messageNode.dataset.processingTranslation = 'true';
    messageNode.dataset.messageHash = messageHash;
    debugLog(`🔄 [${nodeId}] Set processing flag, starting translation`);
    debugLog(`🔄 [${nodeId}] Automatic translation is enabled, proceeding with translation`);

    try {
        const translationSucceeded = await translateMessage(messageNode, state, config, resolvedContext);

        // Initialize caches if needed
        if (!state.processedMessages) {
            state.processedMessages = new Map();
        }
        if (!state.translatedMessages) {
            state.translatedMessages = new Map();
        }

        // Always add to processed messages (we've seen and attempted this content)
        state.processedMessages.set(messageContent, Date.now());
        debugLog(`📝 [${nodeId}] Added "${messageContent}" to processed messages`);

        if (translationSucceeded) {
            // Handle successful translation - reset error counters
            state.handleApiSuccess('translation');

            // Add to translated messages cache
            state.translatedMessages.set(messageContent, Date.now());
            debugLog(`📝 [${nodeId}] Added "${messageContent}" to translated messages (success)`);
        } else {
            debugLog(`📝 [${nodeId}] Translation failed, not adding to translated messages (allowing retry)`);

            const timeSinceStart = Date.now() - state.observerStartTime;
            if (timeSinceStart >= 3000) {
                createManualTranslateButton(messageNode, state, resolvedContext, config);
            }
        }

        // Cleanup old entries if needed
        cleanupOldMessages(state, config);
    } finally {
        // Clear processing flag
        messageNode.dataset.processingTranslation = 'false';
        debugLog(`✅ [${nodeId}] Cleared processing flag`);
    }
}

async function translateMessage(messageNode, state, config = CONFIG, messageContext = null, options = {}) {
    const nodeId = messageNode.dataset.processingTranslation ? 'PROCESSING' : Math.random().toString(36).substr(2, 9);
    const nodeText = messageNode.textContent?.trim().substring(0, 50) || 'NO_TEXT';
    const isManualOverride = options.manualOverride === true;

    debugLog(`🌐 [${nodeId}] Starting translateMessage for: "${nodeText}"`);
    debugLog(`🌐 [${nodeId}] Processing flag:`, messageNode.dataset.processingTranslation);
    debugLog(`🌐 [${nodeId}] isTranslated flag:`, messageNode.dataset.isTranslated);

    // Check if we're in the initial 3-second delay period
    const timeSinceStart = Date.now() - state.observerStartTime;
    if (timeSinceStart < 3000) {
        debugLog(`⏳ [${nodeId}] Skipping message during initial delay (${Math.round(timeSinceStart)}ms / 3000ms): "${nodeText}"`);
        return false;
    }

    const resolvedContext = resolveMessageContext(messageNode, messageContext);
    const { messageContainer, extractionResult, isReplyMessage, replyContext } = resolvedContext;

    if (!messageContainer) {
        debugLog(`⚠️ [${nodeId}] No message container found, skipping`);
        return false;
    }

    const rawMessageText = extractionResult?.content;
    if (!rawMessageText) {
        debugLog(`⚠️ [${nodeId}] No content found, skipping`);
        return false;
    }

    const messageText = sanitizeText(rawMessageText, config.TWITCH_CHAT_CHAR_LIMIT); // Use constant
    const expectedMessageHash = messageNode.dataset.messageHash;
    const translatableMessageText = state.isLibreTranslateProvider()
        ? stripPreservedTokens(messageText)
        : messageText;
    debugLog(`📝 [${nodeId}] Message text: "${messageText}"`);

    if (messageText.length === 0) {
        debugLog(`⚠️ [${nodeId}] Empty or invalid message text, skipping`);
        return false;
    }

    if (shouldSkipAutomaticDeepLAmbiguousShortMessage(messageText, state, options)) {
        debugLog(`⏭️ [${nodeId}] Skipping ambiguous short DeepL message in automatic mode: "${messageText}"`);
        return false;
    }

    // Skip translation if message consists only of emotes (emote-only messages)
    if (isEmoteOnlyMessage(messageText, extractionResult?.emotes)) {
        debugLog(`⏭️ [${nodeId}] Message consists only of emotes, skipping translation: "${messageText}"`);
        return false;
    }

    // Always attempt translation - provider logic handles whether to translate or not
    debugLog(`✅ [${nodeId}] Attempting translation with provider: ${config.TRANSLATION_PROVIDER}`);
    debugLog(`✅ [${nodeId}] MANUAL_TRANSLATIONS_ONLY setting: ${isManualTranslationsOnly(config)}`);
    debugLog(`✅ [${nodeId}] This is a ${isManualOverride ? 'MANUAL' : 'AUTOMATIC'} translation call`);

    let detectedLanguage = null;

    // For LibreTranslate, we still want to detect language for display purposes
    if (state.isLibreTranslateProvider()) {
        detectedLanguage = await state.detectLanguage(translatableMessageText);
        debugLog(`🌍 [${nodeId}] Detected language: ${detectedLanguage}`);
    }

    const translationResult = state.isLibreTranslateProvider() && extractionResult?.preservedElements?.length > 0
        ? await translateLibreMessageSegments(messageText, detectedLanguage, state, replyContext)
        : await state.translateText(messageText, detectedLanguage, {
            context: replyContext,
            allowDisallowedDetectedLanguage: isManualOverride
        });
    if (translationResult) {
        // Check if the translation result contains an error
        if (translationResult.error) {
            debugLog(`❌ [${nodeId}] Translation failed with error: ${translationResult.error}`);

            // Use the error type from the structured error object if available
            const errorType = translationResult.errorType || 'unknown_error';
            const errorMessage = translationResult.error;

            // Report the error to the state management system
            state.handleApiError(errorType, errorMessage);

            // Clear the processing flag since we're not proceeding with translation
            messageNode.dataset.processingTranslation = 'false';
            return false;
        }

        if (translationResult.skipped) {
            debugLog(`⏭️ [${nodeId}] Skipping translation result: ${translationResult.reason || 'no reason provided'}`);
            messageNode.dataset.processingTranslation = 'false';
            return false;
        }

        // Handle different response formats from different providers
        const parsedResult = parseTranslationResult(translationResult, state.isDeepLProvider());

        if (!parsedResult) {
            debugLog(`❌ [${nodeId}] Unexpected translation result format`);
            // Report this as a validation error
            state.handleApiError('validation_error', 'Unexpected translation result format');
            messageNode.dataset.processingTranslation = 'false';
            return false;
        }

        const { translatedText, detectedLanguage: finalDetectedLanguage } = parsedResult;

        if (state.isDeepLProvider()) {
            debugLog(`🌍 [${nodeId}] DeepL detected language: ${finalDetectedLanguage}`);
        } else {
            debugLog(`🌍 [${nodeId}] LibreTranslate detected language: ${finalDetectedLanguage}`);
        }

        // Check if the translated text is the same as the original text (case-insensitive)
        if (shouldSkipTranslation(messageText, translatedText)) {
            debugLog(`🚫 [${nodeId}] Translation is identical to original text, skipping display`);
            debugLog(`🚫 [${nodeId}] Original: "${messageText}"`);
            debugLog(`🚫 [${nodeId}] Translated: "${translatedText}"`);
            messageNode.dataset.processingTranslation = 'false';
            return false;
        }

        debugLog(`🎯 [${nodeId}] Translation successful: "${translatedText}"`);
        debugLog(`🌍 [${nodeId}] Final detected language: ${finalDetectedLanguage}`);

        if (!isMessageNodeStillCurrent(messageNode, messageText, expectedMessageHash)) {
            debugLog(`⏭️ [${nodeId}] Message node content changed before translation was applied, skipping stale result`);
            return false;
        }

        // Cache the translation result for later re-application
        if (!state.translationCache) {
            state.translationCache = new Map();
        }
        state.translationCache.set(messageText, {
            text: translatedText,
            detectedLanguage: finalDetectedLanguage,
            timestamp: Date.now()
        });
        debugLog(`💾 [${nodeId}] Cached translation for: "${messageText}"`);

        applyTranslation(messageNode, messageText, translatedText, finalDetectedLanguage, state, config, resolvedContext);
        return true; // Translation succeeded
    } else {
        debugLog(`❌ [${nodeId}] Translation failed or not needed`);
        // Report this as a general error
        state.handleApiError('unknown_error', 'Translation failed or returned no result');
        messageNode.dataset.processingTranslation = 'false';
        return false;
    }
}

async function manualTranslateMessage(messageNode, state, config = CONFIG) {
    const nodeId = Math.random().toString(36).substr(2, 9);
    debugLog(`🔧 [${nodeId}] MANUAL translation requested`);
    debugLog(`🔧 [${nodeId}] MANUAL_TRANSLATIONS_ONLY setting: ${isManualTranslationsOnly(config)}`);

    // Skip if message already translated
    if (messageNode.dataset.isTranslated) {
        debugLog(`⏭️ [${nodeId}] Message already translated, skipping manual translation`);
        return;
    }

    // Honour the global translation toggle – if translation is disabled we should not send API requests
    if (!state.translationEnabled) {
        debugLog(`🔇 [${nodeId}] Translation is currently disabled, manual translation will not proceed`);
        return;
    }

    // Allow manual translation irrespective of the automatic-translation setting.
    debugLog(`🔧 [${nodeId}] Proceeding with manual translation (ignoring automatic translation setting)`);
    const translationSucceeded = await translateMessage(messageNode, state, config, null, {
        manualOverride: true
    });
    return translationSucceeded;
}

function startObservingChat(chatContainer, state, config = CONFIG) {
    debugLog('🔍 Starting chat observation');
    debugLog(`🔍 Config MANUAL_TRANSLATIONS_ONLY: ${isManualTranslationsOnly(config)}`);
    debugLog(`🔍 State translationEnabled: ${state.translationEnabled}`);
    debugLog(`🔍 Full config object:`, config);

    // Disconnect any existing observer
    if (state.chatObserver) {
        state.chatObserver.disconnect();
        debugLog('🔄 Disconnected existing mutation observer');
    }

    // Create a new mutation observer
    const observer = new MutationObserver((mutations) => {
        // EARLY TRANSLATION DISABLED CHECK - Check before processing any mutations
        // Skip processing entirely when translation is disabled
        if (!state.translationEnabled) {
            // Only log once per batch to avoid spam
            if (!state.lastDisabledLog || Date.now() - state.lastDisabledLog > 5000) {
                debugLog(`🔇 Translation disabled, skipping all message processing`);
                debugLog(`🔇 State translationEnabled: ${state.translationEnabled}`);
    debugLog(`🔇 Config MANUAL_TRANSLATIONS_ONLY: ${isManualTranslationsOnly(config)}`);
                state.lastDisabledLog = Date.now();
            }
            return;
        }

        mutations.forEach((mutation) => {
            // Log removed nodes
            mutation.removedNodes.forEach((node) => {
                if (node.nodeType === Node.ELEMENT_NODE) {
                    const nodeId = Math.random().toString(36).substr(2, 9);
                    debugLog(`🗑️ [${nodeId}] Node removed:`, node.tagName, node.className);

                    // Check if this is one of our translation elements
                    if (node.classList && (
                        node.classList.contains('unified-original-message') ||
                        node.classList.contains('twitch-translator-translation') ||
                        node.dataset.twitchTranslateElement
                    )) {
                        debugLog(`🚨 [${nodeId}] OUR TRANSLATION ELEMENT WAS REMOVED!`);
                        debugLog(`🚨 [${nodeId}] Element details:`, node.outerHTML.substring(0, 200));
                    }
                }
            });

            mutation.addedNodes.forEach((node) => {
                if (node.nodeType === Node.ELEMENT_NODE) {
                    const nodeId = Math.random().toString(36).substr(2, 9);

                    // EARLY PROTECTION CHECKS - Run these BEFORE looking for message container

                    // Check if this node contains our translation UI elements
                    const hasTranslationUI = node.querySelector(LOCATORS.TRANSLATION_ELEMENTS);
                    if (hasTranslationUI) {
                        return;
                    }

                    // Check if this node or any of its ancestors are our translation elements
                    const hasOurElements = node.dataset.twitchTranslateElement ||
                        node.querySelector(LOCATORS.DATA_TWITCH_TRANSLATE_ELEMENT) ||
                        node.closest(LOCATORS.DATA_TWITCH_TRANSLATE_ELEMENT);
                    if (hasOurElements) {
                        return;
                    }

                    // Check if this message node is already being processed or translated
                    if (node.dataset.processingTranslation === 'true' ||
                        node.dataset.isTranslated === 'true') {
                        return;
                    }

                    // Check if this node was created during our translation process
                    // Look for any parent that has our translation elements
                    let parent = node.parentElement;
                    let parentLevel = 0;
                    while (parent && parent !== chatContainer) {
                        if (parent.dataset.twitchTranslateElement ||
                            parent.querySelector(LOCATORS.DATA_TWITCH_TRANSLATE_ELEMENT)) {
                            return;
                        }
                        parent = parent.parentElement;
                        parentLevel++;
                    }

                    // Now check if this node contains a message (look for message body inside)
                    const messageContainer = findMessageContainer(node);
                    if (messageContainer) {
                        debugLog(`💬 [${nodeId}] Found message container inside node`);

                        // EARLY CONTENT CHECK - Check if this content was recently processed
                        const messageContext = resolveMessageContext(node, { messageContainer });
                        const extractionResult = messageContext.extractionResult;
                        const messageContent = extractionResult?.content;
                        if (!messageContent) {
                            debugLog(`⏭️ [${nodeId}] No content found, skipping invalid message node`);
                            return;
                        }

                        // Check if this content was recently processed - if so, re-apply translation
                        if (state.processedMessages && state.processedMessages.has(messageContent)) {
                            debugLog(`🔄 [${nodeId}] Message content "${messageContent}" recently processed, checking for re-application`);

                            // Check if it was successfully translated
                            if (state.translatedMessages && state.translatedMessages.has(messageContent)) {
                                debugLog(`🔄 [${nodeId}] Found cached translation, checking if re-application needed`);

                                // Check if translation is currently disabled - if so, don't restore cached translations
                                if (!state.translationEnabled) {
                                    debugLog(`🔇 [${nodeId}] Translation disabled, skipping cached translation restoration`);
                                    return;
                                }

                                // Check if this node already has our translation elements to avoid re-applying
                                const hasExistingTranslation = node.querySelector(LOCATORS.TRANSLATION_ELEMENTS);
                                if (hasExistingTranslation) {
                                    debugLog(`⏭️ [${nodeId}] Node already has translation elements, skipping re-application`);
                                    return;
                                }

                                // Get the cached translation from translationCache
                                const cachedTranslation = state.translationCache?.get(messageContent);
                                if (cachedTranslation) {
                                    debugLog(`🔄 [${nodeId}] Found cached translation for: "${messageContent}"`);
                                    debugLog(`🔄 [${nodeId}] Config MANUAL_TRANSLATIONS_ONLY: ${isManualTranslationsOnly(config)}`);
                                    debugLog(`🔄 [${nodeId}] State translationEnabled: ${state.translationEnabled}`);

                                    // Respect manual-only mode: if on, show the manual button instead of re-applying.
                                    if (isManualTranslationsOnly(config)) {
                                        debugLog(`🔇 [${nodeId}] Manual-only mode enabled, adding manual translate button (cached translation exists)`);
                        createManualTranslateButton(node, state, messageContext, config);
                                        return;
                                    }

                                    debugLog(`🔄 [${nodeId}] Automatic translation enabled, re-applying cached translation`);
                                    // Re-apply the translation immediately
                                    applyTranslation(node, messageContent, cachedTranslation.text, cachedTranslation.detectedLanguage, state, config, messageContext);
                                    return;
                                } else {
                                    debugLog(`⚠️ [${nodeId}] Content recently translated but no cached translation data found, skipping`);
                                    return;
                                }
                            } else {
                                debugLog(`⚠️ [${nodeId}] Content recently processed but not translated, skipping`);
                                return;
                            }
                        }

                        // Process the message
                        debugLog(`🔄 [${nodeId}] About to process message with MANUAL_TRANSLATIONS_ONLY: ${isManualTranslationsOnly(config)}`);
                        processMessage(node, state, config, messageContext);
                    }
                }
            });
        });
    });

    // Start observing
    observer.observe(chatContainer, {
        childList: true,
        subtree: true
    });

    // Store the observer in state
    state.chatObserver = observer;
    state.observerStartTime = Date.now();
    debugLog('✅ Chat observation started successfully');

    // Set up periodic cache cleanup
    if (state.cacheCleanupInterval) {
        clearInterval(state.cacheCleanupInterval);
    }

    state.cacheCleanupInterval = setInterval(() => {
        try {
            // Ensure cache and recentMessages exist before cleanup
            if (!state.translationCache) {
                state.translationCache = new Map();
            }
            if (!state.processedMessages) {
                state.processedMessages = new Map();
            }
            if (!state.translatedMessages) {
                state.translatedMessages = new Map();
            }

            const cleanedCache = cleanupCache(state.translationCache, config.TRANSLATION_CACHE_MAX_AGE);
            const cleanedRecent = cleanupRecentMessages(state.processedMessages, config.RECENT_MESSAGES_MAX_AGE);
            const cleanedTranslated = cleanupRecentMessages(state.translatedMessages, config.RECENT_MESSAGES_MAX_AGE);

            if (cleanedCache > 0 || cleanedRecent > 0 || cleanedTranslated > 0) {
                debugLog(`🧹 Cleaned up ${cleanedCache} cached translations, ${cleanedRecent} processed messages, and ${cleanedTranslated} translated messages`);
            }
        } catch (error) {
            debugLog('❌ Error during cache cleanup:', error);
        }
    }, config.TRANSLATION_CACHE_CLEANUP_INTERVAL);

    debugLog('✅ Cache cleanup interval set up');
}

function findWelcomeMessage() {
    return new Promise((resolve) => {
        debugLog('🔍 Looking for welcome message...');

        const checkForWelcome = () => {
            const welcomeMessage = document.querySelector(SELECTORS.WELCOME_MESSAGE);
            if (welcomeMessage) {
                debugLog('✅ Welcome message found');
                resolve(welcomeMessage);
                return;
            }

            // If not found, try again in 100ms
            setTimeout(checkForWelcome, 100);
        };

        checkForWelcome();
    });
}

// ============================================================================
// EXPORTS
// ============================================================================

export {
    applyTranslation,
    startObservingChat,
    findWelcomeMessage
};
