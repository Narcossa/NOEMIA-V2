// Serveur HTTP de NOÉMIA (derrière Caddy en HTTPS sur le VPS).
import Fastify, { type FastifyRequest } from "fastify";
import { config } from "./config.ts";
import { all, one, run } from "./db.ts";
import { hashToken, newToken, sign, verify, encrypt } from "./crypto.ts";
import { accountsOf, authUrl, exchangeCode } from "./google.ts";
import { turn, resetConversation, noteFromScreen, type ImageInput, type DocumentInput } from "./agent.ts";
import Anthropic from "@anthropic-ai/sdk";
import { executeAction, cancelAction, ActionError } from "./tools/pending.ts";
import { addTasks, completeTask, dueToday } from "./tools/tasks.ts";
import { forecast } from "./tools/meteo.ts";
import { listEvents } from "./tools/calendar.ts";
import { search } from "./tools/gmail.ts";
import { registerMcp, newPersonalKey, revokePersonalKey, hasPersonalKey } from "./mcp.ts";
import { STEPS, EXAMPLES } from "./onboarding.ts";
import { VOICES, DEFAULT_VOICE, ttsAvailable, prepare, audioOf, TtsError } from "./tts.ts";
import { connectForfait, disconnectForfait, forfaitOf, resetForfaitSession, ClaudeEngineError } from "./claude.ts";
import { readFile } from "node:fs/promises";
import { resolve as resolvePath, extname, join as joinPath } from "node:path";

const app = Fastify({ logger: { level: "info" }, trustProxy: true, bodyLimit: 20 * 1024 * 1024 });

// --- Sessions de l'appli ---------------------------------------------------
function userFrom(req: FastifyRequest): number | null {
  const h = req.headers.authorization;
  const token = h?.startsWith("Bearer ") ? h.slice(7) : (req.query as any)?.session;
  if (!token) return null;
  const row = one("SELECT user_id FROM sessions WHERE token_hash = ?", hashToken(token));
  return row ? Number(row.user_id) : null;
}

app.decorateRequest("userId", 0);
app.addHook("preHandler", async (req, reply) => {
  if (!req.url.startsWith("/api/")) return;
  const id = userFrom(req);
  if (!id) return reply.code(401).send({ error: "Session expirée : reconnecte-toi avec Google." });
  (req as any).userId = id;
});
const uid = (req: FastifyRequest) => (req as any).userId as number;

// --- Connexion Google ------------------------------------------------------
const SAFE_REDIRECT = new RegExp(`^(noemia://|${config.publicUrl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/app/)`);

app.get("/auth/google/start", async (req, reply) => {
  const q = req.query as { redirect?: string; link?: string; hint?: string };
  const redirect = q.redirect && SAFE_REDIRECT.test(q.redirect) ? q.redirect : config.appRedirect;
  let linkUser: number | undefined;
  if (q.link) {
    const row = one("SELECT user_id FROM sessions WHERE token_hash = ?", hashToken(q.link));
    if (!row) return reply.code(401).send("Session invalide");
    linkUser = Number(row.user_id);
  }
  return reply.redirect(authUrl(sign({ redirect, linkUser }), q.hint));
});

app.get("/auth/google/callback", async (req, reply) => {
  const q = req.query as { code?: string; state?: string; error?: string };
  const st = q.state ? verify<{ redirect: string; linkUser?: number }>(q.state) : null;
  if (!st) return reply.code(400).send("Lien de connexion expiré, recommence depuis l'appli.");
  // Appli web : le jeton passe après « # » pour ne jamais apparaître dans les journaux du serveur
  const sep = st.redirect.startsWith("noemia://") ? "?" : "#";
  const back = (params: Record<string, string>) => reply.redirect(`${st.redirect}${sep}${new URLSearchParams(params)}`);
  if (q.error || !q.code) return back({ error: q.error ?? "annule" });

  const { tokens, sub, email, name } = await exchangeCode(q.code);
  const existing = one("SELECT id, user_id FROM google_accounts WHERE google_sub = ?", sub);
  let userId: number;

  if (existing) {
    userId = Number(existing.user_id);
    if (tokens.refresh_token) run("UPDATE google_accounts SET refresh_token = ?, email = ? WHERE id = ?", encrypt(tokens.refresh_token), email, existing.id);
  } else {
    if (!tokens.refresh_token) return back({ error: "Google n'a pas donné d'accès durable. Retire NOÉMIA de ton compte Google puis recommence." });
    if (st.linkUser) userId = st.linkUser;
    else userId = Number(run("INSERT INTO users (name) VALUES (?)", name || email.split("@")[0]).lastInsertRowid);
    const count = accountsOf(userId).length;
    run("INSERT INTO google_accounts (user_id, google_sub, email, label, refresh_token, is_primary) VALUES (?, ?, ?, ?, ?, ?)",
      userId, sub, email, count === 0 ? "perso" : "pro", encrypt(tokens.refresh_token), count === 0 ? 1 : 0);
  }

  if (st.linkUser) return back({ linked: email });
  const token = newToken();
  run("INSERT INTO sessions (token_hash, user_id) VALUES (?, ?)", hashToken(token), userId);
  const user = one("SELECT name FROM users WHERE id = ?", userId)!;
  return back({ token, name: user.name });
});

// --- Pages publiques (exigées par Google pour l'écran de consentement) ------
const page = (title: string, body: string) => `<!doctype html><html lang="fr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style>body{font:16px/1.6 system-ui,sans-serif;max-width:640px;margin:48px auto;padding:0 20px;color:#141922}h1{font-weight:400;letter-spacing:.04em}</style>
</head><body>${body}</body></html>`;

app.get("/", async (_req, reply) => reply.type("text/html").send(page("NOÉMIA", `
<h1>NOÉMIA</h1><p>Compagnon vocal privé de gestion du quotidien, réservé à la famille de Mathis Gosselin (NOEM).
Cette application n'est pas publique.</p><p><a href="/confidentialite">Règles de confidentialité</a></p>`)));

app.get("/confidentialite", async (_req, reply) => reply.type("text/html").send(page("NOÉMIA · Confidentialité", `
<h1>Règles de confidentialité</h1>
<p>NOÉMIA est une application privée, utilisée uniquement par Mathis Gosselin et sa famille.</p>
<p><b>Données Google utilisées :</b> agenda, tâches, emails et contacts des comptes que l'utilisateur connecte lui-même.
Elles servent uniquement à répondre à ses demandes (lire, résumer, créer un événement, envoyer un email après confirmation).</p>
<p><b>Stockage :</b> les jetons d'accès Google sont chiffrés sur un serveur privé (OVH). L'historique des conversations et les souvenirs
de l'assistant y sont conservés et peuvent être effacés à la demande (« oublie ça », déconnexion du compte).</p>
<p><b>Partage :</b> aucune donnée n'est vendue ni partagée. Le texte des demandes est transmis à Anthropic (Claude) pour être compris,
sans être utilisé pour entraîner des modèles.</p>
<p><b>Révocation :</b> l'accès peut être retiré à tout moment sur https://myaccount.google.com/permissions.</p>
<p>Contact : mathis.gosselin.noem@gmail.com</p>`)));

// --- API de l'appli --------------------------------------------------------
app.get("/health", async () => ({ ok: true }));

app.get("/api/me", async req => {
  const id = uid(req);
  const user = one("SELECT name FROM users WHERE id = ?", id)!;
  const settings = JSON.parse(one("SELECT json FROM settings WHERE user_id = ?", id)?.json ?? "{}");
  return { name: user.name, accounts: accountsOf(id), settings, forfait: forfaitOf(id), mcp: hasPersonalKey(id),
    voix: VOICES.map(v => ({ id: v.id, label: v.label })) };
});
const settingsOf = (id: number) => JSON.parse(one("SELECT json FROM settings WHERE user_id = ?", id)?.json ?? "{}");

// --- Parcours « Tuto – Aide » : étapes et idées de phrases (iPhone et Windows) ---------
app.get("/api/onboarding", async () => ({ steps: STEPS, examples: EXAMPLES }));

// --- Voix neuronale : une phrase → une adresse audio éphémère ---------------------------
app.post("/api/tts", async (req, reply) => {
  if (!ttsAvailable()) return reply.code(503).send({ error: "Voix neuronale non configurée." });
  const { text } = req.body as { text: string };
  const s = settingsOf(uid(req));
  if (s.voixNeurale === "off") return reply.code(503).send({ error: "Voix neuronale désactivée." });
  try {
    const id = await prepare(String(text ?? "").trim() || "…", s.voixNeurale ?? DEFAULT_VOICE, Number(s.rate ?? 1));
    return { url: `${config.publicUrl}/tts/${id}.mp3` };
  } catch (e) {
    if (e instanceof TtsError) return reply.code(502).send({ error: e.message });
    throw e;
  }
});
app.get("/tts/:file", async (req, reply) => {
  const audio = audioOf(String((req.params as any).file).replace(/\.mp3$/, ""));
  if (!audio) return reply.code(404).send("Introuvable");
  return reply.type("audio/mpeg").header("cache-control", "private, max-age=120").header("access-control-allow-origin", "*").send(audio);
});

// --- Forfait Claude : NOÉMIA réfléchit avec l'abonnement Claude de la personne -------
app.put("/api/forfait", async (req, reply) => {
  const { token, model } = req.body as { token: string; model?: string };
  try {
    await connectForfait(uid(req), String(token ?? ""), model === "opus" ? "opus" : "sonnet");
    return { ok: true, forfait: forfaitOf(uid(req)) };
  } catch (e) {
    if (e instanceof ClaudeEngineError) return reply.code(400).send({ error: e.message });
    throw e;
  }
});
app.delete("/api/forfait", async req => { disconnectForfait(uid(req)); return { ok: true }; });

// --- Clé MCP personnelle : brancher NOÉMIA à l'appli Claude (connecteur personnalisé) -----
app.post("/api/mcp-key", async req => ({ url: newPersonalKey(uid(req)) }));
app.delete("/api/mcp-key", async req => { revokePersonalKey(uid(req)); return { ok: true }; });
registerMcp(app);

// --- Appli web pour Windows (installable depuis Edge) ---------------------------------
const WEB_ROOT = resolvePath(process.env.WEB_DIR ?? "../web");
const AVATAR_ROOT = resolvePath(process.env.AVATAR_DIR ?? "../avatar");
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".webmanifest": "application/manifest+json", ".json": "application/json", ".png": "image/png", ".webp": "image/webp", ".svg": "image/svg+xml",
};
async function sendFile(reply: any, root: string, rel: string) {
  const file = resolvePath(joinPath(root, rel));
  if (!file.startsWith(root)) return reply.code(403).send("Interdit");
  try {
    const body = await readFile(file);
    const type = TYPES[extname(file)] ?? "application/octet-stream";
    // Code de l'appli toujours revalidé : chaque mise à jour arrive tout de suite (iPhone compris)
    return reply.type(type).header("cache-control", /\.(html|js|css|webmanifest)$/.test(rel) ? "no-cache" : "public, max-age=3600").send(body);
  } catch { return reply.code(404).send("Introuvable"); }
}
app.get("/app", async (_req, reply) => reply.redirect("/app/"));
app.get("/app/", async (_req, reply) => sendFile(reply, WEB_ROOT, "index.html"));
app.get("/app/avatar/*", async (req, reply) => sendFile(reply, AVATAR_ROOT, (req.params as any)["*"]));
app.get("/app/*", async (req, reply) => sendFile(reply, WEB_ROOT, (req.params as any)["*"]));

app.post("/api/chat", async req => {
  const { text, tz, channel, image, document } = req.body as { text: string; tz?: string; channel?: string; image?: ImageInput; document?: DocumentInput };
  if (!text?.trim()) return { reply: "Je n'ai rien entendu.", emotion: "neutre", cards: [], phone: [] };
  // Siri, montre et partage : réponses courtes, sans action à confirmer sur place
  const prefix = channel === "siri" || channel === "montre" || channel === "partage" ? "[Via Siri] " : "";
  const img = image?.data && /^image\/(jpeg|png|webp)$/.test(image.media_type) ? image : undefined;
  const doc = document?.data && document.media_type === "application/pdf" ? document : undefined;
  return turn(uid(req), prefix + text.trim().slice(0, 16000), tz || config.defaultTimezone, undefined, undefined, img, doc);
});

// --- Cartes modifiables : confirmer ou annuler directement depuis l'écran --------
app.post("/api/actions/:id/confirm", async (req, reply) => {
  const ctx = { userId: uid(req), tz: (req.body as any)?.tz || config.defaultTimezone, cards: [], phone: [] as any[] };
  try {
    const result = await executeAction(ctx, Number((req.params as any).id), (req.body as any)?.edits);
    noteFromScreen(ctx.userId, result);
    return { result, phone: ctx.phone };
  } catch (e) {
    if (e instanceof ActionError) return reply.code(409).send({ error: e.message });
    throw e;
  }
});
app.post("/api/actions/:id/cancel", async req => {
  cancelAction(uid(req), Number((req.params as any).id));
  noteFromScreen(uid(req), "action annulée");
  return { ok: true };
});

// Liste à cocher et tâches issues d'une réunion
app.post("/api/tasks/complete", async req => {
  const { liste, id, titre, compte } = req.body as { liste: string; id: string; titre?: string; compte?: string };
  await completeTask({ userId: uid(req), tz: config.defaultTimezone, cards: [], phone: [] }, liste, id, compte);
  noteFromScreen(uid(req), `« ${titre ?? "tâche"} » cochée dans ${liste}`);
  return { ok: true };
});
app.post("/api/tasks/add", async req => {
  const { liste, titres } = req.body as { liste?: string; titres: string[] };
  const nom = await addTasks({ userId: uid(req), tz: config.defaultTimezone, cards: [], phone: [] }, liste, titres.slice(0, 30));
  noteFromScreen(uid(req), `${titres.length} tâche(s) ajoutée(s) à ${nom}`);
  return { ok: true, liste: nom };
});

// --- Bandeau « Aujourd'hui » : prochain rendez-vous, météo, tâches du jour, emails urgents
app.get("/api/today", async req => {
  const q = req.query as { tz?: string; lat?: string; lon?: string };
  const tz = q.tz || config.defaultTimezone;
  const ctx = { userId: uid(req), tz, cards: [], phone: [] };
  const end = new Date(); end.setHours(23, 59, 59, 999);
  const [events, taches, urgents, meteo] = await Promise.all([
    listEvents(ctx, new Date().toISOString(), end.toISOString()).catch(() => []),
    dueToday(ctx).catch(() => []),
    search(ctx, "is:unread is:important newer_than:1d", 5).catch(() => []),
    q.lat && q.lon ? forecast(Number(q.lat), Number(q.lon)).catch(() => null) : Promise.resolve(null),
  ]);
  return {
    prochain: events.find((e: any) => e.debut && e.debut.length > 10) ?? null,
    rendezVous: events.length,
    taches: taches.length,
    urgents: urgents.length,
    meteo: meteo ? { ...meteo.maintenant, max: meteo.jours[0]?.max, min: meteo.jours[0]?.min } : null,
  };
});

// --- Mode réunion : compte rendu, décisions et tâches à partir de la transcription
const claude = new Anthropic();
app.post("/api/meeting", async req => {
  const { transcript, minutes } = req.body as { transcript: string; minutes?: number };
  if (!transcript?.trim()) return { titre: "Réunion", resume: "Je n'ai rien entendu pendant la réunion.", decisions: [], taches: [] };
  const r = await claude.messages.create({
    model: config.anthropicModel,
    max_tokens: 3000,
    output_config: {
      effort: "low",
      format: {
        type: "json_schema",
        schema: {
          type: "object", additionalProperties: false,
          properties: {
            titre: { type: "string" },
            resume: { type: "string" },
            decisions: { type: "array", items: { type: "string" } },
            taches: { type: "array", items: { type: "string" } },
          },
          required: ["titre", "resume", "decisions", "taches"],
        },
      },
    },
    messages: [{ role: "user", content:
      `Voici la transcription brute d'une réunion de ${minutes ?? "?"} minutes (reconnaissance vocale, donc imparfaite). ` +
      `Rédige en français : un titre court, un résumé en 4 à 8 phrases, les décisions prises, et les tâches concrètes à faire ` +
      `(une par élément, formulées comme une action, avec la personne concernée si elle est citée).\n\n${transcript.slice(0, 60000)}` }],
  } as any);
  const text = (r.content.find((b: any) => b.type === "text") as any)?.text ?? "{}";
  const out = JSON.parse(text);
  run("INSERT INTO log (user_id, role, text) VALUES (?, 'noemia', ?)", uid(req), `Compte rendu « ${out.titre} » : ${out.resume}`);
  run("INSERT INTO memories (user_id, text) VALUES (?, ?)", uid(req), `Réunion du ${new Date().toLocaleDateString("fr-FR")} « ${out.titre} » : ${out.resume}`);
  return out;
});

// Souvenirs et derniers échanges, indexés dans Spotlight par l'appli
app.get("/api/memories", async req => ({
  souvenirs: all("SELECT id, text, at FROM memories WHERE user_id = ? ORDER BY id DESC LIMIT 200", uid(req)),
  echanges: all("SELECT id, role, text, at FROM log WHERE user_id = ? AND role = 'toi' ORDER BY id DESC LIMIT 100", uid(req)),
}));

// Version diffusée : une ligne JSON par événement (texte au fil de l'eau, expression, outil en cours),
// pour que l'appli commence à parler dès la première phrase.
async function streamTurn(req: FastifyRequest, reply: any, text: string, tz: string, device?: Record<string, unknown>, image?: ImageInput) {
  reply.hijack();
  reply.raw.writeHead(200, { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-cache", "x-accel-buffering": "no" });
  const send = (o: object) => reply.raw.write(JSON.stringify(o) + "\n");
  try {
    const r = await turn(uid(req), text, tz, send, device, image);
    send({ type: "done", emotion: r.emotion, cards: r.cards, phone: r.phone, reply: r.reply });
  } catch (err: any) {
    req.log.error(err);
    send({ type: "error", message: "NOÉMIA a rencontré un problème technique. Réessaie dans un instant." });
  }
  reply.raw.end();
}

app.post("/api/chat/stream", async (req, reply) => {
  const { text, tz, device, image } = req.body as { text: string; tz?: string; device?: Record<string, unknown>; image?: ImageInput };
  const img = image?.data && /^image\/(jpeg|png|webp)$/.test(image.media_type) && image.data.length < 7_000_000 ? image : undefined;
  return streamTurn(req, reply, (text ?? "").trim().slice(0, 4000) || "…", tz || config.defaultTimezone, device, img);
});

app.post("/api/briefing/stream", async (req, reply) => {
  const { kind, tz, device } = req.body as { kind: "matin" | "soir"; tz?: string; device?: Record<string, unknown> };
  return streamTurn(req, reply, kind === "soir" ? BILAN : BRIEFING, tz || config.defaultTimezone, device);
});

app.post("/api/reset", async req => { resetConversation(uid(req)); resetForfaitSession(uid(req)); return { ok: true }; });

app.get("/api/history", async req => {
  const limit = Math.min(Number((req.query as any).limit ?? 100), 500);
  return all("SELECT role, text, at FROM log WHERE user_id = ? ORDER BY id DESC LIMIT ?", uid(req), limit);
});

// Mise à jour partielle (l'appli web ne connaît pas tous les réglages de l'iPhone)
app.patch("/api/settings", async req => {
  const merged = { ...settingsOf(uid(req)), ...(req.body as object ?? {}) };
  run(`INSERT INTO settings (user_id, json) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET json = excluded.json`, uid(req), JSON.stringify(merged));
  return { ok: true, settings: merged };
});

app.put("/api/settings", async req => {
  run(`INSERT INTO settings (user_id, json) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET json = excluded.json`,
    uid(req), JSON.stringify(req.body ?? {}));
  return { ok: true };
});

app.patch("/api/accounts/:id", async req => {
  const { label } = req.body as { label: string };
  run("UPDATE google_accounts SET label = ? WHERE id = ? AND user_id = ?", label.slice(0, 30), Number((req.params as any).id), uid(req));
  return { ok: true };
});

app.delete("/api/accounts/:id", async (req, reply) => {
  if (accountsOf(uid(req)).length <= 1) return reply.code(400).send({ error: "Garde au moins un compte connecté." });
  run("DELETE FROM google_accounts WHERE id = ? AND user_id = ? AND is_primary = 0", Number((req.params as any).id), uid(req));
  return { ok: true };
});

app.post("/api/logout", async req => {
  const token = req.headers.authorization!.slice(7);
  run("DELETE FROM sessions WHERE token_hash = ?", hashToken(token));
  return { ok: true };
});

// Pour programmer les rappels de réunion sur le téléphone (notifications locales)
app.get("/api/upcoming", async req => {
  const q = req.query as { hours?: string; tz?: string };
  const tz = q.tz || config.defaultTimezone;
  const from = new Date(), to = new Date(Date.now() + Math.min(Number(q.hours ?? 48), 168) * 3600_000);
  const iso = (d: Date) => d.toISOString();
  return listEvents({ userId: uid(req), tz, cards: [], phone: [] }, iso(from), iso(to));
});

// Vérification en arrière-plan des emails urgents (appelée par l'appli quand iOS la réveille)
app.get("/api/urgent", async req => {
  const tz = (req.query as any).tz || config.defaultTimezone;
  return search({ userId: uid(req), tz, cards: [], phone: [] }, "is:unread is:important newer_than:3h", 5);
});

// Briefing du matin et bilan du soir : NOÉMIA les prépare comme une réponse normale
const BRIEFING = "Fais-moi mon point du matin : les rendez-vous du jour, les emails importants non lus et les tâches qui arrivent à échéance. Reste bref.";
const BILAN = "Fais-moi le bilan de la journée : ce qui s'est passé dans l'agenda, les emails importants restés sans réponse, et ce qui m'attend demain. Reste bref.";
app.post("/api/briefing", async req => {
  const { kind, tz } = req.body as { kind: "matin" | "soir"; tz?: string };
  return turn(uid(req), kind === "soir" ? BILAN : BRIEFING, tz || config.defaultTimezone);
});

app.setErrorHandler((err, req, reply) => {
  req.log.error(err);
  reply.code(500).send({ error: "NOÉMIA a rencontré un problème technique. Réessaie dans un instant." });
});

app.listen({ port: config.port, host: config.host }).then(() => app.log.info(`NOÉMIA écoute sur ${config.host}:${config.port}`));
