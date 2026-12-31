// Finding people who only watch: read receipts, roll calls and the weekly report.
const { idOf, numOf } = require('./ids');

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const KEEP_POSTS_MS = 30 * DAY;
const CHECK_POSTS = 10; // most recent messages to read receipts for

/**
 * @param {object} deps
 *   regulars(chat)  members the bot may judge: not admins, not the bot, not on the safe list
 *   post(chat, text, mentions) / dm(chat, text)  send to the group / privately to the boss
 */
module.exports = function createAttendance({ client, store, config, activity, strikes, log, now, timed, identify, regulars, nameOf, post, dm }) {
    const state = store.section('attendance'); // { posts: [{ id, at }], rollcall, lastReport }
    state.posts ||= [];
    const tag = (id) => '@' + numOf(id);

    /** Remember what the bot posted; WhatsApp only says who read your own messages. */
    function posted(id) {
        if (!id) return;
        state.posts = state.posts.filter(p => now() - p.at < KEEP_POSTS_MS).slice(-99);
        state.posts.push({ id, at: now() });
        store.save();
    }

    /** @returns {Promise<{checked: number, readers: Set<string>}>} */
    async function readersSince(chat, since) {
        const readers = new Set();
        let checked = 0;
        for (const p of state.posts.filter(x => x.at >= since).slice(-CHECK_POSTS)) {
            try {
                const message = await timed(client.getMessageById(p.id));
                const info = message && await timed(message.getInfo());
                if (!info) continue;
                checked += 1;
                for (const r of [...(info.read || []), ...(info.played || [])]) {
                    const id = idOf(r.id || r);
                    if (id) readers.add((await identify(id, chat)).id);
                }
            } catch (err) {
                log.warn('ATTENDANCE', `No read receipts for one message: ${err.message}`);
            }
        }
        return { checked, readers };
    }

    async function names(ids, max = 40) {
        const list = await Promise.all(ids.slice(0, max).map(async id => `• ${await nameOf(id) || numOf(id)}`));
        return list.join('\n') + (ids.length > max ? `\n…and ${ids.length - max} more` : '');
    }

    /** Inactive people split into those who read along and those who never open the group. */
    async function watchers(chat, days, kind) {
        const span = Math.min(days, Math.floor((now() - activity.since()) / DAY));
        if (span < 1) return '⚠️ I have been watching for less than a day. Ask me again tomorrow.';
        const { checked, readers } = await readersSince(chat, now() - span * DAY);
        if (!checked) {
            await post(chat, '👀 Attendance check. Nothing to do, carry on.');
            return `I need a message of my own to see who reads it, so I just posted one. Ask *!${kind}* again tomorrow.`;
        }
        const quiet = (await regulars(chat)).filter(id => activity.silentDays(id) >= span);
        const ids = quiet.filter(id => readers.has(id) === (kind === 'stalkers'));
        const title = kind === 'stalkers'
            ? `👀 Read my messages but did nothing, last ${span} day(s)`
            : `👻 Did nothing and no sign of reading, last ${span} day(s)`;
        return ids.length ? `${title} (${ids.length}):\n${await names(ids)}` : `✅ No ${kind} in the last ${span} day(s).`;
    }

    // ── Roll call ──────────────────────────────────────────────
    /** Anything they did since it started counts, so nobody has to react to that exact message. */
    async function absent(chat) {
        const { at } = state.rollcall;
        return (await regulars(chat)).filter(id => {
            const p = activity.get(id);
            return Math.max(p?.last || 0, p?.joined || 0) < at;
        });
    }

    async function startRollcall(chat, hours) {
        const running = state.rollcall && !state.rollcall.done;
        if (running) return `⚠️ A roll call is already running, ${Math.ceil((state.rollcall.endsAt - now()) / HOUR)} hour(s) left. *!rollcall stop* cancels it.`;
        const ids = await regulars(chat);
        if (!ids.length) return 'There is nobody to call.';
        const startedAt = now();
        const sent = await post(chat, `📋 *ROLL CALL*\nReact 👍 to this or send any message within ${hours} hours to stay in the group.\n${ids.map(tag).join(' ')}`, ids);
        if (!sent) return null;
        state.rollcall = { at: startedAt, endsAt: startedAt + hours * HOUR, done: false };
        store.save();
        return null;
    }

    function stopRollcall() {
        if (!state.rollcall) return 'No roll call is running.';
        delete state.rollcall;
        store.save();
        return '👍 Roll call cancelled.';
    }

    /** People who may be removed for missing it, or a reason why not. */
    async function rollcallAbsent(chat) {
        if (!state.rollcall) return { error: 'There was no roll call. Start one with *!rollcall 48*.' };
        if (!state.rollcall.done) return { error: `The roll call still has ${Math.ceil((state.rollcall.endsAt - now()) / HOUR)} hour(s) left.` };
        return { ids: await absent(chat), since: state.rollcall.at };
    }

    // ── Weekly report ──────────────────────────────────────────
    async function report(chat) {
        const days = Math.min(7, Math.max(1, Math.floor((now() - activity.since()) / DAY)));
        const everyone = chat.participants.map(p => idOf(p.id));
        const counts = everyone.map(id => ({ id, n: activity.messagesIn(id, days), r: activity.reactionsIn(id, days) }));
        const top = counts.filter(c => c.n + c.r > 0).sort((a, b) => b.n - a.n || b.r - a.r).slice(0, 5);
        const topLines = await Promise.all(top.map(async (c, i) => `${i + 1}. ${await nameOf(c.id) || numOf(c.id)}: ${c.n} messages, ${c.r} reactions`));
        const quiet = (await regulars(chat)).filter(id => activity.silentDays(id) >= days);
        const struck = everyone.filter(id => strikes.get(id) > 0);
        const struckLines = await Promise.all(struck.slice(0, 20).map(async id => `• ${await nameOf(id) || numOf(id)}: ${strikes.get(id)}/${config.MAX_STRIKES}`));
        return [
            `📊 *${chat.name}*, last ${days} day(s)`,
            `${everyone.length} people, ${counts.reduce((n, c) => n + c.n, 0)} messages, ${counts.reduce((n, c) => n + c.r, 0)} reactions`,
            `\n🏆 *Most active*\n${topLines.join('\n') || 'Nobody'}`,
            `\n😴 *Inactive (${quiet.length})*\n${quiet.length ? await names(quiet) : 'Nobody'}`,
            struckLines.length ? `\n⚠️ *Strikes*\n${struckLines.join('\n')}` : ''
        ].filter(Boolean).join('\n');
    }

    /** The latest moment the weekly report was due, in the computer's own time zone. */
    function lastDue() {
        const d = new Date(now());
        d.setHours(config.REPORT_HOUR, 0, 0, 0);
        d.setDate(d.getDate() - ((d.getDay() - config.REPORT_DAY + 7) % 7));
        if (d.getTime() > now()) d.setDate(d.getDate() - 7);
        return d.getTime();
    }

    /** Called every minute. Work missed while offline is done at the next start. */
    async function tick(getChat) {
        if (state.rollcall && !state.rollcall.done && now() >= state.rollcall.endsAt) {
            const chat = await getChat();
            const ids = await absent(chat);
            const sent = await dm(chat, ids.length
                ? `📋 Roll call finished. ${ids.length} did not answer:\n${await names(ids)}\n\nTo remove them, send *!kickabsent* in the group.`
                : '📋 Roll call finished. Everyone answered. ✅');
            if (sent) {
                state.rollcall.done = true;
                store.save();
            }
        }
        if (config.WEEKLY_REPORT) {
            if (!state.lastReport) {
                state.lastReport = now(); // first run: wait for the next due date
                store.save();
            } else if (state.lastReport < lastDue()) {
                const chat = await getChat();
                if (await dm(chat, await report(chat))) {
                    state.lastReport = now();
                    store.save();
                }
            }
        }
    }

    return { posted, watchers, startRollcall, stopRollcall, rollcallAbsent, report, tick, rollcallRunning: () => Boolean(state.rollcall && !state.rollcall.done) };
};
