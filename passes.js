// "allow @user": skips the rules for PASS_ALLOWED_MESSAGES messages or
// PASS_DURATION_MS, whichever runs out first. In memory only; passes are short.
module.exports = function createPasses(config, now = Date.now) {
    const passes = {}; // id -> { expiry, remaining }

    return {
        grant(id) {
            passes[id] = { expiry: now() + config.PASS_DURATION_MS, remaining: config.PASS_ALLOWED_MESSAGES };
        },
        has(id) {
            const p = passes[id];
            if (p && now() <= p.expiry && p.remaining > 0) return true;
            delete passes[id];
            return false;
        },
        /** Spend one message; returns how many are left. */
        use(id) {
            const p = passes[id];
            if (!p) return 0;
            p.remaining -= 1;
            if (p.remaining <= 0) delete passes[id];
            return Math.max(0, p.remaining);
        },
        revoke(id) {
            delete passes[id];
        }
    };
};
