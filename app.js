import * as store from './store.js';
import { COMPANY_LOGOS } from './config.js';
import { buildDraft, mailtoLink, gmailLink, outlookWebLink } from './emails.js';
import { findPeriod, periodKey, periodLabel, todayISO, extendSchedule } from './payperiods.js';

// ── Helpers ─────────────────────────────────────────────────────────────────
const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));
const fmtDate = (iso) => iso ? new Date(iso + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '';
const fmtDateTime = (ms) => ms ? new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
const fmtDuration = (ms) => {
  if (ms == null || Number.isNaN(ms)) return '—';
  const h = ms / 36e5;
  return h < 24 ? `${h.toFixed(1)} h` : `${(h / 24).toFixed(1)} days`;
};
const avg = (xs) => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;

const STATUS = {
  pending_supervisor: 'Waiting for supervisor',
  pending_payroll: 'Waiting for payroll',
  approved: 'Approved · to process',
  processed: 'Processed',
  rejected: 'Rejected',
};
const badge = (s) => `<span class="badge b-${esc(s)}">${esc(STATUS[s] || s)}</span>`;

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove('show'), 2600);
}

function makeRef() {
  const d = new Date();
  const ymd = `${String(d.getFullYear()).slice(2)}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let r = '';
  for (let i = 0; i < 4; i++) r += abc[Math.floor(Math.random() * abc.length)];
  return `PR-${ymd}-${r}`;
}

function download(name, text, type) {
  const blob = new Blob([text], { type });
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name });
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

// ── State ───────────────────────────────────────────────────────────────────
const state = {
  settings: null,
  requests: [],
  requestsError: null,
  session: null, // { kind: 'staff'|'admin', role: 'payroll'|'supervisor'|'admin', supervisorId, name }
  tab: 'requests',
  filters: { period: null, status: 'action', reason: '', dept: '', q: '' },
  kpiPeriod: null,
  draft: null,
  unsub: null,
};

const app = () => $('#app');
const isPayroll = () => ['payroll', 'admin'].includes(state.session?.role);
const isAdmin = () => state.session?.role === 'admin';
const currentPeriod = () => findPeriod(state.settings.payPeriods, todayISO());
const actorName = () => state.session?.name || 'Staff';
const supervisor = () => state.settings.supervisors.find((s) => s.id === state.session?.supervisorId);

// ── Header ──────────────────────────────────────────────────────────────────
function renderLogos() {
  $('#logos').innerHTML = COMPANY_LOGOS.map((l, i) => `${i ? '<span class="sep"></span>' : ''}<img src="${esc(l.src)}" alt="${esc(l.name)}" data-alt-class="${i ? 'alt' : ''}">`).join('');
  $('#logos').querySelectorAll('img').forEach((img) => {
    img.addEventListener('error', () => {
      const span = document.createElement('span');
      span.className = `logo-text ${img.dataset.altClass}`;
      span.textContent = img.alt;
      img.replaceWith(span);
    }, { once: true });
  });
}

function renderNav() {
  const s = state.session;
  const route = location.hash.replace(/^#/, '') || '/';
  let html = '';
  if (s && route !== '/') {
    const roleName = s.role === 'supervisor' ? `Supervisor · ${esc(s.name)}` : s.role === 'admin' ? 'Main Admin' : `Payroll Admin${s.name && s.name !== 'Payroll Admin' ? ' · ' + esc(s.name) : ''}`;
    html += `<span class="who">${roleName}</span><button class="btn btn-sm" data-action="logout">Sign out</button>`;
  } else if (route === '/') {
    html += `<a class="btn btn-sm btn-ghost" href="#/dashboard">Staff sign in</a>`;
  } else {
    html += `<a class="btn btn-sm btn-ghost" href="#/">Request form</a>`;
  }
  $('#topnav').innerHTML = html;
}

// ── Router ──────────────────────────────────────────────────────────────────
async function route() {
  const r = location.hash.replace(/^#/, '') || '/';
  closeModal();
  if (r === '/' || r === '') renderForm();
  else if (r === '/dashboard' || r === '/admin') {
    const wantAdmin = r === '/admin';
    const s = state.session;
    const kindOk = s && store.signedInKind() === s.kind;
    if (kindOk && (!wantAdmin || s.kind === 'admin')) renderDashboard();
    else renderLogin(wantAdmin ? 'admin' : 'staff');
  } else {
    location.hash = '#/';
    return;
  }
  renderNav();
}

// ── Employee form ───────────────────────────────────────────────────────────
function renderForm() {
  stopListening();
  const st = state.settings;
  const p = currentPeriod();
  const opt = (xs) => xs.map((x) => `<option>${esc(x)}</option>`).join('');
  app().innerHTML = `
  <div class="form-wrap">
    <div class="form-head">
      <h1>Payroll update request</h1>
      <p>Fill in the form and submit. Your email app then opens with a message to your supervisor or Payroll, ready to send. You will get an email when your request is approved and when it is processed.</p>
    </div>
    <div class="period-banner">
      <span>Current: <b>${esc(periodLabel(p))}</b></span>
      <span>Period ending <b>${esc(fmtDate(p.ending))}</b></span>
      <span>Processing <b>${esc(fmtDate(p.processing))}</b></span>
      <span>Pay date <b>${esc(fmtDate(p.payment))}</b></span>
    </div>
    <form class="card card-pad stack" id="req-form" novalidate>
      <div class="grid-2">
        <label class="field"><span>Company</span>
          <select name="company" required><option value="">Select company…</option>${opt(st.companies)}</select></label>
        <label class="field"><span>Department</span>
          <select name="dept" required><option value="">Select department…</option>${opt(st.departments)}</select></label>
      </div>
      <div class="grid-2">
        <label class="field"><span>Employee #</span>
          <input type="text" name="employeeNo" required autocomplete="off" inputmode="numeric"></label>
        <label class="field"><span>Employee name</span>
          <input type="text" name="employeeName" required autocomplete="name"></label>
      </div>
      <label class="field"><span>Email <em>(Outlook, Gmail or any email — for status updates)</em></span>
        <input type="email" name="email" required autocomplete="email"></label>
      <div class="field"><span>Request reason</span>
        <div class="reason-grid" role="radiogroup">
          ${st.reasons.map((r, i) => `
          <label class="reason-tile">
            <input type="radio" name="reason" value="${esc(r.name)}" ${i === 0 ? '' : ''} required>
            <span class="tile"><b>${esc(r.name)}</b><small>${r.requiresSupervisor ? 'Reviewed by your supervisor, then Payroll' : 'Sent to Payroll'}</small></span>
          </label>`).join('')}
        </div>
      </div>
      <label class="field"><span>Details <em>(dates, hours, what needs fixing — you can copy and paste here)</em></span>
        <textarea name="details" required maxlength="8000" placeholder="Example: Forgot to punch out on Dec 14. Worked 7:00 AM – 3:30 PM."></textarea></label>
      <div class="form-actions">
        <span class="error-text" id="form-error"></span>
        <button class="btn btn-primary btn-lg" type="submit">Submit request</button>
      </div>
    </form>
  </div>`;
  $('#req-form').addEventListener('submit', submitForm);
}

async function submitForm(e) {
  e.preventDefault();
  const f = e.target;
  const data = Object.fromEntries(new FormData(f));
  const err = $('#form-error');
  const missing = [];
  if (!data.company) missing.push('company');
  if (!data.dept) missing.push('department');
  if (!data.employeeNo?.trim()) missing.push('employee #');
  if (!data.employeeName?.trim()) missing.push('name');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email || '')) missing.push('a valid email');
  if (!data.reason) missing.push('request reason');
  if (!data.details?.trim()) missing.push('details');
  if (missing.length) { err.textContent = `Please add ${missing.join(', ')}.`; return; }
  err.textContent = '';

  const reason = state.settings.reasons.find((r) => r.name === data.reason);
  const p = currentPeriod();
  const now = Date.now();
  const req = {
    ref: makeRef(),
    company: data.company,
    dept: data.dept,
    employeeNo: data.employeeNo.trim(),
    employeeName: data.employeeName.trim(),
    email: data.email.trim().toLowerCase(),
    reason: data.reason,
    details: data.details.trim(),
    requiresSupervisor: !!reason?.requiresSupervisor,
    status: reason?.requiresSupervisor ? 'pending_supervisor' : 'pending_payroll',
    payPeriodKey: periodKey(p),
    payPeriodLabel: periodLabel(p),
    createdAt: now,
    history: [{ at: now, by: data.employeeName.trim(), role: 'employee', action: 'Submitted' }],
  };
  const btn = f.querySelector('button[type=submit]');
  btn.disabled = true;
  btn.textContent = 'Submitting…';
  try {
    await store.createRequest(req);
    app().innerHTML = `
    <div class="form-wrap"><div class="card success">
      <div class="check">✓</div>
      <h1>Request submitted</h1>
      <div class="ref">${esc(req.ref)}</div>
      <p class="muted">Logged in ${esc(req.payPeriodLabel)}. ${req.requiresSupervisor ? 'Your supervisor will review it first.' : 'Payroll will review it.'}</p>
      <div style="text-align:left;margin-top:24px">${draftPanel(buildDraft('submitted', req, portalSettings(), req.employeeName))}</div>
      <p style="margin-top:24px"><button class="btn" data-action="new-request">Submit another request</button></p>
    </div></div>`;
    window.scrollTo(0, 0);
    openDraft();
  } catch (ex) {
    console.error(ex);
    err.textContent = 'Could not submit. Please check your connection and try again.';
    btn.disabled = false;
    btn.textContent = 'Submit request';
  }
}

// ── Login ───────────────────────────────────────────────────────────────────
function renderLogin(kind) {
  stopListening();
  app().innerHTML = `
  <div class="login card card-pad">
    <h1>${kind === 'admin' ? 'Main Admin sign in' : 'Dashboard sign in'}</h1>
    <p class="muted small">${kind === 'admin' ? 'Manage supervisors, departments, pay periods and settings.' : 'For supervisors and Payroll Admin.'}</p>
    <form id="login-form" class="stack" style="margin-top:16px">
      <label class="field"><span>Password</span><input type="password" name="pw" autocomplete="current-password" required autofocus></label>
      <span class="error-text" id="login-error"></span>
      <button class="btn btn-primary" type="submit" style="width:100%;justify-content:center">Sign in</button>
    </form>
    <p class="small muted" style="margin-top:16px">${kind === 'admin' ? '<a href="#/dashboard">Supervisor / Payroll sign in</a>' : '<a href="#/admin">Main Admin sign in</a>'}</p>
  </div>`;
  $('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const pw = e.target.pw.value;
    const btn = e.target.querySelector('button');
    btn.disabled = true;
    const ok = await store.login(kind, pw);
    btn.disabled = false;
    if (!ok) { $('#login-error').textContent = 'Wrong password.'; return; }
    if (kind === 'admin') {
      state.session = { kind: 'admin', role: 'admin', name: 'Main Admin' };
      store.saveSession(state.session);
      location.hash = '#/admin';
      route();
    } else renderRolePicker();
  });
}

function renderRolePicker() {
  const sups = state.settings.supervisors;
  app().innerHTML = `
  <div class="login card card-pad">
    <h1>Who is signing in?</h1>
    <p class="muted small">Pick your role to see the right requests.</p>
    <div class="role-list">
      <div class="card" style="padding:12px 14px">
        <label class="field"><span>Payroll Admin <em>— your name (optional)</em></span>
          <div class="add-row"><input type="text" id="payroll-name" placeholder="Payroll Admin">
          <button class="btn btn-primary" data-action="pick-payroll">Continue</button></div></label>
      </div>
      <div class="section-label">Supervisors</div>
      ${sups.length ? sups.map((s) => `<button class="btn role-btn" data-action="pick-supervisor" data-id="${esc(s.id)}">${esc(s.name)} <small>${esc((s.depts || []).join(', ') || 'No department')}</small></button>`).join('')
        : '<p class="muted small">No supervisors yet. The Main Admin adds them on the Admin page.</p>'}
    </div>
  </div>`;
}

// ── Dashboard ───────────────────────────────────────────────────────────────
function startListening() {
  if (state.unsub) return;
  state.unsub = store.subscribeRequests((list, err) => {
    state.requestsError = err || null;
    if (list) state.requests = list.sort((a, b) => b.createdAt - a.createdAt);
    if ($('#dash-body')) renderTab(true);
  });
}
function stopListening() {
  if (state.unsub) { state.unsub(); state.unsub = null; }
}

function visibleRequests() {
  if (state.session.role === 'supervisor') {
    const depts = supervisor()?.depts || [];
    return state.requests.filter((r) => r.requiresSupervisor && depts.includes(r.dept));
  }
  return state.requests;
}

function needsMyAction(r) {
  if (state.session.role === 'supervisor') return r.status === 'pending_supervisor';
  return ['pending_payroll', 'approved'].includes(r.status);
}

function renderDashboard() {
  if (!state.filters.period) state.filters.period = periodKey(currentPeriod());
  if (!state.kpiPeriod) state.kpiPeriod = `year:${currentPeriod().year}`;
  if (!isPayroll() && state.tab !== 'requests') state.tab = 'requests';
  if (!isAdmin() && state.tab === 'settings') state.tab = 'requests';
  const s = state.session;
  const title = s.role === 'supervisor' ? `Supervisor dashboard` : s.role === 'admin' ? 'Main Admin' : 'Payroll Admin dashboard';
  const sub = s.role === 'supervisor'
    ? `Time card and OT requests for ${esc((supervisor()?.depts || []).join(', ') || 'no departments yet')}`
    : 'All requests, tracked by pay period';
  app().innerHTML = `
    <div class="dash-head">
      <div><h1>${title}</h1><p class="muted" style="margin:4px 0 0">${sub}</p></div>
      <div class="muted small">Current: <b>${esc(periodLabel(currentPeriod()))}</b> · processing ${esc(fmtDate(currentPeriod().processing))}</div>
    </div>
    <div class="tabs" role="tablist">
      <button class="tab ${state.tab === 'requests' ? 'active' : ''}" data-tab="requests">Requests</button>
      ${isPayroll() ? `<button class="tab ${state.tab === 'kpi' ? 'active' : ''}" data-tab="kpi">KPI and Reports</button>` : ''}
      ${isAdmin() ? `<button class="tab ${state.tab === 'settings' ? 'active' : ''}" data-tab="settings">Admin settings</button>` : ''}
    </div>
    <div id="dash-body"></div>`;
  startListening();
  renderTab();
}

function renderTab(fromData = false) {
  if (state.tab === 'requests') renderRequestsTab(fromData);
  else if (state.tab === 'kpi') renderKpiTab();
  else if (state.tab === 'settings' && !fromData) renderSettingsTab();
}

function periodOptions(selected, { includeAll = true, includeYears = false } = {}) {
  const pp = [...state.settings.payPeriods].sort((a, b) => b.ending.localeCompare(a.ending));
  const today = todayISO();
  const years = [...new Set(pp.map((p) => p.year))];
  let html = '';
  if (includeAll) html += `<option value="all" ${selected === 'all' ? 'selected' : ''}>All pay periods</option>`;
  if (includeYears) html += years.map((y) => `<option value="year:${y}" ${selected === `year:${y}` ? 'selected' : ''}>All of ${y}</option>`).join('');
  html += pp.filter((p) => p.ending <= addMonths(today) || periodKey(p) === selected)
    .map((p) => `<option value="${periodKey(p)}" ${selected === periodKey(p) ? 'selected' : ''}>${esc(periodLabel(p))} (ends ${esc(fmtDate(p.ending))})</option>`).join('');
  return html;
}
function addMonths(iso) {
  const d = new Date(iso + 'T00:00:00');
  d.setMonth(d.getMonth() + 1);
  return todayISO(d);
}

function matchesPeriod(r, sel) {
  if (!sel || sel === 'all') return true;
  if (sel.startsWith('year:')) return r.payPeriodKey?.startsWith(sel.slice(5) + '-');
  return r.payPeriodKey === sel;
}

function renderRequestsTab(fromData) {
  const body = $('#dash-body');
  const f = state.filters;
  const base = visibleRequests();
  const inPeriod = base.filter((r) => matchesPeriod(r, f.period));
  const actionAll = base.filter(needsMyAction); // action items show regardless of period
  const counts = {
    action: actionAll.length,
    pending_supervisor: inPeriod.filter((r) => r.status === 'pending_supervisor').length,
    approved: inPeriod.filter((r) => r.status === 'approved' || r.status === 'pending_payroll').length,
    processed: inPeriod.filter((r) => r.status === 'processed').length,
    rejected: inPeriod.filter((r) => r.status === 'rejected').length,
  };
  const reasons = state.session.role === 'supervisor' ? state.settings.reasons.filter((r) => r.requiresSupervisor) : state.settings.reasons;
  const depts = state.session.role === 'supervisor' ? (supervisor()?.depts || []) : state.settings.departments;

  if (!fromData || !$('#req-filters')) {
    body.innerHTML = `
    <div class="counts" id="counts"></div>
    <div class="filters" id="req-filters">
      <select data-filter="period" aria-label="Pay period">${periodOptions(f.period)}</select>
      <select data-filter="status" aria-label="Status">
        <option value="">Any status</option>
        <option value="action">Needs my action</option>
        ${Object.entries(STATUS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}
      </select>
      <select data-filter="reason" aria-label="Reason"><option value="">All reasons</option>${reasons.map((r) => `<option>${esc(r.name)}</option>`).join('')}</select>
      <select data-filter="dept" aria-label="Department"><option value="">All departments</option>${depts.map((d) => `<option>${esc(d)}</option>`).join('')}</select>
      <input type="search" data-filter="q" placeholder="Search name, employee #, reference…" value="${esc(f.q)}" aria-label="Search">
    </div>
    <div class="card table-card" id="req-table"></div>`;
    body.querySelector('[data-filter=status]').value = f.status;
    body.querySelector('[data-filter=reason]').value = f.reason;
    body.querySelector('[data-filter=dept]').value = f.dept;
  }

  const countDefs = [
    ['action', 'Needs my action'],
    ['pending_supervisor', 'Waiting for supervisor'],
    ['approved', state.session.role === 'supervisor' ? 'With Payroll' : 'To process'],
    ['processed', 'Processed'],
    ['rejected', 'Rejected'],
  ];
  $('#counts').innerHTML = countDefs.map(([k, l]) => `<button class="count ${f.status === k || (k === 'approved' && f.status === 'approved_or_payroll') ? 'active' : ''}" data-count="${k}"><span class="n">${counts[k]}</span><span class="l">${l}</span></button>`).join('');

  let list = f.status === 'action' ? actionAll : inPeriod;
  if (f.status && f.status !== 'action') {
    list = f.status === 'approved_or_payroll' ? list.filter((r) => r.status === 'approved' || r.status === 'pending_payroll') : list.filter((r) => r.status === f.status);
  }
  if (f.reason) list = list.filter((r) => r.reason === f.reason);
  if (f.dept) list = list.filter((r) => r.dept === f.dept);
  if (f.q) {
    const q = f.q.toLowerCase();
    list = list.filter((r) => [r.ref, r.employeeName, r.employeeNo, r.email, r.details].some((v) => String(v || '').toLowerCase().includes(q)));
  }

  const table = $('#req-table');
  if (state.requestsError) {
    table.innerHTML = `<div class="empty">Could not load requests (${esc(state.requestsError.code || state.requestsError.message)}). Please sign out and sign in again.</div>`;
    return;
  }
  if (!list.length) {
    table.innerHTML = `<div class="empty">${f.status === 'action' ? 'Nothing needs your action right now.' : 'No requests match these filters.'}</div>`;
    return;
  }
  table.innerHTML = `
  <table class="data">
    <thead><tr><th>Reference</th><th>Submitted</th><th>Employee</th><th>Dept</th><th>Reason</th><th>Status</th><th>Pay period</th><th>Details</th></tr></thead>
    <tbody>${list.map((r) => `
      <tr class="clickable" data-open="${esc(r.id)}" tabindex="0">
        <td class="ref-cell">${esc(r.ref)}</td>
        <td>${esc(fmtDateTime(r.createdAt))}</td>
        <td>${esc(r.employeeName)}<div class="muted small">#${esc(r.employeeNo)} · ${esc(r.company)}</div></td>
        <td>${esc(r.dept)}</td>
        <td>${esc(r.reason)}</td>
        <td>${badge(r.status)}</td>
        <td class="small">${esc(r.payPeriodLabel)}</td>
        <td><div class="details-preview">${esc(r.details)}</div></td>
      </tr>`).join('')}
    </tbody>
  </table>`;
}

// ── Request detail modal ────────────────────────────────────────────────────
function closeModal() { $('#modal-root').innerHTML = ''; }

function openRequest(id) {
  const r = state.requests.find((x) => x.id === id);
  if (!r) return;
  const role = state.session.role;
  const actions = [];
  if (role === 'supervisor' && r.status === 'pending_supervisor') {
    actions.push(['reject', 'Reject', 'btn-bad'], ['approve', 'Approve', 'btn-ok']);
  }
  if (isPayroll()) {
    if (r.status === 'pending_supervisor') actions.push(['reject', 'Reject', 'btn-bad'], ['approve', 'Approve for supervisor', 'btn']);
    if (r.status === 'pending_payroll') actions.push(['reject', 'Reject', 'btn-bad'], ['approve', 'Approve', 'btn-ok']);
    if (r.status === 'approved') actions.push(['reject', 'Reject', 'btn-bad'], ['process', 'Mark as processed', 'btn-primary']);
  }
  const pp = [...state.settings.payPeriods].sort((a, b) => b.ending.localeCompare(a.ending));
  $('#modal-root').innerHTML = `
  <div class="modal-backdrop" data-action="close-modal">
    <div class="modal" role="dialog" aria-modal="true" aria-labelledby="m-title">
      <div class="modal-head">
        <div><h2 id="m-title">${esc(r.reason)} · ${esc(r.employeeName)}</h2><div class="muted small" style="margin-top:4px">${esc(r.ref)} · submitted ${esc(fmtDateTime(r.createdAt))}</div></div>
        <div class="row">${badge(r.status)}<button class="btn btn-sm btn-ghost" data-action="close-modal" aria-label="Close">✕</button></div>
      </div>
      <div class="modal-body">
        <dl class="kv">
          <dt>Company</dt><dd>${esc(r.company)}</dd>
          <dt>Department</dt><dd>${esc(r.dept)}</dd>
          <dt>Employee #</dt><dd>${esc(r.employeeNo)}</dd>
          <dt>Email</dt><dd>${esc(r.email)}</dd>
          <dt>Pay period</dt><dd>${isPayroll() ? `<select id="m-period" style="max-width:320px;padding:6px 8px">${pp.map((p) => `<option value="${periodKey(p)}" ${periodKey(p) === r.payPeriodKey ? 'selected' : ''}>${esc(periodLabel(p))} (ends ${esc(fmtDate(p.ending))})</option>`).join('')}</select>` : esc(r.payPeriodLabel)}</dd>
          <dt>Route</dt><dd>${r.requiresSupervisor ? 'Supervisor → Payroll' : 'Payroll'}</dd>
        </dl>
        <div class="section-label">Details</div>
        <div class="details-box">${esc(r.details)}</div>
        ${r.status === 'rejected' ? `<div class="section-label">Rejection reason (${esc(r.rejectedBy)})</div><div class="details-box reject-box">${esc(r.rejectedReason)}</div>` : ''}
        <div class="section-label">History</div>
        <ul class="timeline">${(r.history || []).map((h) => `<li><b>${esc(h.action)}</b> by ${esc(h.by)} <span class="muted small">· ${esc(fmtDateTime(h.at))}</span>${h.note ? `<div class="muted small">${esc(h.note)}</div>` : ''}</li>`).join('')}</ul>
        <div id="m-note-wrap" hidden>
          <label class="field" style="margin-top:12px"><span id="m-note-label">Note</span><textarea id="m-note" style="min-height:90px"></textarea></label>
          <span class="error-text" id="m-error"></span>
        </div>
      </div>
      <div class="modal-foot">
        ${isAdmin() ? `<button class="btn btn-sm btn-ghost btn-bad" data-action="delete-request" data-id="${esc(r.id)}" style="margin-right:auto">Delete</button>` : ''}
        ${actions.map(([a, l, c]) => `<button class="btn ${c}" data-req-action="${a}" data-id="${esc(r.id)}">${l}</button>`).join('')}
        ${!actions.length ? '<button class="btn" data-action="close-modal">Close</button>' : ''}
      </div>
    </div>
  </div>`;
  const sel = $('#m-period');
  if (sel) sel.addEventListener('change', async () => {
    const p = state.settings.payPeriods.find((x) => periodKey(x) === sel.value);
    await store.updateRequest(r.id, { payPeriodKey: periodKey(p), payPeriodLabel: periodLabel(p) },
      { at: Date.now(), by: actorName(), role: state.session.role, action: `Moved to ${periodLabel(p)}` });
    toast('Pay period updated');
  });
}

let pendingAction = null;
async function requestAction(action, id) {
  const r = state.requests.find((x) => x.id === id);
  const wrap = $('#m-note-wrap');
  const note = $('#m-note');
  // First click on Reject / Approve / Process opens the note box; second click confirms.
  if (pendingAction !== `${action}:${id}`) {
    pendingAction = `${action}:${id}`;
    wrap.hidden = false;
    $('#m-note-label').innerHTML = action === 'reject'
      ? 'Reason for rejection <em>(sent to the employee)</em>'
      : `Note <em>(optional, included in the employee's email)</em>`;
    document.querySelectorAll('[data-req-action]').forEach((b) => {
      b.textContent = b.dataset.reqAction === action ? `Confirm ${b.textContent.replace(/^Confirm /, '').toLowerCase()}` : b.textContent.replace(/^Confirm /, '');
    });
    note.focus();
    return;
  }
  const text = note.value.trim();
  if (action === 'reject' && !text) { $('#m-error').textContent = 'Please enter a reason for the rejection.'; return; }
  const now = Date.now();
  const by = actorName();
  let patch; let event; let label;
  if (action === 'approve') {
    patch = { status: 'approved', approvedBy: by, approvedAt: now, approvedNote: text, approvedRole: state.session.role };
    if (r.requiresSupervisor) patch.supervisorAt = now;
    event = 'approved'; label = 'Approved';
  } else if (action === 'process') {
    patch = { status: 'processed', processedBy: by, processedAt: now, processedNote: text };
    event = 'processed'; label = 'Processed in payroll';
  } else {
    patch = { status: 'rejected', rejectedBy: by, rejectedAt: now, rejectedReason: text, rejectedRole: state.session.role };
    if (r.requiresSupervisor && r.status === 'pending_supervisor') patch.supervisorAt = now;
    event = 'rejected'; label = 'Rejected';
  }
  document.querySelectorAll('.modal-foot button').forEach((b) => { b.disabled = true; });
  try {
    await store.updateRequest(id, patch, { at: now, by, role: state.session.role, action: label, note: text });
    pendingAction = null;
    showDraftModal(label, buildDraft(event, { ...r, ...patch }, portalSettings(), by));
  } catch (ex) {
    console.error(ex);
    $('#m-error').textContent = 'Could not save. Please try again.';
    document.querySelectorAll('.modal-foot button').forEach((b) => { b.disabled = false; });
  }
}


// ── Email drafts (opened in the person's own email app) ────────────────────
function portalSettings() {
  return { ...state.settings, portalUrl: state.settings.portalUrl || location.href };
}

function draftPanel(d) {
  if (!d) return '';
  return `
  <div class="draft card" id="draft">
    <div class="draft-head"><b>Send the email</b><span class="muted small">${esc(d.note || 'Your email app opens with this filled in. Check it and press Send.')}</span></div>
    <dl class="kv">
      <dt>To</dt><dd>${esc(d.to.join(', ') || '— add the recipient —')}</dd>
      ${d.cc.length ? `<dt>CC</dt><dd>${esc(d.cc.join(', '))}</dd>` : ''}
      <dt>Subject</dt><dd>${esc(d.subject)}</dd>
    </dl>
    <pre class="details-box draft-body">${esc(d.body)}</pre>
    <div class="row" style="margin-top:12px">
      <a class="btn btn-primary" id="draft-mailto" href="${esc(mailtoLink(d))}">Open in my email app</a>
      <a class="btn" href="${esc(outlookWebLink(d))}" target="_blank" rel="noopener">Outlook on the web</a>
      <a class="btn" href="${esc(gmailLink(d))}" target="_blank" rel="noopener">Gmail</a>
      <button class="btn btn-ghost" data-action="copy-draft">Copy text</button>
    </div>
  </div>`;
}

function openDraft() {
  const a = $('#draft-mailto');
  if (a) window.location.href = a.href;
}

function showDraftModal(label, d) {
  $('#modal-root').innerHTML = `
  <div class="modal-backdrop" data-action="close-modal">
    <div class="modal" role="dialog" aria-modal="true" aria-labelledby="d-title">
      <div class="modal-head"><div><h2 id="d-title">${esc(label)}</h2><div class="muted small" style="margin-top:4px">Saved. Now send the email to let them know.</div></div>
        <button class="btn btn-sm btn-ghost" data-action="close-modal" aria-label="Close">✕</button></div>
      <div class="modal-body">${draftPanel(d)}</div>
      <div class="modal-foot"><button class="btn" data-action="close-modal">Done</button></div>
    </div>
  </div>`;
  openDraft();
}

// ── KPI & Reports ───────────────────────────────────────────────────────────
function hbars(entries) {
  const max = Math.max(1, ...entries.map(([, v]) => v));
  if (!entries.length) return '<p class="muted small">No data yet.</p>';
  return entries.map(([k, v]) => `<div class="hbar"><span title="${esc(k)}">${esc(k)}</span><div class="track"><div class="fill" style="width:${(v / max) * 100}%"></div></div><span class="num">${v}</span></div>`).join('');
}
const countBy = (list, fn, keys) => {
  const m = new Map((keys || []).map((k) => [k, 0]));
  list.forEach((r) => { const k = fn(r); m.set(k, (m.get(k) || 0) + 1); });
  return [...m.entries()];
};

function renderKpiTab() {
  const body = $('#dash-body');
  const sel = state.kpiPeriod;
  const list = state.requests.filter((r) => matchesPeriod(r, sel));
  const done = list.filter((r) => r.status === 'processed');
  const rejected = list.filter((r) => r.status === 'rejected');
  const open = list.filter((r) => ['pending_supervisor', 'pending_payroll', 'approved'].includes(r.status));
  const decided = done.length + rejected.length + list.filter((r) => r.status === 'approved').length;
  const avgProcess = avg(done.filter((r) => r.processedAt).map((r) => r.processedAt - r.createdAt));
  const avgSup = avg(list.filter((r) => r.requiresSupervisor && r.supervisorAt).map((r) => r.supervisorAt - r.createdAt));
  const overdue = open.filter((r) => {
    const p = state.settings.payPeriods.find((x) => periodKey(x) === r.payPeriodKey);
    return p && todayISO() > p.processing;
  });

  // Trend: requests per pay period for the selected (or current) year
  const year = sel.startsWith('year:') ? Number(sel.slice(5)) : Number((sel.split('-')[0]) || currentPeriod().year) || currentPeriod().year;
  const yearPeriods = state.settings.payPeriods.filter((p) => p.year === year).sort((a, b) => a.num - b.num);
  const perPeriod = yearPeriods.map((p) => [p, state.requests.filter((r) => r.payPeriodKey === periodKey(p)).length]);
  const maxPP = Math.max(1, ...perPeriod.map(([, v]) => v));
  const curKey = periodKey(currentPeriod());

  body.innerHTML = `
  <div class="row" style="margin-bottom:16px">
    <select id="kpi-period" style="max-width:340px">${periodOptions(sel, { includeAll: true, includeYears: true })}</select>
    <span class="spacer"></span>
    <button class="btn" data-action="csv-period">Download pay period report (CSV)</button>
    <button class="btn" data-action="backup">Full backup</button>
  </div>
  <div class="kpi-tiles">
    <div class="card kpi"><div class="v">${list.length}</div><div class="l">Requests</div><div class="s">${open.length} open</div></div>
    <div class="card kpi"><div class="v">${done.length}</div><div class="l">Processed</div><div class="s">${list.length ? Math.round((done.length / list.length) * 100) : 0}% of requests</div></div>
    <div class="card kpi"><div class="v">${decided ? Math.round((rejected.length / decided) * 100) : 0}%</div><div class="l">Rejection rate</div><div class="s">${rejected.length} rejected</div></div>
    <div class="card kpi"><div class="v">${overdue.length}</div><div class="l">Open past processing date</div><div class="s">Needs follow-up</div></div>
    <div class="card kpi"><div class="v">${fmtDuration(avgProcess)}</div><div class="l">Avg. submit → processed</div></div>
    <div class="card kpi"><div class="v">${fmtDuration(avgSup)}</div><div class="l">Avg. supervisor response</div></div>
    <div class="card kpi"><div class="v">${list.filter((r) => r.status === 'pending_supervisor').length}</div><div class="l">Waiting for supervisor</div></div>
    <div class="card kpi"><div class="v">${list.filter((r) => ['pending_payroll', 'approved'].includes(r.status)).length}</div><div class="l">Waiting for Payroll</div></div>
  </div>
  <div class="card chart-card" style="margin-bottom:16px">
    <h3>Requests per pay period · ${year}</h3>
    <div class="cols">${perPeriod.map(([p, v]) => `<div class="col" title="${esc(periodLabel(p))}: ${v}"><div class="bar ${periodKey(p) === curKey ? 'current' : ''}" style="height:${(v / maxPP) * 100}%">${v ? `<span>${v}</span>` : ''}</div><div class="x">${p.num}</div></div>`).join('')}</div>
    <p class="muted small" style="margin:8px 0 0">Pay period number. The current period is highlighted.</p>
  </div>
  <div class="kpi-grid">
    <div class="card chart-card"><h3>By request reason</h3>${hbars(countBy(list, (r) => r.reason, state.settings.reasons.map((r) => r.name)))}</div>
    <div class="card chart-card"><h3>By department</h3>${hbars(countBy(list, (r) => r.dept, state.settings.departments))}</div>
    <div class="card chart-card"><h3>By status</h3>${hbars(countBy(list, (r) => STATUS[r.status] || r.status, Object.values(STATUS)))}</div>
    <div class="card chart-card"><h3>By company</h3>${hbars(countBy(list, (r) => r.company, state.settings.companies))}</div>
  </div>
  ${overdue.length ? `<div class="card table-card"><table class="data"><thead><tr><th colspan="5">Open requests past their processing date</th></tr></thead><tbody>${overdue.map((r) => `<tr class="clickable" data-open="${esc(r.id)}"><td class="ref-cell">${esc(r.ref)}</td><td>${esc(r.employeeName)}</td><td>${esc(r.reason)}</td><td>${badge(r.status)}</td><td class="small">${esc(r.payPeriodLabel)}</td></tr>`).join('')}</tbody></table></div>` : ''}`;
  $('#kpi-period').addEventListener('change', (e) => { state.kpiPeriod = e.target.value; renderKpiTab(); });
}

function toCSV(list) {
  const cols = [
    ['Reference', (r) => r.ref], ['Pay period', (r) => r.payPeriodLabel], ['Submitted', (r) => fmtDateTime(r.createdAt)],
    ['Company', (r) => r.company], ['Department', (r) => r.dept], ['Employee #', (r) => r.employeeNo],
    ['Employee name', (r) => r.employeeName], ['Email', (r) => r.email], ['Reason', (r) => r.reason],
    ['Status', (r) => STATUS[r.status] || r.status], ['Details', (r) => r.details],
    ['Approved by', (r) => r.approvedBy], ['Approved at', (r) => fmtDateTime(r.approvedAt)],
    ['Processed by', (r) => r.processedBy], ['Processed at', (r) => fmtDateTime(r.processedAt)],
    ['Rejected by', (r) => r.rejectedBy], ['Rejection reason', (r) => r.rejectedReason],
    ['History', (r) => (r.history || []).map((h) => `${fmtDateTime(h.at)} ${h.action} (${h.by})${h.note ? ': ' + h.note : ''}`).join(' | ')],
  ];
  const cell = (v) => {
    let s = String(v ?? '');
    if (/^[=+\-@]/.test(s)) s = "'" + s; // keep Excel from running formulas
    return `"${s.replace(/"/g, '""')}"`;
  };
  return '\uFEFF' + [cols.map(([h]) => cell(h)).join(','), ...list.map((r) => cols.map(([, fn]) => cell(fn(r))).join(','))].join('\r\n');
}

function downloadPeriodCSV() {
  const sel = state.kpiPeriod;
  const list = state.requests.filter((r) => matchesPeriod(r, sel)).sort((a, b) => a.createdAt - b.createdAt);
  const name = sel === 'all' ? 'all' : sel.replace('year:', '');
  download(`payroll-requests-${name}.csv`, toCSV(list), 'text/csv;charset=utf-8');
}

function downloadBackup() {
  const data = { exportedAt: new Date().toISOString(), settings: state.settings, requests: state.requests };
  download(`payroll-portal-backup-${todayISO()}.json`, JSON.stringify(data, null, 2), 'application/json');
  download(`payroll-requests-all-${todayISO()}.csv`, toCSV([...state.requests].sort((a, b) => a.createdAt - b.createdAt)), 'text/csv;charset=utf-8');
}

// ── Admin settings ──────────────────────────────────────────────────────────
function renderSettingsTab() {
  if (!state.draft) state.draft = structuredClone(state.settings);
  const d = state.draft;
  const years = [...new Set(d.payPeriods.map((p) => p.year))].sort();
  if (!state.ppYear || !years.includes(state.ppYear)) state.ppYear = currentPeriod().year;
  const chipList = (key) => `
    <div class="chips">${d[key].map((v, i) => `<span class="chip">${esc(v)}<button data-action="chip-del" data-key="${key}" data-i="${i}" aria-label="Remove ${esc(v)}">×</button></span>`).join('') || '<span class="muted small">None yet</span>'}</div>
    <div class="add-row"><input type="${key === 'payrollEmails' ? 'email' : 'text'}" data-add-input="${key}" placeholder="Add…"><button class="btn btn-sm" data-action="chip-add" data-key="${key}">Add</button></div>`;

  $('#dash-body').innerHTML = `
  <div class="settings-grid">
    <div class="card set-card"><h3>Companies</h3><p>Shown in the request form.</p>${chipList('companies')}</div>
    <div class="card set-card"><h3>Departments</h3><p>Shown in the request form and used to route requests to supervisors.</p>${chipList('departments')}</div>

    <div class="card set-card wide"><h3>Supervisors</h3><p>Each supervisor sees and approves Time card and OT requests for the departments ticked. Their email is filled in when an employee sends a Time card or OT request.</p>
      <table class="edit"><thead><tr><th style="width:24%">Name</th><th style="width:28%">Email</th><th>Departments</th><th></th></tr></thead><tbody>
      ${d.supervisors.map((s, i) => `<tr>
        <td><input type="text" data-sup="${i}" data-field="name" value="${esc(s.name)}"></td>
        <td><input type="email" data-sup="${i}" data-field="email" value="${esc(s.email)}"></td>
        <td><div class="dept-checks">${d.departments.map((dep) => `<label><input type="checkbox" data-sup="${i}" data-dept="${esc(dep)}" ${(s.depts || []).includes(dep) ? 'checked' : ''}>${esc(dep)}</label>`).join('')}</div></td>
        <td><button class="btn btn-sm btn-ghost btn-bad" data-action="sup-del" data-i="${i}">Remove</button></td></tr>`).join('')}
      </tbody></table>
      <button class="btn btn-sm" data-action="sup-add" style="margin-top:10px">+ Add supervisor</button>
    </div>

    <div class="card set-card"><h3>Payroll Admin emails</h3><p>Filled in as the recipient for vacation / sick call emails, and copied when a supervisor approves.</p>${chipList('payrollEmails')}</div>

    <div class="card set-card"><h3>Request reasons</h3><p>Ticked reasons go to the supervisor first; the others go straight to Payroll.</p>
      <table class="edit"><thead><tr><th>Reason</th><th>Supervisor first</th><th></th></tr></thead><tbody>
      ${d.reasons.map((r, i) => `<tr><td><input type="text" data-reason="${i}" value="${esc(r.name)}"></td><td><input type="checkbox" data-reason-sup="${i}" ${r.requiresSupervisor ? 'checked' : ''} aria-label="Supervisor first"></td><td><button class="btn btn-sm btn-ghost btn-bad" data-action="reason-del" data-i="${i}">Remove</button></td></tr>`).join('')}
      </tbody></table>
      <button class="btn btn-sm" data-action="reason-add" style="margin-top:10px">+ Add reason</button>
    </div>

    <div class="card set-card wide"><h3>Portal web address</h3><p>Put in the emails so supervisors and Payroll can click straight to the dashboard.</p>
      <label class="field"><input type="url" id="set-url" value="${esc(d.portalUrl)}" placeholder="https://yourname.github.io/payroll-portal/"></label>
    </div>

    <div class="card set-card wide"><h3>Pay period schedule</h3><p>Biweekly. A request is logged in the period whose 14 days include its submission date. Adjust dates for holidays here.</p>
      <div class="row" style="margin-bottom:10px">
        <select id="pp-year" style="max-width:140px">${years.map((y) => `<option ${y === state.ppYear ? 'selected' : ''}>${y}</option>`).join('')}</select>
        <button class="btn btn-sm" data-action="pp-extend">+ Add ${years[years.length - 1] + 1}</button>
      </div>
      <div class="table-card"><table class="edit"><thead><tr><th>Pay period</th><th>Processing date</th><th>Period ending</th><th>Payment date</th></tr></thead><tbody>
      ${d.payPeriods.map((p, i) => p.year !== state.ppYear ? '' : `<tr><td><b>${p.num}</b></td>
        <td><input type="date" data-pp="${i}" data-field="processing" value="${p.processing}"></td>
        <td><input type="date" data-pp="${i}" data-field="ending" value="${p.ending}"></td>
        <td><input type="date" data-pp="${i}" data-field="payment" value="${p.payment}"></td></tr>`).join('')}
      </tbody></table></div>
    </div>

    ${store.DEMO ? `<div class="card set-card wide"><h3>Demo data</h3><p>Demo mode keeps everything in this browser only.</p>
      <button class="btn btn-sm btn-bad" data-action="reset-demo">Clear all demo data</button></div>` : ''}
  </div>
  <div class="save-bar">
    <span class="muted small" id="save-status">${d.updatedAt ? `Last published ${esc(fmtDateTime(d.updatedAt))}` : 'Using default settings'}</span>
    <span class="spacer"></span>
    <button class="btn" data-action="discard">Discard changes</button>
    <button class="btn btn-primary" data-action="save-settings">Save and publish</button>
  </div>`;
}

function readSettingsInputs() {
  const d = state.draft;
  document.querySelectorAll('[data-sup][data-field]').forEach((el) => { d.supervisors[el.dataset.sup][el.dataset.field] = el.value.trim(); });
  d.supervisors.forEach((s, i) => {
    s.depts = [...document.querySelectorAll(`[data-sup="${i}"][data-dept]`)].filter((c) => c.checked).map((c) => c.dataset.dept);
  });
  document.querySelectorAll('[data-reason]').forEach((el) => { d.reasons[el.dataset.reason].name = el.value.trim(); });
  document.querySelectorAll('[data-reason-sup]').forEach((el) => { d.reasons[el.dataset.reasonSup].requiresSupervisor = el.checked; });
  document.querySelectorAll('[data-pp]').forEach((el) => { if (el.value) d.payPeriods[el.dataset.pp][el.dataset.field] = el.value; });
  const url = $('#set-url'); if (url) d.portalUrl = url.value.trim();
}

async function saveSettings() {
  readSettingsInputs();
  const d = state.draft;
  d.supervisors = d.supervisors.filter((s) => s.name);
  d.reasons = d.reasons.filter((r) => r.name);
  const btn = document.querySelector('[data-action=save-settings]');
  btn.disabled = true;
  try {
    await store.saveSettings(d);
    state.settings = structuredClone({ ...d, updatedAt: Date.now() });
    state.draft = null;
    renderSettingsTab();
    toast('Saved and published live');
  } catch (ex) {
    console.error(ex);
    btn.disabled = false;
    toast('Could not save — are you signed in as Main Admin?');
  }
}

// ── Events (delegated) ──────────────────────────────────────────────────────
document.addEventListener('click', async (e) => {
  const t = e.target.closest('[data-action],[data-tab],[data-open],[data-count],[data-req-action]');
  if (!t) return;
  if (t.dataset.tab) {
    if (state.tab === 'settings' && state.draft) readSettingsInputs();
    state.tab = t.dataset.tab;
    renderDashboard();
    return;
  }
  if (t.dataset.open) { pendingAction = null; openRequest(t.dataset.open); return; }
  if (t.dataset.count) {
    const k = t.dataset.count;
    state.filters.status = k === 'approved' ? 'approved_or_payroll' : k;
    const sel = document.querySelector('[data-filter=status]');
    if (sel) sel.value = k === 'approved' ? '' : k;
    renderRequestsTab(true);
    return;
  }
  if (t.dataset.reqAction) { requestAction(t.dataset.reqAction, t.dataset.id); return; }

  const a = t.dataset.action;
  if (a === 'close-modal') {
    if (t.classList.contains('modal-backdrop') && e.target !== t) return;
    closeModal(); pendingAction = null; return;
  }
  if (a === 'logout') {
    stopListening();
    await store.logout();
    state.session = null; state.draft = null; state.tab = 'requests';
    location.hash = '#/dashboard';
    route();
    return;
  }
  if (a === 'new-request') { renderForm(); return; }
  if (a === 'pick-payroll') {
    const name = $('#payroll-name').value.trim() || 'Payroll Admin';
    state.session = { kind: 'staff', role: 'payroll', name };
    state.filters.status = 'action';
    store.saveSession(state.session);
    renderDashboard(); renderNav();
    return;
  }
  if (a === 'pick-supervisor') {
    const s = state.settings.supervisors.find((x) => x.id === t.dataset.id);
    state.session = { kind: 'staff', role: 'supervisor', supervisorId: s.id, name: s.name };
    state.filters.status = 'action';
    store.saveSession(state.session);
    renderDashboard(); renderNav();
    return;
  }
  if (a === 'delete-request') {
    if (!confirm('Delete this request permanently?')) return;
    await store.deleteRequest(t.dataset.id);
    closeModal(); toast('Request deleted');
    return;
  }
  if (a === 'copy-draft') {
    const el = document.querySelector('#draft');
    const text = [...el.querySelectorAll('dl.kv dt')].map((dt) => `${dt.textContent}: ${dt.nextElementSibling.textContent}`).join('\n') + '\n\n' + el.querySelector('.draft-body').textContent;
    navigator.clipboard.writeText(text).then(() => toast('Email copied'), () => toast('Could not copy'));
    return;
  }
  if (a === 'csv-period') { downloadPeriodCSV(); return; }
  if (a === 'backup') { downloadBackup(); return; }

  // settings editing
  if (!state.draft) return;
  readSettingsInputs();
  const d = state.draft;
  if (a === 'chip-add') {
    const input = document.querySelector(`[data-add-input="${t.dataset.key}"]`);
    const v = input.value.trim();
    if (v && !d[t.dataset.key].includes(v)) d[t.dataset.key].push(v);
  } else if (a === 'chip-del') {
    const [removed] = d[t.dataset.key].splice(Number(t.dataset.i), 1);
    if (t.dataset.key === 'departments') d.supervisors.forEach((s) => { s.depts = (s.depts || []).filter((x) => x !== removed); });
  } else if (a === 'sup-add') {
    d.supervisors.push({ id: 's' + Math.random().toString(36).slice(2, 9), name: '', email: '', depts: [] });
  } else if (a === 'sup-del') d.supervisors.splice(Number(t.dataset.i), 1);
  else if (a === 'reason-add') d.reasons.push({ name: '', requiresSupervisor: true });
  else if (a === 'reason-del') d.reasons.splice(Number(t.dataset.i), 1);
  else if (a === 'pp-extend') {
    const lastYear = Math.max(...d.payPeriods.map((p) => p.year));
    d.payPeriods = extendSchedule(d.payPeriods.sort((x, y) => x.ending.localeCompare(y.ending)), lastYear + 1);
    state.ppYear = lastYear + 1;
  } else if (a === 'discard') { state.draft = null; }
  else if (a === 'save-settings') { saveSettings(); return; }
  else if (a === 'reset-demo') {
    if (!confirm('Clear all demo requests, settings and emails in this browser?')) return;
    store.resetDemo(); location.hash = '#/'; location.reload(); return;
  } else return;
  renderSettingsTab();
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { closeModal(); pendingAction = null; }
  if (e.key === 'Enter' && e.target.matches('tr[data-open]')) openRequest(e.target.dataset.open);
  if (e.key === 'Enter' && e.target.matches('[data-add-input]')) {
    e.preventDefault();
    e.target.nextElementSibling.click();
  }
});

document.addEventListener('input', (e) => {
  const k = e.target.dataset?.filter;
  if (k === 'q') { state.filters.q = e.target.value; renderRequestsTab(true); }
});
document.addEventListener('change', (e) => {
  const k = e.target.dataset?.filter;
  if (k && k !== 'q') { state.filters[k] = e.target.value; renderRequestsTab(true); }
  if (e.target.id === 'pp-year') { readSettingsInputs(); state.ppYear = Number(e.target.value); renderSettingsTab(); }
});

// ── Boot ────────────────────────────────────────────────────────────────────
(async function boot() {
  renderLogos();
  $('#demo-banner').hidden = !store.DEMO;
  try {
    await store.init();
    state.settings = await store.getSettings();
  } catch (ex) {
    console.error(ex);
    app().innerHTML = '<div class="card card-pad">Could not connect to the portal database. Please refresh, or contact Payroll.</div>';
    return;
  }
  state.session = store.loadSession();
  window.addEventListener('hashchange', route);
  route();
})();
