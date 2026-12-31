<div align="center">

<img src="assets/wordmark.svg" alt="WhatsApp AI Moderator" width="100%" />

<br/><br/>

### A savage, AI-powered moderation bot that runs your WhatsApp group so you don't have to.

It watches every message, enforces your rules, roasts the rule-breakers by name — and obeys exactly one person. 👑

<p>
  <img alt="Node.js" src="https://img.shields.io/badge/Node.js-339933?style=for-the-badge&logo=node.js&logoColor=white" />
  <img alt="JavaScript" src="https://img.shields.io/badge/JavaScript-F7DF1E?style=for-the-badge&logo=javascript&logoColor=black" />
  <img alt="Groq" src="https://img.shields.io/badge/Groq_LLM-F55036?style=for-the-badge&logo=ai&logoColor=white" />
  <img alt="WhatsApp" src="https://img.shields.io/badge/whatsapp--web.js-25D366?style=for-the-badge&logo=whatsapp&logoColor=white" />
</p>

<p>
  <img alt="Status" src="https://img.shields.io/badge/status-shipped-success?style=flat-square" />
  <img alt="Rules" src="https://img.shields.io/badge/rules-pluggable-25D366?style=flat-square" />
  <img alt="AI" src="https://img.shields.io/badge/AI-degrades%20gracefully-F55036?style=flat-square" />
  <img alt="License" src="https://img.shields.io/badge/license-MIT-blue?style=flat-square" />
  <img alt="Made with" src="https://img.shields.io/badge/made%20at-3AM%20during%20exams-orange?style=flat-square" />
</p>

</div>

<br/>

> ⚡ **TL;DR** — Drop a link, send stickers or forward junk in the group? The bot deletes it, strikes you, and roasts you by name with AI. Tag the bot and it talks back to the boss and co-admins; everyone else is told who it listens to. Tell it *"get rid of khayam"* in plain English and it understands, asks you to confirm, and does it.

---

## 👀 What the group actually sees

<div align="center">
  <img src="assets/in-action.svg" alt="The bot moderating a live group — deleting a link, warning with an AI roast, refusing a member, and asking the boss to confirm a removal" width="100%" />
</div>

Four seconds of a normal evening: a link dies, a roast lands, a chancer gets put in his place, and a removal order waits for confirmation before anyone actually gets removed.

---

## ✨ Why this exists

Managing a WhatsApp group with 30+ members sounds easy until you're the one responsible for it. Spam links, forwarded chains, random media floods — and someone always finds a new way to break the rules.

So instead of moderating manually at 3 AM, I built something that does it automatically, consistently, and with a little bit of attitude.

---

## 🧠 The pipeline

Every message walks the same path. **Order matters more than anything else here** — each branch exists to close a hole the previous ordering left open.

1. **`allow @user`** from any group admin grants a pass. It has to start the message, so "links are not allowed @user" is just talk.
2. **The boss answering a removal question.** Only an exact "yes" counts.
3. **Mutes, passes and rules** for ordinary members. Group admins are exempt. A violation is deleted, struck and announced, and gets no witty reply.
4. **Typed commands** such as `!kick @user`. These work without the AI.
5. **Talking to the bot** by @mention or reply. Admins are obeyed. Members always get "I only listen to <boss>", at most once per 30 seconds, and never reach the AI.

Edited messages go through the text rules again. One person's messages are handled in order; different people are handled in parallel.

---

## 📜 The ruleset

Four rules are included. Each one is a self-contained object in [`rules.js`](rules.js) with a `name`, a `check(text, msg)` and a human-readable `reason` — adding another is about two minutes of work and touches nothing else.

| Rule | Trips on | Configured by |
|---|---|---|
| **Blocked Types** | the types you choose; by default only stickers | `BLOCKED_TYPES` |
| **Max Length** | off by default; set a number of characters to limit messages | `MAX_MESSAGE_LENGTH` |
| **No URLs** | web addresses, including bare ones like `wa.me/…` and `site.com`, and group invites | — |
| **No Forwarded Messages** | anything forwarded: text, photos, videos, voice notes | — |

```js
// rules.js — the whole contract
{
    name: 'No URLs',
    text: true,   // also checked when a message is edited
    check: (text, msg) => msg.type === 'groups_v4_invite' || hasLink(text),
    reason: 'Sending links is not allowed'
}
```

---

## ⚖️ Discipline & mercy

**Strikes** are saved to disk and expire after 30 days without a new one. Several violations within 10 seconds count once. Strike 2 comes with a last warning and strike 3 removes the person; set `AUTO_KICK=false` to have the bot ask the boss instead.

**Passes**: `allow @user` gives 3 rule-free messages within 5 minutes. **Mutes**: `!mute @user 30` deletes everything they send for 30 minutes. **Forgiveness**: `!forgive @user`.

---

## 📊 Who is taking part

The bot counts messages, reactions and poll votes per person, so the boss can deal with people who only watch. One reaction is enough to count as active. Use any number of days.

| Command | Does |
|---|---|
| `!inactive 7` | lists members who did nothing for 7+ days |
| `!warninactive 7` | tags them and asks them to take part (no strike) |
| `!kickinactive 14` | lists up to 10 at a time and removes them after a "yes" |
| `!stalkers 7` | inactive members who read the bot's messages |
| `!ghosts 7` | inactive members with no sign of reading them |
| `!rollcall 48` | "react or write within 48 hours to stay"; the result goes to the boss privately |
| `!kickabsent` | removes those who missed the roll call, after a "yes" |
| `!keep @user` · `!unkeep @user` · `!kept` | safe list for people who are quiet for a good reason |
| `!report` | the weekly report, now. Sent privately every Sunday at 20:00 |
| `!active 7` · `!stats @user` | who talks most · one person's numbers |

WhatsApp only reveals who read *your own* messages, so stalkers and ghosts are judged by the bot's posts. New members are welcomed with the rules: everyone who joins within 30 minutes shares one greeting, and more than 5 are greeted as a group without tags (`WELCOME_WAIT_MINUTES`).


Plain English works too: *"@bot who hasn't talked for 10 days?"*

It stores names, counts and times, **never message text**. Counting starts when the bot first runs, new members get a full period from the day they join, and activity while the bot is offline may be missed.

---

## 👑 Who the bot obeys

Decided entirely by who's speaking.

| | 👑 **Boss** | 🤝 **Co-Admin** | 🔥 **Member** |
|---|:---:|:---:|:---:|
| Tone | total yes-man | respectful, addressed by title | "I only listen to the boss" |
| Bypasses the ruleset | ✅ | ✅ | — |
| Can grant passes (`allow`) | ✅ | ✅ | — |
| `mention` · `roast` · `announce` · `tagall` | ✅ | ✅ | — |
| `kick` · `warn` · `forgive` · `mute` · `unmute` · `revoke` · `warninactive` · `kickinactive` · `rollcall` · `kickabsent` · `keep` · `unkeep` · `report` | ✅ | ❌ | — |
| `inactive` · `active` · `stats` · `status` · `help` | ✅ | ✅ | — |
| `stalkers` · `ghosts` · `kept` · `rules` | ✅ | ✅ | — |
| Bot obeys instructions | ✅ | ✅ | ❌ |

Roles resolve through `config.roleOf()`, which matches a person against **both** their `@lid` number and their phone number — see the ID-matching note below for why that matters.

### 🦾 From chatbot to agent

Mention the bot or reply to it, and plain English becomes a real action. `ai.interpretCommand()` parses intent into structured JSON, which the executor then runs.

| You say | It parses to | It does |
|---|---|---|
| *"get rid of khayam"* · *"toss this guy out"* | `{"action":"kick","target":"khayam"}` | asks you to confirm, then removes |
| *"give him another chance"* | `{"action":"forgive","target":"…"}` | clears their strikes |
| *"stop allowing khayam"* | `{"action":"revoke","target":"khayam"}` | cancels their active pass |
| *"mute khayam for half an hour"* | `{"action":"mute","target":"khayam","minutes":30}` | deletes what they send for 30 minutes |
| *"tell Arsalan good morning"* | `{"action":"mention","target":"Arsalan","text":"…"}` | tags and messages him |
| *"announce: meeting at 5pm"* | `{"action":"announce","text":"…"}` | broadcasts to the group |
| *"tag everyone"* | `{"action":"tagall"}` | mentions every member |
| anything conversational | `{"action":"chat","text":"…"}` | just replies |

Targets resolve by @mention, then by the message you replied to, then by name. If a name matches nobody or several people, the bot asks instead of guessing.

### 🛑 Destructive actions ask first

```mermaid
sequenceDiagram
    autonumber
    participant B as 👑 Boss
    participant Bot as 🤖 Bot
    participant AI as 🔶 Groq
    participant WA as 💬 Group

    B->>Bot: "@bot get rid of khayam"
    Bot->>AI: interpret intent
    AI-->>Bot: {"action":"kick","target":"khayam"}

    Bot->>Bot: 🔍 resolve target<br/><i>@mention, reply, or exact name</i>
    Bot->>Bot: 🛡️ is the target an admin?
    Note over Bot: if yes → refuse outright.<br/>The bot cannot be turned<br/>against its own admins.

    Bot->>WA: ⚠️ "Confirm: remove @khayam?<br/>Reply yes within 60 seconds."

    alt boss confirms in time
        B->>Bot: "yes"
        Bot->>WA: 👢 removed + strikes reset
    else says no, or 60s elapse
        Bot->>WA: 🚫 cancelled — nobody removed
    end
```

Three guards on one action: **boss-only**, **never an admin**, **confirmed within 60 seconds**. An LLM misreading *"khayam is killing me 😂"* as a removal order can't cost you a group member.

---

## 🧩 Engineering notes

**The `@lid` vs `@c.us` trap.** WhatsApp identifies the same human by two different IDs depending on context — `@mention` payloads carry one, the participant list carries the other. A naive `authorId === adminId` check silently fails, and your admin allowlist quietly stops working with no error anywhere. Every role check here tests a *set* of candidate numbers, and the bot **learns its own `@lid`** at runtime: when someone replies to one of its messages, it reads the quoted message's author and adds it to the set of IDs it answers to.

**The AI is optional, on purpose.** No `GROQ_API_KEY`? Roasts fall back to plain templates and the bot keeps moderating exactly as before. Every AI function returns `null` on failure rather than throwing. *Moderation is the product; the personality is the garnish.* A dead API key must never mean an unmoderated group.

**Safety is in the system prompts.** Every persona — savage member roasts included — is instructed never to use slurs, profanity, hate speech, or attacks on protected characteristics. The bot is rude, not abusive; that line is drawn in the prompt, not left to chance.

**It recovers.** `npm start` runs a supervisor that restarts the bot after a crash or lost connection. The login and strikes are on disk, so you normally scan the QR code once.

**Logs that look like a real service.** [`logger.js`](logger.js) emits timestamped, colour-coded, levelled output (`INFO`, `OK`, `WARN`, `EVENT`, `ENFORCE`, `VIOLATION`, `STRIKE`) — including a boot banner reporting how many rules loaded, the strike threshold, and whether the AI engine came up. You can tell at a glance whether it came up healthy:

<div align="center">
  <img src="assets/banner.png" alt="Boot sequence — rules loaded, strike threshold, AI engine status, session hydration" width="100%" />
</div>

That `AI roast engine: ENABLED (Groq)` line is the one to look for. If it says `DISABLED (fallback templates)`, moderation still works — you've just lost the jokes.

---

## 🛠️ Tech stack

| Layer | Tech |
|---|---|
| Runtime | **Node.js** — event-driven, async/await |
| WhatsApp | **whatsapp-web.js** (Puppeteer / Chromium) |
| AI | **Groq** — `openai/gpt-oss-120b`, with a smaller backup |
| Auth | QR login + `LocalAuth` session persistence |
| Config | `dotenv`, environment-based secrets |
| Deps | four. That's the whole list. |

---

## ⚡ Quick start

```bash
# 1 · Clone
git clone https://github.com/wasiqtanveer/whatsapp-ai-moderator.git
cd whatsapp-ai-moderator

# 2 · Install
npm install

# 3 · Configure
cp .env.example .env    # then fill in your values

# 4 · Try it safely, then run it
npm run dry-run
npm start
```

Scan the QR code printed in your terminal (**WhatsApp → Linked Devices → Link a Device**) and the bot goes live.

> 💡 **First run:** leave `GROUP_ID` and `BOT_IDS` empty. The bot logs every incoming chat ID and its own identity to the terminal — copy the group ID (it ends in `@g.us`) and the bot's `@lid` into `.env`, then restart.
>
> 🖥️ It needs Google Chrome or Edge installed, and a machine that is always on with a disk that survives restarts.
>
> 📱 Use a separate phone number. WhatsApp does not permit unofficial bots and may ban the account.
>
> ⚠️ **The bot must be a group admin** to delete messages or remove members. Without that it does nothing except log an error.

---

## 🚀 Deploying to a server

For an Ubuntu server (Intel/AMD, 2 GB RAM), from Windows PowerShell in this folder:

```powershell
.\deploy.ps1 root@SERVER_IP -SendEnv   # first time, or when .env changed
.\deploy.ps1 root@SERVER_IP            # later updates
```

It installs Node.js and Chrome, runs the bot as a service that starts with the server, and never touches `data/` (memory) or `.wwebjs_auth/` (login). Back up `data/`.

---

## ⚙️ Configuration

Everything lives in `.env` — see [`.env.example`](.env.example).

| Variable | Purpose |
|---|---|
| `GROUP_ID` | The group to moderate. Empty = discovery mode (prints chat IDs) |
| `GROQ_API_KEY` | Free key from [console.groq.com](https://console.groq.com/keys). Omit to run without AI |
| `GROQ_MODEL` | Override the model — defaults to `openai/gpt-oss-120b` |
| `BOSS_IDS` | The big boss. Comma-separated; `@lid` and/or phone number |
| `BOSS_NAME` | Used so the AI names the right person |
| `COADMIN_IDS` · `COADMIN_TITLE` | Co-admins it respects and obeys |
| `BOT_NAME` | Optional name the bot introduces itself with |
| `BOT_IDS` | The bot's own `@lid`. Usually detected automatically |
| `BOT_KEYWORD` | Optional extra trigger word. Empty = mention/reply only |
| `DRY_RUN` | Log actions without doing them (or `npm run dry-run`) |
| `AUTO_KICK` · `ROAST_WARNINGS` | Remove at the last strike, or ask the boss first · roast rule-breakers or stay neutral |
| `WEEKLY_REPORT` · `WELCOME` | Switch these off |
| `MAX_STRIKES` · `STRIKE_EXPIRY_DAYS` · `MAX_MESSAGE_LENGTH` · `BLOCKED_TYPES` · `INACTIVE_DAYS` | Limits |
| `CHROME_PATH` · `DATA_DIR` · `SESSION_DIR` | Hosting |

Less common settings live in [`config.js`](config.js).

---

## 📂 Project structure

```
whatsapp-ai-moderator/
├── index.js       # startup, login, connection checks
├── supervisor.js  # restarts the bot when it stops
├── bot.js         # message pipeline, commands, enforcement
├── rules.js       # the rules
├── ai.js          # Groq: roasts, replies, plain-English commands
├── config.js      # settings and roles
├── strikes.js     # strikes, saved and expiring
├── passes.js      # rule-free passes
├── activity.js    # who takes part
├── attendance.js  # stalkers, roll calls, weekly report
├── store.js       # JSON file on disk
├── browser.js     # finds Chrome
├── ids.js         # WhatsApp ID formats
├── logger.js      # terminal output
├── test/          # npm test
└── .env.example   # config template
```

---

## 📜 License

MIT — do whatever you want with it.

---

<div align="center">

<br/>

**Built during exam season, one 3 AM side quest at a time.** ☕

*If a repetitive problem annoys you enough, automate it.*

[Portfolio](https://wasiq-portfolio-delta.vercel.app) · [GitHub](https://github.com/wasiqtanveer) · [LinkedIn](https://www.linkedin.com/in/wasiq-tanveer/)

<br/>

</div>
