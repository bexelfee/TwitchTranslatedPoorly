import { CONFIG } from '../../src/config.js';
import { applyTranslation } from '../../src/dom.js';
import { resolveMessageContext } from '../../src/dom/messageContent.js';

describe('DOM translation application', () => {
  test('preserves AutoMod moderation actions when translating held message text', () => {
    document.body.innerHTML = `
      <div class="Layout-sc-1xcs6mc-0 chat-line__message--alert">
        <div class="Layout-sc-1xcs6mc-0 GgyDA">
          <div id="held-message" class="message">
            <div class="Layout-sc-1xcs6mc-0 A-dObg">
              <button aria-label="Ban tt_user_delta_2851" class="mod-icon"></button>
              <button aria-label="Timeout tt_user_delta_2851" class="mod-icon"></button>
              <button aria-label="Warn tt_user_delta_2851" class="mod-icon"></button>
            </div>
            <span>
              <a data-a-target="chat-badge" href="https://help.twitch.tv/badges">
                <img alt="VIP" aria-label="VIP badge" class="chat-badge">
              </a>
            </span>
            <span role="button" tabindex="0" class="message-author__username--clickable">
              <span class="message-author__display-name" data-test-selector="message-username">tt_user_delta_2851</span>
            </span>
            <span>: </span>
            <div class="Layout-sc-1xcs6mc-0 nnbce">
              <span class="text-fragment" data-a-target="chat-message-text">fixture text </span>
              <span role="mark" class="text-fragment text-fragment--moderated-highlight" data-a-target="chat-message-text">highlighted</span>
            </div>
            <div class="automod-actions">
              <a href="#approve" data-a-target="automod-approve">Approve</a>
              <button data-a-target="automod-deny">Deny</button>
            </div>
          </div>
        </div>
      </div>
    `;

    const messageNode = document.querySelector('.chat-line__message--alert');
    const messageContext = resolveMessageContext(messageNode);

    applyTranslation(messageNode, 'fixture text highlighted', 'translated fixture text', 'en', {}, CONFIG, messageContext);

    expect(messageNode.querySelectorAll('.mod-icon')).toHaveLength(3);
    expect(messageNode.querySelector('[data-a-target="automod-approve"]')).not.toBeNull();
    expect(messageNode.querySelector('[data-a-target="automod-deny"]')).not.toBeNull();
    expect(messageNode.querySelector('[data-a-target="chat-badge"]')).not.toBeNull();
    expect(messageNode.querySelector('.unified-original-message')?.dataset.originalFullText).toBe('fixture text highlighted');
    expect(messageNode.querySelector('.translation-text')?.textContent).toContain('translated fixture text');
  });
});
