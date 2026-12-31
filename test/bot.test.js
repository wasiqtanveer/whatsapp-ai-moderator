const test = require('node:test');
const assert = require('node:assert/strict');
const createBot = require('../bot');
const rules = require('../rules');
const baseConfig = require('../config');
const { createStore } = require('../store');

const DAY = 24 * 60 * 60 * 1000;
const quiet = Object.fromEntries(['info', 'ok', 'warn', 'error', 'debug', 'event'].map(k => [k, () => {}]));

// Phone numbers and @lid numbers differ, exactly as in WhatsApp.
const PEOPLE = {
    boss: { lid: '111', pn: '9200', name: 'Wasiq', admin: true },
    coadmin: { lid: '222', pn: '9201', name: 'Arsalan' },
    khayam: { lid: '333', pn: '9202', name: 'Khayam' },
    short: { lid: '444', pn: '9203', name: 'A' },
    groupAdmin: { lid: '555', pn: '9204', name: 'Hamza', admin: true },
    ali1: { lid: '666', pn: '9205', name: 'Ali Raza' },
    ali2: { lid: '777', pn: '9206', name: 'Ali Khan' },
    bot: { lid: '999', pn: '9299', name: 'Bot', admin: true }
};

async function setup({ config = {}, ai = {}, start = 1_800_000_000_000, store = createStore(null), idShape } = {}) {
    let time = start;
    const out = [];
    const wrap = idShape || ((s) => ({ _serialized: s }));
    const find = (id) => Object.values(PEOPLE).find(p => id === `${p.lid}@lid` || id === `${p.pn}@c.us`);
    const chat = {
        isGroup: true, name: 'Test', id: wrap('g@g.us'),
        participants: Object.values(PEOPLE).map(p => ({ id: wrap(`${p.lid}@lid`), isAdmin: !!p.admin })),
        async sendMessage(text) { out.push('SEND ' + text); return { id: wrap('post' + out.length) }; },
        async removeParticipants([id]) {
            out.push('REMOVE ' + id);
            if (!chat.stuck) chat.participants = chat.participants.filter(p => (p.id._serialized || p.id.$1) !== id);
        }
    };
    const client = {
        info: { wid: wrap('9299@c.us') },
        async getChatById() { return chat; },
        async sendMessage(to, text) { out.push(`DM ${to} ${text}`); },
        async getMessageById(id) { return { getInfo: async () => ({ read: chat.readers || [], id }) }; },
        async getContactById(id) { const p = find(id); return { pushname: p?.name, number: p?.pn }; },
        async getContactLidAndPhone(ids) { return ids.map(id => { const p = find(id); return p ? { lid: `${p.lid}@lid`, pn: `${p.pn}@c.us` } : {}; }); }
    };
    const fakeAi = {
        generateRoast: async () => 'ROAST', generateReply: async () => 'REPLY', roastPerson: async () => 'BURN',
        interpretCommand: async () => ({ action: 'chat' }), check: async () => ({ ok: true, detail: 'fake' }), ...ai
    };
    const bot = createBot({
        client, ai: fakeAi, rules, store, log: quiet, now: () => time,
        config: Object.assign(Object.create(baseConfig), {
            GROUP_ID: 'g@g.us', BOSS_IDS: ['9200'], COADMIN_IDS: ['9201'], BOT_IDS: [], BOT_KEYWORD: '',
            DRY_RUN: false, AUTO_KICK: false, ROAST_WARNINGS: true, WEEKLY_REPORT: false, BOSS_NAME: 'Wasiq', MAX_STRIKES: 3, SEND_GAP_MS: 0, ...config
        })
    });
    await bot.onReady();
    let n = 0;
    const make = (who, body, extra = {}) => ({
        id: wrap(`m${++n}`), from: 'g@g.us', author: `${PEOPLE[who].lid}@lid`, body, type: 'chat', timestamp: time / 1000,
        mentionedIds: [...body.matchAll(/@(\d+)/g)].map(m => wrap(`${m[1]}@lid`)),
        getChat: async () => chat, getContact: async () => ({ pushname: PEOPLE[who].name, number: PEOPLE[who].pn }),
        delete: async () => { out.push('DELETE'); }, ...extra
    });
    return {
        out, chat, bot, store, make,
        say: async (who, body, extra) => { await bot.onMessage(make(who, body, extra)); await bot.idle(); },
        wait: (ms) => { time += ms; },
        removed: () => out.filter(l => l.startsWith('REMOVE')),
        has: (s) => out.some(l => l.includes(s))
    };
}

test('links are caught, ordinary words are not', () => {
    const url = rules.find(r => r.name === 'No URLs');
    for (const s of ['https://x.com', 'wa.me/92300', 'chat.whatsapp.com/AbC', 'bit.ly/abc', 't.me/spam', 'spam-site.com', 'WWW.foo.pk', 'see goo.gl/x', 'wa\u200B.me/1']) {
        assert.equal(url.check(s, { type: 'chat' }), true, s);
    }
    for (const s of ['I got an http error', 'ok.me too', 'done.in 5 min', 'mail ali.khan@gmail.com', '3.5 hours', 'wait...what', 'yes.no.maybe', 'node.js is fine']) {
        assert.equal(url.check(s, { type: 'chat' }), false, s);
    }
    assert.equal(url.check('', { type: 'groups_v4_invite' }), true);
});

test('stickers, links and anything forwarded go; own photos and voice notes stay', async () => {
    const t = await setup();
    for (const type of ['ptt', 'audio', 'image', 'video', 'document']) await t.say('khayam', '', { type, hasMedia: true });
    assert.deepEqual(t.out, []);
    const bad = [['', { type: 'sticker' }], ['', { type: 'ptt', isForwarded: true }], ['', { type: 'image', isForwarded: true }],
        ['hello', { isForwarded: true }], ['look wa.me/1', { type: 'image' }]];
    for (const [i, [body, extra]] of bad.entries()) {
        await t.say('khayam', body, extra);
        assert.equal(t.out.filter(l => l === 'DELETE').length, i + 1, JSON.stringify(extra));
    }
});

test('the boss, co-admins and group admins may share links and forwards', async () => {
    const t = await setup();
    for (const who of ['boss', 'coadmin', 'groupAdmin']) await t.say(who, 'https://x.com', { isForwarded: true });
    assert.deepEqual(t.out, []);
});

test('default: warning, last warning, removed', async () => {
    const t = await setup({ config: { AUTO_KICK: baseConfig.AUTO_KICK } });
    for (let i = 0; i < 3; i++) { await t.say('khayam', 'https://s.com'); t.wait(20000); }
    assert.ok(!t.out[1].includes('Last warning') && t.out[3].includes('Last warning'), t.out.join('|'));
    assert.deepEqual(t.removed(), ['REMOVE 333@lid']);
});

test('a violation deletes, strikes and warns', async () => {
    const t = await setup();
    await t.say('khayam', 'https://spam.com');
    assert.deepEqual(t.out, ['DELETE', 'SEND @333 ROAST (strike 1/3)']);
});

test('moderation works with the AI down', async () => {
    const t = await setup({ ai: { generateRoast: async () => null } });
    await t.say('khayam', 'https://spam.com');
    assert.ok(t.has('Strike 1/3'));
});

test('a burst is one strike but every message is deleted', async () => {
    const t = await setup();
    await Promise.all([1, 2, 3, 4, 5].map(i => t.say('khayam', `https://s.com/${i}`)));
    assert.equal(t.out.filter(l => l === 'DELETE').length, 5);
    assert.equal(t.out.filter(l => l.startsWith('SEND')).length, 1);
});

test('strike 3 asks the boss when AUTO_KICK is off', async () => {
    const t = await setup();
    for (let i = 0; i < 3; i++) { await t.say('khayam', 'https://s.com'); t.wait(20000); }
    assert.equal(t.removed().length, 0);
    assert.ok(t.has('@111, reply *!kick @333*'));
});

test('strike 3 removes with AUTO_KICK, and only claims it when it worked', async () => {
    const t = await setup({ config: { AUTO_KICK: true } });
    for (let i = 0; i < 3; i++) { await t.say('khayam', 'https://s.com'); t.wait(20000); }
    assert.deepEqual(t.removed(), ['REMOVE 333@lid']);

    const stuck = await setup({ config: { AUTO_KICK: true } });
    stuck.chat.stuck = true;
    for (let i = 0; i < 3; i++) { await stuck.say('khayam', 'https://s.com'); stuck.wait(20000); }
    assert.equal(stuck.out.filter(l => l.startsWith('SEND')).length, 2);
});

test('strikes survive a restart and expire', async () => {
    const t = await setup();
    await t.say('khayam', 'https://s.com');
    const again = await setup({ store: t.store, start: 1_800_000_000_000 + DAY });
    await again.say('khayam', 'https://s.com');
    assert.ok(again.has('strike 2/3'));
    again.wait(31 * DAY);
    await again.say('khayam', 'https://s.com');
    assert.ok(again.has('strike 1/3'));
});

test('group admins are never moderated, even when talking to the bot', async () => {
    const t = await setup();
    for (let i = 0; i < 3; i++) { await t.say('groupAdmin', '@999 HELLO EVERYBODY LOOK'); t.wait(60000); }
    assert.ok(!t.has('DELETE') && !t.removed().length);
});

test('kick needs an exact yes', async () => {
    const t = await setup();
    await t.say('boss', '!kick @333');
    await t.say('boss', 'yeah i will be there at 5');
    assert.equal(t.removed().length, 0);
    await t.say('khayam', 'yes');
    assert.equal(t.removed().length, 0);
    await t.say('boss', 'Yes!');
    assert.deepEqual(t.removed(), ['REMOVE 333@lid']);
});

test('kick confirmation expires', async () => {
    const t = await setup();
    await t.say('boss', '!kick @333');
    t.wait(61000);
    await t.say('boss', 'yes');
    assert.equal(t.removed().length, 0);
});

test('admins, co-admins and the bot cannot be kicked, warned or muted', async () => {
    const t = await setup();
    for (const cmd of ['kick', 'warn', 'mute']) {
        for (const who of ['222', '555', '999']) await t.say('boss', `!${cmd} @${who}`);
    }
    await t.say('boss', 'yes');
    assert.equal(t.removed().length, 0);
    assert.equal(t.out.length, 9);
    assert.ok(t.out.slice(0, 9).every(l => /an admin|I couldn't|Who\?|is me/.test(l)), t.out.join('\n'));
});

test('names: exact people only, never a guess', async () => {
    const t = await setup({ ai: { interpretCommand: async (s) => ({ action: 'kick', target: s.split(' ').pop() }) } });
    await t.say('boss', '@999 kick khayam');
    assert.ok(t.has('Remove @333'));
    await t.say('boss', '@999 kick ali');
    assert.ok(t.has('2 people match'));
    await t.say('boss', '@999 kick nobody');
    assert.ok(t.has("couldn't find"));
});

test('replying to a message targets its author', async () => {
    const t = await setup();
    await t.say('boss', '!kick', { hasQuotedMsg: true, getQuotedMessage: async () => ({ author: '333@lid', fromMe: false }) });
    assert.ok(t.has('Remove @333'));
});

test('only the boss can use boss commands; members have none', async () => {
    const t = await setup();
    await t.say('coadmin', '!kick @333');
    assert.ok(t.has('Only the big boss'));
    const before = t.out.length;
    await t.say('khayam', '!kick @444');
    assert.deepEqual(t.out.slice(before), ['SEND @333 I only listen to Wasiq. 👑']);
});

test('allow must start the message', async () => {
    const t = await setup();
    await t.say('boss', '@333 links are not allowed here');
    await t.say('khayam', 'https://a.com');
    assert.ok(t.has('DELETE'));
    t.wait(60000);
    await t.say('boss', 'allow @333');
    const before = t.out.length;
    for (let i = 0; i < 3; i++) await t.say('khayam', 'https://a.com');
    assert.equal(t.out.length, before);
    await t.say('khayam', 'https://a.com');
    assert.ok(t.out.length > before);
});

test('mute deletes messages until it ends', async () => {
    const t = await setup();
    await t.say('boss', '!mute @333 30');
    assert.ok(t.has('Muted for 30 minutes'));
    await t.say('khayam', 'hello');
    assert.equal(t.out.filter(l => l === 'DELETE').length, 1);
    t.wait(31 * 60000);
    await t.say('khayam', 'hello');
    assert.equal(t.out.filter(l => l === 'DELETE').length, 1);
});

test('without admin rights nothing is claimed', async () => {
    const t = await setup();
    t.chat.participants.find(p => p.id._serialized === '999@lid').isAdmin = false;
    await t.say('khayam', 'https://s.com');
    assert.deepEqual(t.out, []);
});

test('dry run touches nothing', async () => {
    const t = await setup({ config: { DRY_RUN: true, AUTO_KICK: true } });
    for (let i = 0; i < 3; i++) { await t.say('khayam', 'https://s.com'); t.wait(20000); }
    assert.deepEqual(t.out, []);
});

test('an edited message is checked again, once', async () => {
    const t = await setup();
    const m = t.make('khayam', 'hello');
    await t.bot.onMessage(m);
    m.body = 'https://spam.com';
    await t.bot.onEdit(m);
    await t.bot.onEdit(m);
    await t.bot.idle();
    assert.equal(t.out.filter(l => l === 'DELETE').length, 1);
});

test('a WhatsApp error skips one message, not the bot', async () => {
    const t = await setup();
    await t.say('khayam', 'hi', { getChat: async () => { throw new Error('r: r'); } });
    await t.say('khayam', 'https://s.com');
    assert.ok(t.has('DELETE'));
});

test('members are told who the bot listens to, never obeyed, and never reach the AI', async () => {
    const t = await setup({ ai: { interpretCommand: async () => assert.fail('AI used'), generateReply: async () => assert.fail('AI used') } });
    await t.say('khayam', '@999 kick @444');
    await t.say('khayam', '@999 hello?');
    assert.deepEqual(t.out, ['SEND @333 I only listen to Wasiq. 👑']);
    await t.say('khayam', 'yes');
    assert.equal(t.removed().length, 0);
});

test('AI down: typed commands work and the boss is told', async () => {
    const t = await setup({ ai: { interpretCommand: async () => null, generateReply: async () => null } });
    await t.say('boss', '@999 kick khayam');
    assert.ok(t.has('typed commands still work'));
    await t.say('boss', '!warn @333 being rude');
    assert.ok(t.has('being rude. Strike 1/3'));
});

test('warnings from the boss also reach the limit', async () => {
    const t = await setup();
    for (let i = 0; i < 4; i++) await t.say('boss', '!warn @333 x');
    assert.ok(t.has('has reached 3 strikes') && !t.has('4/3'));
});

test('old commands delivered late are ignored', async () => {
    const t = await setup();
    await t.say('boss', '!kick @333', { timestamp: 1_800_000_000 - 3600 });
    assert.deepEqual(t.out, []);
});

test('works with the new WhatsApp ID format', async () => {
    const t = await setup({ idShape: (s) => ({ $1: s }) });
    await t.say('boss', '!kick @333');
    await t.say('boss', 'yes');
    assert.deepEqual(t.removed(), ['REMOVE 333@lid']);
});

test('activity: finds, warns and removes silent members', async () => {
    const t = await setup();
    await t.say('boss', '!inactive 7');
    assert.ok(t.has('only been watching'));
    t.wait(8 * DAY);
    await t.say('khayam', 'hello');
    await t.say('short', 'hello');
    await t.say('boss', '!inactive 7');
    const list = t.out.at(-1);
    assert.ok(list.includes('Ali Raza') && list.includes('Ali Khan'));
    assert.ok(!/Khayam|Arsalan|Hamza|Wasiq|Bot/.test(list), list);

    await t.say('boss', '!warninactive 7');
    assert.ok(t.out.at(-1).includes('@666 @777'));
    await t.say('coadmin', '!kickinactive 7');
    assert.ok(t.has('Only the big boss'));

    await t.say('boss', '!kickinactive 7');
    await t.say('ali1', 'wait I am here');       // spoke up before the boss confirmed
    await t.say('boss', 'yes');
    assert.deepEqual(t.removed(), ['REMOVE 777@lid']);
});

test('activity: new members get their own full period, and text is never stored', async () => {
    const t = await setup();
    t.wait(8 * DAY);
    await t.bot.onJoin({ chatId: 'g@g.us', recipientIds: ['666@lid'], getChat: async () => t.chat });
    await t.say('khayam', 'my secret words');
    await t.say('boss', '!inactive 7');
    assert.ok(!t.out.at(-1).includes('Ali Raza'));
    assert.ok(!JSON.stringify([t.store.section('activity'), t.store.section('strikes')]).includes('secret'));
    await t.say('boss', '!active 7');
    assert.ok(t.out.at(-1).includes('Khayam: 1 messages, 0 reactions'));
});

const react = (who, at, extra = {}) => ({ senderId: `${PEOPLE[who].lid}@lid`, msgId: { remote: 'g@g.us' }, reaction: '👍', timestamp: at / 1000, ...extra });

test('activity: a reaction or a vote is enough to count as active', async () => {
    const start = 1_800_000_000_000;
    const t = await setup();
    t.wait(15 * DAY);
    const at = start + 14 * DAY;
    await t.bot.onReaction(react('khayam', at));
    await t.bot.onReaction(react('khayam', at));                               // delivered twice
    await t.bot.onReaction(react('short', at, { timestamp: at / 1e6 }));       // the other time unit
    await t.bot.onVote({ voter: '666@lid', selectedOptions: [{}], parentMsgKey: { remote: { $1: 'g@g.us' } }, interractedAtTs: at });
    await t.bot.onReaction(react('ali2', at, { reaction: '' }));               // taken back
    await t.bot.onReaction(react('ali2', at, { msgId: { remote: 'other@g.us' } }));
    await t.say('boss', '!inactive 7');
    const list = t.out.at(-1);
    assert.ok(list.includes('Ali Khan: 15 days') && list.includes('(1)'), list);
    await t.say('boss', '!stats @333');
    assert.ok(t.out.at(-1).includes('0 messages and 1 reactions in 7 days'), t.out.at(-1));
});

test('activity: any number of days; removing needs the full period', async () => {
    const t = await setup();
    t.wait(10 * DAY);
    await t.say('khayam', 'hi');
    t.wait(10 * DAY);
    await t.say('boss', '!inactive 14');
    assert.ok(!t.out.at(-1).includes('Khayam') && t.out.at(-1).includes('last 14 days'));
    await t.say('boss', '!inactive 7');
    assert.ok(t.out.at(-1).includes('Khayam: 10 days'));
    await t.say('boss', '!inactive 30');
    assert.ok(t.out.at(-1).includes('20 day(s) I have been watching'));
    await t.say('boss', '!kickinactive 30');
    assert.ok(t.out.at(-1).includes("can't tell"));
    await t.say('boss', 'yes');
    assert.equal(t.removed().length, 0);
});

test('capital letters and long messages are fine', async () => {
    const t = await setup();
    await t.say('khayam', 'HELLO EVERYBODY LOOK AT THIS');
    await t.say('khayam', 'my own long story. '.repeat(300));
    assert.deepEqual(t.out, []);
});

test('stalkers read but do nothing; ghosts do not even read', async () => {
    const t = await setup();
    t.wait(8 * DAY);
    await t.say('boss', '!stalkers 7');
    assert.ok(t.has('Attendance check') && t.has('again tomorrow'));
    t.wait(DAY);
    t.chat.readers = [{ id: { $1: '333@lid' } }, { id: '9205@c.us' }];
    await t.say('khayam', 'hi');
    await t.say('boss', '!stalkers 7');
    assert.ok(t.out.at(-1).includes('Ali Raza') && !/Khayam|Ali Khan/.test(t.out.at(-1)), t.out.at(-1));
    await t.say('boss', '!ghosts 7');
    assert.ok(t.out.at(-1).includes('Ali Khan') && !/Khayam|Ali Raza/.test(t.out.at(-1)), t.out.at(-1));
});

test('roll call: answers count, the boss is told privately, then can remove', async () => {
    const start = 1_800_000_000_000;
    const t = await setup();
    await t.say('khayam', 'before the roll call');
    t.wait(1000);
    await t.say('boss', '!keep @777');
    await t.say('boss', '!rollcall 24');
    assert.ok(t.out.at(-1).includes('ROLL CALL') && !t.out.at(-1).includes('@777'));
    await t.say('boss', '!kickabsent');
    assert.ok(t.out.at(-1).includes('24 hour(s) left'));
    t.wait(3600000);
    await t.bot.onReaction(react('khayam', start + 1800000));
    const before = t.out.length;
    await t.say('short', 'here', { hasQuotedMsg: true, getQuotedMessage: async () => ({ fromMe: true }) });
    assert.equal(t.out.length, before);
    await t.bot.tick();
    assert.equal(t.out.length, before);
    t.wait(24 * 3600000);
    await t.bot.tick();
    await t.bot.tick();
    const dms = t.out.filter(l => l.startsWith('DM'));
    assert.equal(dms.length, 1);
    assert.ok(dms[0].startsWith('DM 9200@c.us') && dms[0].includes('Ali Raza') && !/Khayam|Ali Khan/.test(dms[0]), dms[0]);
    await t.say('boss', '!kickabsent');
    await t.say('boss', 'yes');
    assert.deepEqual(t.removed(), ['REMOVE 666@lid']);
});

test('roll call can be cancelled', async () => {
    const t = await setup();
    await t.say('boss', '!rollcall');
    assert.ok(t.has('within 48 hours'));
    await t.say('boss', '!rollcall stop');
    t.wait(3 * DAY);
    await t.bot.tick();
    assert.ok(!t.has('DM '));
});

test('weekly report: once a week, private, and sent late rather than never', async () => {
    const t = await setup({ config: { WEEKLY_REPORT: true } });
    await t.bot.tick();
    assert.ok(!t.has('DM '));
    await t.say('khayam', 'https://s.com');
    for (let i = 0; i < 14 * 24; i++) { t.wait(3600000); await t.bot.tick(); }
    const dms = t.out.filter(l => l.startsWith('DM'));
    assert.equal(dms.length, 2);
    assert.ok(dms[0].includes('Khayam: 1/3') && dms[0].includes('Inactive'), dms[0]);
    t.wait(20 * DAY);
    await t.bot.tick();
    await t.bot.tick();
    assert.equal(t.out.filter(l => l.startsWith('DM')).length, 3);
    await t.say('boss', '!report');
    assert.ok(t.out.at(-1).includes('Sent to you privately'));
});

test('safe list protects from inactivity checks, not from the rules', async () => {
    const t = await setup();
    await t.say('boss', '!keep @666');
    await t.say('boss', '!kept');
    assert.ok(t.out.at(-1).includes('Ali Raza'));
    t.wait(8 * DAY);
    await t.say('boss', '!inactive 7');
    assert.ok(!t.out.at(-1).includes('Ali Raza') && t.out.at(-1).includes('Ali Khan'));
    await t.say('ali1', 'https://s.com');
    assert.ok(t.has('DELETE'));
    await t.say('coadmin', '!unkeep @666');
    assert.ok(t.has('Only the big boss'));
});

const MIN = 60000;
const join = (t, ...ids) => t.bot.onJoin({ chatId: 'g@g.us', recipientIds: ids, getChat: async () => t.chat });

test('people who join within the wait share one greeting', async () => {
    const t = await setup();
    await join(t, '666@lid');
    t.wait(20 * MIN);
    await join(t, { $1: '777@lid' }, '999@lid');
    await t.bot.tick();
    assert.deepEqual(t.out, []);
    t.wait(10 * MIN);
    await t.bot.tick();
    await t.bot.tick();
    assert.equal(t.out.length, 1);
    assert.ok(t.out[0].includes('Welcome @666 @777!') && t.out[0].includes('links'));
    await join(t, '666@lid');                       // left and came back
    t.wait(31 * MIN);
    await t.bot.tick();
    assert.equal(t.out.length, 1);
});

test('a crowd is greeted by number, without tags, skipping those who left', async () => {
    const t = await setup();
    for (let i = 0; i < 30; i++) {
        t.chat.participants.push({ id: { _serialized: `80${i}@lid` } });
        await join(t, `80${i}@lid`);
        t.wait(10000);
    }
    t.chat.participants.pop();
    t.wait(30 * MIN);
    await t.bot.tick();
    assert.equal(t.out.length, 1);
    assert.ok(t.out[0].includes('Welcome to our 29 new members!') && !t.out[0].includes('@'));
});

test('a restart does not lose a waiting greeting', async () => {
    const t = await setup();
    await join(t, '666@lid');
    const again = await setup({ store: t.store, start: 1_800_000_000_000 + 40 * MIN });
    await again.bot.tick();
    assert.ok(again.has('Welcome @666!'));
});
