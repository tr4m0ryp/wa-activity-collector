(function () {
  const { fetchJSON, fmtSize } = window.waApp;
  const $ = (id) => document.getElementById(id);

  const els = {
    target: $('ol-target'),
    rate: $('ol-rate'),
    duration: $('ol-duration'),
    start: $('ol-start'),
    stop: $('ol-stop'),
    pill: $('campaign-pill'),
    live: $('campaign-live'),
    hint: $('ol-resolved-hint'),
    mMsgs: $('ol-m-msgs'),
    mBytes: $('ol-m-bytes'),
    mRate: $('ol-m-rate'),
    mThrottles: $('ol-m-throttles'),
    mSenders: $('ol-m-senders'),
    mElapsed: $('ol-m-elapsed'),
    history: $('campaign-history'),
  };

  const emitterIds = ['ol-em-reaction', 'ol-em-send-delete', 'ol-em-edit-churn'];
  function getEmitters() { return emitterIds.filter((id) => $(id).checked).map((id) => $(id).value); }

  function fmtDur(ms) {
    if (ms == null) return '--';
    const s = Math.floor(ms / 1000), m = Math.floor(s / 60), h = Math.floor(m / 60);
    if (h > 0) return `${h}h ${m % 60}m`;
    if (m > 0) return `${m}m ${s % 60}s`;
    return `${s}s`;
  }

  function setUI(running) {
    els.start.disabled = running;
    els.stop.disabled = !running;
    els.pill.textContent = running ? 'running' : 'stopped';
    els.pill.className = `pill ${running ? 'running' : 'stopped'}`;
    els.live.classList.toggle('hidden', !running);
  }

  /* Resolve phone number on blur to give visual feedback */
  let resolveTimer = null;
  els.target.addEventListener('input', () => {
    els.hint.textContent = '';
    clearTimeout(resolveTimer);
    const val = els.target.value.trim();
    if (!val || val.includes('@')) return;
    resolveTimer = setTimeout(async () => {
      try {
        const r = await fetchJSON('/api/overload/resolve', {
          method: 'POST', body: JSON.stringify({ raw_number: val }),
        });
        els.hint.textContent = 'Resolved: ' + r.jid;
        els.hint.style.color = '#3fb950';
      } catch (err) {
        els.hint.textContent = err.message;
        els.hint.style.color = '#f85149';
      }
    }, 600);
  });

  /* Start campaign */
  els.start.addEventListener('click', async () => {
    const target = els.target.value.trim();
    if (!target) { alert('Enter a target phone number'); return; }
    const emitters = getEmitters();
    if (!emitters.length) { alert('Select at least one emitter type'); return; }

    els.start.disabled = true;
    els.start.textContent = 'Starting...';

    try {
      const payload = {
        rate_tier: els.rate.value,
        emitters,
        duration_ms: parseInt(els.duration.value, 10) * 60_000,
      };
      // Accept both bare numbers and full JIDs
      if (target.includes('@')) {
        payload.target_jid = target;
      } else {
        payload.raw_number = target;
      }

      const res = await fetchJSON('/api/overload/start', {
        method: 'POST', body: JSON.stringify(payload),
      });
      if (res.error) { alert(res.error); els.start.disabled = false; }
      else {
        setUI(true);
        if (res.resolvedJid) {
          els.hint.textContent = 'Targeting: ' + res.resolvedJid;
          els.hint.style.color = '#3fb950';
        }
      }
    } catch (err) {
      alert('Failed: ' + err.message);
      els.start.disabled = false;
    }
    els.start.textContent = 'Start Campaign';
  });

  /* Stop campaign */
  els.stop.addEventListener('click', async () => {
    els.stop.disabled = true;
    try { await fetchJSON('/api/overload/stop', { method: 'POST' }); } catch {}
    setUI(false);
    loadHistory();
  });

  /* Poll live metrics */
  async function pollStatus() {
    try {
      const s = await fetchJSON('/api/overload/status');
      if (s.running) {
        setUI(true);
        els.mMsgs.textContent = (s.totalSent ?? 0).toLocaleString();
        els.mBytes.textContent = fmtSize(s.totalBytes ?? 0);
        els.mRate.textContent = (s.rateAchieved ?? 0).toFixed(1) + '/s';
        els.mThrottles.textContent = s.throttleEvents ?? 0;
        els.mSenders.textContent = s.activeSenders ?? '?';
        els.mElapsed.textContent = fmtDur(s.elapsedMs);
      } else {
        setUI(false);
      }
    } catch {}
  }

  /* Campaign history */
  async function loadHistory() {
    try {
      const rows = await fetchJSON('/api/analytics/campaign-history');
      if (!rows.length) {
        els.history.innerHTML = '<div class="dim">No campaigns yet.</div>';
        return;
      }
      const trs = rows.map((r) => {
        const dur = r.ended_at_ms ? fmtDur(r.ended_at_ms - r.started_at_ms) : 'running';
        const when = new Date(r.started_at_ms).toLocaleString();
        return `<tr>
          <td>${when}</td>
          <td>${window.waApp.esc(r.target_jid)}</td>
          <td>${r.rate_tier}</td>
          <td>${(r.total_sent ?? 0).toLocaleString()}</td>
          <td>${fmtSize(r.total_bytes ?? 0)}</td>
          <td>${r.throttle_events ?? 0}</td>
          <td>${dur}</td>
        </tr>`;
      }).join('');
      els.history.innerHTML = `<table class="history-table">
        <thead><tr><th>started</th><th>target</th><th>rate</th><th>sent</th><th>bytes</th><th>throttles</th><th>duration</th></tr></thead>
        <tbody>${trs}</tbody></table>`;
    } catch {}
  }

  setInterval(pollStatus, 2000);
  pollStatus();
  loadHistory();
})();
