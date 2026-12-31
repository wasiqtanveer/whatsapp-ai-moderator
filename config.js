const path = require('path');
require('dotenv').config({ quiet: true });

const env = process.env;
const csv = (v) => (v || '').split(',').map(s => s.replace(/\D/g, '')).filter(Boolean);
const words = (v) => v.split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
const bool = (v, fallback) => (v === undefined || v.trim() === '' ? fallback : /^(1|true|yes|on)$/i.test(v.trim()));
const num = (v, fallback) => {
    const n = Number(v);
    return v === undefined || v.trim() === '' || !Number.isFinite(n) || n <= 0 ? fallback : n;
};

const MINUTE = 60 * 1000;

// BOSS: the bot is a yes-man to these people. CO-ADMINS: respected, limited commands.
const BOSS_IDS = csv(env.BOSS_IDS);
const COADMIN_IDS = csv(env.COADMIN_IDS);

module.exports = {
    // Strikes, mutes and activity live in DATA_DIR, the WhatsApp login in SESSION_DIR.
    // On a server, point both at a disk that survives restarts.
    DATA_DIR: env.DATA_DIR || path.join(__dirname, 'data'),
    SESSION_DIR: env.SESSION_DIR || path.join(__dirname, '.wwebjs_auth'),

    // Empty = discovery mode: the bot only prints chat IDs so you can find yours.
    GROUP_ID: (env.GROUP_ID || '').trim(),

    BOSS_IDS,
    COADMIN_IDS,
    BOSS_NAME: env.BOSS_NAME || 'the big boss',
    COADMIN_TITLE: env.COADMIN_TITLE || 'Co-Admin',
    BOT_IDS: csv(env.BOT_IDS),
    BOT_NAME: (env.BOT_NAME || '').trim(), // optional, used when it introduces itself
    BOT_KEYWORD: (env.BOT_KEYWORD || '').trim(),

    // Log what would happen, but never delete, send or remove anything.
    DRY_RUN: process.argv.includes('--dry-run') || bool(env.DRY_RUN, false),

    // ── Discipline ──
    MAX_STRIKES: num(env.MAX_STRIKES, 3),
    STRIKE_EXPIRY_MS: num(env.STRIKE_EXPIRY_DAYS, 30) * 24 * 60 * MINUTE,
    // Violations this close together count as one strike, so a burst is one offence.
    STRIKE_COOLDOWN_MS: 10 * 1000,
    // true = the last strike removes the person; false = ask the boss first.
    AUTO_KICK: bool(env.AUTO_KICK, true),
    // false = plain warnings without a roast.
    ROAST_WARNINGS: bool(env.ROAST_WARNINGS, true),
    MUTE_MINUTES: 60,

    // ── Activity ──
    INACTIVE_DAYS: num(env.INACTIVE_DAYS, 7),
    ROLLCALL_HOURS: 48,
    // Sent privately to the boss. Day: 0 = Sunday. Times use the computer's time zone.
    WEEKLY_REPORT: bool(env.WEEKLY_REPORT, true),
    REPORT_DAY: 0,
    REPORT_HOUR: 20,
    // Greet new members with the rules.
    WELCOME: bool(env.WELCOME, true),
    // Everyone who joins within this time shares one greeting.
    WELCOME_WAIT_MS: num(env.WELCOME_WAIT_MINUTES, 30) * MINUTE,
    WELCOME_MAX_NAMES: 5, // more than this and they are greeted as a group, untagged
    // Most people one bulk removal may remove; mass removals get accounts banned.
    MAX_BULK_KICK: 10,

    // ── Rules ──
    MAX_MESSAGE_LENGTH: num(env.MAX_MESSAGE_LENGTH, 0), // 0 = no limit
    // Forwarded messages and links are always blocked, whatever their type.
    // Any of: image, video, sticker, audio, document, contact, location, poll. "none" allows all.
    BLOCKED_TYPES: words((env.BLOCKED_TYPES || '').trim() || 'sticker'),

    // ── Passes: "allow @user" ──
    PASS_DURATION_MS: 5 * MINUTE,
    PASS_ALLOWED_MESSAGES: 3,

    // ── Limits, to protect the AI quota and the WhatsApp account ──
    REPLY_COOLDOWN_MS: 30 * 1000,      // per member
    REPLIES_PER_MINUTE: 8,             // whole group
    TAGALL_COOLDOWN_MS: 10 * MINUTE,
    SEND_GAP_MS: 1000,

    KICK_CONFIRM_MS: MINUTE,

    WARN_MESSAGE: '@{user}, you broke a rule: {reason}. Strike {currentStrike}/{maxStrikes}.',
    KICK_MESSAGE: '@{user} was removed for repeatedly breaking the rules.',

    /**
     * Role from any of a person's numbers (@lid or phone, digits only).
     * @returns {'boss'|'coadmin'|'member'}
     */
    roleOf(nums) {
        const list = [...nums].filter(Boolean);
        if (list.some(n => this.BOSS_IDS.includes(n))) return 'boss';
        if (list.some(n => this.COADMIN_IDS.includes(n))) return 'coadmin';
        return 'member';
    }
};
