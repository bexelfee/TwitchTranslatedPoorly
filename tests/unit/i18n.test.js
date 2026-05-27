import { getUiMessages, UI_LANGUAGE_OPTIONS } from '../../src/ui/i18n.js';

describe('UI translations', () => {
  test('localizes the bug report action in every supported UI language', () => {
    for (const { value } of UI_LANGUAGE_OPTIONS) {
      const messages = getUiMessages(value);

      expect(messages.reportBugButton).toEqual(expect.any(String));
      expect(messages.reportBugButton.length).toBeGreaterThan(0);
      expect(messages.reportBugButtonTitle).toEqual(expect.any(String));
      expect(messages.reportBugButtonTitle.length).toBeGreaterThan(0);
    }
  });
});
