#!/usr/bin/env bash
# Relie le compte claude.ai d'une personne à NOÉMIA, connecteurs compris (Notion, Drive, Canva…).
# Usage, depuis le VPS : sudo bash deploy/claude-login.sh adresse-google@gmail.com
# Le navigateur de la personne s'ouvre sur claude.ai (adresse affichée) ; elle colle ensuite le code ici.
set -euo pipefail
EMAIL="${1:?Usage : sudo bash deploy/claude-login.sh adresse-google@gmail.com}"
DATA=/var/lib/noemia
NODE="node --disable-warning=ExperimentalWarning"
cd /tmp   # l'utilisateur noemia n'a pas accès au dossier du dépôt

USER_ID=$(sudo -u noemia $NODE -e '
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(process.argv[1]);
  const r = db.prepare("SELECT user_id FROM google_accounts WHERE lower(email) = lower(?)").get(process.argv[2]);
  console.log(r ? r.user_id : "");' "$DATA/noemia.db" "$EMAIL")
[ -n "$USER_ID" ] || { echo "Aucun compte NOÉMIA avec l'adresse $EMAIL (connecte-toi d'abord une fois dans l'appli)."; exit 1; }

DIR="$DATA/claude/$USER_ID"
sudo -u noemia mkdir -p "$DIR"
CLAUDE="sudo -u noemia env HOME=$DIR CLAUDE_CONFIG_DIR=$DIR DISABLE_AUTOUPDATER=1 claude"

echo "› Connexion à claude.ai pour $EMAIL : ouvre l'adresse affichée, connecte-toi, puis colle le code ici."
$CLAUDE auth login --claudeai
$CLAUDE auth status

sudo -u noemia $NODE -e '
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(process.argv[1]);
  db.prepare(`INSERT INTO claude_accounts (user_id, token, model) VALUES (?, ?, ?)
              ON CONFLICT(user_id) DO UPDATE SET session_id = NULL`).run(Number(process.argv[2]), "", "sonnet");' "$DATA/noemia.db" "$USER_ID"

echo "› Connecteurs vus par NOÉMIA :"
$CLAUDE mcp list 2>/dev/null | grep -i "claude.ai" || echo "  (aucun pour l'instant : ajoute-les sur claude.ai › Personnaliser › Connecteurs)"
echo "✓ Terminé. NOÉMIA réfléchit désormais avec ton compte Claude et ses connecteurs."
