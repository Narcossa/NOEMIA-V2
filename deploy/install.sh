#!/usr/bin/env bash
# Installation de NOÉMIA sur le VPS Ubuntu (à lancer avec sudo depuis le dossier du dépôt cloné).
set -euo pipefail
REPO_DIR="$(cd "$(dirname "$0")/.." && pwd)"

echo "› Paquets système (Node.js 24, Caddy)"
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(`.`)[0]')" -lt 24 ]; then
  curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
  apt-get install -y nodejs
fi
if ! command -v caddy >/dev/null; then
  apt-get install -y debian-keyring debian-archive-keyring apt-transport-https curl
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update && apt-get install -y caddy
fi

echo "› Claude Code (cerveau « forfait » : chacun y relie son abonnement Claude depuis son profil)"
npm install -g @anthropic-ai/claude-code@latest --no-audit --no-fund
claude --version

echo "› Utilisateur et dossiers"
id noemia >/dev/null 2>&1 || useradd --system --home /var/lib/noemia --shell /usr/sbin/nologin noemia
mkdir -p /var/lib/noemia /opt/noemia
chown noemia:noemia /var/lib/noemia
rsync -a --delete --exclude node_modules --exclude .env --exclude data "$REPO_DIR/server/" /opt/noemia/server/
# Appli web pour les PC Windows (servie sur /app/) et le moteur de l'avatar qu'elle partage avec l'iPhone
rsync -a --delete "$REPO_DIR/web/" /opt/noemia/web/
rsync -a --delete --exclude node_modules "$REPO_DIR/avatar/" /opt/noemia/avatar/
cd /opt/noemia/server && npm ci --omit=dev --no-audit --no-fund

if [ ! -f /opt/noemia/server/.env ]; then
  cp .env.example .env
  sed -i "s|^SECRET_KEY=.*|SECRET_KEY=$(openssl rand -base64 32)|" .env
  echo "⚠ Complète /opt/noemia/server/.env (clés Google et Anthropic) puis relance : sudo systemctl restart noemia"
fi
chown root:noemia .env && chmod 640 .env

echo "› Services"
cp "$REPO_DIR/deploy/noemia.service" /etc/systemd/system/noemia.service
# Caddy : NOÉMIA est un site parmi d'autres (/etc/caddy/sites/*.caddy), on ne touche pas aux autres
mkdir -p /etc/caddy/sites
cp "$REPO_DIR/deploy/noemia.caddy" /etc/caddy/sites/noemia.caddy
grep -q "import sites/\*.caddy" /etc/caddy/Caddyfile || echo "import sites/*.caddy" >> /etc/caddy/Caddyfile
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
systemctl daemon-reload
systemctl enable --now noemia
systemctl restart noemia
systemctl reload caddy

echo "✓ Terminé. Test : curl https://vps-1d994dff.vps.ovh.ca/health"
