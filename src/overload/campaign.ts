import { EventEmitter } from 'node:events';
import type { CampaignConfig, CampaignStatus, EmitterType, EmitterFn } from './types.js';
import { RATE_HZ } from './types.js';
import { getEmitter } from './emitters.js';
import { SenderRotation } from './rotation.js';
import { MetricsCollector, campaigns } from './metrics.js';

export class OverloadCampaign extends EventEmitter {
  private rotation = new SenderRotation();
  private metrics: MetricsCollector | null = null;
  private campaignDbId: number | null = null;
  private timer: NodeJS.Timeout | null = null;
  private stopTimer: NodeJS.Timeout | null = null;
  private running = false;
  private emitterCycle: EmitterFn[] = [];
  private cycleIdx = 0;

  constructor(private config: CampaignConfig) {
    super();
    this.buildEmitterCycle();
  }

  get rotation_(): SenderRotation {
    return this.rotation;
  }

  private buildEmitterCycle() {
    this.emitterCycle = [];
    for (const type of this.config.enabledEmitters) {
      const fn = getEmitter(type);
      if (fn) this.emitterCycle.push(fn);
    }
    if (this.emitterCycle.length === 0) {
      throw new Error('no valid emitters enabled');
    }
  }

  private nextEmitter(): EmitterFn {
    const fn = this.emitterCycle[this.cycleIdx % this.emitterCycle.length];
    this.cycleIdx++;
    return fn;
  }

  start() {
    if (this.running) return;
    if (this.rotation.slotCount === 0) {
      throw new Error('add at least one sender account before starting');
    }
    this.running = true;
    this.campaignDbId = campaigns.insert(this.config.targetJid, this.config.rateTier);
    this.metrics = new MetricsCollector(this.campaignDbId);
    this.metrics.activeSenders = this.rotation.slotCount;

    // $\Delta t = 1000 / (r \cdot N_\text{slots})$ ms per tick, where r = target Hz per slot
    const perSlotHz = RATE_HZ[this.config.rateTier];
    const effectiveHz = perSlotHz * this.rotation.slotCount;
    const intervalMs = Math.max(10, Math.floor(1000 / effectiveHz));

    this.timer = setInterval(() => void this.tick(), intervalMs);

    if (this.config.durationMs > 0) {
      this.stopTimer = setTimeout(() => this.stop(), this.config.durationMs);
    }

    this.emit('started', { campaignId: this.campaignDbId, intervalMs, effectiveHz });
  }

  stop() {
    if (!this.running) return;
    this.running = false;
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
    if (this.stopTimer) { clearTimeout(this.stopTimer); this.stopTimer = null; }
    this.metrics?.finish();
    this.emit('stopped', this.status());
  }

  private async tick() {
    if (!this.running) return;

    // check byte cap
    const st = this.metrics!.status();
    if (this.config.maxTotalBytes > 0 && st.totalBytes >= this.config.maxTotalBytes) {
      this.stop();
      return;
    }

    if (!this.rotation.hasAvailable()) return;

    const emitter = this.nextEmitter();
    const outcome = await this.rotation.emit(emitter, this.config.targetJid);
    if (!outcome) return;

    this.metrics!.record(outcome.result, outcome.accountId);
    this.emit('emit', outcome.result);
  }

  status(): CampaignStatus {
    if (!this.metrics) {
      return {
        running: false,
        startedAt: null,
        elapsedMs: 0,
        totalSent: 0,
        totalBytes: 0,
        throttleEvents: 0,
        rateAchieved: 0,
        activeSenders: 0,
        byType: {} as any,
      };
    }
    const s = this.metrics.status();
    s.running = this.running;
    return s;
  }

  shutdown() {
    this.stop();
    this.rotation.reset();
  }
}
