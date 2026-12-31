// Strikes per person, saved to disk. All of a person's strikes expire together
// once they have gone STRIKE_EXPIRY_MS without a new one.
module.exports = function createStrikes(store, config, now = Date.now) {
    const all = store.section('strikes'); // id -> { count, last }

    const current = (id) => {
        const s = all[id];
        if (!s) return null;
        if (now() - s.last > config.STRIKE_EXPIRY_MS) {
            delete all[id];
            return null;
        }
        return s;
    };

    return {
        add(id) {
            const count = (current(id)?.count || 0) + 1;
            all[id] = { count, last: now() };
            store.save();
            return count;
        },
        get: (id) => current(id)?.count || 0,
        lastAt: (id) => current(id)?.last || 0,
        reset(id) {
            delete all[id];
            store.save();
        },
        activeCount: () => Object.keys(all).filter(current).length
    };
};
