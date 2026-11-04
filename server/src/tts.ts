// Voix neuronale (Azure Speech) : la même voix humaine sur l'iPhone et les PC.
// Chaque phrase est synthétisée ici, gardée deux minutes en mémoire et servie par une adresse
// aléatoire (/tts/<id>.mp3) que le lecteur audio de l'appareil peut ouvrir sans en-tête.
import { createHash, randomBytes } from "node:crypto";

const KEY = process.env.AZURE_SPEECH_KEY ?? "";
const REGION = process.env.AZURE_SPEECH_REGION ?? "francecentral";

export const VOICES: Record<string, { name: string; label: string }> = {
  vivienne: { name: "fr-FR-VivienneMultilingualNeural", label: "Vivienne (chaleureuse, recommandée)" },
  denise: { name: "fr-FR-DeniseNeural", label: "Denise (claire, posée)" },
  eloise: { name: "fr-FR-EloiseNeural", label: "Éloïse (jeune, vive)" },
  remy: { name: "fr-FR-RemyMultilingualNeural", label: "Rémy (voix masculine)" },
};
export const DEFAULT_VOICE = "vivienne";
export const ttsAvailable = () => KEY.length > 0;

export class TtsError extends Error {}

const esc = (s: string) => s.replace(/[<>&'"]/g, c => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[c]!);

// Phrases déjà dites (« C'est fait. », accueil…) : pas besoin de les refaire
const cache = new Map<string, Buffer>();
// Audio prêt à être lu, par identifiant aléatoire
const ready = new Map<string, { audio: Buffer; at: number }>();
setInterval(() => { const old = Date.now() - 120_000; for (const [id, r] of ready) if (r.at < old) ready.delete(id); }, 30_000).unref();

async function synthesize(text: string, voice: string, rate: number): Promise<Buffer> {
  const v = VOICES[voice] ?? VOICES[DEFAULT_VOICE];
  const pct = Math.round((Math.min(1.3, Math.max(0.7, rate)) - 1) * 100);
  const key = createHash("sha256").update(`${v.name}|${pct}|${text}`).digest("hex");
  const hit = cache.get(key);
  if (hit) return hit;
  const ssml = `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="fr-FR"><voice name="${v.name}"><prosody rate="${pct >= 0 ? "+" : ""}${pct}%">${esc(text)}</prosody></voice></speak>`;
  const res = await fetch(`https://${REGION}.tts.speech.microsoft.com/cognitiveservices/v1`, {
    method: "POST",
    headers: {
      "Ocp-Apim-Subscription-Key": KEY,
      "Content-Type": "application/ssml+xml",
      "X-Microsoft-OutputFormat": "audio-24khz-48kbitrate-mono-mp3",
      "User-Agent": "noemia",
    },
    body: ssml,
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new TtsError(res.status === 401 ? "Clé Azure Speech refusée." : res.status === 429 ? "Quota de la voix atteint." : `Voix indisponible (${res.status}).`);
  const audio = Buffer.from(await res.arrayBuffer());
  if (text.length < 80) { cache.set(key, audio); if (cache.size > 300) cache.delete(cache.keys().next().value!); }
  return audio;
}

// Synthétise une phrase et renvoie l'identifiant de son audio
export async function prepare(text: string, voice: string, rate: number): Promise<string> {
  const audio = await synthesize(text.slice(0, 1500), voice, rate);
  const id = randomBytes(18).toString("base64url");
  ready.set(id, { audio, at: Date.now() });
  return id;
}

export const audioOf = (id: string) => ready.get(id)?.audio ?? null;
