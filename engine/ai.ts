// One place that decides which OpenAI endpoint + key the engine uses.
//   • Desktop app: read the local Settings — either the user's own key (straight to OpenAI) or a
//     Replay cloud sign-in (through the hosted proxy, which swaps in the owner's key and counts usage).
//   • Hosted server / CLI: use OPENAI_API_KEY (and optionally OPENAI_BASE_URL) from the environment.
import OpenAI from "openai";

export async function aiClient(): Promise<OpenAI> {
  if (process.env.REPLAY_DESKTOP) {
    // Imported lazily so the engine and CLI don't pull in the server layer unless they're in the app.
    const { aiConfig } = await import("../server/settings.ts");
    const cfg = await aiConfig();
    if (cfg?.kind === "own") return new OpenAI({ apiKey: cfg.apiKey });
    if (cfg?.kind === "cloud") return new OpenAI({ apiKey: cfg.token, baseURL: cfg.baseURL });
    throw new Error("No AI connected. Open Settings and either sign in to Replay AI or add your own OpenAI key.");
  }
  return new OpenAI();
}
