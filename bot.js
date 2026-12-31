// The moderation engine: everything that happens after a message arrives.
// It knows nothing about browsers or startup, so tests can drive it directly.
const { idOf, numOf } = require('./ids');
const createStrikes = require('./strikes');
const createPasses = require('./passes');
const createActivity = require('./activity');
const createAttendance = require('./attendance');

const MINUTE = 60 * 1000;
const STALE_COMMAND_MS = 2 * MINUTE;
const BOSS_ONLY = new Set(['kick', 'warn', 'forgive', 'mute', 'unmute', 'revoke', 'warninactive', 'kickinactive', 'rollcall', 'kickabsent', 'keep', 'unkeep', 'report']);
const COMMANDS = new Set([...BOSS_ONLY, 'mention', 'roast', 'announce', 'tagall', 'inactive', 'active', 'stalkers', 'ghosts', 'kept', 'stats', 'status', 'help', 'rules']);
const NEEDS_TARGET = new Set(['kick', 'warn', 'forgive', 'mute', 'unmute', 'revoke', 'mention', 'roast', 'keep', 'unkeep']);
// Messages WhatsApp generates itself, or that are not readable yet.
const SYSTEM_TYPES = new Set(['e2e_notification', 'notification', 'notification_template', 'gp2', 'protocol', 'ciphertext', 'revoked', 'call_log', 'broadcast_notification', 'debug', 'unknown']);

// The whole message must be the answer: "yeah I'll be there at 5" is not a yes.
const YES = /^(yes|y|yep|yeah|confirm|confirmed|do it|go ahead)[\s.!]*$/i;
const NO = /^(no|n|nope|cancel|stop|nvm|never ?mind)[\s.!]*$/i;

const HELP = [
    '*Boss*',
    '!kick @user · !warn @user reason · !forgive @user',
    '!mute @user 30 · !unmute @user · !revoke @user',
    '!warninactive 7 · !kickinactive 14',
    '!rollcall 48 · !rollcall stop · !kickabsent',
    '!keep @user · !unkeep @user · !report',
    '*Boss and co-admins*',
    'allow @user · !roast @user · !announce text · !tagall text',
    '!inactive 7 · !stalkers 7 · !ghosts 7 · !active 7',
    '!stats @user · !kept · !status · !rules'
].join('\n');

const timed = (promise, ms = 15000) => {
    let timer;
    return Promise.race([
        promise,
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timed out')), ms); })
    ]).finally(() => clearTimeout(timer));
};

module.exports = function createBot({ client, ai, config, rules, store, log, now = Date.now }) {
    const strikes = createStrikes(store, config, now);
    const passes = createPasses(config, now);
    const activity = createActivity(store, now);
    const mutes = store.section('mutes');       // id -> muted until
    const kept = store.section('kept');         // id -> true: never called inactive
    const botNums = new Set(config.BOT_IDS);
    const roleNums = { boss: new Set(), coadmin: new Set() }; // @lid numbers learned at startup
    const identities = new Map();               // id -> numbers of the same person
    const pending = new Map();                  // boss id -> { targets, expiry }
    const handled = new Set();                  // message ids already punished
    const lastReply = new Map();
    const lastEscalation = new Map();
    const lastWelcome = new Map();
    const welcome = store.section('welcome');   // { ids, dueAt }: joined, not greeted yet
    let recentReplies = [];
    let lastTagAll = 0;
    let aiState = 'not checked';
    const startedAt = now();

    const tag = (id) => '@' + numOf(id);

    // ── Doing things ───────────────────────────────────────────
    let outbox = Promise.resolve();
    const background = new Set();
    const inBackground = (promise) => {
        const p = promise.catch(err => log.error('CORE', err.message)).finally(() => background.delete(p));
        background.add(p);
    };

    /** Send one at a time with a gap. @returns {Promise<boolean>} whether it was sent */
    function send(chat, text, mentions = []) {
        const job = outbox.then(async () => {
            if (config.DRY_RUN) {
                log.warn('DRY-RUN', `would send: ${text}`);
                return true;
            }
            try {
                const sent = await timed(chat.sendMessage(text, { mentions: [...new Set(mentions)] }), 30000);
                attendance.posted(idOf(sent?.id));
                return true;
            } catch (err) {
                log.error('SEND', `Message not sent: ${err.message}`);
                return false;
            } finally {
                await new Promise(r => setTimeout(r, config.SEND_GAP_MS));
            }
        });
        outbox = job;
        return job;
    }

    /** Privately to every boss in the group. @returns {Promise<boolean>} whether one got it */
    async function dm(chat, text) {
        let delivered = false;
        for (const id of await bossesIn(chat)) {
            if (config.DRY_RUN) {
                log.warn('DRY-RUN', `would message the boss privately: ${text}`);
                delivered = true;
                continue;
            }
            try {
                const [pair] = await timed(client.getContactLidAndPhone([id]), 8000);
                await timed(client.sendMessage(idOf(pair?.pn) || id, text), 30000);
                delivered = true;
            } catch (err) {
                log.error('SEND', `Private message to the boss failed: ${err.message}`);
            }
        }
        return delivered;
    }

    async function bossesIn(chat) {
        const ids = [];
        for (const p of chat.participants) {
            if ((await identify(idOf(p.id), chat)).role === 'boss') ids.push(idOf(p.id));
        }
        return ids;
    }

    async function remove(chat, id) {
        if (config.DRY_RUN) {
            log.warn('DRY-RUN', `would remove ${numOf(id)}`);
            return true;
        }
        try {
            await timed(chat.removeParticipants([id]), 30000);
            // The library reports success even when nothing happened, so look.
            for (let i = 0; i < 4; i++) {
                const fresh = await timed(client.getChatById(idOf(chat.id) || config.GROUP_ID));
                if (!fresh.participants.some(p => idOf(p.id) === id)) return true;
                await new Promise(r => setTimeout(r, config.SEND_GAP_MS));
            }
            log.error('ENFORCE', `${numOf(id)} is still in the group after removal.`);
        } catch (err) {
            log.error('ENFORCE', `Could not remove ${numOf(id)}: ${err.message}`);
        }
        return false;
    }

    /** true / false, or null when the bot cannot find itself in the list */
    function botIsAdmin(chat) {
        const me = (chat.participants || []).find(p => botNums.has(numOf(p.id)));
        return me ? Boolean(me.isAdmin || me.isSuperAdmin) : null;
    }

    // ── Who is who ─────────────────────────────────────────────
    // One person has a phone number and a separate @lid number.
    async function numbersOf(id) {
        if (identities.has(id)) return identities.get(id);
        const nums = new Set([numOf(id)]);
        try {
            const [pair] = await timed(client.getContactLidAndPhone([id]), 8000);
            for (const other of [pair?.lid, pair?.pn]) if (other) nums.add(numOf(other));
            if (nums.size > 1) identities.set(id, nums);
        } catch (_) { /* not cached, so it is tried again next time */ }
        return nums;
    }

    async function identify(rawId, chat, contact) {
        const nums = new Set(await numbersOf(rawId));
        if (contact?.number) nums.add(String(contact.number).replace(/\D/g, ''));
        const participant = (chat.participants || []).find(p => nums.has(numOf(p.id)));
        const has = (set) => [...nums].some(n => set.has(n));
        let role = config.roleOf(nums);
        if (role === 'member' && has(roleNums.boss)) role = 'boss';
        if (role === 'member' && has(roleNums.coadmin)) role = 'coadmin';
        return {
            id: participant ? idOf(participant.id) : rawId,
            role,
            isBot: has(botNums),
            isAdmin: role !== 'member' || Boolean(participant && (participant.isAdmin || participant.isSuperAdmin))
        };
    }

    async function contactName(id) {
        try {
            const c = await timed(client.getContactById(id), 8000);
            return c.pushname || c.name || '';
        } catch (_) {
            return '';
        }
    }

    const withoutTags = (text) => text.replace(/@\d+/g, ' ').replace(/\s+/g, ' ').trim();
    const otherMentions = (message) => (message.mentionedIds || []).map(idOf).filter(id => id && !botNums.has(numOf(id)));

    /**
     * Who an admin means: an @mention, else the person whose message they replied
     * to, else a name. Never guesses: several matches is an error.
     * @returns {Promise<{id: string}|{error: string}>}
     */
    async function resolveTarget(chat, message, name, quoted) {
        const mentioned = otherMentions(message);
        if (mentioned.length > 1) return { error: 'One person at a time, please.' };
        if (mentioned.length === 1) return { id: (await identify(mentioned[0], chat)).id };
        if (quoted && !quoted.fromMe && idOf(quoted.author)) return { id: (await identify(idOf(quoted.author), chat)).id };

        const needle = String(name || '').replace(/^@/, '').toLowerCase().trim();
        if (!needle) return { error: 'Who? Tag them, or reply to their message.' };

        const digits = needle.replace(/[\s+()-]/g, '');
        if (/^\d{7,}$/.test(digits)) {
            for (const p of chat.participants) {
                if ((await numbersOf(idOf(p.id))).has(digits)) return { id: idOf(p.id) };
            }
            return { error: `${digits} is not in this group.` };
        }

        const people = await Promise.all(chat.participants.map(async p => ({
            id: idOf(p.id), name: (await contactName(idOf(p.id))).toLowerCase().trim()
        })));
        let hits = people.filter(p => p.name === needle);
        if (!hits.length) hits = people.filter(p => ` ${p.name} `.includes(` ${needle} `));
        if (hits.length === 1) return { id: hits[0].id };
        return { error: hits.length ? `${hits.length} people match "${needle}". Tag the one you mean.` : `I couldn't find "${needle}". Tag them instead.` };
    }

    // ── Rule breaking ──────────────────────────────────────────
    async function enforce(rule, message, chat, person, name) {
        const messageId = idOf(message.id);
        if (messageId && handled.has(messageId)) return;
        log.warn('VIOLATION', `${name} (${numOf(person.id)}) broke "${rule.name}"`);
        if (!(await deleteMessage(message, chat))) return;
        if (messageId) handled.add(messageId);
        if (handled.size > 1000) handled.delete(handled.values().next().value);

        if (now() - strikes.lastAt(person.id) < config.STRIKE_COOLDOWN_MS) {
            log.info('STRIKE', `${name}: same burst, no extra strike.`);
            return;
        }
        const count = strikes.add(person.id);
        log.info('STRIKE', `${name}: ${count}/${config.MAX_STRIKES}`);
        // Announce in the background so the next bad message is deleted without waiting for the AI.
        inBackground(count < config.MAX_STRIKES
            ? warn(chat, person, name, rule.reason, count)
            : strikeLimit(chat, person, name, rule.reason));
    }

    async function deleteMessage(message, chat) {
        // Without admin rights WhatsApp only deletes the bot's own copy, so say so instead.
        if (botIsAdmin(chat) === false) {
            log.error('ENFORCE', 'I am not a group admin, so I cannot delete messages. Make me an admin.');
            return false;
        }
        if (config.DRY_RUN) {
            log.warn('DRY-RUN', 'would delete the message');
            return true;
        }
        try {
            await timed(message.delete(true));
            log.ok('ENFORCE', 'Message deleted for everyone.');
            return true;
        } catch (err) {
            log.error('ENFORCE', `Delete failed: ${err.message}`);
            return false;
        }
    }

    async function warn(chat, person, name, reason, count) {
        const roast = config.ROAST_WARNINGS
            ? await ai.generateRoast(reason, { strike: count, maxStrikes: config.MAX_STRIKES, name })
            : null;
        const text = roast
            ? `${tag(person.id)} ${roast} (strike ${count}/${config.MAX_STRIKES})`
            : config.WARN_MESSAGE
                .replace('{user}', () => numOf(person.id))
                .replace('{reason}', () => reason)
                .replace('{currentStrike}', count)
                .replace('{maxStrikes}', config.MAX_STRIKES);
        const last = config.AUTO_KICK && count === config.MAX_STRIKES - 1 ? '\n⚠️ Last warning: the next one gets you removed.' : '';
        await send(chat, text + last, [person.id]);
    }

    async function strikeLimit(chat, person, name, reason) {
        if (config.AUTO_KICK) {
            if (!(await remove(chat, person.id))) return;
            strikes.reset(person.id);
            const roast = config.ROAST_WARNINGS ? await ai.generateRoast(reason, { kicked: true, name }) : null;
            await send(chat, roast ? `${tag(person.id)} ${roast}` : config.KICK_MESSAGE.replace('{user}', numOf(person.id)), [person.id]);
            log.ok('ENFORCE', `${name} removed.`);
            return;
        }
        if (now() - (lastEscalation.get(person.id) || 0) < 60 * MINUTE) return;
        lastEscalation.set(person.id, now());
        const bosses = await bossesIn(chat);
        await send(chat,
            `🚨 ${tag(person.id)} has reached ${config.MAX_STRIKES} strikes (${reason}).\n` +
            `${bosses.map(tag).join(' ') || 'Boss'}, reply *!kick ${tag(person.id)}* or *!forgive ${tag(person.id)}*.`,
            [person.id, ...bosses]);
    }

    // ── Commands ───────────────────────────────────────────────
    /** "!warn @user being rude" → { action, target, reason }. Works without the AI. */
    function parseCommand(text, message) {
        const m = /^!([a-z]+)\b\s*([\s\S]*)$/i.exec(text);
        if (!m || !COMMANDS.has(m[1].toLowerCase())) return null;
        const action = m[1].toLowerCase();
        const args = withoutTags(m[2]);
        const cmd = { action, target: args, text: args, reason: '', minutes: 0, days: 0, hours: 0, tagAll: false };
        const tagged = otherMentions(message).length > 0 || message.hasQuotedMsg;
        if (action === 'warn') {
            const [first, ...rest] = args.split(' ');
            cmd.reason = tagged ? args : rest.join(' ');
            cmd.target = tagged ? '' : first;
        }
        if (action === 'mention' && !tagged) {
            const [first, ...rest] = args.split(' ');
            cmd.target = first;
            cmd.text = rest.join(' ');
        }
        const n = /(?:^|\s)(\d{1,5})\s*[a-z]*$/i.exec(args);
        if (action === 'mute' && n) {
            cmd.minutes = Number(n[1]);
            cmd.target = args.slice(0, n.index).trim();
        }
        if (n) cmd.days = cmd.hours = Number(n[1]);
        return cmd;
    }

    /** Members who can be called inactive: not admins, not the bot, not on the safe list. */
    async function regulars(chat) {
        const ids = [];
        for (const p of chat.participants) {
            const person = await identify(idOf(p.id), chat);
            if (!person.isBot && !person.isAdmin && !kept[person.id]) ids.push(person.id);
        }
        return ids;
    }

    async function silentMembers(chat, days) {
        return (await regulars(chat))
            .map(id => ({ id, silent: activity.silentDays(id) }))
            .filter(s => s.silent >= days)
            .sort((a, b) => b.silent - a.silent);
    }

    const attendance = createAttendance({
        client, store, config, activity, strikes, log, now, timed, identify, regulars, nameOf: contactName, post: send, dm
    });

    /** Ask before a bulk removal. `still(id)` is checked again when the boss says yes. */
    async function askToRemove(chat, sender, ids, why, still) {
        const batch = ids.slice(0, config.MAX_BULK_KICK);
        pending.set(sender.id, { targets: batch, expiry: now() + config.KICK_CONFIRM_MS, still });
        const more = ids.length > batch.length ? ` (${batch.length} of ${ids.length}; run it again for the rest)` : '';
        await send(chat, `⚠️ Remove these ${batch.length} people, who ${why}?${more}\n${batch.map(tag).join(' ')}\nReply *yes* within 60 seconds.`, batch);
    }

    const rulesText = () => [
        `🤖 I'm ${config.BOT_NAME ? `${config.BOT_NAME}, ` : ''}the bot of this group. I help ${config.BOSS_NAME} keep it clean and friendly.`,
        '',
        'A few simple things to keep it nice for everyone:',
        ...rules.map(r => r.explain),
        '',
        `If something slips through, I'll remove the message and remind you. After ${config.MAX_STRIKES} times you may be removed from the group, so please take care. 🙏`,
        '',
        '💬 *Please stay active.* This group is made for interaction, so chat, reply, vote or just react whenever you can. ' +
            'If someone never takes part in any way, there is not much reason for them to be here, and we may remove them.'
    ].join('\n');

    const trackedDays = () => Math.floor((now() - activity.since()) / (24 * 60 * MINUTE));

    /** @returns {Promise<boolean>} false when this was conversation, not a command */
    async function execute(cmd, chat, message, sender, quoted) {
        if (!COMMANDS.has(cmd.action)) return false;
        const say = (text, mentions) => send(chat, text, mentions);

        if (BOSS_ONLY.has(cmd.action) && sender.role !== 'boss') {
            await say('⚠️ Only the big boss can use that command. 👑');
            return true;
        }
        if (message.timestamp && now() - message.timestamp * 1000 > STALE_COMMAND_MS) {
            log.warn('COMMAND', `Ignored an old "${cmd.action}" that arrived late.`);
            return true;
        }

        let target = null;
        if (NEEDS_TARGET.has(cmd.action) || (cmd.action === 'stats' && (cmd.target || otherMentions(message).length || quoted))) {
            const found = await resolveTarget(chat, message, cmd.target, quoted);
            if (found.error) {
                await say(`⚠️ ${found.error}`);
                return true;
            }
            target = await identify(found.id, chat);
        }
        if (['kick', 'warn', 'mute'].includes(cmd.action) && (target.isAdmin || target.isBot)) {
            await say(`⚠️ ${tag(target.id)} is ${target.isBot ? 'me' : 'an admin'}. I won't do that.`, [target.id]);
            return true;
        }
        const t = target && tag(target.id);
        log.event('COMMAND', `${cmd.action}${target ? ' → ' + numOf(target.id) : ''} (by ${sender.role})`);

        switch (cmd.action) {
            case 'kick':
                pending.set(sender.id, { targets: [target.id], expiry: now() + config.KICK_CONFIRM_MS });
                await say(`⚠️ Remove ${t} from the group? Reply *yes* within 60 seconds.`, [target.id]);
                break;
            case 'warn': {
                const count = strikes.add(target.id);
                const reason = cmd.reason || 'warning from the boss';
                if (count >= config.MAX_STRIKES) await strikeLimit(chat, target, await contactName(target.id), reason);
                else await say(`${t} ⚠️ Warning from the boss: ${reason}. Strike ${count}/${config.MAX_STRIKES}.`, [target.id]);
                break;
            }
            case 'forgive':
                strikes.reset(target.id);
                lastEscalation.delete(target.id);
                await say(`${t} ✅ The boss has cleared your strikes. Behave. 😇`, [target.id]);
                break;
            case 'mute': {
                const minutes = Math.min(Math.max(1, cmd.minutes || config.MUTE_MINUTES), 7 * 24 * 60);
                mutes[target.id] = now() + minutes * MINUTE;
                store.save();
                passes.revoke(target.id);
                await say(`${t} 🔇 Muted for ${minutes} minutes. Anything you send will be deleted.`, [target.id]);
                break;
            }
            case 'unmute':
                delete mutes[target.id];
                store.save();
                await say(`${t} 🔊 You can talk again.`, [target.id]);
                break;
            case 'revoke':
                passes.revoke(target.id);
                await say(`${t} 🔒 Your rule-free pass has been cancelled.`, [target.id]);
                break;
            case 'mention':
                await say(`${t} ${cmd.text}`.trim(), [target.id]);
                break;
            case 'roast':
                await say(`${t} ${await ai.roastPerson(await contactName(target.id) || cmd.target) || 'consider yourself roasted.'}`, [target.id]);
                break;
            case 'announce':
            case 'tagall': {
                const all = cmd.action === 'tagall' || cmd.tagAll;
                if (cmd.action === 'announce' && !cmd.text) {
                    await say('⚠️ Announce what?');
                    break;
                }
                if (all && now() - lastTagAll < config.TAGALL_COOLDOWN_MS) {
                    await say('⚠️ Everyone was tagged a few minutes ago. Give it a rest.');
                    break;
                }
                if (all) lastTagAll = now();
                const ids = all ? chat.participants.map(p => idOf(p.id)).filter(id => !botNums.has(numOf(id))) : [];
                await say([cmd.text && `📢 ${cmd.text}`, ids.map(tag).join(' ')].filter(Boolean).join('\n'), ids);
                break;
            }
            case 'inactive':
            case 'warninactive':
            case 'kickinactive': {
                const days = Math.max(1, Math.round(cmd.days || config.INACTIVE_DAYS));
                const known = trackedDays();
                // Listing early is harmless; warning or removing on half the evidence is not.
                if (known < 1 || (known < days && cmd.action !== 'inactive')) {
                    await say(`⚠️ I have only been watching for ${known} day(s), so I can't tell who did nothing for ${days}.`);
                    break;
                }
                const silent = await silentMembers(chat, Math.min(days, known));
                const span = known < days ? `the ${known} day(s) I have been watching` : `the last ${days} days`;
                if (!silent.length) {
                    await say(`✅ Everyone has done something in ${span}.`);
                } else if (cmd.action === 'inactive') {
                    const names = await Promise.all(silent.slice(0, 40).map(async s => `• ${await contactName(s.id) || numOf(s.id)}: ${s.silent} days`));
                    const more = silent.length > 40 ? `\n…and ${silent.length - 40} more` : '';
                    await say(`😴 No messages, reactions or votes in ${span} (${silent.length}):\n${names.join('\n')}${more}`);
                } else if (cmd.action === 'warninactive') {
                    const ids = silent.map(s => s.id);
                    await say(`👋 ${ids.map(tag).join(' ')}\nNo messages or reactions from you in ${days}+ days. Join in, or the boss may remove you.`, ids);
                } else {
                    await askToRemove(chat, sender, silent.map(s => s.id), `did nothing for ${days}+ days`, id => activity.silentDays(id) >= days);
                }
                break;
            }
            case 'stalkers':
            case 'ghosts':
                await say(await attendance.watchers(chat, Math.max(1, Math.round(cmd.days || config.INACTIVE_DAYS)), cmd.action));
                break;
            case 'rollcall': {
                const hours = Math.min(14 * 24, Math.max(1, Math.round(cmd.hours || config.ROLLCALL_HOURS)));
                const answer = /^(stop|cancel)\b/i.test(cmd.text) ? attendance.stopRollcall() : await attendance.startRollcall(chat, hours);
                if (answer) await say(answer);
                break;
            }
            case 'kickabsent': {
                const { ids, since, error } = await attendance.rollcallAbsent(chat);
                if (error) await say(`⚠️ ${error}`);
                else if (!ids.length) await say('✅ Everyone answered the roll call.');
                else await askToRemove(chat, sender, ids, 'missed the roll call', id => (activity.get(id)?.last || 0) < since);
                break;
            }
            case 'keep':
                kept[target.id] = true;
                store.save();
                await say(`🛡️ ${t} is on the safe list and won't be counted as inactive.`, [target.id]);
                break;
            case 'unkeep':
                delete kept[target.id];
                store.save();
                await say(`${t} is no longer on the safe list.`, [target.id]);
                break;
            case 'kept': {
                const names = await Promise.all(Object.keys(kept).map(async id => `• ${await contactName(id) || numOf(id)}`));
                await say(names.length ? `🛡️ Safe list:\n${names.join('\n')}` : 'The safe list is empty.');
                break;
            }
            case 'report':
                await say(await dm(chat, await attendance.report(chat)) ? '📊 Sent to you privately.' : '❌ I could not message you privately.');
                break;
            case 'rules':
                await say(rulesText());
                break;
            case 'active': {
                const days = Math.min(60, Math.max(1, Math.round(cmd.days || config.INACTIVE_DAYS)));
                const rows = chat.participants
                    .map(p => ({ id: idOf(p.id), n: activity.messagesIn(idOf(p.id), days), r: activity.reactionsIn(idOf(p.id), days) }))
                    .filter(r => r.n + r.r > 0).sort((a, b) => b.n - a.n || b.r - a.r).slice(0, 15);
                await say(rows.length
                    ? `💬 Most active, last ${days} days:\n${rows.map((r, i) => `${i + 1}. ${activity.get(r.id).name || numOf(r.id)}: ${r.n} messages, ${r.r} reactions`).join('\n')}`
                    : 'Nothing counted yet.');
                break;
            }
            case 'stats': {
                const id = target ? target.id : sender.id;
                const p = activity.get(id);
                await say(`${tag(id)}: ${activity.messagesIn(id, 7)} messages and ${activity.reactionsIn(id, 7)} reactions in 7 days (${p?.total || 0} and ${p?.reactions || 0} in total). ` +
                    `Last active: ${p?.last ? `${activity.silentDays(id)} day(s) ago` : 'never'}. Strikes: ${strikes.get(id)}/${config.MAX_STRIKES}.`, [id]);
                break;
            }
            case 'status':
                await say([
                    `🤖 Up ${Math.floor((now() - startedAt) / MINUTE)} min${config.DRY_RUN ? ' (DRY RUN)' : ''}`,
                    `Group admin: ${{ true: 'yes', false: 'NO, I cannot moderate' }[botIsAdmin(chat)] || 'unknown'}`,
                    `AI: ${aiState}`,
                    `People with strikes: ${strikes.activeCount()}`,
                    `Counting activity for ${trackedDays()} day(s)`
                ].join('\n'));
                break;
            case 'help':
                await say(HELP);
                break;
        }
        return true;
    }

    async function confirmKick(answer, chat, sender) {
        const { targets, still } = answer;
        const gone = [];
        for (const id of targets) {
            // Things may have changed since the question was asked.
            if ((await identify(id, chat)).isAdmin) continue;
            if (still && (kept[id] || !still(id))) continue;
            if (await remove(chat, id)) {
                gone.push(id);
                strikes.reset(id);
                delete mutes[id];
            }
            if (targets.length > 1) await new Promise(r => setTimeout(r, config.SEND_GAP_MS * 3));
        }
        store.save();
        await send(chat, gone.length
            ? `✅ Removed ${gone.map(tag).join(' ')}. As you command, boss. 👑`
            : '❌ Nobody was removed. Make sure I am a group admin.', gone);
        if (gone.length && gone.length < targets.length) await send(chat, `${targets.length - gone.length} could not be removed or no longer qualified.`);
        log.ok('COMMAND', `Removed ${gone.length}/${targets.length} (asked by ${numOf(sender.id)}).`);
    }

    /** Limits chatter with members, to protect the AI quota and the account. */
    function mayReply(id) {
        recentReplies = recentReplies.filter(t => now() - t < MINUTE);
        if (now() - (lastReply.get(id) || -Infinity) < config.REPLY_COOLDOWN_MS || recentReplies.length >= config.REPLIES_PER_MINUTE) return false;
        lastReply.set(id, now());
        recentReplies.push(now());
        return true;
    }

    // ── The pipeline. Order matters; see the README. ───────────
    async function process(message) {
        if (SYSTEM_TYPES.has(message.type)) return;
        const authorId = idOf(message.author);
        if (!authorId) return;
        const chat = await timed(message.getChat());
        if (!chat.isGroup) return;

        let contact = null;
        try { contact = await timed(message.getContact(), 8000); } catch (_) { /* name stays a number */ }
        const sender = await identify(authorId, chat, contact);
        if (sender.isBot) return;
        const name = contact?.pushname || contact?.name || numOf(sender.id);
        const body = message.body || '';
        log.event('INGEST', `${name} (${numOf(sender.id)}) type=${message.type} len=${body.length}`);
        activity.message(sender.id, name, message.timestamp ? message.timestamp * 1000 : now());

        const text = body.replace(/@(\d+)/g, (all, n) => (botNums.has(n) ? '' : all)).trim();
        const commander = sender.role !== 'member';

        // 1. "allow @user": must start the message, so "links are not allowed @user" is just talk.
        const toAllow = otherMentions(message);
        if (sender.isAdmin && toAllow.length && /^!?allow\b/i.test(withoutTags(text))) {
            const ids = [];
            for (const id of toAllow) ids.push((await identify(id, chat)).id);
            ids.forEach(id => passes.grant(id));
            await send(chat, `✅ ${ids.map(tag).join(' ')} you may send up to ${config.PASS_ALLOWED_MESSAGES} messages free of rules in the next ${Math.round(config.PASS_DURATION_MS / MINUTE)} minutes.`, ids);
            return;
        }

        // 2. The boss answering "remove them?"
        const question = pending.get(sender.id);
        if (question) {
            if (now() > question.expiry) pending.delete(sender.id);
            else if (YES.test(text)) {
                pending.delete(sender.id);
                await confirmKick(question, chat, sender);
                return;
            } else if (NO.test(text)) {
                pending.delete(sender.id);
                await send(chat, '👍 Cancelled. No one was removed.');
                return;
            }
        }

        // 3. Mutes, passes and rules. Group admins are exempt.
        if (!sender.isAdmin) {
            if (mutes[sender.id] > now()) {
                await deleteMessage(message, chat);
                return;
            }
            delete mutes[sender.id];
            const broken = rules.find(r => r.check(body, message));
            if (broken) {
                if (!passes.has(sender.id)) {
                    await enforce(broken, message, chat, sender, name);
                    return;
                }
                log.warn('OVERRIDE', `${name} used a pass (${passes.use(sender.id)} left).`);
            } else if (passes.has(sender.id)) passes.use(sender.id);
        }

        // 4. Typed commands.
        let quoted = null;
        if (message.hasQuotedMsg) {
            try { quoted = await timed(message.getQuotedMessage(), 8000); } catch (_) { /* treat as not quoting */ }
        }
        const command = commander && parseCommand(text, message);
        if (command) {
            await execute(command, chat, message, sender, quoted);
            return;
        }

        // 5. Talking to the bot.
        const mentioned = (message.mentionedIds || []).some(id => botNums.has(numOf(id)));
        const repliedTo = Boolean(quoted && (quoted.fromMe || botNums.has(numOf(quoted.author))));
        const keyword = config.BOT_KEYWORD && ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ')} `.includes(` ${config.BOT_KEYWORD.toLowerCase()} `);
        const triedCommand = !commander && Boolean(parseCommand(text, message));
        if (!mentioned && !repliedTo && !keyword && !triedCommand) return;

        if (commander) {
            const cmd = await ai.interpretCommand(text);
            if (cmd && await execute(cmd, chat, message, sender, quoted)) return;
            const reply = await ai.generateReply(text, { role: sender.role, name, coadminTitle: config.COADMIN_TITLE });
            await send(chat, `${tag(sender.id)} ${reply || 'My AI brain is offline, but typed commands still work. Send *!help*.'}`, [sender.id]);
            return;
        }
        // Members get one fixed answer and never reach the AI. During a roll call,
        // replying to the bot is how some people will answer it, so let that pass.
        if (repliedTo && !mentioned && !triedCommand && attendance.rollcallRunning()) return;
        if (!mayReply(sender.id)) return;
        await send(chat, `${tag(sender.id)} I only listen to ${config.BOSS_NAME}. 👑`, [sender.id]);
    }

    /** Text can be edited after it passed the rules, so check it again. */
    async function processEdit(message) {
        if (SYSTEM_TYPES.has(message.type) || message.fromMe) return;
        const chat = await timed(message.getChat());
        const authorId = idOf(message.author);
        if (!authorId || !chat.isGroup) return;
        const sender = await identify(authorId, chat);
        if (sender.isAdmin || sender.isBot || passes.has(sender.id)) return;
        const broken = rules.find(r => r.text && r.check(message.body || '', message));
        if (broken) await enforce(broken, message, chat, sender, await contactName(sender.id) || numOf(sender.id));
    }

    /** One greeting for everyone who joined during the wait. */
    async function greet(chat) {
        const here = new Set(chat.participants.map(p => idOf(p.id)));
        const ids = (welcome.ids || []).filter(id => here.has(id)); // some may have left again
        delete welcome.ids;
        delete welcome.dueAt;
        store.save();
        if (!ids.length) return;
        const crowd = ids.length > config.WELCOME_MAX_NAMES;
        const who = crowd ? `to our ${ids.length} new members` : ids.map(tag).join(' ');
        await send(chat, `👋 Welcome ${who}! Glad to have you here. 😊\n\n${rulesText()}`, crowd ? [] : ids);
    }

    /** Reacting or voting is taking part too, even for someone who never writes. */
    async function onInteraction(senderId, groupId, at) {
        if (idOf(groupId) !== config.GROUP_ID || !idOf(senderId)) return;
        const chat = await timed(client.getChatById(config.GROUP_ID));
        const sender = await identify(idOf(senderId), chat);
        if (!sender.isBot) activity.reaction(sender.id, at);
    }

    // One person's messages are handled in order; different people in parallel.
    const queues = new Map();
    function enqueue(message, handler) {
        const key = idOf(message.author);
        const job = (queues.get(key) || Promise.resolve())
            .then(() => handler(message))
            .catch(err => log.error('PIPELINE', `Message skipped: ${err.message || err}`))
            .finally(() => { if (queues.get(key) === job) queues.delete(key); });
        queues.set(key, job);
        return job;
    }
    const ours = (message) => idOf(message.from) === config.GROUP_ID;

    return {
        onMessage: (message) => (ours(message) ? enqueue(message, process) : Promise.resolve()),
        onEdit: (message) => (ours(message) ? enqueue(message, processEdit) : Promise.resolve()),

        onReaction(r) {
            if (!r.reaction) return Promise.resolve(); // a reaction being taken back
            // The library divides by 1000 whether WhatsApp sent seconds or milliseconds.
            const at = !r.timestamp ? now() : r.timestamp < 1e7 ? r.timestamp * 1e6 : r.timestamp * 1000;
            return onInteraction(r.senderId, r.msgId?.remote, at);
        },
        onVote(v) {
            if (!v.selectedOptions?.length) return Promise.resolve();
            return onInteraction(v.voter, v.parentMsgKey?.remote, v.interractedAtTs || now());
        },

        async onJoin(notification) {
            if (idOf(notification.chatId) !== config.GROUP_ID) return;
            const chat = await timed(notification.getChat());
            for (const raw of notification.recipientIds || []) {
                const person = await identify(idOf(raw), chat);
                if (person.isBot) continue;
                activity.joined(person.id);
                // Leaving and rejoining should not earn a second greeting the same day.
                if (!config.WELCOME || now() - (lastWelcome.get(person.id) || 0) < 24 * 60 * MINUTE) continue;
                lastWelcome.set(person.id, now());
                welcome.ids = [...new Set([...(welcome.ids || []), person.id])];
                welcome.dueAt ||= now() + config.WELCOME_WAIT_MS;
            }
            store.save();
        },

        /** Call every minute: greets new members, finishes roll calls, sends the weekly report. */
        async tick() {
            const getChat = () => timed(client.getChatById(config.GROUP_ID), 30000);
            if (welcome.dueAt && now() >= welcome.dueAt) await greet(await getChat());
            await attendance.tick(getChat);
        },

        /** Runs once connected: learn our own IDs and check that we can do the job. */
        async onReady() {
            const me = idOf(client.info?.wid);
            if (me) for (const n of await numbersOf(me)) botNums.add(n);
            for (const [role, ids] of [['boss', config.BOSS_IDS], ['coadmin', config.COADMIN_IDS]]) {
                for (const n of ids) {
                    roleNums[role].add(n);
                    // An @lid looked up as if it were a phone number finds nothing, which is harmless.
                    for (const other of await numbersOf(`${n}@c.us`)) roleNums[role].add(other);
                }
            }
            if ([...botNums].some(n => roleNums.boss.has(n))) {
                log.warn('CONFIG', 'The bot is running on the boss\'s own number, so it cannot see the boss\'s commands. Use a separate number.');
            }
            if (!config.BOSS_IDS.length) log.warn('CONFIG', 'BOSS_IDS is empty: nobody can use boss commands.');

            const state = await ai.check();
            aiState = state.ok ? state.detail : `OFF (${state.detail})`;
            log[state.ok ? 'ok' : 'warn']('LLM', `AI: ${aiState}`);

            try {
                const chat = await timed(client.getChatById(config.GROUP_ID), 30000);
                const admin = botIsAdmin(chat);
                if (admin === false) log.error('CORE', `I am NOT an admin of "${chat.name}", so I cannot delete or remove. Make me an admin.`);
                else log.ok('CORE', `Watching "${chat.name}" (${chat.participants.length} people). Group admin: ${admin === null ? 'unknown' : 'yes'}`);
            } catch (err) {
                log.error('CORE', `Cannot open the group ${config.GROUP_ID}: ${err.message}. Is the bot in it?`);
            }
        },

        /** Resolves when nothing is left to do. */
        async idle() {
            do {
                await Promise.all([...queues.values(), ...background]);
                await outbox;
            } while (queues.size || background.size);
        }
    };
};
