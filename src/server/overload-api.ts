import { Router } from 'express';
import { AccountManager } from '../wa/manager.js';
import { OverloadCampaign, campaigns } from '../overload/index.js';
import { OVERLOAD_DEFAULTS } from '../config.js';
import type { CampaignConfig, RateTier, EmitterType } from '../overload/types.js';
import * as repos from '../db/repos.js';

let activeCampaign: OverloadCampaign | null = null;

export function buildOverloadRouter(manager: AccountManager) {
  const r = Router();

  r.post('/start', (req, res) => {
    if (activeCampaign?.status().running) {
      res.status(409).json({ error: 'campaign already running', status: activeCampaign.status() });
      return;
    }

    const body = req.body ?? {};
    const targetJid = body.target_jid as string;
    if (!targetJid) {
      res.status(400).json({ error: 'target_jid required' });
      return;
    }

    const config: CampaignConfig = {
      targetJid,
      rateTier: (body.rate_tier ?? OVERLOAD_DEFAULTS.RATE_TIER) as RateTier,
      enabledEmitters: (body.emitters ?? OVERLOAD_DEFAULTS.ENABLED_EMITTERS) as EmitterType[],
      durationMs: body.duration_ms ?? OVERLOAD_DEFAULTS.DURATION_MS,
      maxTotalBytes: body.max_bytes ?? OVERLOAD_DEFAULTS.MAX_TOTAL_BYTES,
    };

    activeCampaign = new OverloadCampaign(config);

    // wire all connected accounts as sender slots
    const allAccounts = repos.accounts.list().filter((a) => a.active === 1);
    let wired = 0;
    for (const acc of allAccounts) {
      const st = manager.getStatus(acc.id);
      if (st.status === 'open') {
        activeCampaign.rotation_.addSlot(acc.id, () => {
          const rt = (manager as any).runtimes?.get(acc.id);
          return rt?.account?.sock ?? null;
        });
        wired++;
      }
    }

    if (wired === 0) {
      activeCampaign = null;
      res.status(400).json({ error: 'no connected accounts available as senders' });
      return;
    }

    activeCampaign.start();
    res.json({ ok: true, senders: wired, config });
  });

  r.post('/stop', (_req, res) => {
    if (!activeCampaign) {
      res.status(404).json({ error: 'no active campaign' });
      return;
    }
    activeCampaign.stop();
    const status = activeCampaign.status();
    activeCampaign = null;
    res.json({ ok: true, status });
  });

  r.get('/status', (_req, res) => {
    if (!activeCampaign) {
      res.json({ running: false });
      return;
    }
    res.json(activeCampaign.status());
  });

  r.get('/history', (_req, res) => {
    res.json(campaigns.recent(50));
  });

  return r;
}
