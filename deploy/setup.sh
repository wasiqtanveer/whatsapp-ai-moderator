#!/bin/bash
# Runs on the server, as root, every time deploy.ps1 is used. Safe to repeat:
# it installs what is missing, then restarts the bot. It never touches data/ or
# .wwebjs_auth/, the bot's memory and WhatsApp login.
set -euo pipefail
APP=/opt/whatsapp-bot
export DEBIAN_FRONTEND=noninteractive

[ "$(id -u)" = 0 ] || { echo "Run this as root."; exit 1; }
[ "$(dpkg --print-architecture)" = amd64 ] || { echo "This needs an Intel/AMD (x86-64) server; Google Chrome has no ARM version for Linux servers."; exit 1; }

if ! command -v curl >/dev/null; then apt-get update -q && apt-get install -yq curl ca-certificates; fi

if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 20 ]; then
    echo "== Installing Node.js"
    curl -fsSL https://deb.nodesource.com/setup_22.x -o /tmp/nodesource.sh
    bash /tmp/nodesource.sh
    apt-get install -yq nodejs
fi

if ! command -v google-chrome-stable >/dev/null; then
    echo "== Installing Google Chrome"
    curl -fsSL https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb -o /tmp/chrome.deb
    apt-get update -q
    apt-get install -yq /tmp/chrome.deb fonts-noto-color-emoji
fi

id bot >/dev/null 2>&1 || useradd --system --create-home --shell /usr/sbin/nologin bot

echo "== Installing the bot"
if [ -f "$APP/.env.new" ]; then mv "$APP/.env.new" "$APP/.env"; fi
[ -f "$APP/.env" ] || { echo "No .env on the server. Run deploy.ps1 with -SendEnv."; exit 1; }
sed -i 's/\r$//' "$APP/.env"
chown -R bot:bot "$APP"
chmod 700 "$APP"
chmod 600 "$APP/.env"
cd "$APP"
runuser -u bot -- env HOME=/home/bot PUPPETEER_SKIP_DOWNLOAD=1 npm ci --omit=dev --no-audit --no-fund

cat > /etc/systemd/system/whatsapp-bot.service <<UNIT
[Unit]
Description=WhatsApp group bot
After=network-online.target
Wants=network-online.target

[Service]
User=bot
WorkingDirectory=$APP
Environment=TZ=${BOT_TZ:-Asia/Karachi}
ExecStart=$(command -v node) supervisor.js
Restart=on-failure
RestartSec=10
# 78 = a settings problem that restarting cannot fix
RestartPreventExitStatus=78
KillMode=mixed
TimeoutStopSec=25

[Install]
WantedBy=multi-user.target
UNIT

systemctl daemon-reload
systemctl enable -q whatsapp-bot
systemctl restart whatsapp-bot
echo "== Done. The bot is running."
