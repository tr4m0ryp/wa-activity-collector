/* Overload campaign UI controller */
(function () {
  const $ = (id) => document.getElementById(id);

  const els = {
    target: $('ol-target'),
    rate: $('ol-rate'),
    duration: $('ol-duration'),
    start: $('ol-start'),
    stop: $('ol-stop'),
    pill: $('overload-status-pill'),
    metrics: $('overload-metrics'),
    mMsgs: $('ol-m-msgs'),
    mBytes: $('ol-m-bytes'),
    mRate: $('ol-m-rate'),
    mThrottles: $('ol-m-throttles'),
    mSenders: $('ol-m-senders'),
    mElapsed: $('ol-m-elapsed'),
  };

  const emitterIds = ['ol-em-reaction', 'ol-em-send-delete', 'ol-em-edit-churn'];

  function getSelectedEmitters() {
    return emitterIds
      .filter((id) => $(id).checked)
      .map((id) => $(id).value);
  }

  function fmtBytes(n) {
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    return (n / (1024 * 1024)).toFixed(1) + ' MB';
  }

  function fmtDuration(ms) {
    if (ms == null) return '--';
    const s = Math.floor(ms / 1000);
    const m = Math.floor(s / 60);
    const h = Math.floor(m / 60);
    if (h > 0) return `${h}h ${m % 60}m`;
    if (m > 0) return `${m}m ${s % 60}s`;
    return `${s}s`;
  }

  function setUI(running) {
    els.start.disabled = running;
    els.stop.disabled = !running;
    els.pill.textContent = running ? 'running' : 'stopped';
    els.pill.className = `status-pill ${running ? 'running' : 'stopped'}`;
    els.metrics.classList.toggle('hidden', !running);
  }

  async function fetchOL(url, opts = {}) {
    const res = await fetch(url, {
      headers: { 'Content-Type': 'application/json' },
      ...opts,
    });
    return res.json();
  }

  async function pollStatus() {
    try {
      const s = await fetchOL('/api/overload/status');
      if (s.running) {
        setUI(true);
        els.mMsgs.textContent = (s.messagesSent ?? 0).toLocaleString();
        els.mBytes.textContent = fmtBytes(s.bytesSent ?? 0);
        els.mRate.textContent = (s.currentRate ?? 0).toFixed(1) + '/s';
        els.mThrottles.textContent = s.throttleEvents ?? 0;
        els.mSenders.textContent = s.activeSenders ?? s.senders ?? '?';
        els.mElapsed.textContent = fmtDuration(s.elapsedMs ?? null);
      } else {
        setUI(false);
      }
    } catch {}
  }

  els.start.addEventListener('click', async () => {
    const target = els.target.value.trim();
    if (!target) { alert('Enter a target JID'); return; }
    const emitters = getSelectedEmitters();
    if (emitters.length === 0) { alert('Select at least one emitter type'); return; }

    els.start.disabled = true;
    els.start.textContent = 'Starting...';

    try {
      const res = await fetchOL('/api/overload/start', {
        method: 'POST',
        body: JSON.stringify({
          target_jid: target,
          rate_tier: els.rate.value,
          emitters: emitters,
          duration_ms: parseInt(els.duration.value, 10) * 60 * 1000,
        }),
      });

      if (res.error) {
        alert(res.error);
        els.start.disabled = false;
      } else {
        setUI(true);
      }
    } catch (err) {
      alert('Failed: ' + err.message);
      els.start.disabled = false;
    }
    els.start.textContent = 'Start Campaign';
  });

  els.stop.addEventListener('click', async () => {
    els.stop.disabled = true;
    try {
      await fetchOL('/api/overload/stop', { method: 'POST' });
    } catch {}
    setUI(false);
  });

  setInterval(pollStatus, 2000);
  pollStatus();
})();
