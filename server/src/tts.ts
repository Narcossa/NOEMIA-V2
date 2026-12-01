// Voix neuronale : la même voix humaine sur l'iPhone et les PC.
// Google Chirp 3 HD en principal (1 million de caractères gratuits par mois), Azure en secours
// (500 000 gratuits). Chaque service est coupé avant d'atteindre son quota gratuit : on ne paie jamais,
// et au pire l'appareil reprend sa propre voix.
// Chaque phrase est synthétisée ici, gardée deux minutes en mémoire et servie par une adresse
// aléatoire (/tts/<id>.mp3) que le lecteur audio de l'appareil peut ouvrir sans en-tête.
import { createHash, randomBytes } from "node:crypto";
import { one, run } from "./db.ts";

const GOOGLE_KEY = process.env.GOOGLE_TTS_API_KEY ?? "";
const AZURE_KEY = process.env.AZURE_SPEECH_KEY ?? "";
const AZURE_REGION = process.env.AZURE_SPEECH_REGION ?? "francecentral";
// Marges sous les quotas gratuits (caractères par mois)
const LIMITS = {
  google: Number(process.env.GOOGLE_TTS_FREE_CHARS ?? 950_000),
  azure: Number(process.env.AZURE_TTS_FREE_CHARS ?? 480_000),
};
type Provider = keyof typeof LIMITS;

const VOICE_LIST: { id: string; provider: Provider; name: string; label: string }[] = [
  { id: "google:aoede", provider: "google", name: "fr-FR-Chirp3-HD-Aoede", label: "Aoede (douce, chaleureuse, recommandée)" },
  { id: "google:leda", provider: "google", name: "fr-FR-Chirp3-HD-Leda", label: "Leda (jeune, enjouée)" },
  { id: "google:kore", provider: "google", name: "fr-FR-Chirp3-HD-Kore", label: "Kore (posée, assurée)" },
  { id: "google:zephyr", provider: "google", name: "fr-FR-Chirp3-HD-Zephyr", label: "Zephyr (claire, dynamique)" },
  { id: "google:charon", provider: "google", name: "fr-FR-Chirp3-HD-Charon", label: "Charon (voix masculine)" },
  { id: "azure:vivienne", provider: "azure", name: "fr-FR-VivienneMultilingualNeural", label: "Vivienne (chaleureuse)" },
  { id: "azure:denise", provider: "azure", name: "fr-FR-DeniseNeural", label: "Denise (claire, posée)" },
  { id: "azure:remy", provider: "azure", name: "fr-FR-RemyMultilingualNeural", label: "Rémy (voix masculine)" },
];
// Anciens réglages (v0.7.1, Azure seul)
const LEGACY: Record<string, string> = { vivienne: "azure:vivienne", denise: "azure:denise", eloise: "azure:vivienne", remy: "azure:remy" };

const configured = (p: Provider) => (p === "google" ? GOOGLE_KEY : AZURE_KEY).length > 0;
export const VOICES = VOICE_LIST.filter(v => configured(v.provider));
export const DEFAULT_VOICE = VOICES[0]?.id ?? "google:aoede";
export const ttsAvailable = () => VOICES.length > 0;

export class TtsError extends Error {}

run(`CREATE TABLE IF NOT EXISTS tts_usage (
  month TEXT NOT NULL, provider TEXT NOT NULL, chars INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (month, provider)
)`);
const month = () => new Date().toISOString().slice(0, 7);
const used = (p: Provider) => Number(one("SELECT chars FROM tts_usage WHERE month = ? AND provider = ?", month(), p)?.chars ?? 0);
const count = (p: Provider, n: number) =>
  run(`INSERT INTO tts_usage (month, provider, chars) VALUES (?, ?, ?)
       ON CONFLICT(month, provider) DO UPDATE SET chars = chars + excluded.chars`, month(), p, n);
export const usage = () => Object.fromEntries((Object.keys(LIMITS) as Provider[]).map(p => [p, { utilise: used(p), limite: LIMITS[p] }]));

const esc = (s: string) => s.replace(/[<>&'"]/g, c => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[c]!);

async function google(text: string, name: string, rate: number): Promise<Buffer> {
  const body = (withRate: boolean) => JSON.stringify({
    input: { text },
    voice: { languageCode: "fr-FR", name },
    audioConfig: { audioEncoding: "MP3", sampleRateHertz: 24000, ...(withRate && rate !== 1 ? { speakingRate: rate } : {}) },
  });
  const call = (withRate: boolean) => fetch(`https://texttospeech.googleapis.com/v1/text:synthesize?key=${GOOGLE_KEY}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: body(withRate), signal: AbortSignal.timeout(15_000),
  });
  let res = await call(true);
  if (res.status === 400 && rate !== 1) res = await call(false);   // vitesse refusée : voix normale
  if (!res.ok) throw new TtsError(res.status === 403 ? "Clé Google Text-to-Speech refusée." : res.status === 429 ? "Quota Google atteint." : `Voix Google indisponible (${res.status}).`);
  const { audioContent } = await res.json() as { audioContent: string };
  return Buffer.from(audioContent, "base64");
}

async function azure(text: string, name: string, rate: number): Promise<Buffer> {
  const pct = Math.round((rate - 1) * 100);
  const ssml = `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="fr-FR"><voice name="${name}"><prosody rate="${pct >= 0 ? "+" : ""}${pct}%">${esc(text)}</prosody></voice></speak>`;
  const res = await fetch(`https://${AZURE_REGION}.tts.speech.microsoft.com/cognitiveservices/v1`, {
    method: "POST",
    headers: {
      "Ocp-Apim-Subscription-Key": AZURE_KEY,
      "Content-Type": "application/ssml+xml",
      "X-Microsoft-OutputFormat": "audio-24khz-48kbitrate-mono-mp3",
      "User-Agent": "noemia",
    },
    body: ssml,
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new TtsError(res.status === 401 ? "Clé Azure Speech refusée." : res.status === 429 ? "Quota Azure atteint." : `Voix Azure indisponible (${res.status}).`);
  return Buffer.from(await res.arrayBuffer());
}

// Phrases déjà dites (« C'est fait. », accueil…) : pas besoin de les refaire ni de les décompter
const cache = new Map<string, Buffer>();
// Audio prêt à être lu, par identifiant aléatoire
const ready = new Map<string, { audio: Buffer; at: number }>();
setInterval(() => { const old = Date.now() - 120_000; for (const [id, r] of ready) if (r.at < old) ready.delete(id); }, 30_000).unref();

// Voix choisie d'abord, puis la voix par défaut de l'autre service si elle échoue ou que son quota est proche
function candidates(voiceId: string) {
  const wanted = VOICES.find(v => v.id === (LEGACY[voiceId] ?? voiceId)) ?? VOICES[0];
  const other = VOICES.find(v => v.provider !== wanted.provider);
  return other ? [wanted, other] : [wanted];
}

async function synthesize(text: string, voiceId: string, rate: number): Promise<Buffer> {
  const r = Math.min(1.3, Math.max(0.7, rate));
  let last: Error = new TtsError("Aucune voix neuronale disponible.");
  for (const v of candidates(voiceId)) {
    const key = createHash("sha256").update(`${v.name}|${r}|${text}`).digest("hex");
    const hit = cache.get(key);
    if (hit) return hit;
    if (used(v.provider) + text.length > LIMITS[v.provider]) { last = new TtsError("Quota gratuit de la voix atteint ce mois-ci."); continue; }
    try {
      const audio = v.provider === "google" ? await google(text, v.name, r) : await azure(text, v.name, r);
      count(v.provider, text.length);
      if (text.length < 80) { cache.set(key, audio); if (cache.size > 300) cache.delete(cache.keys().next().value!); }
      return audio;
    } catch (e) { last = e as Error; }
  }
  throw last instanceof TtsError ? last : new TtsError(last.message);
}

// Synthétise une phrase et renvoie l'identifiant de son audio
export async function prepare(text: string, voice: string, rate: number): Promise<string> {
  const audio = await synthesize(text.slice(0, 1500), voice, rate);
  const id = randomBytes(18).toString("base64url");
  ready.set(id, { audio, at: Date.now() });
  return id;
}

export const audioOf = (id: string) => ready.get(id)?.audio ?? null;
