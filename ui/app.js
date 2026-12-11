const socket = io();
const state = { accounts: [], targets: [], recentRtt: new Map() };
const $ = (id) => document.getElementById(id);

/* ---- Tabs ---- */
document.querySelectorAll('.tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((t) => t.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach((s) => s.classList.remove('active'));
    btn.classList.add('active');
    $('tab-' + btn.dataset.tab).classList.add('active');
  });
});

/* ---- Fetch helper ---- */
async function fetchJSON(url, opts = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...opts,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(err.error || res.statusText);
  }
  return res.json();
}

/* ---- Header indicators ---- */
async function refreshIndicators() {
  try {
    const [stats, dbh] = await Promise.all([
      fetchJSON('/api/stats'),
      fetchJSON('/api/analytics/db-health'),
    ]);
    $('ind-acc-count').textContent = stats.accountCount;
    $('ind-ack-rate').textContent = stats.ackRate == null ? '--' : (stats.ackRate * 100).toFixed(0) + '%';
    $('ind-db-size').textContent = fmtSize(dbh.dbSizeBytes);
    $('ind-wal-size').textContent = fmtSize(dbh.walSizeBytes);

    const dbDot = $('ind-db').querySelector('.ind-dot');
    dbDot.className = 'ind-dot' + (dbh.dbSizeBytes > 100_000_000 ? ' warn' : '');
    const walDot = $('ind-wal').querySelector('.ind-dot');
    walDot.className = 'ind-dot' + (dbh.walSizeBytes > 50_000_000 ? ' warn' : '');
  } catch {}
}

/* ---- Data refresh ---- */
async function refresh() {
  const [accounts, targets] = await Promise.all([
    fetchJSON('/api/accounts'),
    fetchJSON('/api/targets'),
  ]);
  state.accounts = accounts;
  state.targets = targets;
  renderAccounts();
}

/* ---- Account rendering ---- */
function renderAccounts() {
  const container = $('accounts-container');
  const snap = captureFormState();
  $('empty-state').classList.toggle('hidden', state.accounts.length > 0);
  container.innerHTML = state.accounts.map(renderAccount).join('');
  bindAccountEvents();
  restoreFormState(snap);
}

function renderAccount(acc) {
  const accTargets = state.targets.filter((t) => t.account_id === acc.id);
  const stats = acc.windowStats ?? {};
  const ackPct = stats.sent > 0 ? ((stats.acked / stats.sent) * 100).toFixed(0) + '%' : '--';
  return `
    <div class="account-card" data-account="${acc.id}">
      <div class="account-head">
        <h3>${esc(acc.name)}</h3>
        <span class="pill ${acc.status}">${acc.status}</span>
        <div style="flex:1"></div>
        ${acc.status === 'qr' ? `<button class="btn-secondary btn-sm" data-act="show-qr" data-id="${acc.id}">Scan QR</button>` : ''}
        <button class="btn-danger btn-sm" data-act="del-account" data-id="${acc.id}">Remove</button>
      </div>
      <div class="account-meta">
        <span>${accTargets.length} targets</span>
        <span>probes/5m <b>${stats.sent ?? 0}</b></span>
        <span>ack rate <b>${ackPct}</b></span>
        <span>avg RTT <b>${stats.avg_rtt ? Math.round(stats.avg_rtt) + 'ms' : '--'}</b></span>
      </div>
      ${renderTargetTable(accTargets)}
      <form class="add-target-row" data-act="add-target" data-id="${acc.id}">
        <input name="raw_number" placeholder="phone number e.g. 31612345678" required>
        <input name="display_name" placeholder="label (optional)">
        <button type="submit" class="btn-primary btn-sm">+ target</button>
      </form>
    </div>`;
}

function renderTargetTable(targets) {
  if (!targets.length) return '<div class="dim" style="padding:8px 0">no targets</div>';
  const now = Date.now();
  const rows = targets.map((t) => {
    const series = state.recentRtt.get(t.id) ?? [];
    const last = series[series.length - 1];
    const ageMs = last ? now - last.ts : null;
    const cls = rttClass(last?.rtt, ageMs ?? Infinity);
    const ws = t.windowStats ?? {};
    return `<tr>
      <td>${esc(t.display_name || t.jid.split('@')[0])}</td>
      <td class="dim" style="font-family:ui-monospace,monospace">${esc(t.jid)}</td>
      <td class="rtt-cell ${cls}">${last?.rtt != null ? last.rtt + 'ms' : '--'}</td>
      <td>${renderSparkline(t.id)}</td>
      <td>${ws.sent ?? 0}</td>
      <td>${ws.acked ?? 0}</td>
      <td><button class="btn-secondary btn-sm" data-act="del-target" data-id="${t.id}">x</button></td>
    </tr>`;
  }).join('');
  return `<table class="target-table">
    <thead><tr><th>name</th><th>jid</th><th>RTT</th><th>spark</th><th>sent</th><th>acked</th><th></th></tr></thead>
    <tbody>${rows}</tbody></table>`;
}

function renderSparkline(targetId) {
  const series = state.recentRtt.get(targetId) ?? [];
  if (series.length < 2) return '';
  const w = 80, h = 18;
  const max = Math.max(...series.map((p) => p.rtt), 100);
  const pts = series.map((p, i) => {
    const x = (i / (series.length - 1)) * w;
    const y = h - (p.rtt / max) * h;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(' ');
  return `<svg class="sparkline" width="${w}" height="${h}"><polyline fill="none" stroke="#1f6feb" stroke-width="1" points="${pts}"/></svg>`;
}

/* ---- Event binding ---- */
function bindAccountEvents() {
  document.querySelectorAll('[data-act="del-account"]').forEach((btn) =>
    btn.addEventListener('click', () => deleteAccount(+btn.dataset.id)));
  document.querySelectorAll('[data-act="show-qr"]').forEach((btn) =>
    btn.addEventListener('click', () => showQrModal(+btn.dataset.id)));
  document.querySelectorAll('[data-act="add-target"]').forEach((form) =>
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      addTarget(+form.dataset.id,
        form.querySelector('input[name=raw_number]').value,
        form.querySelector('input[name=display_name]').value);
    }));
  document.querySelectorAll('[data-act="del-target"]').forEach((btn) =>
    btn.addEventListener('click', () => deleteTarget(+btn.dataset.id)));
}

/* ---- Form state preservation across renders ---- */
function captureFormState() {
  const container = $('accounts-container');
  const saved = {};
  container.querySelectorAll('form[data-act="add-target"]').forEach((form) => {
    saved[form.dataset.id] = {
      raw_number: form.querySelector('input[name=raw_number]').value,
      display_name: form.querySelector('input[name=display_name]').value,
    };
  });
  const active = document.activeElement;
  let focus = null;
  if (active?.tagName === 'INPUT' && container.contains(active)) {
    const form = active.closest('form[data-act="add-target"]');
    if (form) focus = { accountId: form.dataset.id, name: active.name,
      ss: active.selectionStart, se: active.selectionEnd };
  }
  return { saved, focus };
}

function restoreFormState(snap) {
  for (const [id, v] of Object.entries(snap.saved)) {
    const form = $('accounts-container').querySelector(`form[data-act="add-target"][data-id="${id}"]`);
    if (!form) continue;
    if (v.raw_number) form.querySelector('input[name=raw_number]').value = v.raw_number;
    if (v.display_name) form.querySelector('input[name=display_name]').value = v.display_name;
  }
  if (snap.focus) {
    const form = $('accounts-container').querySelector(`form[data-act="add-target"][data-id="${snap.focus.accountId}"]`);
    const inp = form?.querySelector(`input[name="${snap.focus.name}"]`);
    if (inp) { inp.focus(); try { inp.setSelectionRange(snap.focus.ss, snap.focus.se); } catch {} }
  }
}

/* ---- Account actions ---- */
async function addAccount() {
  const name = prompt('Account name (any label):');
  if (!name) return;
  try {
    const acc = await fetchJSON('/api/accounts', { method: 'POST', body: JSON.stringify({ name }) });
    await refresh();
    setTimeout(() => showQrModal(acc.id), 500);
  } catch (err) { alert(err.message); }
}

async function deleteAccount(id) {
  if (!confirm('Logout and remove this account?')) return;
  await fetchJSON(`/api/accounts/${id}`, { method: 'DELETE' });
  await refresh();
}

async function addTarget(accountId, rawNumber, displayName) {
  try {
    await fetchJSON('/api/targets', {
      method: 'POST',
      body: JSON.stringify({ account_id: accountId, raw_number: rawNumber, display_name: displayName || null }),
    });
    await refresh();
  } catch (err) { alert(err.message); }
}

async function deleteTarget(id) {
  await fetchJSON(`/api/targets/${id}`, { method: 'DELETE' });
  await refresh();
}

/* ---- QR Modal ---- */
async function showQrModal(accountId) {
  const modal = $('modal');
  const body = $('modal-body');
  modal.classList.remove('hidden');
  const update = async () => {
    const data = await fetchJSON(`/api/accounts/${accountId}/qr`);
    if (data.status === 'open') {
      body.innerHTML = '<h3>Paired</h3><p>Account is connected.</p>';
      setTimeout(closeModal, 1500);
      refresh();
      return;
    }
    body.innerHTML = data.qrDataUrl
      ? `<h3>Scan with WhatsApp</h3><p class="dim">Settings > Linked Devices > Link a Device</p><img class="qr-image" src="${data.qrDataUrl}" />`
      : `<h3>Waiting for QR...</h3><p class="dim">Status: ${data.status}</p>`;
  };
  await update();
  const iv = setInterval(update, 2000);
  $('modal-close').onclick = () => { clearInterval(iv); closeModal(); };
  modal._interval = iv;
}

function closeModal() {
  const modal = $('modal');
  if (modal._interval) clearInterval(modal._interval);
  modal.classList.add('hidden');
}

/* ---- Probe stream ---- */
function pushProbe(targetId, rtt, ts) {
  const series = state.recentRtt.get(targetId) ?? [];
  series.push({ rtt, ts });
  while (series.length > 60) series.shift();
  state.recentRtt.set(targetId, series);
}

socket.on('account:status', () => refresh());
socket.on('probe', (p) => { pushProbe(p.targetId, p.rttMs, p.ackAt); scheduleRender(); });

let renderPending = false;
function scheduleRender() {
  if (renderPending) return;
  renderPending = true;
  setTimeout(() => { renderPending = false; renderAccounts(); }, 1500);
}

/* ---- Utilities ---- */
function rttClass(rtt, ageMs) {
  if (ageMs > 30000 || rtt == null) return 'rtt-stale';
  if (rtt < 800) return 'rtt-low';
  if (rtt < 1500) return 'rtt-mid';
  return 'rtt-high';
}

function fmtSize(bytes) {
  if (bytes == null) return '--';
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  if (bytes < 1024 * 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  return (bytes / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
}

function esc(s) {
  if (s == null) return '';
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

// Make helpers available to other scripts
window.waApp = { fetchJSON, fmtSize, esc, refresh, refreshIndicators };

/* ---- Init ---- */
$('btn-add-account').addEventListener('click', addAccount);
setInterval(refreshIndicators, 5000);
setInterval(refresh, 15000);
refresh();
refreshIndicators();
