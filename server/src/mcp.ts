// Serveur MCP de NOÉMIA : expose ses outils (agenda, emails, tâches, contacts, mémoire, météo,
// actions sur le téléphone) à Claude Code — le « cerveau forfait » — et aux applis Claude.
//
// Deux sortes d'adresses /mcp/<clé> :
// - une clé de tour, créée pour une réponse de NOÉMIA : les cartes et actions produites par les outils
//   reviennent dans cette réponse (carte d'email, SMS à ouvrir sur le téléphone…) ;
// - une clé personnelle, permanente, à coller dans l'appli Claude (connecteur personnalisé).
import type { FastifyInstance } from "fastify";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { config } from "./config.ts";
import { one, run } from "./db.ts";
import { hashToken, newToken } from "./crypto.ts";
import { DEFS, runTool } from "./tools/registry.ts";
import type { Ctx } from "./tools/types.ts";

run(`CREATE TABLE IF NOT EXISTS mcp_keys (
  key_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);

// Clés de tour : valables le temps d'une réponse
const turns = new Map<string, { ctx: Ctx; expires: number }>();

export function openTurn(ctx: Ctx): string {
  const key = newToken();
  turns.set(key, { ctx, expires: Date.now() + 5 * 60_000 });
  for (const [k, v] of turns) if (v.expires < Date.now()) turns.delete(k);
  return key;
}
export const closeTurn = (key: string) => { turns.delete(key); };

// Clé personnelle pour l'appli Claude : une seule par utilisateur, renouvelable
export function newPersonalKey(userId: number): string {
  run("DELETE FROM mcp_keys WHERE user_id = ?", userId);
  const key = newToken();
  run("INSERT INTO mcp_keys (key_hash, user_id) VALUES (?, ?)", hashToken(key), userId);
  return `${config.publicUrl}/mcp/${key}`;
}
export const revokePersonalKey = (userId: number) => run("DELETE FROM mcp_keys WHERE user_id = ?", userId);
export const hasPersonalKey = (userId: number) => !!one("SELECT 1 FROM mcp_keys WHERE user_id = ?", userId);

function resolve(key: string): Ctx | null {
  const t = turns.get(key);
  if (t && t.expires > Date.now()) return t.ctx;
  const row = one("SELECT user_id FROM mcp_keys WHERE key_hash = ?", hashToken(key));
  // Depuis l'appli Claude : pas de téléphone à piloter ni de carte à afficher
  return row ? { userId: Number(row.user_id), tz: config.defaultTimezone, cards: [], phone: [] } : null;
}

function mcpServer(ctx: Ctx, fromApp: boolean) {
  const server = new Server({ name: "noemia", version: "0.7.0" }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: DEFS
      // Les actions du téléphone n'ont pas de sens depuis l'appli Claude
      .filter(d => !fromApp || !/^(telephone_|whatsapp_|spotify_|camera_|itineraire|rappel_iphone|evenement_iphone)/.test(d.name))
      .map(d => ({ name: d.name, description: d.description, inputSchema: d.input_schema as any })),
  }));
  server.setRequestHandler(CallToolRequestSchema, async req => {
    const r = await runTool(ctx, req.params.name, req.params.arguments ?? {});
    return { content: [{ type: "text", text: r.text }], isError: r.isError };
  });
  return server;
}

export function registerMcp(app: FastifyInstance) {
  const handle = async (req: any, reply: any) => {
    const key = String(req.params.key ?? "");
    const ctx = resolve(key);
    if (!ctx) return reply.code(401).send({ error: "Clé MCP inconnue ou expirée." });
    reply.hijack();
    const server = mcpServer(ctx, !turns.has(key));
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    reply.raw.on("close", () => { transport.close(); server.close(); });
    await server.connect(transport);
    await transport.handleRequest(req.raw, reply.raw, req.body);
  };
  app.post("/mcp/:key", handle);
  app.get("/mcp/:key", handle);
  app.delete("/mcp/:key", handle);
}
