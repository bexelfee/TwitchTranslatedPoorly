import {
  extractAllContentInOrder,
  findMessageContainer,
  resolveMessageContext
} from '../../src/dom/messageContent.js';

describe('message content extraction', () => {
  test('extracts AutoMod held-message text without translating the offender username', () => {
    document.body.innerHTML = `
      <div class="Layout-sc-1xcs6mc-0 chat-line__message">
        <span>
          <span class="chat-author__display-name" data-a-target="chat-message-username">AutoMod</span>
        </span>
        <span>: </span>
        <span class="CoreText-sc-1txzju1-0">Held a message for using channel blocked terms.</span>
        <div class="Layout-sc-1xcs6mc-0">
          <div class="Layout-sc-1xcs6mc-0 chat-line__message--alert">
            <div id="held-message" class="message">
              <div class="Layout-sc-1xcs6mc-0">
                <button aria-label="Ban tt_user_alpha_4821" class="mod-icon"></button>
                <button aria-label="Timeout tt_user_alpha_4821" class="mod-icon"></button>
              </div>
              <span>
                <img alt="NASA Artemis II" class="chat-badge">
              </span>
              <span role="button" tabindex="0" class="message-author__username--clickable">
                <span class="message-author__display-name" data-test-selector="message-username">tt_user_alpha_4821</span>
              </span>
              <span>: </span>
              <div class="Layout-sc-1xcs6mc-0 nnbce">
                <span data-a-target="chat-message-text">fixture text needing review</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;

    const chatLine = document.querySelector('.chat-line__message');
    const messageContainer = findMessageContainer(chatLine);
    const extractionResult = extractAllContentInOrder(messageContainer);
    const context = resolveMessageContext(chatLine);

    expect(messageContainer.textContent).toContain('fixture text needing review');
    expect(messageContainer.textContent).not.toContain('tt_user_alpha_4821');
    expect(extractionResult.content).toBe('fixture text needing review');
    expect(context.extractionResult.content).toBe('fixture text needing review');
  });

  test('keeps normal chat message extraction unchanged', () => {
    document.body.innerHTML = `
      <div class="chat-line__message">
        <div class="message">
          <span data-a-target="chat-message-text">bonjour</span>
        </div>
      </div>
    `;

    const chatLine = document.querySelector('.chat-line__message');
    const messageContainer = findMessageContainer(chatLine);

    expect(messageContainer.classList.contains('message')).toBe(true);
    expect(extractAllContentInOrder(messageContainer).content).toBe('bonjour');
  });

  test('extracts only the user message from FFZ subscription notices', () => {
    document.body.innerHTML = `
      <div class="Layout-sc-1xcs6mc-0" data-processing-translation="false">
        <div class="ffz--subscribe-line tw-pd-r-2 ffz-notice-line user-notice-line">
          <div class="chat-line__message-container tw-relative">
            <div class="tw-c-text-alt-2">
              <span role="button" class="chatter-name">
                <span class="tw-c-text-base tw-strong">tt_user_beta_7390</span>
              </span>
              subscribed at Tier 1. They've subscribed for 62 months!
            </div>
            <div class="chat-line--inline chat-line__message">
              <div class="ffz--inline-actions"></div>
              <span class="chat-line__message--badges"></span>
              <span class="chat-line__username notranslate" role="button">
                <span class="chat-author__display-name">tt_user_beta_7390</span>
              </span>
              <span aria-hidden="true">: </span>
              <span class="message">
                <span data-a-target="chat-message-text">subscription fixture message for extraction</span>
              </span>
            </div>
          </div>
        </div>
      </div>
    `;

    const noticeLine = document.querySelector('.Layout-sc-1xcs6mc-0');
    const messageContainer = findMessageContainer(noticeLine);
    const context = resolveMessageContext(noticeLine);

    expect(messageContainer.classList.contains('message')).toBe(true);
    expect(context.extractionResult.content).toBe('subscription fixture message for extraction');
    expect(context.extractionResult.content).not.toContain('subscribed for 62 months');
    expect(context.extractionResult.content).not.toContain('tt_user_beta_7390');
  });

  test('extracts only the user message from native Twitch subscription notices without FFZ wrappers', () => {
    document.body.innerHTML = `
      <div data-a-target="user-notice-line">
        <div>
          <span role="button">
            <span class="chat-author__display-name">tt_user_gamma_1046</span>
          </span>
          subscribed at Tier 1. They've subscribed for 62 months!
        </div>
        <div class="chat-line__message" data-a-target="chat-line-message">
          <span class="chat-line__message--badges"></span>
          <span data-a-target="chat-message-username" role="button">
            <span class="chat-author__display-name">tt_user_gamma_1046</span>
          </span>
          <span aria-hidden="true">: </span>
          <span data-a-target="chat-message-text">native subscription fixture message</span>
        </div>
      </div>
    `;

    const noticeLine = document.querySelector('[data-a-target="user-notice-line"]');
    const messageContainer = findMessageContainer(noticeLine);
    const context = resolveMessageContext(noticeLine);

    expect(messageContainer.getAttribute('data-a-target')).toBe('chat-line-message');
    expect(context.extractionResult.content).toBe('native subscription fixture message');
    expect(context.extractionResult.content).not.toContain('subscribed for 62 months');
    expect(context.extractionResult.content).not.toContain('tt_user_gamma_1046');
  });
});
