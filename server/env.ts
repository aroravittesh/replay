// Load .env before anything reads process.env, so login credentials ($NAME in login steps),
// OPENAI_API_KEY, etc. are available in the desktop app and in local dev. Imported first by
// start.ts. On hosts that inject env vars directly (Render) there's no .env file — that's fine.
try {
  process.loadEnvFile?.(process.env.REPLAY_ENV_FILE ?? ".env");
} catch {
  /* no .env file — nothing to load */
}
