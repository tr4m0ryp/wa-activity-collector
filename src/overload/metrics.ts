import { getDb } from '../db/db.js';
import type { EmitterType, EmitResult, CampaignStatus } from './types.js';

const EMITTER_TYPES: EmitterType[] = ['reaction', 'send-delete', 'edit-churn'];

export interface CampaignRecord {
  id: number;
  target_jid: string;
  rate_tier: string;
  started_at_ms: number;
  ended_at_ms: number | null;
  total_sent: number;
  total_bytes: number;
  throttle_events: number;
}

export const campaigns = {
  insert(targetJid: string, rateTier: string): number {
    const r = getDb()
      .prepare(
        `INSERT INTO overload_campaigns (target_jid, rate_tier, started_at_ms, total_sent, total_bytes, throttle_events)
         VALUES (?, ?, ?, 0, 0, 0) RETURNING id`,
      )
      .get(targetJid, rateTier, Date.now()) as { id: number };
    return r.id;
  },

  finish(id: number) {
    getDb()
      .prepare('UPDATE overload_campaigns SET ended_at_ms = ? WHERE id = ?')
      .run(Date.now(), id);
  },

  get(id: number): CampaignRecord | undefined {
    return getDb()
      .prepare('SELECT * FROM overload_campaigns WHERE id = ?')
      .get(id) as CampaignRecord | undefined;
  },

  recent(limit = 20): CampaignRecord[] {
    return getDb()
      .prepare('SELECT * FROM overload_campaigns ORDER BY started_at_ms DESC LIMIT ?')
      .all(limit) as CampaignRecord[];
  },
};

export const events = {
  insert(campaignId: number, emitterType: string, bytesEstimate: number, success: boolean, accountId: number) {
    getDb()
      .prepare(
        `INSERT INTO overload_events (campaign_id, emitter_type, bytes_estimate, success, account_id, sent_at_ms)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(campaignId, emitterType, bytesEstimate, success ? 1 : 0, accountId, Date.now());
  },

  bumpCampaignCounters(campaignId: number, bytes: number, throttle: boolean) {
    const throttleInc = throttle ? 1 : 0;
    getDb()
      .prepare(
        `UPDATE overload_campaigns
         SET total_sent = total_sent + 1,
             total_bytes = total_bytes + ?,
             throttle_events = throttle_events + ?
         WHERE id = ?`,
      )
      .run(bytes, throttleInc, campaignId);
  },
};

export class MetricsCollector {
  private startedAt: number;
  private totalSent = 0;
  private totalBytes = 0;
  private throttleEvents = 0;
  activeSenders = 0;
  private byType: Record<EmitterType, { sent: number; bytes: number; errors: number }>;

  constructor(private campaignId: number) {
    this.startedAt = Date.now();
    this.byType = {} as any;
    for (const t of EMITTER_TYPES) {
      this.byType[t] = { sent: 0, bytes: 0, errors: 0 };
    }
  }

  record(result: EmitResult, accountId: number) {
    this.totalSent++;
    this.totalBytes += result.bytesEstimate;
    const bucket = this.byType[result.type];
    if (bucket) {
      bucket.sent++;
      bucket.bytes += result.bytesEstimate;
      if (!result.success) bucket.errors++;
    }
    const isThrottle = !result.success && (result.error?.includes('428') || result.error?.includes('515'));
    if (isThrottle) this.throttleEvents++;
    events.insert(this.campaignId, result.type, result.bytesEstimate, result.success, accountId);
    events.bumpCampaignCounters(this.campaignId, result.bytesEstimate, !!isThrottle);
  }

  status(): CampaignStatus {
    const elapsed = Date.now() - this.startedAt;
    return {
      running: true,
      startedAt: this.startedAt,
      elapsedMs: elapsed,
      totalSent: this.totalSent,
      totalBytes: this.totalBytes,
      throttleEvents: this.throttleEvents,
      // $r = N / (t / 1000)$
      rateAchieved: elapsed > 0 ? this.totalSent / (elapsed / 1000) : 0,
      activeSenders: this.rotation.slotCount,
      byType: { ...this.byType },
    };
  }

  finish() {
    campaigns.finish(this.campaignId);
  }
}
