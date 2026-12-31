// WhatsApp IDs reach us as strings, as { _serialized }, or (since the July 2026
// WhatsApp Web update) as { $1 }. Everything goes through here so that no other
// file has to care which one it got.
const idOf = (x) => {
    if (!x) return '';
    if (typeof x === 'string') return x;
    return x._serialized || x.$1 || (x.user && x.server ? `${x.user}@${x.server}` : '');
};

// "923001234567:12@c.us" → "923001234567"
const numOf = (x) => idOf(x).split('@')[0].split(':')[0];

module.exports = { idOf, numOf };
