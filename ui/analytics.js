(function () {
  const { fetchJSON, fmtSize, esc } = window.waApp;
  const $ = (id) => document.getElementById(id);

  /* ---- DB Health ---- */
  async function loadDbHealth() {
    const el = $('db-health');
    try {
      const h = await fetchJSON('/api/analytics/db-health');
      const cards = [
        { title: 'DB Size', value: fmtSize(h.dbSizeBytes), cls: h.dbSizeBytes > 100_000_000 ? 'warn' : '' },
        { title: 'WAL Size', value: fmtSize(h.walSizeBytes), cls: h.walSizeBytes > 50_000_000 ? 'warn' : '' },
        { title: 'Total Size', value: fmtSize(h.totalSizeBytes), cls: h.totalSizeBytes > 150_000_000 ? 'warn' : '' },
        { title: 'Journal Mode', value: h.journalMode.toUpperCase(), cls: '' },
        { title: 'Pages Used', value: h.pageCount.toLocaleString(), cls: '' },
        { title: 'Freelist Pages', value: h.freelistCount.toLocaleString(), cls: h.freelistCount > 1000 ? 'warn' : '' },
      ];
      const rowCards = Object.entries(h.rowCounts).map(([table, count]) => ({
        title: table.replace(/_/g, ' '),
        value: count >= 0 ? count.toLocaleString() : 'err',
        cls: count > 1_000_000 ? 'warn' : '',
      }));
      el.innerHTML = [...cards, ...rowCards].map((c) =>
        `<div class="metric-card"><span class="metric-title">${c.title}</span><span class="metric-num ${c.cls}">${c.value}</span></div>`
      ).join('');
    } catch (err) {
      el.innerHTML = `<div class="dim">Failed to load: ${esc(err.message)}</div>`;
    }
  }

  /* ---- Storage Growth Chart (pure SVG) ---- */
  async function loadStorageGrowth() {
    const el = $('storage-growth-chart');
    try {
      const data = await fetchJSON('/api/analytics/storage-growth');
      if (!data.length) { el.innerHTML = '<div class="chart-empty">No campaign data yet. Run a campaign first.</div>'; return; }
      el.innerHTML = renderBarChart(data.map((d) => ({
        label: new Date(d.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        value: d.cumBytes,
        tooltip: `${fmtSize(d.cumBytes)} cumulative, ${fmtSize(d.bytes)} this minute, ${d.messages} msgs`,
      })), { height: 100, color: '#d29922' });
    } catch (err) {
      el.innerHTML = `<div class="dim">Failed: ${esc(err.message)}</div>`;
    }
  }

  /* ---- Probe Health Chart ---- */
  async function loadProbeHealth() {
    const el = $('probe-health-chart');
    try {
      const { rows } = await fetchJSON('/api/analytics/probe-health?hours=1');
      if (!rows.length) { el.innerHTML = '<div class="chart-empty">No probe data in the last hour.</div>'; return; }

      const ackBars = rows.map((r) => {
        const rate = r.sent > 0 ? ((r.acked / r.sent) * 100) : 0;
        return {
          label: new Date(r.bucket).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          value: rate,
          tooltip: `ack ${rate.toFixed(0)}%, sent ${r.sent}, avg RTT ${r.avg_rtt ? Math.round(r.avg_rtt) + 'ms' : '--'}`,
        };
      });

      const rttBars = rows.map((r) => ({
        label: new Date(r.bucket).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        value: r.avg_rtt ?? 0,
        tooltip: `avg ${r.avg_rtt ? Math.round(r.avg_rtt) + 'ms' : '--'}, min ${r.min_rtt ?? '--'}ms, max ${r.max_rtt ?? '--'}ms`,
      }));

      el.innerHTML =
        '<div style="margin-bottom:8px"><span class="dim">Ack Rate (%)</span></div>' +
        renderBarChart(ackBars, { height: 60, color: '#3fb950', maxVal: 100 }) +
        '<div style="margin:12px 0 8px"><span class="dim">Avg RTT (ms)</span></div>' +
        renderBarChart(rttBars, { height: 60, color: '#1f6feb' });
    } catch (err) {
      el.innerHTML = `<div class="dim">Failed: ${esc(err.message)}</div>`;
    }
  }

  /* ---- Pure-CSS bar chart renderer ---- */
  function renderBarChart(items, { height = 80, color = '#1f6feb', maxVal = null } = {}) {
    if (!items.length) return '<div class="chart-empty">No data</div>';
    const max = maxVal ?? Math.max(...items.map((i) => i.value), 1);
    const bars = items.map((item) => {
      const pct = Math.max(1, (item.value / max) * 100);
      return `<div class="bar" style="height:${pct}%;background:${color}"><div class="bar-tooltip">${esc(item.tooltip)}</div></div>`;
    }).join('');
    return `<div class="chart-container"><div class="bar-chart" style="height:${height}px">${bars}</div></div>`;
  }

  /* ---- Refresh cycle ---- */
  function loadAll() {
    loadDbHealth();
    loadStorageGrowth();
    loadProbeHealth();
  }

  // Lazy-load analytics when tab is activated
  let loaded = false;
  const observer = new MutationObserver(() => {
    if ($('tab-analytics').classList.contains('active')) {
      loadAll();
      loaded = true;
    }
  });
  observer.observe($('tab-analytics'), { attributes: true, attributeFilter: ['class'] });

  // Also refresh periodically when visible
  setInterval(() => {
    if ($('tab-analytics').classList.contains('active')) loadAll();
  }, 10000);
})();
