// Who is taking part: messages, reactions and poll votes. Stores counts and times only, never what anyone wrote.
const DAY = 24 * 60 * 60 * 1000;
const KEEP_DAYS = 60;

module.exports = function createActivity(store, now = Date.now) {
    const people = store.section('activity'); // id -> { name, joined, last, total, reactions, days, reactionDays }
    const meta = store.section('activityMeta');
    if (!meta.since) {
        meta.since = now();
        store.save();
    }

    const dayKey = (t) => new Date(t).toISOString().slice(0, 10);
    const entry = (id) => (people[id] ||= { name: '', last: 0, total: 0, days: {} });

    const count = (p, field, at) => {
        const when = Math.min(at, now());
        p.last = Math.max(p.last, when);
        const days = (p[field] ||= {});
        days[dayKey(when)] = (days[dayKey(when)] || 0) + 1;
        const oldest = dayKey(now() - KEEP_DAYS * DAY);
        for (const d of Object.keys(days)) if (d < oldest) delete days[d];
        store.save();
    };
    const sum = (counts, days) => {
        const from = dayKey(now() - (days - 1) * DAY);
        return Object.entries(counts || {}).reduce((n, [d, c]) => (d >= from ? n + c : n), 0);
    };

    return {
        /** When counting began. Nobody can be called silent for longer than this. */
        since: () => meta.since,

        /** @param {number} at  when it was sent, which can be before it reached us */
        message(id, name, at = now()) {
            const p = entry(id);
            if (name) p.name = name;
            p.total += 1;
            count(p, 'days', at);
        },

        /** A reaction or poll vote. WhatsApp can deliver the same one twice. */
        reaction(id, at = now()) {
            const p = entry(id);
            if (at <= (p.lastReaction || 0)) return;
            p.lastReaction = at;
            p.reactions = (p.reactions || 0) + 1;
            count(p, 'reactionDays', at);
        },

        joined(id) {
            entry(id).joined = now();
            store.save();
        },

        get: (id) => people[id] || null,

        messagesIn: (id, days) => sum(people[id]?.days, days),
        reactionsIn: (id, days) => sum(people[id]?.reactionDays, days),

        /** Whole days since they last did anything, or since they joined / tracking began. */
        silentDays(id) {
            const p = people[id];
            const from = Math.max(p?.last || 0, p?.joined || 0, meta.since);
            return Math.floor((now() - from) / DAY);
        }
    };
};
