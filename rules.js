const config = require('./config');

// WhatsApp's message types, grouped under the names used in BLOCKED_TYPES.
const TYPE_GROUPS = {
    image: ['image', 'album'],
    video: ['video', 'gif', 'ptv'],
    sticker: ['sticker', 'sticker_pack'],
    audio: ['audio', 'ptt'],
    document: ['document'],
    contact: ['vcard', 'multi_vcard'],
    location: ['location'],
    poll: ['poll_creation']
};

const LABELS = {
    image: 'photos', video: 'videos', sticker: 'stickers', audio: 'voice notes and audio',
    document: 'documents', contact: 'contact cards', location: 'locations', poll: 'polls'
};

// Endings that are clearly a website on their own: "spam-site.com".
const CLEAR_TLDS = 'com|net|org|info|biz|xyz|io|pk|gg|app|dev|ly|shop|online|site|store|live|club|top|link|tech|website|edu|gov';
// Endings that are also ordinary words need a path, so "ask.me" is fine but "wa.me/123" is not.
const WORD_TLDS = 'me|co|to|in|so|is|it|at|be|am|us|uk|tv|cc|ai|page|id|do|gl|gd';

const LINK = new RegExp(
    'https?:\\/\\/\\S|\\bwww\\.\\S' +
    `|(?<![@\\w.-])(?:[a-z0-9-]+\\.)+(?:(?:${CLEAR_TLDS})(?![\\w-])|(?:${WORD_TLDS})\\/\\S)`,
    'i'
);
// Invisible characters used to break up links.
const INVISIBLE = /[\u200B-\u200F\u2060\uFEFF\u00AD]/g;

const hasLink = (text) => LINK.test((text || '').replace(INVISIBLE, ''));

// `text: true`: checked again when a message is edited.
// `explain` is for the rules message, `reason` for telling someone what they broke.
const rules = [
    {
        name: 'Blocked Types',
        check: (text, msg) => config.BLOCKED_TYPES.some(t => (TYPE_GROUPS[t] || []).includes(msg.type)),
        explain: `🙂 Please skip the ${config.BLOCKED_TYPES.map(t => LABELS[t] || t).join(', ')}.`,
        reason: `Not allowed here: ${config.BLOCKED_TYPES.map(t => LABELS[t] || t).join(', ')}`
    },
    {
        name: 'Max Length',
        text: true,
        check: (text) => text.length > config.MAX_MESSAGE_LENGTH,
        explain: `📏 Please keep messages under ${config.MAX_MESSAGE_LENGTH} characters.`,
        reason: `Messages must be ${config.MAX_MESSAGE_LENGTH} characters or fewer`
    },
    {
        name: 'No URLs',
        text: true,
        check: (text, msg) => msg.type === 'groups_v4_invite' || hasLink(text),
        explain: '🔗 Please don\'t share links. If you have something useful, ask an admin to post it.',
        reason: 'Sending links is not allowed'
    },
    {
        name: 'No Forwarded Messages',
        check: (text, msg) => msg.isForwarded === true || msg.forwardingScore > 0,
        explain: '↪️ Please don\'t forward messages, photos or voice notes.' +
            (['image', 'audio'].some(t => config.BLOCKED_TYPES.includes(t)) ? '' : ' Your own are always welcome!'),
        reason: 'Forwarded messages, photos and voice notes are not allowed'
    }
];

// Rules that are switched off should not be listed to members either.
const active = {
    'Blocked Types': config.BLOCKED_TYPES.some(t => TYPE_GROUPS[t]),
    'Max Length': config.MAX_MESSAGE_LENGTH > 0
};
module.exports = rules.filter(r => active[r.name] !== false);
