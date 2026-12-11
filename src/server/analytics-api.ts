import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { getDb } from '../db/db.js';
import { CONFIG } from '../config.js';

export function buildAnalyticsRouter() {
  const r = Router();

  r.get('/db-health', (_req, res) => {
    const dbPath = path.join(CONFIG.DATA_DIR, 'activity.db');
    const walPath = dbPath + '-wal';
    const shmPath = dbPath + '-shm';

    let dbSizeBytes = 0, walSizeBytes = 0;
    try { dbSizeBytes = fs.statSync(dbPath).size; } catch {}
    try { walSizeBytes = fs.statSync(walPath).size; } catch {}

    const db = getDb();
    const pageSize = (db.pragma('page_size') as { page_size: number }[])[0]?.page_size ?? 4096;
    const pageCount = (db.pragma('page_count') as { page_count: number }[])[0]?.page_count ?? 0;
    const freelistCount = (db.pragma('freelist_count') as { freelist_count: number }[])[0]?.freelist_count ?? 0;
    const journalMode = (db.pragma('journal_mode') as { journal_mode: string }[])[0]?.journal_mode ?? 'unknown';

    const counts: Record<string, number> = {};
    const tables = ['accounts', 'targets', 'probe_events', 'presence_events',
                     'account_health', 'overload_campaigns', 'overload_events'];
    for (const t of tables) {
      try {
        const row = db.prepare(`SELECT COUNT(*) as c FROM ${t}`).get() as { c: number };
        counts[t] = row.c;
      } catch { counts[t] = -1; }
    }

    res.json({
      dbSizeBytes,
      walSizeBytes,
      totalSizeBytes: dbSizeBytes + walSizeBytes,
      pageSize,
      pageCount,
      freelistCount,
      journalMode,
      rowCounts: counts,
    });
  });

  r.get('/storage-growth', (_req, res) => {
    const db = getDb();
    const rows = db.prepare(`
      SELECT
        (started_at_ms / 60000) * 60000 AS bucket_ms,
        SUM(total_bytes) AS bytes,
        SUM(total_sent) AS messages,
        COUNT(*) AS campaigns
      FROM overload_campaigns
      GROUP BY bucket_ms
      ORDER BY bucket_ms
    `).all() as { bucket_ms: number; bytes: number; messages: number; campaigns: number }[];

    let cumBytes = 0;
    const series = rows.map((r) => {
      cumBytes += r.bytes;
      return { ts: r.bucket_ms, bytes: r.bytes, cumBytes, messages: r.messages };
    });

    res.json(series);
  });

  r.get('/probe-health', (req, res) => {
    const db = getDb();
    const hours = Math.min(72, parseInt(req.query.hours as string ?? '1', 10));
    const since = Date.now() - hours * 3600_000;
    const bucketMs = hours <= 1 ? 60_000 : 300_000;

    const rows = db.prepare(`
      SELECT
        (sent_at_ms / ?) * ? AS bucket,
        COUNT(*) AS sent,
        SUM(CASE WHEN ack_at_ms IS NOT NULL THEN 1 ELSE 0 END) AS acked,
        SUM(CASE WHEN timed_out = 1 THEN 1 ELSE 0 END) AS timed_out,
        AVG(rtt_ms) AS avg_rtt,
        MIN(rtt_ms) AS min_rtt,
        MAX(rtt_ms) AS max_rtt
      FROM probe_events
      WHERE sent_at_ms >= ?
      GROUP BY bucket
      ORDER BY bucket
    `).all(bucketMs, bucketMs, since);

    res.json({ bucketMs, rows });
  });

  r.get('/campaign-history', (_req, res) => {
    const db = getDb();
    const rows = db.prepare(`
      SELECT
        c.*,
        COUNT(e.id) AS event_count,
        SUM(CASE WHEN e.success = 0 THEN 1 ELSE 0 END) AS error_count
      FROM overload_campaigns c
      LEFT JOIN overload_events e ON e.campaign_id = c.id
      GROUP BY c.id
      ORDER BY c.started_at_ms DESC
      LIMIT 50
    `).all();
    res.json(rows);
  });

  return r;
}
