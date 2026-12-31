// Startup, connection and recovery. What happens to messages is in bot.js.
const path = require('path');
const { Client, LocalAuth } = require('whatsapp-web.js');
const qrcode = require('qrcode-terminal');
const config = require('./config');
const rules = require('./rules');
const ai = require('./ai');
const log = require('./logger');
const createBot = require('./bot');
const { createStore } = require('./store');
const { findBrowser } = require('./browser');
const { idOf } = require('./ids');

const CONFIG_ERROR = 78;                    // tells the supervisor not to restart
const READY_TIMEOUT_MS = 5 * 60 * 1000;     // from login to fully synced
const HEALTH_CHECK_MS = 60 * 1000;

log.banner();
log.info('CONFIG', `${rules.length} rules: ${rules.map(r => r.name).join(', ')}`);
log.info('CONFIG', `Blocked types: ${config.BLOCKED_TYPES.join(', ')}  |  Max length: ${config.MAX_MESSAGE_LENGTH || 'no limit'}`);
log.info('CONFIG', `Strikes: ${config.MAX_STRIKES}, then ${config.AUTO_KICK ? 'removed automatically' : 'the boss decides'}`);
log.info('CONFIG', `Target group: ${config.GROUP_ID || 'none, discovery mode (prints chat IDs)'}`);
if (config.DRY_RUN) log.warn('CONFIG', 'DRY RUN: nothing will be deleted, sent, removed or saved.');

let executablePath;
try {
    executablePath = findBrowser();
    log.info('CONFIG', `Browser: ${executablePath}`);
} catch (err) {
    log.error('CONFIG', err.message);
    process.exit(CONFIG_ERROR);
}

const client = new Client({
    authStrategy: new LocalAuth({ dataPath: config.SESSION_DIR }),
    puppeteer: {
        headless: true,
        executablePath,
        // Chrome refuses to start as root, which is how most servers run it, without this.
        args: process.platform === 'linux' ? ['--no-sandbox', '--disable-dev-shm-usage'] : []
    }
});

// One file per group, so a test group's history never counts against the real one.
const stateFile = path.join(config.DATA_DIR, `${config.GROUP_ID.replace(/\W/g, '_') || 'none'}.json`);
const store = createStore(config.DRY_RUN || !config.GROUP_ID ? null : stateFile);
const bot = createBot({ client, ai, config, rules, store, log });

// ── Stopping ───────────────────────────────────────────────────
let stopping = false;
async function stop(code, reason) {
    if (stopping) return;
    stopping = true;
    log[code === 0 ? 'info' : 'error']('CORE', reason);
    const browser = client.pupBrowser?.process?.();
    await Promise.race([
        client.destroy().catch(() => {}),
        new Promise(r => setTimeout(r, 8000))
    ]);
    // A leftover browser would keep the session locked and block the next start.
    if (browser && browser.exitCode === null) browser.kill();
    process.exit(code);
}
process.on('SIGINT', () => stop(0, 'Shutting down.'));
process.on('SIGTERM', () => stop(0, 'Shutting down.'));
process.on('unhandledRejection', (err) => log.error('CORE', `Unhandled error: ${err?.message || err}`));
process.on('uncaughtException', (err) => stop(1, `Crash: ${err.stack || err}`));

// ── Connecting ─────────────────────────────────────────────────
// WhatsApp now shows its QR code with a prefix that the library's own rebuilt
// code lacks, and phones reject the latter. Prefer the code on the page.
async function visibleQr(fallback) {
    for (let i = 0; i < 10; i++) {
        const code = await client.pupPage
            .evaluate(() => document.querySelector('[data-ref]')?.getAttribute('data-ref'))
            .catch(() => null);
        if (code) return code;
        await new Promise(r => setTimeout(r, 500));
    }
    return fallback;
}

client.on('qr', async (qr) => {
    const code = await visibleQr(qr);
    log.info('AUTH', 'Scan this with the bot\'s phone (WhatsApp → Linked Devices → Link a Device):');
    qrcode.generate(code, { small: true });
});

let readyTimer = null;
client.on('authenticated', () => {
    log.ok('AUTH', 'Logged in. Syncing...');
    clearTimeout(readyTimer);
    readyTimer = setTimeout(() => stop(1, 'Logged in but never finished syncing.'), READY_TIMEOUT_MS);
});
client.on('auth_failure', (msg) => stop(1, `Login failed: ${msg}`));
client.on('loading_screen', (percent) => log.info('SYNC', `Loading... ${percent}%`));
client.on('disconnected', (reason) => {
    // On a logout the library deletes the dead session first; let it finish.
    setTimeout(() => stop(1, `Disconnected (${reason}).`), 5000);
});

let healthTimer = null;
client.on('ready', async () => {
    clearTimeout(readyTimer);
    if (healthTimer) return;
    log.ok('CORE', 'Connected.');
    healthTimer = watchConnection();
    if (config.GROUP_ID) {
        await bot.onReady();
        let busy = false;
        setInterval(async () => {
            if (busy) return;
            busy = true;
            await bot.tick().catch(err => log.error('CORE', `Scheduled work failed: ${err.message}`));
            busy = false;
        }, 60 * 1000);
    } else log.info('DISCOVERY', 'Send a message in your group; its ID will appear here.');
});

function watchConnection() {
    let failures = 0;
    return setInterval(async () => {
        const state = await Promise.race([
            client.getState().catch(err => `error: ${err.message}`),
            new Promise(r => setTimeout(() => r('no answer'), 20000))
        ]);
        failures = state === 'CONNECTED' ? 0 : failures + 1;
        if (failures) log.warn('CONN', `Connection check ${failures}/3 failed: ${state}`);
        if (failures >= 3) stop(1, 'Connection lost.');
    }, HEALTH_CHECK_MS);
}

// ── Events ─────────────────────────────────────────────────────
if (config.GROUP_ID) {
    client.on('message', (m) => bot.onMessage(m));
    client.on('message_edit', (m) => bot.onEdit(m));
    client.on('message_reaction', (r) => bot.onReaction(r).catch(err => log.error('CORE', `Reaction not counted: ${err.message}`)));
    client.on('vote_update', (v) => bot.onVote(v).catch(err => log.error('CORE', `Vote not counted: ${err.message}`)));
    client.on('group_join', (n) => bot.onJoin(n).catch(err => log.error('CORE', `Join not recorded: ${err.message}`)));
} else {
    client.on('message', async (m) => {
        const chat = await m.getChat().catch(() => null);
        if (chat?.isGroup) log.info('DISCOVERY', `group "${chat.name}"  GROUP_ID=${idOf(m.from)}  author=${idOf(m.author)}`);
    });
}

log.info('CORE', 'Starting WhatsApp Web...');
client.initialize().catch((err) => stop(1, `Could not start WhatsApp Web: ${err?.message || err}`));
