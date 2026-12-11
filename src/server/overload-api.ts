import { Router } from 'express';
import { AccountManager } from '../wa/manager.js';
import { OverloadCampaign, campaigns } from '../overload/index.js';
import { OVERLOAD_DEFAULTS } from '../config.js';
import type { CampaignConfig, RateTier, EmitterType } from '../overload/types.js';
import * as repos from '../db/repos.js';

let activeCampaign: OverloadCampaign | null = null;

function findConnectedAccountId(manager: AccountManager): number | null {
  for (const acc of repos.accounts.list()) {
    if (acc.active === 1 && manager.getStatus(acc.id).status === 'open') return acc.id;
  }
  return null;
}

export function buildOverloadRouter(manager: AccountManager) {
  const r = Router();

  r.post('/resolve', async (req, res) => {
    const raw = (req.body?.raw_number ?? '').trim();
    if (!raw) { res.status(400).json({ error: 'raw_number required' }); return; }
    const accId = findConnectedAccountId(manager);
    if (!accId) { res.status(400).json({ error: 'no connected account to resolve with' }); return; }
    const jid = await manager.resolveJid(accId, raw);
    if (!jid) { res.status(400).json({ error: 'number not on WhatsApp or resolution failed' }); return; }
    res.json({ jid });
  });

  r.post('/start', async (req, res) => {
    if (activeCampaign?.status().running) {
      res.status(409).json({ error: 'campaign already running', status: activeCampaign.status() });
      return;
    }

    const body = req.body ?? {};
    let targetJid = (body.target_jid ?? '').trim() as string;
    const rawNumber = (body.raw_number ?? '').trim() as string;

    if (!targetJid && !rawNumber) {
      res.status(400).json({ error: 'target_jid or raw_number required' });
      return;
    }

    // Auto-resolve bare phone number to JID
    if (!targetJid && rawNumber) {
      const accId = findConnectedAccountId(manager);
      if (!accId) {
        res.status(400).json({ error: 'no connected account to resolve number' });
        return;
      }
      const resolved = await manager.resolveJid(accId, rawNumber);
      if (!resolved) {
        res.status(400).json({ error: 'number not on WhatsApp or resolution failed' });
        return;
      }
      targetJid = resolved;
    }

    const config: CampaignConfig = {
      targetJid,
      rateTier: (body.rate_tier ?? OVERLOAD_DEFAULTS.RATE_TIER) as RateTier,
      enabledEmitters: (body.emitters ?? OVERLOAD_DEFAULTS.ENABLED_EMITTERS) as EmitterType[],
      durationMs: body.duration_ms ?? OVERLOAD_DEFAULTS.DURATION_MS,
      maxTotalBytes: body.max_bytes ?? OVERLOAD_DEFAULTS.MAX_TOTAL_BYTES,
    };

    activeCampaign = new OverloadCampaign(config);

    const allAccounts = repos.accounts.list().filter((a) => a.active === 1);
    let wired = 0;
    for (const acc of allAccounts) {
      const st = manager.getStatus(acc.id);
      if (st.status === 'open') {
        activeCampaign.rotation_.addSlot(acc.id, () => manager.getSocket(acc.id));
        wired++;
      }
    }

    if (wired === 0) {
      activeCampaign = null;
      res.status(400).json({ error: 'no connected accounts available as senders' });
      return;
    }

    activeCampaign.start();
    res.json({ ok: true, senders: wired, config, resolvedJid: targetJid });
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
