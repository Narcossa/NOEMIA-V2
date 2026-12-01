// Cerveau « forfait » : NOÉMIA réfléchit avec Claude Code, connecté à l'abonnement Claude
// de la personne. Deux façons de le relier :
//  - jeton `claude setup-token` collé dans le profil : réflexion seule, outils de NOÉMIA ;
//  - connexion claude.ai sur le VPS (deploy/claude-login.sh) : en plus, tous les connecteurs
//    ajoutés dans claude.ai (Notion, Drive, Canva…), qu'un jeton setup-token ne charge pas.
// Ses outils lui arrivent par le serveur MCP de NOÉMIA ; ceux de Claude Code (fichiers, terminal…) sont désactivés.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { config } from "./config.ts";
import { all, one, run } from "./db.ts";
import { decrypt, encrypt } from "./crypto.ts";
import { closeTurn, openTurn } from "./mcp.ts";
import type { Ctx } from "./tools/types.ts";

run(`CREATE TABLE IF NOT EXISTS claude_accounts (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  token TEXT NOT NULL,              -- chiffré
  model TEXT NOT NULL DEFAULT 'sonnet',
  session_id TEXT,
  session_at INTEGER,
  added_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);

const CLAUDE_BIN = process.env.CLAUDE_BIN ?? "claude";
const IDLE_RESET_MS = 45 * 60_000;

// Connecteurs claude.ai du quotidien : les autres sont masqués à NOÉMIA. Charger les 32 connecteurs
// (546 outils) retardait le premier mot de 13 s et alourdissait chaque échange.
const DAILY = /^claude\.ai (Google (Calendar|Drive|Docs|Sheets)|Gmail|ToDoNOEM|Notion|Trello|AccuWeather|Spotify|Uber)/;
run(`CREATE TABLE IF NOT EXISTS claude_connectors (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  PRIMARY KEY (user_id, name)
)`);
// Réglages passés à Claude Code : refuse les connecteurs déjà vus qui ne sont pas du quotidien
function connectorSettings(userId: number): string {
  const denied = (all("SELECT name FROM claude_connectors WHERE user_id = ?", userId) as { name: string }[])
    .map(r => r.name).filter(n => n.startsWith("claude.ai ") && !DAILY.test(n));
  const file = join(dirOf(userId), "noemia-settings.json");
  writeFileSync(file, JSON.stringify({ deniedMcpServers: denied.map(serverName => ({ serverName })) }));
  return file;
}
const rememberConnectors = (userId: number, names: string[]) => {
  for (const n of names) run("INSERT OR IGNORE INTO claude_connectors (user_id, name) VALUES (?, ?)", userId, n);
};

export class ClaudeEngineError extends Error {}

const dirOf = (userId: number) => join(config.dataDir, "claude", String(userId));
// Connexion claude.ai complète faite sur le VPS : donne accès aux connecteurs
const hasLogin = (userId: number) => existsSync(join(dirOf(userId), ".credentials.json"));

export const forfaitOf = (userId: number) => {
  const row = one("SELECT model, added_at FROM claude_accounts WHERE user_id = ?", userId);
  return row ? { model: String(row.model), depuis: String(row.added_at), connecteurs: hasLogin(userId) } : null;
};

function tokenOf(userId: number): string | null {
  const row = one("SELECT token FROM claude_accounts WHERE user_id = ?", userId);
  return row?.token ? decrypt(row.token) : null;
}

// Lance Claude Code et lit son flux d'événements ligne par ligne (token null : connexion claude.ai du dossier)
function runClaude(token: string | null, userId: number, args: string[], onLine: (o: any) => void, timeoutMs = 150_000): Promise<void> {
  const dir = dirOf(userId);
  mkdirSync(dir, { recursive: true });
  const env: NodeJS.ProcessEnv = { ...process.env, CLAUDE_CONFIG_DIR: dir, HOME: dir, DISABLE_AUTOUPDATER: "1" };
  if (token) env.CLAUDE_CODE_OAUTH_TOKEN = token;
  else {
    delete env.CLAUDE_CODE_OAUTH_TOKEN;
    // Connexion claude.ai : en mode -p, Claude Code n'attend pas ses connecteurs avant de répondre
    // (0 outil chargé) ; on lui demande d'attendre qu'ils soient connectés.
    env.ENABLE_CLAUDEAI_MCP_SERVERS = "true";
    env.MCP_CONNECTION_NONBLOCKING = "false";
  }
  delete env.ANTHROPIC_API_KEY;            // sinon Claude Code facturerait la clé API au lieu du forfait
  delete env.ANTHROPIC_MODEL;
  return new Promise((resolve, reject) => {
    const child = spawn(CLAUDE_BIN, args, { env, cwd: dir, stdio: ["ignore", "pipe", "pipe"] });
    let buf = "", err = "";
    const timer = setTimeout(() => { child.kill("SIGTERM"); reject(new ClaudeEngineError("Claude Code ne répond pas (délai dépassé).")); }, timeoutMs);
    child.stdout.on("data", d => {
      buf += d.toString("utf8");
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
        if (line) { try { onLine(JSON.parse(line)); } catch {} }
      }
    });
    child.stderr.on("data", d => { err += d.toString("utf8"); });
    child.on("error", e => { clearTimeout(timer); reject(new ClaudeEngineError(`Claude Code introuvable sur le serveur (${e.message}).`)); });
    child.on("close", code => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new ClaudeEngineError(err.trim().split("\n").slice(-3).join(" ").slice(0, 300) || `Claude Code s'est arrêté (code ${code}).`));
    });
  });
}

// Enregistre le jeton après l'avoir essayé une fois pour de vrai
export async function connectForfait(userId: number, token: string, model = "sonnet") {
  if (!/^sk-ant-oat\w*-[\w-]{20,}$/.test(token.trim())) throw new ClaudeEngineError("Ce n'est pas un jeton Claude valide : il commence par « sk-ant-oat ».");
  let ok = false, error = "";
  await runClaude(token.trim(), userId, ["-p", "Réponds seulement : OK", "--output-format", "stream-json", "--verbose", "--tools", "", "--model", model, "--no-session-persistence"],
    o => { if (o.type === "result") { ok = !o.is_error; error = o.is_error ? String(o.result ?? o.subtype) : ""; } }, 60_000);
  if (!ok) throw new ClaudeEngineError(error || "Claude n'a pas accepté ce jeton.");
  run(`INSERT INTO claude_accounts (user_id, token, model) VALUES (?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET token = excluded.token, model = excluded.model, session_id = NULL`, userId, encrypt(token.trim()), model);
}

export const disconnectForfait = (userId: number) => {
  run("DELETE FROM claude_accounts WHERE user_id = ?", userId);
  rmSync(join(dirOf(userId), ".credentials.json"), { force: true });
};

// Avec les connecteurs, NOÉMIA peut agir sur des services externes : jamais sans un oui explicite
const CONNECTOR_RULES = `

## Connecteurs Claude
Tu as aussi accès aux connecteurs claude.ai de la personne (outils mcp__claude_ai_…). Tu peux les consulter librement.
Avant toute action qui envoie, publie, partage, crée, modifie ou supprime quelque chose par un connecteur, décris l'action en une phrase et demande « Je le fais ? ». N'agis qu'après un oui explicite dans son message suivant. Ensuite, confirme en une phrase ce qui a été fait.`;
export const resetForfaitSession = (userId: number) => run("UPDATE claude_accounts SET session_id = NULL WHERE user_id = ?", userId);

type Emit = (e: { type: "text"; text: string } | { type: "status"; tool: string }) => void;

// Un tour de conversation avec Claude Code. Renvoie false si l'utilisateur n'a pas de forfait relié.
export async function claudeTurn(ctx: Ctx, prompt: string, system: string, onText: (delta: string) => void, emit: Emit): Promise<boolean> {
  const row = one("SELECT model, session_id, session_at FROM claude_accounts WHERE user_id = ?", ctx.userId);
  if (!row) return false;
  const login = hasLogin(ctx.userId);
  const token = login ? null : tokenOf(ctx.userId);
  if (!login && !token) return false;
  const resume = row.session_id && Date.now() - Number(row.session_at ?? 0) < IDLE_RESET_MS ? String(row.session_id) : null;

  const key = openTurn(ctx);
  const mcp = JSON.stringify({ mcpServers: { noemia: { type: "http", url: `http://127.0.0.1:${config.port}/mcp/${key}` } } });
  const args = [
    "-p", prompt,
    "--output-format", "stream-json", "--verbose", "--include-partial-messages",
    "--model", String(row.model),
    "--tools", "",                                   // pas de terminal ni de fichiers
    "--mcp-config", mcp,
    ...(login ? ["--settings", connectorSettings(ctx.userId)] : []),
    // Connecteurs : leurs noms d'outils varient, on autorise donc tout ce qui reste (aucun outil Claude Code n'est chargé)
    ...(login ? ["--permission-mode", "bypassPermissions"] : ["--strict-mcp-config", "--allowedTools", "mcp__noemia__*"]),
    "--system-prompt", login ? system + CONNECTOR_RULES : system,
    "--max-turns", "12",
    ...(resume ? ["--resume", resume] : []),
  ];
  let sessionId: string | null = null, failed: string | null = null;
  try {
    await runClaude(token, ctx.userId, args, o => {
      if (o.type === "system" && o.session_id) {
        sessionId = o.session_id;
        if (login && Array.isArray(o.mcp_servers)) rememberConnectors(ctx.userId, o.mcp_servers.map((m: any) => String(m.name)));
      }
      else if (o.type === "stream_event" && o.event?.type === "content_block_delta" && o.event.delta?.type === "text_delta") onText(o.event.delta.text);
      else if (o.type === "stream_event" && o.event?.type === "content_block_start" && o.event.content_block?.type === "tool_use")
        emit({ type: "status", tool: String(o.event.content_block.name).replace(/^mcp__(noemia__)?/, "") });
      else if (o.type === "stream_event" && o.event?.type === "message_stop") onText(" ");
      else if (o.type === "result") { sessionId = o.session_id ?? sessionId; if (o.is_error) failed = String(o.result ?? o.subtype ?? "erreur"); }
    });
  } finally { closeTurn(key); }
  if (failed) throw new ClaudeEngineError(failed);
  run("UPDATE claude_accounts SET session_id = ?, session_at = ? WHERE user_id = ?", sessionId, Date.now(), ctx.userId);
  return true;
}
