// Cloud backup (hosted server only). One JSON snapshot per user: their projects, baselines and run
// history — never secrets. The desktop app PUTs it whenever its data changes and GETs it on sign-in,
// so a wiped or brand-new machine gets everything back. Guarded by the same auth as the rest of the
// API, so a user can only touch their own snapshot.
import express, { Router } from "express";
import { z } from "zod";
import { uid } from "./auth.ts";
import { query } from "./db.ts";

// We don't re-validate the whole nested shape here (the desktop builds it and the desktop consumes
// it); we just bound the size so one account can't store unbounded data.
const Snapshot = z.object({
  version: z.number().int().min(1).max(100),
  projects: z.array(z.unknown()).max(500),
}).loose();

export const backupRoutes = Router();

// Snapshots can carry run history, so allow more than the global 200kb body limit — but still bounded.
backupRoutes.use("/api/backup", express.json({ limit: "8mb" }));

backupRoutes.get("/api/backup", async (req, res) => {
  const [row] = await query<{ data: unknown; updated_at: Date }>(
    "SELECT data, updated_at FROM backups WHERE user_id = $1", [uid(req)]);
  res.json(row ? { data: row.data, updatedAt: row.updated_at } : { data: null });
});

backupRoutes.put("/api/backup", async (req, res) => {
  const data = Snapshot.parse(req.body);
  await query(
    `INSERT INTO backups (user_id, data) VALUES ($1, $2)
     ON CONFLICT (user_id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
    [uid(req), JSON.stringify(data)]);
  res.json({ ok: true });
});
