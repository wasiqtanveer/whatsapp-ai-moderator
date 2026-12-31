// Small JSON file on disk, so strikes and mutes survive a restart.
const fs = require('fs');
const path = require('path');

/** @param {string|null} file  null keeps everything in memory (dry run, tests) */
function createStore(file) {
    let data = {};
    if (file && fs.existsSync(file)) {
        try {
            data = JSON.parse(fs.readFileSync(file, 'utf8')) || {};
        } catch (_) {
            // Keep the unreadable file for inspection rather than overwriting it.
            fs.renameSync(file, `${file}.corrupt-${Date.now()}`);
        }
    }
    return {
        section(name) {
            if (!data[name]) data[name] = {};
            return data[name];
        },
        save() {
            if (!file) return;
            fs.mkdirSync(path.dirname(file), { recursive: true });
            // Write then rename: a crash midway cannot leave half a file.
            fs.writeFileSync(`${file}.tmp`, JSON.stringify(data, null, 2));
            fs.renameSync(`${file}.tmp`, file);
        }
    };
}

module.exports = { createStore };
