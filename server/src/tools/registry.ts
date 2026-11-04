// Tous les outils de NOÉMIA, partagés par les deux cerveaux (API Claude et Claude Code via MCP).
import { calendarTools } from "./calendar.ts";
import { taskTools } from "./tasks.ts";
import { gmailTools } from "./gmail.ts";
import { contactTools } from "./contacts.ts";
import { memoryTools } from "./memory.ts";
import { phoneTools } from "./phone.ts";
import { pendingTools } from "./pending.ts";
import { iosTools } from "./ios.ts";
import { meteoTools } from "./meteo.ts";
import type { Ctx, Tool } from "./types.ts";

export const TOOLS: Tool[] = [...calendarTools, ...taskTools, ...gmailTools, ...contactTools, ...memoryTools, ...phoneTools, ...iosTools, ...meteoTools, ...pendingTools];
export const BY_NAME = new Map(TOOLS.map(t => [t.def.name, t]));
export const DEFS = TOOLS.map(t => t.def);

// Exécute un outil et renvoie son résultat en texte (erreurs comprises, lisibles par le modèle)
export async function runTool(ctx: Ctx, name: string, input: unknown): Promise<{ text: string; isError: boolean }> {
  const t = BY_NAME.get(name);
  try {
    if (!t) throw new Error(`Outil inconnu : ${name}`);
    const out = await t.run(ctx, input);
    return { text: JSON.stringify(out ?? { ok: true }), isError: false };
  } catch (err: any) {
    const msg = err?.response?.data?.error?.message ?? err?.message ?? String(err);
    return { text: String(msg).slice(0, 500), isError: true };
  }
}
