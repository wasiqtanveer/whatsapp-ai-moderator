// Finds a browser to run WhatsApp Web in. Puppeteer's own Chrome lives inside a
// Windows user profile and disappears with it, so an installed Chrome/Edge is an
// equally good answer.
const fs = require('fs');
const path = require('path');

function findBrowser(env = process.env, exists = fs.existsSync) {
    if (env.CHROME_PATH) {
        if (exists(env.CHROME_PATH)) return env.CHROME_PATH;
        throw new Error(`CHROME_PATH is set but there is no file at: ${env.CHROME_PATH}`);
    }

    const candidates = [];
    try {
        candidates.push(require('puppeteer').executablePath());
    } catch (_) { /* puppeteer has no browser of its own */ }

    for (const root of [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA].filter(Boolean)) {
        candidates.push(path.join(root, 'Google', 'Chrome', 'Application', 'chrome.exe'));
    }
    for (const root of [env.PROGRAMFILES, env['PROGRAMFILES(X86)']].filter(Boolean)) {
        candidates.push(path.join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
    }
    candidates.push(
        '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser',
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
    );

    const found = candidates.find(c => c && exists(c));
    if (!found) {
        throw new Error('No Chrome found. Install Google Chrome, or run "npx puppeteer browsers install chrome", or set CHROME_PATH in .env.');
    }
    return found;
}

module.exports = { findBrowser };
