(function loadTwitchTranslateModule() {
    if (typeof chrome === 'undefined' || !chrome.runtime?.getURL) {
        return;
    }

    const mainUrl = chrome.runtime.getURL('src/main.js');

    import(mainUrl)
        .catch((error) => {
            console.error('Error loading TwitchTranslate module:', error);
        });
})();
