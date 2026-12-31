const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createStore } = require('../store');
const { findBrowser } = require('../browser');
const { clean } = require('../ai');

test('store: saves, reloads, and keeps a damaged file aside', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-'));
    const file = path.join(dir, 'data', 'state.json');
    const a = createStore(file);
    a.section('strikes').x = { count: 2 };
    a.save();
    assert.equal(createStore(file).section('strikes').x.count, 2);
    fs.writeFileSync(file, '{broken');
    assert.deepEqual(createStore(file).section('strikes'), {});
    assert.ok(fs.readdirSync(path.dirname(file)).some(f => f.includes('corrupt')));
    fs.rmSync(dir, { recursive: true });
});

test('browser: falls back to installed Chrome, explains when there is none', () => {
    const chrome = path.join('PF', 'Google', 'Chrome', 'Application', 'chrome.exe');
    assert.equal(findBrowser({ PROGRAMFILES: 'PF' }, p => p === chrome), chrome);
    assert.throws(() => findBrowser({}, () => false), /No Chrome found/);
    assert.throws(() => findBrowser({ CHROME_PATH: 'nope' }, () => false), /CHROME_PATH/);
});

test('AI text cannot tag people or post links', () => {
    assert.equal(clean('"Nice try\n@everyone see https://x.com now"'), 'Nice try see now');
    assert.equal(clean('   '), null);
});
