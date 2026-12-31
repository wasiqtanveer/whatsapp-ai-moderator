// `npm start` runs this. It keeps index.js alive: if the bot exits because of a
// crash or a lost connection it is started again, waiting longer each time.
const { spawn } = require('child_process');
const path = require('path');
const log = require('./logger');

const CONFIG_ERROR = 78; // index.js exits with this when restarting cannot help
const MIN_WAIT = 5000;
const MAX_WAIT = 5 * 60 * 1000;
const HEALTHY_AFTER = 10 * 60 * 1000;

let wait = MIN_WAIT;
let stopping = false;
let child = null;

function start() {
    const startedAt = Date.now();
    child = spawn(process.execPath, [path.join(__dirname, 'index.js'), ...process.argv.slice(2)], { stdio: 'inherit' });
    child.on('exit', (code) => {
        if (stopping || code === 0) process.exit(0);
        if (code === CONFIG_ERROR) process.exit(code);
        if (Date.now() - startedAt > HEALTHY_AFTER) wait = MIN_WAIT;
        log.warn('SUPERVISOR', `Bot stopped (code ${code}). Restarting in ${wait / 1000}s...`);
        setTimeout(() => { if (!stopping) start(); }, wait);
        wait = Math.min(wait * 2, MAX_WAIT);
    });
}

// Ctrl+C reaches the bot as well; give it time to close the browser cleanly.
for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => {
        stopping = true;
        if (!child || child.exitCode !== null) process.exit(0);
        if (signal === 'SIGTERM') child.kill('SIGTERM');
        setTimeout(() => process.exit(0), 15000);
    });
}

start();
