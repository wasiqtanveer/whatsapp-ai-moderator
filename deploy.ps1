# Puts the bot on your server, or updates it there.
#   First time:   .\deploy.ps1 root@SERVER_IP -SendEnv
#   Updates:      .\deploy.ps1 root@SERVER_IP
# -SendEnv also replaces the server's .env with the one from this PC.
param(
    [Parameter(Mandatory = $true)][string]$Server,
    [switch]$SendEnv
)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

function Assert-Ok($what) { if ($LASTEXITCODE -ne 0) { throw "$what failed." } }

Write-Host '== Running tests'
npm test --silent | Out-Null
Assert-Ok 'Tests'

# Everything Git would track. That leaves out .env, data and the WhatsApp login.
$list = Join-Path $env:TEMP 'whatsapp-bot-files.txt'
$package = Join-Path $env:TEMP 'whatsapp-bot.tgz'
$files = git ls-files --cached --others --exclude-standard | Where-Object { Test-Path $_ }
Assert-Ok 'Listing files'
[IO.File]::WriteAllLines($list, [string[]]$files)
tar -czf $package -T $list
Assert-Ok 'Packing'

Write-Host '== Uploading (you may be asked for the server password a few times)'
scp $package "${Server}:/tmp/whatsapp-bot.tgz"
Assert-Ok 'Upload'
ssh $Server 'mkdir -p -m 700 /opt/whatsapp-bot && tar -xzf /tmp/whatsapp-bot.tgz -C /opt/whatsapp-bot && rm /tmp/whatsapp-bot.tgz'
Assert-Ok 'Unpacking'
if ($SendEnv) {
    scp .env "${Server}:/opt/whatsapp-bot/.env.new"
    Assert-Ok 'Sending .env'
}
ssh $Server 'bash /opt/whatsapp-bot/deploy/setup.sh'
Assert-Ok 'Server setup'
Remove-Item $list, $package

Write-Host ''
Write-Host 'Deployed. To see the log, and the QR code the first time:'
Write-Host "  ssh $Server journalctl -u whatsapp-bot -f -n 80 -o cat"
