import { LOCATORS } from '../constants/locators.js';
import { debugLog } from '../utils.js';

const PRESERVED_TOKEN_PREFIX = 'TTX';

function getDirectElementChildren(element) {
    return Array.from(element?.children || []);
}

function findAutoModHeldMessageContent(messageContainer) {
    if (!messageContainer || !(messageContainer instanceof Element)) {
        return null;
    }

    const hasAutoModControls = Boolean(messageContainer.querySelector('button.mod-icon'));
    const authorElement = messageContainer.querySelector('.message-author__display-name, .message-author__username--clickable');

    if (!hasAutoModControls || !authorElement) {
        return null;
    }

    const directChildren = getDirectElementChildren(messageContainer);
    const authorDirectChild = directChildren.find((child) => child === authorElement || child.contains(authorElement));

    if (!authorDirectChild) {
        return null;
    }

    const authorIndex = directChildren.indexOf(authorDirectChild);
    const contentCandidate = directChildren
        .slice(authorIndex + 1)
        .find((child) => {
            const text = child.textContent.trim();
            return text && text !== ':' && !child.matches(LOCATORS.TRANSLATION_ELEMENTS);
        });

    return contentCandidate || null;
}

function findTextFragmentContentContainer(messageNode) {
    const firstTextFragment = messageNode.querySelector(LOCATORS.TEXT_FRAGMENT);

    if (!firstTextFragment) {
        return null;
    }

    const existingContentContainer = firstTextFragment.closest(LOCATORS.CHAT_MESSAGE_CONTENT_BODY);
    if (existingContentContainer) {
        return existingContentContainer;
    }

    const chatMessageContainer = firstTextFragment.closest(LOCATORS.CHAT_MESSAGE_CONTAINER);
    if (chatMessageContainer && messageNode.contains(chatMessageContainer)) {
        return chatMessageContainer;
    }

    return firstTextFragment.parentElement || null;
}

export function extractAllTextFragments(messageNode) {
    const textFragments = messageNode.querySelectorAll(LOCATORS.TEXT_FRAGMENT);
    if (textFragments.length === 0) {
        return null;
    }

    return Array.from(textFragments)
        .map((fragment) => fragment.textContent.trim())
        .filter((text) => text.length > 0)
        .join(' ');
}

export function isEmoteOnlyMessage(messageContent, emotes) {
    if (!emotes || emotes.length === 0) {
        return false;
    }

    const emoteOnlyPattern = /^(\s*TTX(?:[A-Z0-9]{6})?EM\d+X\s*)+$/;
    if (emoteOnlyPattern.test(messageContent)) {
        return true;
    }

    const replyPrefixPattern = /^Replying to @\w+:\s*(\s*TTX(?:[A-Z0-9]{6})?EM\d+X\s*)+$/;
    return replyPrefixPattern.test(messageContent);
}

export function extractReplyContentOnly(messageNode) {
    const replyLine = messageNode.querySelector(LOCATORS.REPLY_MESSAGE);
    if (!replyLine) {
        return null;
    }

    const contentClone = messageNode.cloneNode(true);
    contentClone.querySelectorAll(LOCATORS.REPLY_MESSAGE).forEach((element) => element.remove());

    const extractionResult = extractAllContentInOrder(contentClone);
    return extractionResult?.content ? extractionResult : null;
}

export function extractReplyContext(messageNode) {
    const replyElements = messageNode.querySelectorAll(LOCATORS.REPLY_ELEMENTS);

    if (replyElements.length === 0) {
        return null;
    }

    const contextText = Array.from(replyElements)
        .map((element) => element.textContent.trim())
        .filter(Boolean)
        .join(' ')
        .trim();

    return contextText.length > 0 ? contextText : null;
}

export function extractAllContentInOrder(messageNode) {
    if (!messageNode) {
        return { content: null, emotes: [], links: [], preservedElements: [] };
    }

    const childNodes = Array.from(messageNode.childNodes);

    if (childNodes.length === 0) {
        return { content: null, emotes: [], links: [], preservedElements: [] };
    }

    const contentParts = [];
    const emotes = [];
    const links = [];
    const preservedElements = [];
    let elementIndex = 0;

    const createPreservedToken = (type, index) => {
        const typeCodeMap = {
            emote: 'EM',
            link: 'LK',
            mention: 'MN'
        };
        return `${PRESERVED_TOKEN_PREFIX}${typeCodeMap[type] || 'UK'}${index}X`;
    };

    for (const node of childNodes) {
        if (node.nodeType === Node.ELEMENT_NODE) {
            if (node.matches(LOCATORS.TEXT_FRAGMENT)) {
                const text = node.textContent.trim();
                if (text.length > 0) {
                    contentParts.push(text);
                }
            } else if (node.tagName === 'A' || node.href) {
                const linkText = node.textContent.trim();
                if (linkText.length > 0) {
                    const token = createPreservedToken('link', elementIndex);
                    contentParts.push(token);
                    links.push(node);
                    preservedElements.push({ type: 'link', element: node, index: elementIndex, token });
                    elementIndex++;
                }
            } else if (node.tagName === 'IMG' && node.matches(LOCATORS.CHAT_MESSAGE_EMOTE)) {
                const token = createPreservedToken('emote', elementIndex);
                contentParts.push(token);
                emotes.push(node);
                preservedElements.push({ type: 'emote', element: node, index: elementIndex, token });
                elementIndex++;
            } else if (node.tagName === 'DIV' && node.querySelector(LOCATORS.CHAT_MESSAGE_EMOTE)) {
                const emoteImg = node.querySelector(LOCATORS.CHAT_MESSAGE_EMOTE);
                const token = createPreservedToken('emote', elementIndex);
                contentParts.push(token);
                emotes.push(emoteImg);
                preservedElements.push({ type: 'emote', element: emoteImg, index: elementIndex, token });
                elementIndex++;
            } else if (node.tagName === 'IMG' || node.alt) {
                const emojiText = node.alt || node.textContent.trim();
                if (emojiText.length > 0) {
                    contentParts.push(emojiText);
                }
            } else if (node.classList.contains('chat-line__message-mention')) {
                const token = createPreservedToken('mention', elementIndex);
                contentParts.push(token);
                preservedElements.push({ type: 'mention', element: node, index: elementIndex, token });
                elementIndex++;
            } else if (
                node.matches(LOCATORS.USERNAME_ELEMENTS) ||
                node.classList.contains('chat-line__message--badges') ||
                node.matches(LOCATORS.CHAT_ACTION_ELEMENTS) ||
                node.classList.contains('unified-original-message') ||
                node.classList.contains('twitch-translator-translation') ||
                node.classList.contains('translation-text') ||
                node.dataset.twitchTranslateElement
            ) {
                continue;
            } else {
                const text = node.textContent.trim();
                if (text !== ':' && text.length > 0) {
                    contentParts.push(text);
                }
            }
        } else if (node.nodeType === Node.TEXT_NODE) {
            if (node.parentElement?.getAttribute('aria-hidden') === 'true') {
                continue;
            }

            const text = node.textContent.trim();
            if (text !== ':' && text.length > 0) {
                contentParts.push(text);
            }
        }
    }

    const result = contentParts.join(' ').trim();

    debugLog(`🔧 [extractAllContentInOrder] Extracted content: "${result}"`);
    debugLog('🔧 [extractAllContentInOrder] Content parts:', contentParts);
    debugLog(`🔧 [extractAllContentInOrder] Found ${emotes.length} emotes, ${links.length} links, ${preservedElements.length} preserved elements`);

    return {
        content: result.length > 0 ? result : null,
        emotes,
        links,
        preservedElements
    };
}

export function findMessageContainer(messageNode) {
    if (!messageNode || !(messageNode instanceof Element)) {
        return null;
    }

    if (messageNode.matches(LOCATORS.CHAT_MESSAGE_CONTENT_BODY)) {
        return findAutoModHeldMessageContent(messageNode) || messageNode;
    }

    const contentContainer = messageNode.querySelector(LOCATORS.CHAT_MESSAGE_CONTENT_BODY);
    if (contentContainer) {
        return findAutoModHeldMessageContent(contentContainer) || contentContainer;
    }

    const textFragmentContainer = findTextFragmentContentContainer(messageNode);
    if (textFragmentContainer) {
        return findAutoModHeldMessageContent(textFragmentContainer) || textFragmentContainer;
    }

    const messageContainer = messageNode.matches(LOCATORS.CHAT_MESSAGE_BODY)
        ? messageNode
        : messageNode.querySelector(LOCATORS.CHAT_MESSAGE_BODY);
    return findAutoModHeldMessageContent(messageContainer) || messageContainer;
}

export function resolveMessageContext(messageNode, existingContext = null) {
    const messageContainer = existingContext?.messageContainer || findMessageContainer(messageNode);

    if (!messageContainer) {
        return {
            messageContainer: null,
            extractionResult: null,
            isReplyMessage: false,
            replyContext: null
        };
    }

    const isReplyMessage = existingContext?.isReplyMessage ?? Boolean(messageContainer.querySelector(LOCATORS.REPLY_MESSAGE));
    let extractionResult = existingContext?.extractionResult || null;

    if (!extractionResult) {
        extractionResult = isReplyMessage
            ? extractReplyContentOnly(messageContainer) || extractAllContentInOrder(messageContainer)
            : extractAllContentInOrder(messageContainer);
    }

    return {
        messageContainer,
        extractionResult,
        isReplyMessage,
        replyContext: existingContext?.replyContext ?? (isReplyMessage ? extractReplyContext(messageContainer) : null)
    };
}
