describe('runtime module imports', () => {
  test('core content-script modules import without side effects', async () => {
    await expect(import('../../src/api.js')).resolves.toBeDefined();
    await expect(import('../../src/dom.js')).resolves.toBeDefined();
    await expect(import('../../src/state.js')).resolves.toBeDefined();
    await expect(import('../../src/ui.js')).resolves.toBeDefined();
  });

  test('background transport helpers import without extension globals', async () => {
    await expect(import('../../src/background/libreTranslateApi.js')).resolves.toBeDefined();
  });
});
