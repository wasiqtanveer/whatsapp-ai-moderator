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

> ⚡ **TL;DR** — Drop a link, spam ALL CAPS or flood media in the group? The bot deletes it, strikes you, and roasts you by name with AI. Tag the bot and it talks back: a loyal yes-man to the boss, savage to everyone else. Tell it *"get rid of khayam"* in plain English and it understands, asks you to confirm, and does it.

---

## 👀 What the group actually sees

<div align="center">
  <img src="assets/in-action.svg" alt="The bot moderating a live group — deleting a link, warning with an AI roast, refusing a member, and asking the boss to confirm a removal" width="100%" />
</div>

Four seconds of a normal evening: a link dies, a roast lands, a chancer gets put in his place, and a removal order waits for confirmation before anyone actually gets removed.

---

## ✨ Why this exists

Managing a WhatsApp group with 30+ members sounds easy until you're the one responsible for it. Spam links, forwarded chains, walls of ALL CAPS, random media floods — and someone always finds a new way to break the rules.

So instead of moderating manually at 3 AM, I built something that does it automatically, consistently, and with a little bit of attitude.

---

## 🧠 The pipeline

Every message walks the same path. **Order matters more than anything else here** — each branch exists to close a hole the previous ordering left open.

```mermaid
flowchart TD
    M["📩 Message arrives"] --> GRP{"In the<br/>target group?"}
    GRP -->|no| DROP1["ignore"]
    GRP -->|yes| ROLE["🎭 Resolve role<br/><i>boss · co-admin · member</i><br/><i>matches @lid AND phone number</i>"]

    ROLE --> ALLOW{"admin said<br/><b>allow</b> + @mentions?"}
    ALLOW -->|yes| PASS["🎫 Grant pass<br/><i>3 msgs / 5 min</i>"]

    ALLOW -->|no| PEND{"boss has a<br/>pending kick?"}
    PEND -->|"says yes"| KICK["👢 Remove + reset strikes"]
    PEND -->|"says no"| CANCEL["🚫 Cancelled"]

    PEND -->|no| TALK{"@mentions bot,<br/>replies to it,<br/>or says keyword?"}

    TALK -->|"yes — admin"| INT["🧩 interpretCommand<br/><i>natural language → JSON</i>"]
    INT --> EXEC["⚙️ Execute<br/><i>kick · warn · forgive · mute<br/>mention · roast · announce · tagall</i>"]

    TALK -->|"yes — member"| CHK{"does their message<br/>break a rule?"}
    CHK -->|yes| ENF
    CHK -->|no| SAV["🔥 Savage AI clapback"]

    TALK -->|no| ADM{"is an admin?"}
    ADM -->|yes| DROP2["bypass ruleset"]
    ADM -->|no| HASP{"active pass?"}
    HASP -->|yes| USE["🎫 Burn one pass message"]
    HASP -->|no| RULES["📜 Run the 5 rules"]

    RULES -->|clean| OK["✅ nothing happens"]
    RULES -->|violation| ENF["🗑️ Delete message<br/>➕ Add strike<br/>🔥 AI roast"]

    ENF --> S3{"3rd strike?"}
    S3 -->|no| WARN["⚠️ Warn n/3"]
    S3 -->|yes| BOOT["👢 Remove + AI farewell"]

    classDef n fill:#0b141a,stroke:#25D366,stroke-width:1.5px,color:#e9edef
    classDef d fill:#0b141a,stroke:#F55036,stroke-width:1.5px,color:#e9edef
    classDef q fill:#111b21,stroke:#8696a0,color:#e9edef
    class M,ROLE,PASS,INT,EXEC,SAV,USE,RULES,OK,WARN,DROP1,DROP2,CANCEL n
    class ENF,BOOT,KICK d
    class GRP,ALLOW,PEND,TALK,CHK,ADM,HASP,S3 q
```

<details>
<summary><b>Why the order is what it is</b></summary>

<br/>

**`allow` is checked first.** If AI talk-back ran before it, a member could @mention the bot inside an admin's allow message and hijack the branch. The override is resolved before any model sees the text.

**Members who break a rule *while talking to the bot* get moderated, not answered.** Early on, a member could post a link, tag the bot, and get a witty reply instead of a strike — the bot was rewarding rule-breaking with attention. Now the ruleset runs first for members in the talk-back branch, and enforcement wins.

**Admins bypass the ruleset, but only *after* talk-back.** The order means an admin can still command the bot with a message that would otherwise trip a rule.

</details>

---

## 📜 The ruleset

Five rules ship by default. Each one is a self-contained object in [`rules.js`](rules.js) with a `name`, a `check(text, message)` and a human-readable `reason` — adding a sixth is about two minutes of work and touches nothing else.

| Rule | Trips on | Configured by |
|---|---|---|
| **No Media** | images, video, stickers, GIFs, audio, voice notes, documents | — |
| **Max Length** | messages over **300 characters** | `MAX_MESSAGE_LENGTH` |
| **No URLs** | anything containing `http`, `https` or `www.` | — |
| **No Forwarded Messages** | WhatsApp's `isForwarded` flag | — |
| **No All-Caps** | 10+ letters, all uppercase | — |

```js
// rules.js — the whole contract
{
    name: 'No URLs',
    check: (messageText, messageObj) => /(http|https|www\.)/i.test(messageText),
    reason: 'Sending URLs or links is not allowed'
}
```

---

## ⚖️ Discipline & mercy

```mermaid
stateDiagram-v2
    direction LR
    [*] --> Clean

    Clean --> Strike1 : breaks a rule
    Strike1 --> Strike2 : breaks a rule
    Strike2 --> Removed : 3rd strike
    Removed --> [*] : strikes reset

    Clean --> Passed : admin says "allow @user"
    Passed --> Clean : 3 messages used
    Passed --> Clean : 5 minutes elapsed
    Passed --> Clean : admin says "mute"

    Strike1 --> Clean : boss says "forgive"
    Strike2 --> Clean : boss says "forgive"

    note right of Passed
        Whichever limit is hit
        first ends the pass.
    end note

    note right of Removed
        Message deleted for everyone.
        AI writes the farewell roast.
    end note
```

**Strikes** — three and you're out, warnings announced in-group with an AI-written roast attached. **Passes** — an admin sending `allow @user` grants that member 3 rule-free messages within 5 minutes; whichever runs out first closes the window. **Forgiveness** — the boss can wipe someone's record in plain English.

---

## 👑 Who the bot obeys

One model, three personalities, decided entirely by who's speaking.

| | 👑 **Boss** | 🤝 **Co-Admin** | 🔥 **Member** |
|---|:---:|:---:|:---:|
| Tone | total yes-man | respectful, addressed by title | savage, brutally sarcastic |
| Bypasses the ruleset | ✅ | ✅ | — |
| Can grant passes (`allow`) | ✅ | ✅ | — |
| `mention` · `roast` · `announce` · `tagall` | ✅ | ✅ | — |
| `kick` · `warn` · `forgive` · `mute` | ✅ | ❌ | — |
| Bot obeys instructions | ✅ | ✅ | ❌ *mocks and refuses* |

Roles resolve through `config.roleOf()`, which matches a person against **both** their `@lid` number and their phone number — see the ID-matching note below for why that matters.

### 🦾 From chatbot to agent

Mention the bot or reply to it, and plain English becomes a real action. There are no slash commands to memorise — `ai.interpretCommand()` parses intent into structured JSON, which the executor then runs.

| You say | It parses to | It does |
|---|---|---|
| *"get rid of khayam"* · *"toss this guy out"* | `{"action":"kick","target":"khayam"}` | asks you to confirm, then removes |
| *"give him another chance"* | `{"action":"forgive","target":"…"}` | clears their strikes |
| *"stop allowing khayam"* | `{"action":"mute","target":"khayam"}` | revokes their active pass |
| *"tell Arsalan good morning"* | `{"action":"mention","target":"Arsalan","text":"…"}` | tags and messages him |
| *"announce: meeting at 5pm"* | `{"action":"announce","text":"…"}` | broadcasts to the group |
| *"tag everyone"* | `{"action":"tagall"}` | mentions every member |
| anything conversational | `{"action":"chat","text":"…"}` | just replies |

Targets resolve by explicit `@mention` first, then by fuzzy-matching the name against group participants — so *"kick khayam"* works even without tagging him.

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

    Bot->>Bot: 🔍 resolve target<br/><i>@mention, else fuzzy name match</i>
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

**Sessions persist.** `LocalAuth` keeps the WhatsApp session on disk, so you scan the QR code once, not on every restart.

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
| AI | **Groq** — `llama-3.3-70b-versatile` by default |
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

# 4 · Run
npm start
```

Scan the QR code printed in your terminal (**WhatsApp → Linked Devices → Link a Device**) and the bot goes live.

> 💡 **First run:** leave `GROUP_ID` and `BOT_IDS` empty. The bot logs every incoming chat ID and its own identity to the terminal — copy the group ID (it ends in `@g.us`) and the bot's `@lid` into `.env`, then restart.
>
> ⚠️ **The bot must be a group admin** to delete messages or remove members. Without that it can still watch and warn, but enforcement will fail.

---

## ⚙️ Configuration

Everything lives in `.env` — see [`.env.example`](.env.example).

| Variable | Purpose |
|---|---|
| `GROUP_ID` | The group to moderate. Empty = discovery mode (prints chat IDs) |
| `GROQ_API_KEY` | Free key from [console.groq.com](https://console.groq.com/keys). Omit to run without AI |
| `GROQ_MODEL` | Override the model — defaults to `llama-3.3-70b-versatile` |
| `BOSS_IDS` | The big boss. Comma-separated; `@lid` and/or phone number |
| `BOSS_NAME` · `BOSS_PHONE` | Used so the AI names and tags the right person |
| `COADMIN_IDS` · `COADMIN_TITLE` | Co-admins it respects and obeys |
| `BOT_IDS` | The bot's own `@lid`, so @mentions of it are recognised |
| `BOT_KEYWORD` | Optional extra trigger word. Empty = mention/reply only |

Tuning knobs live in [`config.js`](config.js) — `MAX_STRIKES`, `MAX_MESSAGE_LENGTH`, `PASS_DURATION_MS`, `PASS_ALLOWED_MESSAGES`, `ALLOW_COMMAND`, and the warn/kick message templates. Rules themselves live in [`rules.js`](rules.js).

---

## 📂 Project structure

```
whatsapp-ai-moderator/
├── index.js       # core pipeline — events, roles, moderation, command execution
├── rules.js       # the five pluggable moderation rules
├── config.js      # roles, thresholds, templates, roleOf() resolver
├── strikes.js     # per-user strike tracking
├── passes.js      # timed permission passes (3 msgs / 5 min)
├── ai.js          # Groq — roasts, personas, natural-language command parsing
├── logger.js      # colour-coded, levelled terminal logger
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
