#!/usr/bin/env bash
set -Eeuo pipefail

APP_NAME="telegram-xui-bot"
APP_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="$APP_DIR/.env"

fail() {
  printf 'Error: %s\n' "$1" >&2
  exit 1
}

is_valid_domain() {
  [[ "$1" =~ ^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$ && "$1" == *.* && ! "$1" =~ ^[0-9.]+$ && "$1" != *..* ]]
}

read_subscription_domain() {
  read -r -p 'Public domain pointed to this VPS (e.g. sub.example.com): ' subscription_domain
  is_valid_domain "$subscription_domain" || fail "Enter a DNS domain (not an IP address) whose DNS points to this VPS."
}

replace_env_value() {
  local key="$1"
  local value="$2"
  local temp_file
  temp_file="$(mktemp "$APP_DIR/.env.XXXXXX")"
  awk -v key="$key" -v value="$value" '
    BEGIN { prefix = key "=" }
    index($0, prefix) == 1 { print prefix value; found = 1; next }
    { print }
    END { if (!found) print prefix value }
  ' "$ENV_FILE" > "$temp_file"
  chmod 600 "$temp_file"
  mv "$temp_file" "$ENV_FILE"
}

if [[ "${EUID}" -eq 0 ]]; then
  fail "Run this script as your normal Ubuntu user, without sudo. It will request sudo when needed."
fi

if [[ ! -r /etc/os-release ]] || ! . /etc/os-release || [[ "${ID:-}" != "ubuntu" ]]; then
  fail "This installer supports Ubuntu only."
fi

command -v sudo >/dev/null 2>&1 || fail "Install sudo and run this script as a normal user with sudo access."
sudo -v

printf '\n==> Installing system packages\n'
sudo apt-get update
sudo apt-get install -y ca-certificates curl git openssl

node_major=0
if command -v node >/dev/null 2>&1; then
  node_major="$(node -p 'Number(process.versions.node.split(".")[0]) * 100 + Number(process.versions.node.split(".")[1])')"
fi

if (( node_major < 2213 )); then
  printf '\n==> Installing Node.js 24 LTS\n'
  node_setup="$(mktemp)"
  curl -fsSL https://deb.nodesource.com/setup_24.x -o "$node_setup"
  sudo -E bash "$node_setup"
  rm -f "$node_setup"
  sudo apt-get install -y nodejs
fi

printf '\n==> Installing PM2\n'
sudo npm install --global pm2

mkdir -p "$APP_DIR/database" "$APP_DIR/logs" "$APP_DIR/backups"
chmod 700 "$APP_DIR/database" "$APP_DIR/logs" "$APP_DIR/backups"

if [[ ! -f "$ENV_FILE" ]]; then
  printf '\n==> First-time bot configuration\n'
  read -r -s -p 'Telegram bot token from @BotFather: ' bot_token
  printf '\n'
  [[ "$bot_token" =~ ^[0-9]+:[A-Za-z0-9_-]+$ ]] || fail "The bot token format is invalid. No .env file was created."

  read -r -p 'Admin Telegram user IDs (comma-separated numbers): ' admin_ids
  [[ "$admin_ids" =~ ^[0-9]+(,[0-9]+)*$ ]] || fail "Admin IDs must be numbers separated by commas. No .env file was created."

  read_subscription_domain
  subscription_base_url="https://$subscription_domain"

  umask 077
  encryption_key="$(openssl rand -hex 32)"
  printf '%s\n' \
    "BOT_TOKEN=$bot_token" \
    "ADMIN_IDS=$admin_ids" \
    'DATABASE_PATH=./database/bot.db' \
    "ENCRYPTION_KEY=$encryption_key" \
    "SUBSCRIPTION_BASE_URL=$subscription_base_url" \
    'SUBSCRIPTION_PORT=3000' \
    'SUBSCRIPTION_PATH=/sub' \
    'LOG_LEVEL=info' \
    > "$ENV_FILE"
  chmod 600 "$ENV_FILE"
  unset bot_token encryption_key
else
  printf '\n==> Existing .env found; keeping it unchanged\n'
  grep -Eq '^BOT_TOKEN=.+$' "$ENV_FILE" || fail "BOT_TOKEN is missing from .env. Edit it, then run this installer again."
  subscription_base_url="$(sed -n 's/^SUBSCRIPTION_BASE_URL=//p' "$ENV_FILE" | tail -n 1)"
  subscription_domain=""
  if [[ "$subscription_base_url" =~ ^https://([A-Za-z0-9.-]+)$ ]]; then
    candidate_domain="${BASH_REMATCH[1]}"
    if is_valid_domain "$candidate_domain"; then
      subscription_domain="$candidate_domain"
    fi
  fi
  if [[ -z "$subscription_domain" ]]; then
    printf 'Production requires a public HTTPS domain; IP addresses and HTTP URLs are not accepted.\n'
    read_subscription_domain
    subscription_base_url="https://$subscription_domain"
    replace_env_value SUBSCRIPTION_BASE_URL "$subscription_base_url"
  fi
fi

chmod 600 "$ENV_FILE"

subscription_port="$(sed -n 's/^SUBSCRIPTION_PORT=//p' "$ENV_FILE" | tail -n 1)"
subscription_port="${subscription_port:-3000}"
[[ "$subscription_port" =~ ^[0-9]+$ ]] || fail "SUBSCRIPTION_PORT in .env must be a number."
(( subscription_port >= 1 && subscription_port <= 65535 )) || fail "SUBSCRIPTION_PORT must be between 1 and 65535."

printf '\n==> Installing Node.js dependencies\n'
cd "$APP_DIR"
npm ci --omit=dev

printf '\n==> Installing Caddy for automatic HTTPS\n'
sudo apt-get install -y debian-keyring debian-archive-keyring apt-transport-https gpg
sudo install -d -m 0755 /etc/apt/keyrings
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor --yes -o /etc/apt/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list >/dev/null
sudo apt-get update
sudo apt-get install -y caddy

printf '\n==> Configuring HTTPS reverse proxy for %s\n' "$subscription_domain"
sudo install -d -m 0755 /etc/caddy/sites-enabled
printf '%s {\n  header {\n    Strict-Transport-Security "max-age=31536000"\n    X-Content-Type-Options "nosniff"\n    X-Frame-Options "DENY"\n    Referrer-Policy "no-referrer"\n  }\n  reverse_proxy 127.0.0.1:%s\n}\n' "$subscription_domain" "$subscription_port" \
  | sudo tee "/etc/caddy/sites-enabled/$APP_NAME" >/dev/null
if [[ ! -f /etc/caddy/Caddyfile ]]; then
  printf 'import /etc/caddy/sites-enabled/*\n' | sudo tee /etc/caddy/Caddyfile >/dev/null
elif ! sudo grep -Fq 'import /etc/caddy/sites-enabled/*' /etc/caddy/Caddyfile; then
  printf '\nimport /etc/caddy/sites-enabled/*\n' | sudo tee -a /etc/caddy/Caddyfile >/dev/null
fi
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl enable --now caddy
sudo systemctl reload caddy

if command -v ufw >/dev/null 2>&1 && sudo ufw status | grep -q '^Status: active'; then
  printf '\n==> Allowing HTTPS traffic through UFW\n'
  sudo ufw allow 80/tcp
  sudo ufw allow 443/tcp
fi

printf '\n==> Starting or updating the bot with PM2\n'
pm2 startOrReload "$APP_DIR/ecosystem.config.js" --update-env
sudo env PATH="$PATH" "$(command -v pm2)" startup systemd -u "$USER" --hp "$HOME"
pm2 save

printf '\nInstallation finished.\n'
printf 'Check status: pm2 status\n'
printf 'View logs:    pm2 logs %s\n' "$APP_NAME"
printf 'App folder:   %s\n' "$APP_DIR"
printf '\nAllow inbound TCP ports 80 and 443 in your VPS provider firewall. Keep app port %s private.\n' "$subscription_port"