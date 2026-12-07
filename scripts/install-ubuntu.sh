#!/usr/bin/env bash
set -Eeuo pipefail

APP_NAME="telegram-xui-bot"
APP_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="$APP_DIR/.env"

fail() { printf '\n[ERROR] %s\n' "$1" >&2; exit 1; }
info() { printf '\n\033[1;34m==> %s\033[0m\n' "$1"; }
valid_domain() {
  [[ "$1" =~ ^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$ && "$1" == *.* && ! "$1" =~ ^[0-9.]+$ && "$1" != *..* ]]
}
valid_admin_ids() { [[ "$1" =~ ^[0-9]+(,[0-9]+)*$ ]]; }

[[ "$(id -u)" -ne 0 ]] || fail "Run as a normal Ubuntu user with sudo access, not as root."
[[ -f /etc/os-release ]] || fail "Cannot identify operating system."
. /etc/os-release
[[ "${ID:-}" == "ubuntu" ]] || fail "This installer supports Ubuntu only."
command -v sudo >/dev/null 2>&1 || fail "sudo is required."
sudo -v

info "Checking system requirements"
sudo apt-get update
sudo apt-get install -y ca-certificates curl git openssl gnupg

node_ok=0
if command -v node >/dev/null 2>&1; then
  node_ok="$(node -e 'const [a,b]=process.versions.node.split(".").map(Number); process.stdout.write(String(a>22 || (a===22 && b>=13) || a>22))')"
fi
if [[ "$node_ok" != "true" ]]; then
  info "Installing Node.js 24 LTS"
  setup_file="$(mktemp)"
  trap 'rm -f "$setup_file"' EXIT
  curl -fsSL https://deb.nodesource.com/setup_24.x -o "$setup_file"
  sudo -E bash "$setup_file"
  sudo apt-get install -y nodejs
  rm -f "$setup_file"
  trap - EXIT
fi
node -e 'const [a,b]=process.versions.node.split(".").map(Number); if (!(a>22 || (a===22 && b>=13))) process.exit(1)' || fail "Node.js 22.13.0 or newer is required."

info "Installing PM2"
if ! command -v pm2 >/dev/null 2>&1; then sudo npm install --global pm2; fi

mkdir -p "$APP_DIR/database" "$APP_DIR/logs" "$APP_DIR/backups"
chmod 700 "$APP_DIR/database" "$APP_DIR/logs" "$APP_DIR/backups"

if [[ ! -f "$ENV_FILE" ]]; then
  info "First-time bot configuration"
  while true; do
    read -r -s -p 'Telegram Bot Token (from @BotFather): ' bot_token; printf '\n'
    [[ "$bot_token" =~ ^[0-9]+:[A-Za-z0-9_-]+$ ]] && break
    printf 'Token format is invalid. Please try again.\n'
  done
  while true; do
    read -r -p 'Admin Telegram user ID(s), comma-separated: ' admin_ids
    valid_admin_ids "$admin_ids" && break
    printf 'Use numeric Telegram user IDs separated by commas, without spaces.\n'
  done
  read -r -p 'Payment card number (optional, press Enter to skip): ' card_number
  read -r -p 'Card owner name (optional, press Enter to skip): ' card_owner
  while true; do
    read -r -p 'Subscription domain (required for HTTPS subscription links, e.g. sub.example.com): ' subscription_domain
    valid_domain "$subscription_domain" && break
    printf 'Enter a valid domain name, not an IP address.\n'
  done

  encryption_key="$(openssl rand -hex 32)"
  umask 077
  {
    printf 'BOT_TOKEN=%s\n' "$bot_token"
    printf 'ADMIN_IDS=%s\n' "$admin_ids"
    printf 'DATABASE_PATH=./database/bot.db\n'
    printf 'ENCRYPTION_KEY=%s\n' "$encryption_key"
    printf 'CARD_NUMBER=%s\n' "$card_number"
    printf 'CARD_OWNER=%s\n' "$card_owner"
    printf 'SUBSCRIPTION_BASE_URL=https://%s\n' "$subscription_domain"
    printf 'SUBSCRIPTION_PORT=3000\n'
    printf 'SUBSCRIPTION_PATH=/sub\n'
    printf 'LOG_LEVEL=info\n'
    printf 'SESSION_TIMEOUT=30\n'
    printf 'XUI_API_RETRY=3\n'
    printf 'XUI_API_TIMEOUT=10000\n'
    printf 'NOTIFY_DAYS_BEFORE_EXPIRY=3\n'
    printf 'NOTIFY_TRAFFIC_PERCENT=80\n'
  } > "$ENV_FILE"
  chmod 600 "$ENV_FILE"
  unset bot_token encryption_key
else
  info "Existing .env detected; preserving it"
  grep -Eq '^BOT_TOKEN=[0-9]+:[A-Za-z0-9_-]+$' "$ENV_FILE" || fail "BOT_TOKEN is missing or invalid in existing .env. Correct it and rerun."
  grep -Eq '^ADMIN_IDS=[0-9]+(,[0-9]+)*$' "$ENV_FILE" || fail "ADMIN_IDS is missing or invalid in existing .env. Correct it and rerun."
  grep -Eq '^ENCRYPTION_KEY=.{16,}$' "$ENV_FILE" || fail "ENCRYPTION_KEY is missing or too short in existing .env. Keep the same key after installation."
fi
chmod 600 "$ENV_FILE"

subscription_base_url="$(sed -n 's/^SUBSCRIPTION_BASE_URL=//p' "$ENV_FILE" | tail -n 1)"
[[ "$subscription_base_url" =~ ^https://([A-Za-z0-9.-]+)$ ]] || fail "SUBSCRIPTION_BASE_URL must be an HTTPS URL with a public domain."
subscription_domain="${BASH_REMATCH[1]}"
valid_domain "$subscription_domain" || fail "SUBSCRIPTION_BASE_URL must contain a valid public domain."
subscription_port="$(sed -n 's/^SUBSCRIPTION_PORT=//p' "$ENV_FILE" | tail -n 1)"
subscription_port="${subscription_port:-3000}"
[[ "$subscription_port" =~ ^[0-9]+$ ]] && (( subscription_port >= 1 && subscription_port <= 65535 )) || fail "SUBSCRIPTION_PORT must be between 1 and 65535."

info "Installing application dependencies"
cd "$APP_DIR"
[[ -f package-lock.json ]] || fail "package-lock.json is missing."
npm ci --omit=dev

info "Configuring Caddy HTTPS reverse proxy"
sudo apt-get install -y debian-keyring debian-archive-keyring apt-transport-https
sudo install -d -m 0755 /etc/apt/keyrings
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor --yes -o /etc/apt/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list >/dev/null
sudo apt-get update
sudo apt-get install -y caddy
sudo install -d -m 0755 /etc/caddy/sites-enabled
printf '%s {\n  header {\n    Strict-Transport-Security "max-age=31536000"\n    X-Content-Type-Options "nosniff"\n    X-Frame-Options "DENY"\n    Referrer-Policy "no-referrer"\n  }\n  reverse_proxy 127.0.0.1:%s\n}\n' "$subscription_domain" "$subscription_port" | sudo tee "/etc/caddy/sites-enabled/$APP_NAME" >/dev/null
if [[ ! -f /etc/caddy/Caddyfile ]]; then
  printf 'import /etc/caddy/sites-enabled/*\n' | sudo tee /etc/caddy/Caddyfile >/dev/null
elif ! sudo grep -Fq 'import /etc/caddy/sites-enabled/*' /etc/caddy/Caddyfile; then
  printf '\nimport /etc/caddy/sites-enabled/*\n' | sudo tee -a /etc/caddy/Caddyfile >/dev/null
fi
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl enable --now caddy
sudo systemctl reload caddy

if command -v ufw >/dev/null 2>&1 && sudo ufw status | grep -q '^Status: active'; then
  info "Allowing web traffic in UFW"
  sudo ufw allow 80/tcp
  sudo ufw allow 443/tcp
fi

info "Starting the bot with PM2"
pm2 startOrReload "$APP_DIR/ecosystem.config.js" --update-env
pm2 save
startup_cmd="$(pm2 startup systemd -u "$USER" --hp "$HOME" | grep -E '^sudo ' | tail -n 1 || true)"
if [[ -n "$startup_cmd" ]]; then eval "$startup_cmd"; fi
pm2 save

printf '\n==================================================\n'
printf ' Installation completed successfully\n'
printf ' App directory: %s\n' "$APP_DIR"
printf ' PM2 process:   %s\n' "$APP_NAME"
printf ' Subscription:  https://%s\n' "$subscription_domain"
printf '\n Useful commands:\n'
printf '   pm2 status\n   pm2 logs %s\n   pm2 restart %s\n' "$APP_NAME" "$APP_NAME"
printf '\n Open TCP 80 and 443 in your VPS provider firewall.\n'
printf ' Do not expose the internal subscription port %s.\n' "$subscription_port"
printf '==================================================\n'
