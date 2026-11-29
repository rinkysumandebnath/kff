import * as API from './api.js';

const $ = (s, root=document) => root.querySelector(s);
const $$ = (s, root=document) => [...root.querySelectorAll(s)];

let state = { role: null, user: null, admin: null, route: 'dashboard' };

function toast(msg, type=''){
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast ' + type;
  t.classList.remove('hidden');
  setTimeout(()=>t.classList.add('hidden'), 3000);
}

function money(n){ return (n ?? 0).toLocaleString(); }
const IST_OFFSET_MS = 5.5*60*60*1000;
function parseDrawDateTimeJS(dateStr, timeStr){
  const m = String(timeStr||'').trim().match(/^(\\d{1,2}):(\\d{2})$/);
  if (!m) return null;
  let hour = parseInt(m[1],10);
  const minute = parseInt(m[2],10);
  if (isNaN(hour)||isNaN(minute)) return null;
  if (hour < 13) {
    if (hour === 12) {}
    else if (hour >= 10) {}
    else { hour += 12; }
  }
  const [y,mo,d] = dateStr.split('-').map(Number);
  const utcMs = Date.UTC(y, mo-1, d, hour, minute, 0, 0) - IST_OFFSET_MS;
  return new Date(utcMs);
}

function showModal(title, bodyHtml, onConfirm){
  $('#modal-title').textContent = title;
  $('#modal-body').innerHTML = bodyHtml;
  $('#modal').classList.remove('hidden');
  const cancel = $('#modal-cancel');
  const confirm = $('#modal-confirm');
  confirm.style.display = '';
  cancel.textContent = 'Cancel';
  const close = ()=>$('#modal').classList.add('hidden');
  cancel.onclick = close;
  if (onConfirm) {
    confirm.style.display = '';
    confirm.onclick = ()=>{ close(); onConfirm(); };
  } else {
    confirm.style.display = 'none';
    cancel.textContent = 'Close';
  }
}

// ---------- Auth ----------
async function doUserLogin(){
  const userId = $('#login-userid').value.trim();
  const password = $('#login-password').value;
  try {
    const r = await API.api('/api/user/login', { method:'POST', body: JSON.stringify({ userId, password }) });
    API.setToken(r.token);
    state.role = 'user';
    state.user = r.user;
    API.setUser(r.user);
    enterApp();
  } catch(e){ showLoginError(e.message); }
}
async function doAdminLogin(){
  const username = $('#admin-username').value.trim();
  const password = $('#admin-password').value;
  try {
    const r = await API.api('/api/admin/login', { method:'POST', body: JSON.stringify({ username, password }) });
    API.setToken(r.token);
    state.role = 'admin';
    state.admin = r.admin;
    API.setUser(r.admin);
    enterApp();
  } catch(e){ showLoginError(e.message); }
}
function showLoginError(msg){
  const el = $('#login-error');
  el.textContent = msg; el.classList.remove('hidden');
}
function logout(){
  API.api('/api/logout', { method:'POST' }).catch(()=>{});
  API.clearAuth();
  if (window._bnClockInterval) { clearInterval(window._bnClockInterval); window._bnClockInterval = null; }
  state = { role:null, user:null, admin:null, route:'dashboard' };
  $('#view-app').classList.add('hidden');
  $('#view-login').classList.remove('hidden');
}

// ---------- App shell ----------
function navItems(){
  if (state.role === 'admin') return [
    { id:'dashboard', label:'Dashboard', icon:'📊' },
    { id:'users', label:'Users', icon:'👥' },
    { id:'plays', label:'All Plays', icon:'🎮' },
    { id:'rounds', label:'Rounds & Results', icon:'🎯' },
    { id:'tips', label:'Tips', icon:'💡' },
    { id:'old-results', label:'Old Results', icon:'📜' },
    { id:'transactions', label:'Transactions', icon:'💳' },
    { id:'export', label:'Export CSV', icon:'⬇️' },
    { id:'settings', label:'Settings', icon:'⚙️' },
  ];
  return [
    { id:'dashboard', label:'Home', icon:'🏠' },
    { id:'game', label:'Play', icon:'🎲' },
    { id:'results', label:'Results', icon:'🎯' },
    { id:'old-results', label:'Old Results', icon:'📜' },
    { id:'history', label:'History', icon:'📜' },
    { id:'points', label:'Points', icon:'💳' },
    { id:'profile', label:'Profile', icon:'👤' },
  ];
}
async function loadTip(){
  const box = $('#tip-box');
  if (!box) return;
  try {
    const r = await API.api('/api/tips');
    const tips = r.tips || [];
    if (tips.length) {
      box.textContent = tips[0].text;
    } else {
      box.textContent = 'No tips yet';
    }
  } catch(e) {
    box.textContent = 'No tips yet';
  }
}
function updateBnClock(){
  const el = document.getElementById('bn-clock');
  if (!el) return;
  const now = new Date();
  const date = now.toLocaleDateString('en-US', { year:'numeric', month:'short', day:'numeric' });
  const time = now.toLocaleTimeString('en-US', { hour:'2-digit', minute:'2-digit', second:'2-digit', hour12:true });
  el.textContent = date + '  ' + time;
}
function renderNav(){
  const items = navItems();
  const sidebar = $('#nav-main');
  sidebar.innerHTML = items.map(i=>`<button class="nav-item ${state.route===i.id?'active':''}" data-route="${i.id}">${i.icon} ${i.label}</button>`).join('');
  $$('.nav-item', sidebar).forEach(b=> b.onclick = ()=> { navigate(b.dataset.route); if (window.innerWidth < 768) $('#sidebar').classList.remove('open'); });
  const bn = $('#bottom-nav');
  bn.innerHTML = '<div class="bn-clock" id="bn-clock"></div><div class="rgb-box" id="tip-box">Loading tip…</div>';
  updateBnClock();
  loadTip();
  if (!window._bnClockInterval) {
    window._bnClockInterval = setInterval(updateBnClock, 1000);
  }
  if (!window._tipInterval) {
    window._tipInterval = setInterval(loadTip, 60000);
  }
}
function navigate(route){
  state.route = route;
  $('#page-title').textContent = route.charAt(0).toUpperCase()+route.slice(1);
  renderNav();
  renderContent();
  startPolling();
}
function startPolling(){
  if (window._pollInterval) clearInterval(window._pollInterval);
  if (window._instantInterval) clearInterval(window._instantInterval);
  if (state.route !== 'dashboard' && state.route !== 'game') return;
  // instant client-side check every 1s
  window._instantInterval = setInterval(()=>{
    if (state.route !== 'dashboard' && state.route !== 'game' && state.route !== 'rounds') { clearInterval(window._instantInterval); window._instantInterval=null; return; }
    const now = new Date();
    // dashboard: mark expired open rounds as closed in DOM instantly
    if (state.route === 'dashboard') {
      document.querySelectorAll('.round-card[data-status="open"]').forEach(card=>{
        const rd = card.getAttribute('data-round-date');
        const dt = card.getAttribute('data-draw-time');
        const d = parseDrawDateTimeJS(rd, dt);
        if (d && now >= d) {
          card.setAttribute('data-status','closed');
          card.classList.remove('open');
          card.classList.add('closed');
          const statusEl = card.querySelector('.round-status');
          if (statusEl) statusEl.textContent = 'CLOSED';
          const resultSlot = card.querySelector('.play-btn');
          if (resultSlot && resultSlot.parentElement) {
            resultSlot.outerHTML = '<div class="result-badge" style="border-color:var(--red);color:var(--red)">Closed</div>';
          }
        }
      });
    }
    // admin rounds: mark expired open rounds as closed in DOM instantly
    if (state.route === 'rounds') {
      document.querySelectorAll('.round-card[data-status="open"]').forEach(card=>{
        const rd = card.getAttribute('data-round-date');
        const dt = card.getAttribute('data-draw-time');
        const d = parseDrawDateTimeJS(rd, dt);
        if (d && now >= d) {
          card.setAttribute('data-status','closed');
          card.classList.remove('open');
          card.classList.add('closed');
          const statusEl = card.querySelector('.round-status');
          if (statusEl) statusEl.textContent = 'CLOSED';
        }
      });
    }
    // game page: remove closed rounds from dropdown
    if (state.route === 'game') {
      const sel = document.getElementById('play-round');
      if (sel) {
        [...sel.options].forEach(opt=>{
          // can't determine draw time from option; rely on backend poll
        });
      }
    }
    // game page: update dropdown
    if (state.route === 'game') {
      const sel = document.getElementById('play-round');
      if (sel) {
        [...sel.options].forEach(opt=>{
          // can't easily know draw time here; rely on backend poll
        });
      }
    }
  }, 1000);
  // backend sync every 8s
  window._pollInterval = setInterval(async ()=>{
    if (state.route !== 'dashboard' && state.route !== 'game') { clearInterval(window._pollInterval); window._pollInterval=null; return; }
    try {
      if (state.route === 'dashboard') {
        const rounds = await API.api('/api/rounds');
        const sig = (rounds.rounds||[]).map(r=>r.id+':'+r.status).join(',');
        if (sig !== state._roundSig) { state._roundSig = sig; renderContent(); }
      } else if (state.route === 'game') {
        const rounds = await API.api('/api/rounds');
        const openRounds = (rounds.rounds||[]).filter(r=>r.status==='open');
        const sel = document.getElementById('play-round');
        if (sel) {
          const cur = sel.value;
          const newOpts = openRounds.map(r=>`<option value="${r.id}" ${r.id==cur?'selected':''}>${r.roundCode} - ${r.roundName} (${r.drawTime})</option>`).join('');
          if (sel.innerHTML !== newOpts) {
            sel.innerHTML = newOpts;
            if (!openRounds.find(r=>r.id==cur) && openRounds.length) sel.value = openRounds[0].id;
          }
        }
      }
    } catch(e){}
  }, 8000);
}
function enterApp(){
  $('#view-login').classList.add('hidden');
  $('#view-app').classList.remove('hidden');
  updateBalanceChip();
  state.route = 'dashboard';
  $('#page-title').textContent = 'Dashboard';
  renderNav();
  renderContent();
  startPolling();
}
function updateBalanceChip(){
  const chip = $('#balance-chip');
  if (state.role === 'user') {
    API.api('/api/me').then(r=>{
      state.user = r.user; API.setUser(r.user);
      chip.textContent = money(r.user.balance) + ' pts';
    }).catch(()=>{});
  } else {
    chip.textContent = 'Admin';
  }
}

// ---------- Content router ----------
function renderContent(){
  const c = $('#content');
  c.innerHTML = '<div class="loading">Loading…</div>';
  const fn = (state.role === 'admin') ? adminViews[state.route] : userViews[state.route];
  if (!fn) { c.innerHTML = '<div class="empty">Not found</div>'; return; }
  fn(c);
}

const userViews = {
  dashboard: renderUserDashboard,
  game: renderGame,
  results: renderResults,
  'old-results': renderOldResults,
  history: renderHistory,
  points: renderPoints,
  profile: renderProfile,
};
const adminViews = {
  dashboard: renderAdminDashboard,
  users: renderAdminUsers,
  plays: renderAdminPlays,
  rounds: renderAdminRounds,
  tips: renderAdminTips,
  'old-results': renderOldResults,
  transactions: renderAdminTransactions,
  export: renderAdminExport,
  settings: renderAdminSettings,
};

// ---------- User views ----------
async function renderUserDashboard(c){
  try {
    const me = await API.api('/api/me');
    state.user = me.user; API.setUser(me.user);
    updateBalanceChip();
    await API.api('/api/rounds').then(()=>{}).catch(()=>{});
    const rounds = await API.api('/api/rounds');
    const today = rounds.rounds || [];
    const openRounds = today.filter(r=>r.status==='open');
    c.innerHTML = `
      <div class="hero-card">
        <h3>Welcome, ${escapeHtml(me.user.displayName)} 👋</h3>
        <div class="balance-big">${money(me.user.balance)} <span>pts</span></div>
        <div class="muted">Current virtual points balance</div>
      </div>
      <div class="grid2">
        <div class="card stat"><div class="stat-num">${today.length}</div><div class="stat-label">Today's Rounds</div></div>
        <div class="card stat"><div class="stat-num">${openRounds.length}</div><div class="stat-label">Open for Play</div></div>
      </div>
      <h3 class="section-title">Today's Game</h3>
      <div class="rounds-list">
        ${today.map(r=>roundCard(r)).join('') || '<div class="empty">No rounds</div>'}
      </div>
      <div class="notice small">Virtual points only. Entertainment & practice. No monetary value.</div>
    `;
    $$('.play-btn', c).forEach(b=> b.onclick = ()=> { state.selectedRound = b.dataset.id; navigate('game'); });
  } catch(e){ c.innerHTML = `<div class="error">${e.message}</div>`; }
}
function roundCard(r){
  const statusClass = r.status==='drawn' ? 'drawn' : 'open';
  const result = r.status==='drawn' ? `<div class="result-badge">Result: <strong>${r.resultSingle}</strong> / <strong>${r.resultPatti}</strong></div>` : (r.status==='open' ? `<button class="btn small primary play-btn" data-id="${r.id}">Play</button>` : `<div class="result-badge" style="border-color:var(--red);color:var(--red)">Closed</div>`);
  return `<div class="round-card ${statusClass}" data-round-id="${r.id}" data-round-date="${r.roundDate}" data-draw-time="${r.drawTime}" data-status="${r.status}">
    <div class="round-head"><span class="round-code">${r.roundCode}</span><span class="round-name">${escapeHtml(r.roundName)}</span><span class="round-time">${r.drawTime}</span></div>
    <div class="round-status">${r.status.toUpperCase()}</div>
    ${result}
  </div>`;
}

async function renderGame(c){
  await API.api('/api/rounds').catch(()=>{});
  const rounds = await API.api('/api/rounds');
  const openRounds = (rounds.rounds||[]).filter(r=>r.status==='open');
  const selected = state.selectedRound || (openRounds[0] && openRounds[0].id);
  if (!state.betSlip) state.betSlip = [];
  c.innerHTML = `
    <div class="card">
      <h3>Place a Practice Play</h3>
      <label>Round (Bazi)</label>
      <select id="play-round">
        ${openRounds.map(r=>`<option value="${r.id}" ${r.id==selected?'selected':''}>${r.roundCode} - ${r.roundName} (${r.drawTime})</option>`).join('')}
      </select>
      ${openRounds.length===0 ? '<div class="muted">No open rounds right now.</div>' : ''}
      <label>Play Type</label>
      <div class="seg">
        <button type="button" class="seg-btn active" data-type="single">Single (0-9)</button>
        <button type="button" class="seg-btn" data-type="patti">Patti (000-999)</button>
      </div>
      <label id="pick-label">Pick a single digit (0-9)</label>
      <div id="pick-area"></div>
      <p class="muted small">Patti: enter multiple numbers separated by commas (e.g. 123,234,345).</p>
      <label>Virtual Points to use (per bet)</label>
      <div id="points-area"></div>
      <div class="muted small">Single pays 9x, Patti pays 100x on a win.</div>
      <div class="row">
        <button id="add-slip-btn" class="btn primary">Add to Bet Slip</button>
      </div>
    </div>

    <div class="card">
      <h3>Bet Slip <span class="muted small">(<span id="slip-count">0</span> bet(s))</span></h3>
      <div id="slip-list"></div>
      <div class="row">
        <button id="clear-slip-btn" class="btn ghost small">Clear Slip</button>
        <button id="submit-slip-btn" class="btn primary">Submit All Bets</button>
      </div>
    </div>
    <div class="notice small">Virtual points only. No real money.</div>
  `;
  let playType = 'single';
  const segBtns = $$('.seg-btn', c);
  segBtns.forEach(b=>{
    b.onclick = ()=>{
      segBtns.forEach(x=>x.classList.remove('active'));
      b.classList.add('active');
      playType = b.dataset.type;
      $('#pick-label').textContent = playType==='single' ? 'Pick a single digit (0-9)' : 'Pick patti number(s) (000-999)';
      renderPickArea(playType);
      renderPointsInput(playType);
    };
  });
  renderPickArea(playType);
  renderPointsInput(playType);
  renderSlip();

  function currentRoundId(){ return $('#play-round').value; }
  function parsePicks(type, raw){
    const parts = String(raw).split(',').map(s=>s.trim()).filter(Boolean);
    const out = [];
    for (const p of parts) {
      if (type === 'single') {
        if (!/^\d$/.test(p)) return null;
        out.push(p);
      } else {
        if (!/^\d{1,3}$/.test(p)) return null;
        out.push(p.padStart(3,'0'));
      }
    }
    return out.length ? out : null;
  }

  $('#add-slip-btn').onclick = ()=>{
    const roundId = currentRoundId();
    const points = parseInt($('#play-points').value);
    if (!roundId) return toast('Select a round','error');
    if (!points || points <= 0) return toast('Enter valid points','error');
    let picks = [];
    if (playType === 'single') {
      const selectedBtns = $$('#pick-area .num-btn.selected');
      if (selectedBtns.length) {
        picks = selectedBtns.map(b=>b.dataset.val);
      } else {
        return toast('Select a number','error');
      }
    } else {
      const v = ($('#patti-pick') && $('#patti-pick').value) || '';
      const parsed = parsePicks('patti', v);
      if (!parsed) return toast('Invalid patti number(s). Use commas to separate.','error');
      picks = parsed;
    }
    for (const pk of picks) {
      state.betSlip.push({ roundId, playType, pick: pk, points });
    }
    if (playType === 'single') {
      $$('#pick-area .num-btn').forEach(x=>x.classList.remove('selected'));
    } else {
      const pi = $('#patti-pick'); if (pi) pi.value = '';
    }
    $('#play-points').value = '';
    renderSlip();
    toast(`Added ${picks.length} bet(s) to slip`, 'success');
  };

  $('#clear-slip-btn').onclick = ()=>{ state.betSlip = []; renderSlip(); };

  $('#submit-slip-btn').onclick = async ()=>{
    if (!state.betSlip || !state.betSlip.length) return toast('Bet slip is empty','error');
    const slip = [...state.betSlip];
    const summary = slip.map(b=>`${b.playType} ${b.pick} - ${b.points} pts (Round ${b.roundId})`).join('\n');
    showModal('Confirm Bet Slip', `<pre style="white-space:pre-wrap">${escapeHtml(summary)}</pre><p class="muted small">Virtual points only.</p>`, async ()=>{
      let ok = 0, fail = 0;
      for (const b of slip) {
        try {
          const r = await API.api('/api/plays', { method:'POST', body: JSON.stringify({ roundId: b.roundId, playType: b.playType, pick: b.pick, points: b.points }) });
          ok++;
          updateBalanceChip();
        } catch(e){ fail++; toast(e.message,'error'); }
      }
      state.betSlip = [];
      renderSlip();
      toast(`Submitted ${ok} bet(s)${fail?`, ${fail} failed`:''}`, ok?'success':'error');
      if (ok) navigate('history');
    });
  };

  function renderSlip(){
    const list = $('#slip-list');
    const cnt = $('#slip-count');
    if (cnt) cnt.textContent = state.betSlip ? state.betSlip.length : 0;
    if (!list) return;
    if (!state.betSlip || !state.betSlip.length) {
      list.innerHTML = '<div class="empty">No bets added yet.</div>';
      return;
    }
    list.innerHTML = state.betSlip.map((b,i)=>`
      <div class="slip-item">
        <span>${b.playType} <strong>${b.pick}</strong></span>
        <span>${money(b.points)} pts</span>
        <span class="muted small">Round ${b.roundId}</span>
        <button class="btn xs" data-remove="${i}">✕</button>
      </div>
    `).join('');
    $$('[data-remove]', list).forEach(btn=>{
      btn.onclick = ()=>{ state.betSlip.splice(parseInt(btn.dataset.remove),1); renderSlip(); };
    });
  }
}
function renderPickArea(type){
  const area = $('#pick-area');
  if (type === 'single') {
    let html = '<div class="num-grid single">';
    for (let i=0;i<=9;i++) html += `<button type="button" class="num-btn" data-val="${i}">${i}</button>`;
    html += '</div>';
    area.innerHTML = html;
    $$('.num-btn', area).forEach(b=>{
      b.onclick = ()=>{
        b.classList.toggle('selected');
      };
    });
  } else {
    area.innerHTML = `<input id="patti-pick" type="text" maxlength="100" placeholder="e.g. 123,234,345" inputmode="numeric" />`;
  }
}
function renderPointsInput(type){
  const area = $('#points-area');
  if (!area) return;
  if (type === 'single') {
    area.innerHTML = '<input id="play-points" type="number" min="1" placeholder="e.g. 10" />';
  } else {
    area.innerHTML = `<select id="play-points">
      <option value="10">10</option>
      <option value="15">15</option>
      <option value="20">20</option>
      <option value="25">25</option>
      <option value="30">30</option>
      <option value="40">40</option>
      <option value="50">50</option>
      <option value="60">60</option>
      <option value="70">70</option>
      <option value="75">75</option>
      <option value="80">80</option>
      <option value="90">90</option>
      <option value="100">100</option>
    </select>`;
  }
}
function getPick(type){ return null; }

async function renderOldResults(c){
  const r = await API.api('/api/old-results');
  const results = r.results || [];
  const byDate = {};
  for (const res of results) {
    if (!byDate[res.roundDate]) byDate[res.roundDate] = {};
    byDate[res.roundDate][res.roundCode] = res;
  }
  const dates = Object.keys(byDate).sort().reverse();
  const bazis = ['1','2','3','4','5','6','7','8'];
  c.innerHTML = `
    <h3 class="section-title">Old Results</h3>
    <div class="table-wrap">
      <table class="table">
        <thead><tr><th>Date</th>${bazis.map(b=>`<th>${b}</th>`).join('')}</tr></thead>
        <tbody>
          ${dates.map(d=>`
            <tr>
              <td><strong>${d}</strong></td>
              ${bazis.map(b=>{
                const res = byDate[d][b];
                return `<td>${res ? (res.resultSingle + '/' + res.resultPatti) : '-'}</td>`;
              }).join('')}
            </tr>
          `).join('') || '<tr><td colspan="9" class="empty">No old results yet.</td></tr>'}
        </tbody>
      </table>
    </div>
    <div class="notice small">Virtual points only. Entertainment & practice.</div>
  `;
}
async function renderResults(c){
  const r = await API.api('/api/results');
  const results = r.results || [];
  c.innerHTML = `
    <h3 class="section-title">Result History</h3>
    <div class="results-list">
      ${results.length ? results.map(res=>`
        <div class="result-card">
          <div class="result-head">${res.roundCode} - ${escapeHtml(res.roundName)} <span class="muted">${res.roundDate} (Draw: ${res.drawTime})</span></div>
          <div class="result-nums">
            <div class="num-card single"><span class="label">Single</span><span class="num">${res.resultSingle}</span></div>
            <div class="num-card patti"><span class="label">Patti</span><span class="num">${res.resultPatti}</span></div>
          </div>
          <div class="muted small" style="margin-top:8px">Result published: ${res.publishedAt ? new Date(res.publishedAt).toLocaleString() : '-'}</div>
        </div>
      `).join('') : '<div class="empty">No results published yet.</div>'}
    </div>
  `;
}

async function renderHistory(c){
  const r = await API.api('/api/plays');
  const plays = r.plays || [];
  c.innerHTML = `
    <h3 class="section-title">My Play History</h3>
    <div class="table-wrap">
      <table class="table">
        <thead><tr><th>Round</th><th>Type</th><th>Pick</th><th>Points</th><th>Status</th><th>Payout</th><th>Date</th></tr></thead>
        <tbody>
          ${plays.map(p=>`<tr>
            <td>${p.roundCode||p.roundId}</td>
            <td>${p.playType}</td>
            <td><strong>${p.pick}</strong></td>
            <td>${money(p.points)}</td>
            <td><span class="badge ${p.status}">${p.status}</span></td>
            <td>${money(p.payout)}</td>
            <td class="small">${new Date(p.createdAt).toLocaleString()}</td>
          </tr>`).join('') || '<tr><td colspan="7" class="empty">No plays yet.</td></tr>'}
        </tbody>
      </table>
    </div>
  `;
}

async function renderPoints(c){
  const r = await API.api('/api/transactions');
  const txs = r.transactions || [];
  c.innerHTML = `
    <h3 class="section-title">Points History</h3>
    <div class="table-wrap">
      <table class="table">
        <thead><tr><th>Type</th><th>Amount</th><th>Prev</th><th>New</th><th>Note</th><th>Date</th></tr></thead>
        <tbody>
          ${txs.map(t=>`<tr>
            <td>${t.type}</td>
            <td>${money(t.amount)}</td>
            <td>${money(t.prevBalance)}</td>
            <td>${money(t.newBalance)}</td>
            <td class="small">${escapeHtml(t.adminNote||'')}</td>
            <td class="small">${new Date(t.createdAt).toLocaleString()}</td>
          </tr>`).join('') || '<tr><td colspan="6" class="empty">No transactions.</td></tr>'}
        </tbody>
      </table>
    </div>
  `;
}

async function renderProfile(c){
  const r = await API.api('/api/profile');
  const p = r.profile;
  c.innerHTML = `
    <div class="card">
      <h3>Profile</h3>
      <div class="kv"><span>User ID</span><strong>${p.id}</strong></div>
      <div class="kv"><span>Display Name</span><strong>${escapeHtml(p.displayName)}</strong></div>
      <div class="kv"><span>Status</span><strong>${p.status}</strong></div>
      <div class="kv"><span>Balance</span><strong>${money(p.balance ?? state.user?.balance)} pts</strong></div>
      <div class="kv"><span>Member Since</span><strong>${new Date(p.createdAt).toLocaleDateString()}</strong></div>
    </div>
    <div class="notice small">Virtual points only. No monetary value.</div>
  `;
}

// ---------- Admin views ----------
async function renderAdminDashboard(c){
  const r = await API.api('/api/admin/stats');
  const s = r.stats;
  c.innerHTML = `
    <h3 class="section-title">Dashboard Statistics</h3>
    <div class="grid3">
      <div class="card stat"><div class="stat-num">${s.users}</div><div class="stat-label">Total Users</div></div>
      <div class="card stat"><div class="stat-num">${s.active}</div><div class="stat-label">Active</div></div>
      <div class="card stat"><div class="stat-num">${s.blocked}</div><div class="stat-label">Blocked</div></div>
      <div class="card stat"><div class="stat-num">${s.plays}</div><div class="stat-label">Total Plays</div></div>
      <div class="card stat"><div class="stat-num">${s.pending}</div><div class="stat-label">Pending</div></div>
      <div class="card stat"><div class="stat-num">${s.won}</div><div class="stat-label">Won</div></div>
      <div class="card stat"><div class="stat-num">${s.lost}</div><div class="stat-label">Lost</div></div>
      <div class="card stat"><div class="stat-num">${money(s.totalPoints)}</div><div class="stat-label">Total Points</div></div>
      <div class="card stat"><div class="stat-num">${money(s.totalStaked)}</div><div class="stat-label">Total Staked</div></div>
      <div class="card stat"><div class="stat-num">${money(s.totalPayout)}</div><div class="stat-label">Total Payout</div></div>
      <div class="card stat"><div class="stat-num">${s.rounds}</div><div class="stat-label">Rounds</div></div>
      <div class="card stat"><div class="stat-num">${s.drawn}</div><div class="stat-label">Drawn</div></div>
    </div>
  `;
}

let adminUsersState = { q: '', offset: 0 };
async function renderAdminUsers(c){
  const q = adminUsersState.q;
  const r = await API.api(`/api/admin/users?q=${encodeURIComponent(q)}&limit=50&offset=${adminUsersState.offset}`);
  const users = r.users || [];
  c.innerHTML = `
    <div class="row between">
      <h3 class="section-title">Users</h3>
      <button id="create-user-btn" class="btn primary small">+ Create User</button>
    </div>
    <div class="row">
      <input id="user-search" type="text" placeholder="Search by User ID or name" value="${escapeAttr(q)}" />
      <button id="user-search-btn" class="btn small">Search</button>
    </div>
    <div class="table-wrap">
      <table class="table">
        <thead><tr><th>User ID</th><th>Name</th><th>Status</th><th>Balance</th><th>Created</th><th>Actions</th></tr></thead>
        <tbody>
          ${users.map(u=>`<tr>
            <td><strong>${u.id}</strong></td>
            <td>${escapeHtml(u.displayName)}</td>
            <td><span class="badge ${u.status}">${u.status}</span></td>
            <td>${money(u.balance)}</td>
            <td class="small">${new Date(u.createdAt).toLocaleDateString()}</td>
            <td class="actions">
              <button class="btn xs" data-action="view" data-id="${u.id}">View</button>
              <button class="btn xs" data-action="points" data-id="${u.id}">Points</button>
              <button class="btn xs" data-action="toggle" data-id="${u.id}" data-status="${u.status}">${u.status==='active'?'Block':'Unblock'}</button>
              <button class="btn xs" data-action="resetpw" data-id="${u.id}">Reset PW</button>
            </td>
          </tr>`).join('') || '<tr><td colspan="6" class="empty">No users.</td></tr>'}
        </tbody>
      </table>
    </div>
    <div class="row">
      <button id="prev-page" class="btn small ghost" ${adminUsersState.offset===0?'disabled':''}>Prev</button>
      <span class="muted small">Showing ${users.length} of ${r.total}</span>
      <button id="next-page" class="btn small ghost" ${(adminUsersState.offset+50>=r.total)?'disabled':''}>Next</button>
    </div>
  `;
  $('#create-user-btn').onclick = ()=> showCreateUser();
  $('#user-search-btn').onclick = ()=> { adminUsersState.q = $('#user-search').value; adminUsersState.offset=0; renderAdminUsers(c); };
  $('#user-search').addEventListener('keydown', e=>{ if(e.key==='Enter'){ adminUsersState.q=$('#user-search').value; adminUsersState.offset=0; renderAdminUsers(c); }});
  $('#prev-page').onclick = ()=> { adminUsersState.offset = Math.max(0, adminUsersState.offset-50); renderAdminUsers(c); };
  $('#next-page').onclick = ()=> { adminUsersState.offset += 50; renderAdminUsers(c); };
  $$('[data-action]', c).forEach(b=>{
    b.onclick = ()=>{
      const id = b.dataset.id;
      const action = b.dataset.action;
      if (action === 'view') viewUser(id);
      if (action === 'points') adjustPoints(id);
      if (action === 'toggle') toggleBlock(id, b.dataset.status);
      if (action === 'resetpw') resetPassword(id);
    };
  });
}

function showCreateUser(){
  showModal('Create New User', `
    <label>Display Name</label>
    <input id="cu-name" type="text" placeholder="John Doe" />
    <label>Starting Virtual Points</label>
    <input id="cu-points" type="number" value="1000" min="0" />
    <label>Status</label>
    <select id="cu-status"><option value="active">Active</option><option value="blocked">Blocked</option></select>
  `, async ()=>{
    const displayName = $('#cu-name').value.trim();
    const startingPoints = parseInt($('#cu-points').value) || 0;
    const status = $('#cu-status').value;
    try {
      const r = await API.api('/api/admin/users', { method:'POST', body: JSON.stringify({ displayName, startingPoints, status }) });
      showModal('User Created', `
        <p><strong>User ID:</strong> ${r.user.id}</p>
        <p><strong>Password:</strong> ${r.user.password}</p>
        <p class="muted small">Share these credentials with the user. Password is shown only once.</p>
      `, null);
      // hide confirm/cancel? keep
      $('#modal-confirm').style.display='none';
      $('#modal-cancel').textContent='Close';
      renderContent();
    } catch(e){ toast(e.message,'error'); }
  });
}

async function viewUser(id){
  const r = await API.api('/api/admin/users/' + encodeURIComponent(id));
  const u = r.user;
  const plays = r.plays || [];
  const txs = r.transactions || [];
  showModal('User Details: ' + u.id, `
    <div class="kv"><span>Name</span><strong>${escapeHtml(u.displayName)}</strong></div>
    <div class="kv"><span>Status</span><strong>${u.status}</strong></div>
    <div class="kv"><span>Balance</span><strong>${money(u.balance)} pts</strong></div>
    <div class="kv"><span>Created</span><strong>${new Date(u.createdAt).toLocaleString()}</strong></div>
    <h4>Recent Plays (${plays.length})</h4>
    <div class="mini-table">
      ${plays.slice(0,10).map(p=>`<div>${p.roundCode||p.roundId} ${p.playType} ${p.pick} ${p.points}pts → ${p.status} (${p.payout})</div>`).join('') || '<div class="muted">None</div>'}
    </div>
    <h4>Recent Transactions (${txs.length})</h4>
    <div class="mini-table">
      ${txs.slice(0,10).map(t=>`<div>${t.type} ${t.amount}pts ${t.prevBalance}→${t.newBalance}</div>`).join('') || '<div class="muted">None</div>'}
    </div>
  `, null);
  $('#modal-confirm').style.display='none';
  $('#modal-cancel').textContent='Close';
}

function adjustPoints(id){
  showModal('Adjust Virtual Points', `
    <label>Type</label>
    <select id="pt-type"><option value="add">Add Points</option><option value="deduct">Deduct Points</option></select>
    <label>Amount</label>
    <input id="pt-amount" type="number" min="1" placeholder="100" />
    <label>Admin Note</label>
    <input id="pt-note" type="text" placeholder="Reason" />
  `, async ()=>{
    const type = $('#pt-type').value;
    const amount = parseInt($('#pt-amount').value);
    const note = $('#pt-note').value.trim();
    try {
      const r = await API.api('/api/admin/users/'+encodeURIComponent(id)+'/points', { method:'POST', body: JSON.stringify({ type, amount, note }) });
      toast('Points updated. New balance: ' + money(r.transaction.newBalance), 'success');
      renderContent();
    } catch(e){ toast(e.message,'error'); }
  });
}

async function toggleBlock(id, currentStatus){
  const newStatus = currentStatus === 'active' ? 'blocked' : 'active';
  try {
    await API.api('/api/admin/users/'+encodeURIComponent(id), { method:'PATCH', body: JSON.stringify({ status: newStatus }) });
    toast('User ' + newStatus, 'success');
    renderContent();
  } catch(e){ toast(e.message,'error'); }
}

function resetPassword(id){
  showModal('Reset Password', `
    <label>New Password (leave blank to auto-generate)</label>
    <input id="rp-pw" type="text" placeholder="auto-generate" />
  `, async ()=>{
    const pw = $('#rp-pw').value.trim();
    try {
      const body = pw ? { password: pw } : { resetPassword: true };
      const r = await API.api('/api/admin/users/'+encodeURIComponent(id), { method:'PATCH', body: JSON.stringify(body) });
      if (r.generatedPassword) {
        showModal('Password Reset', `
          <p><strong>New Password:</strong> ${r.generatedPassword}</p>
          <p class="muted small">Share this with the user. Shown only once.</p>
        `, null);
      } else {
        toast('Password reset successful', 'success');
      }
      renderContent();
    } catch(e){ toast(e.message,'error'); }
  });
}

async function renderAdminPlays(c){
  const r = await API.api('/api/plays');
  const plays = r.plays || [];
  c.innerHTML = `
    <h3 class="section-title">All Plays</h3>
    <div class="table-wrap">
      <table class="table">
        <thead><tr><th>Play ID</th><th>User</th><th>Round</th><th>Type</th><th>Pick</th><th>Points</th><th>Status</th><th>Payout</th><th>Date</th></tr></thead>
        <tbody>
          ${plays.map(p=>`<tr>
            <td class="small">${p.id}</td>
            <td>${p.userId}</td>
            <td>${p.roundCode||p.roundId}</td>
            <td>${p.playType}</td>
            <td><strong>${p.pick}</strong></td>
            <td>${money(p.points)}</td>
            <td><span class="badge ${p.status}">${p.status}</span></td>
            <td>${money(p.payout)}</td>
            <td class="small">${new Date(p.createdAt).toLocaleString()}</td>
          </tr>`).join('') || '<tr><td colspan="9" class="empty">No plays.</td></tr>'}
        </tbody>
      </table>
    </div>
  `;
}

async function renderAdminRounds(c){
  await API.api('/api/rounds').catch(()=>{});
  const r = await API.api('/api/rounds');
  const rounds = r.rounds || [];
  c.innerHTML = `
    <h3 class="section-title">Rounds & Results</h3>
    <div class="row small" style="margin-bottom:10px;gap:6px;align-items:center;flex-wrap:wrap">
      <input id="new-round-code" class="time-input" style="width:70px" placeholder="Code" />
      <input id="new-round-name" class="time-input" style="width:140px" placeholder="Name (Bazi 9)" />
      <input id="new-round-time" class="time-input" style="width:80px" placeholder="Time 10:00" />
      <button class="btn xs primary" id="add-round-btn">+ Add Bazi</button>
    </div>
    <div class="rounds-list">
      ${rounds.map(rd=>`
        <div class="round-card ${rd.status}" data-round-id="${rd.id}" data-round-date="${rd.roundDate}" data-draw-time="${rd.drawTime}" data-status="${rd.status}">
          <div class="round-head">
            <span class="round-code">${rd.roundCode}</span>
            <span class="round-name">${escapeHtml(rd.roundName)}</span>
            <input class="time-input" data-id="${rd.id}" value="${rd.drawTime}" />
          </div>
          <div class="round-status">${rd.status.toUpperCase()}</div>
          ${rd.status==='drawn' ? `<div class="result-badge">Result: <strong>${rd.resultSingle}</strong> / <strong>${rd.resultPatti}</strong></div>` : `
            <div class="publish-form">
              <input type="text" maxlength="1" placeholder="Single 0-9" class="single-input" data-id="${rd.id}" />
              <input type="text" maxlength="3" placeholder="Patti 000-999" class="patti-input" data-id="${rd.id}" />
              <button class="btn small primary publish-btn" data-id="${rd.id}">Publish Result</button>
            </div>
          `}
          <div class="row small">
            <button class="btn xs" data-action="save-time" data-id="${rd.id}">Save Time</button>
            <button class="btn xs" data-action="rename" data-id="${rd.id}">Rename</button>
            <button class="btn xs" data-action="remove-round" data-id="${rd.id}">Remove</button>
          </div>
        </div>
      `).join('')}
    </div>
  `;
  $$('.publish-btn', c).forEach(b=>{
    b.onclick = async ()=>{
      const id = b.dataset.id;
      const single = $(`.single-input[data-id="${id}"]`).value.trim();
      const patti = $(`.patti-input[data-id="${id}"]`).value.trim();
      if (!/^\d$/.test(single)) return toast('Single must be 0-9','error');
      if (!/^\d{3}$/.test(patti)) return toast('Patti must be 000-999','error');
      try {
        const rr = await API.api('/api/admin/rounds/'+id+'/publish', { method:'POST', body: JSON.stringify({ resultSingle: single, resultPatti: patti }) });
        toast('Result published. Settled ' + rr.result.settled + ' plays.', 'success');
        renderContent();
      } catch(e){ toast(e.message,'error'); }
    };
  });
  $$('[data-action="save-time"]', c).forEach(b=>{
    b.onclick = async ()=>{
      const id = b.dataset.id;
      const t = $(`.time-input[data-id="${id}"]`).value.trim();
      try {
        await API.api('/api/admin/rounds/'+id, { method:'PATCH', body: JSON.stringify({ drawTime: t }) });
        toast('Time saved','success');
      } catch(e){ toast(e.message,'error'); }
    };
  });
  $$('[data-action="rename"]', c).forEach(b=>{
    b.onclick = async ()=>{
      const id = b.dataset.id;
      const name = prompt('New round name:');
      if (!name) return;
      try {
        await API.api('/api/admin/rounds/'+id, { method:'PATCH', body: JSON.stringify({ roundName: name }) });
        toast('Renamed','success'); renderContent();
      } catch(e){ toast(e.message,'error'); }
    };
  });
  const addRoundBtn = $('#add-round-btn', c);
  if (addRoundBtn) addRoundBtn.onclick = async ()=>{
    const code = ($('#new-round-code', c).value || '').trim();
    const name = ($('#new-round-name', c).value || '').trim();
    const time = ($('#new-round-time', c).value || '').trim();
    if (!code) return toast('Bazi code din (e.g. 9)', 'error');
    if (!/^\d{1,2}$/.test(code)) return toast('Code shudhu number hote hobe', 'error');
    if (!/^\d{1,2}:\d{2}$/.test(time)) return toast('Time format: 10:00 / 1:30', 'error');
    try {
      await API.api('/api/admin/rounds', { method:'POST', body: JSON.stringify({ roundCode: code, roundName: name || ('Bazi ' + code), drawTime: time }) });
      toast('Bazi ' + code + ' added', 'success');
      renderContent();
    } catch(e){ toast(e.message,'error'); }
  };
  $$('[data-action="remove-round"]', c).forEach(b=>{
    b.onclick = async ()=>{
      const id = b.dataset.id;
      const card = b.closest('.round-card');
      const code = card ? $('.round-code', card).textContent.trim() : '';
      const drawn = card && card.dataset.status === 'drawn';
      const msg = drawn
        ? 'Bazi ' + code + ' er result publish hoye geche. Remove korle result + sob play delete hoye jabe. Tarporeo remove korben?'
        : 'Bazi ' + code + ' remove korben? Er sob play delete hoye jabe.';
      if (!confirm(msg)) return;
      try {
        await API.api('/api/admin/rounds/'+id, { method:'DELETE' });
        toast('Bazi ' + code + ' removed', 'success');
        renderContent();
      } catch(e){ toast(e.message,'error'); }
    };
  });
}

async function renderAdminTransactions(c){
  const r = await API.api('/api/transactions');
  const txs = r.transactions || [];
  c.innerHTML = `
    <h3 class="section-title">Points Transactions</h3>
    <div class="table-wrap">
      <table class="table">
        <thead><tr><th>ID</th><th>User</th><th>Type</th><th>Amount</th><th>Prev</th><th>New</th><th>Note</th><th>Date</th></tr></thead>
        <tbody>
          ${txs.map(t=>`<tr>
            <td class="small">${t.id.slice(0,8)}</td>
            <td>${t.userId}</td>
            <td>${t.type}</td>
            <td>${money(t.amount)}</td>
            <td>${money(t.prevBalance)}</td>
            <td>${money(t.newBalance)}</td>
            <td class="small">${escapeHtml(t.adminNote||'')}</td>
            <td class="small">${new Date(t.createdAt).toLocaleString()}</td>
          </tr>`).join('') || '<tr><td colspan="8" class="empty">No transactions.</td></tr>'}
        </tbody>
      </table>
    </div>
  `;
}

async function downloadCsv(path, filename){
  try {
    const res = await fetch((window.FATAFAT_API_BASE||'')+path, { headers: { 'Authorization': 'Bearer ' + API.getToken() } });
    if (!res.ok) throw new Error('Download failed');
    const text = await res.text();
    const isNative = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
    if (isNative) {
      const Cap = window.Capacitor;
      const Filesystem = Cap.Plugins.Filesystem;
      const Share = Cap.Plugins.Share;
      const Directory = { Cache: 'CACHE' };
      const Encoding = { UTF8: 'utf8' };
      await Filesystem.writeFile({ path: filename, data: text, directory: Directory.Cache, encoding: Encoding.UTF8 });
      const uriRes = await Filesystem.getUri({ path: filename, directory: Directory.Cache });
      await Share.share({ title: filename, text: filename, url: uriRes.uri, dialogTitle: 'Save CSV' });
      toast('CSV ready to save/share', 'success');
    } else {
      const blob = new Blob([text], { type: 'text/csv' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = filename;
      document.body.appendChild(a); a.click(); a.remove();
      URL.revokeObjectURL(url);
    }
  } catch(e){ toast(e.message,'error'); console.error(e); }
}
async function renderAdminTips(c){
  let tips = [];
  let loadErr = null;
  try {
    const r = await API.api('/api/admin/tips');
    tips = r.tips || [];
  } catch(e) { loadErr = e.message; }
  c.innerHTML = `
    <h3 class="section-title">Tips (Bottom Box)</h3>
    ${loadErr ? `<div class="empty" style="color:var(--red)">Error: ${escapeHtml(loadErr)}<br><span class="muted small">Supabase-এ tips table তৈরি করা আছে কিনা check করুন.</span></div>` : ''}
    <div class="row small" style="margin-bottom:10px;gap:6px;align-items:center;flex-wrap:wrap">
      <textarea id="new-tip-text" rows="2" placeholder="Write tip text here..." style="flex:1;min-width:200px;padding:8px;border-radius:8px;border:1px solid var(--line);background:var(--bg-2);color:var(--text);font-family:sans-serif"></textarea>
      <button class="btn xs primary" id="add-tip-btn">+ Add Tip</button>
    </div>
    <div class="table-wrap">
      <table class="table">
        <thead><tr><th>Text</th><th>Status</th><th>Published</th><th>Actions</th></tr></thead>
        <tbody>
          ${tips.map(t=>`<tr>
            <td style="max-width:320px;word-break:break-word">${escapeHtml(t.text)}</td>
            <td>${t.status.toUpperCase()}</td>
            <td class="small">${t.publishedAt ? new Date(t.publishedAt).toLocaleString() : '-'}</td>
            <td>
              <button class="btn xs" data-action="edit-tip" data-id="${t.id}">Edit</button>
              ${t.status==='published'
                ? `<button class="btn xs" data-action="unpublish-tip" data-id="${t.id}">Unpublish</button>`
                : `<button class="btn xs primary" data-action="publish-tip" data-id="${t.id}">Publish</button>`}
              <button class="btn xs" data-action="delete-tip" data-id="${t.id}">Delete</button>
            </td>
          </tr>`).join('') || '<tr><td colspan="4" class="empty">No tips yet.</td></tr>'}
        </tbody>
      </table>
    </div>
  `;
  const addBtn = $('#add-tip-btn', c);
  if (addBtn) addBtn.onclick = async ()=>{
    const text = ($('#new-tip-text', c).value || '').trim();
    if (!text) return toast('Tip text din','error');
    try {
      await API.api('/api/admin/tips', { method:'POST', body: JSON.stringify({ text }) });
      toast('Tip added','success'); renderContent();
    } catch(e){ toast(e.message,'error'); }
  };
  $$('[data-action="edit-tip"]', c).forEach(b=>{
    b.onclick = async ()=>{
      const id = b.dataset.id;
      const tip = tips.find(t=>String(t.id)===String(id));
      const newText = prompt('Edit tip text:', tip ? tip.text : '');
      if (newText === null) return;
      try {
        await API.api('/api/admin/tips/'+id, { method:'PATCH', body: JSON.stringify({ text: newText }) });
        toast('Tip updated','success'); renderContent();
      } catch(e){ toast(e.message,'error'); }
    };
  });
  $$('[data-action="publish-tip"]', c).forEach(b=>{
    b.onclick = async ()=>{
      const id = b.dataset.id;
      try {
        await API.api('/api/admin/tips/'+id+'/publish', { method:'POST' });
        toast('Tip published','success'); renderContent(); loadTip();
      } catch(e){ toast(e.message,'error'); }
    };
  });
  $$('[data-action="unpublish-tip"]', c).forEach(b=>{
    b.onclick = async ()=>{
      const id = b.dataset.id;
      try {
        await API.api('/api/admin/tips/'+id+'/unpublish', { method:'POST' });
        toast('Tip unpublished','success'); renderContent(); loadTip();
      } catch(e){ toast(e.message,'error'); }
    };
  });
  $$('[data-action="delete-tip"]', c).forEach(b=>{
    b.onclick = async ()=>{
      const id = b.dataset.id;
      if (!confirm('Delete this tip?')) return;
      try {
        await API.api('/api/admin/tips/'+id, { method:'DELETE' });
        toast('Tip deleted','success'); renderContent(); loadTip();
      } catch(e){ toast(e.message,'error'); }
    };
  });
}
async function renderAdminSettings(c){
  c.innerHTML = `
    <h3 class="section-title">Admin Settings</h3>
    <div class="card">
      <h4>Change Admin Password</h4>
      <label>Current Password</label>
      <input id="cp-current" type="password" placeholder="current password" />
      <label>New Password</label>
      <input id="cp-new" type="password" placeholder="new password (min 4 chars)" />
      <label>Confirm New Password</label>
      <input id="cp-confirm" type="password" placeholder="confirm new password" />
      <div class="row" style="margin-top:12px">
        <button id="cp-btn" class="btn primary">Change Password</button>
      </div>
    </div>
  `;
  $('#cp-btn').onclick = async ()=>{
    const cur = $('#cp-current').value;
    const nw = $('#cp-new').value;
    const cf = $('#cp-confirm').value;
    if (!cur || !nw) return toast('Fill all fields','error');
    if (nw !== cf) return toast('New passwords do not match','error');
    if (nw.length < 4) return toast('Password too short','error');
    try {
      await API.api('/api/admin/password', { method:'POST', body: JSON.stringify({ currentPassword: cur, newPassword: nw }) });
      toast('Admin password changed successfully','success');
      $('#cp-current').value=''; $('#cp-new').value=''; $('#cp-confirm').value='';
    } catch(e){ toast(e.message,'error'); }
  };
}
function renderAdminExport(c){
  c.innerHTML = `
    <h3 class="section-title">Export Reports (CSV)</h3>
    <div class="card">
      <p>Download CSV reports:</p>
      <div class="row">
        <button class="btn primary" id="exp-users">Users CSV</button>
        <button class="btn primary" id="exp-plays">Plays CSV</button>
        <button class="btn primary" id="exp-txs">Transactions CSV</button>
      </div>
    </div>
  `;
  $('#exp-users').onclick = ()=> downloadCsv('/api/admin/export/users.csv','users.csv');
  $('#exp-plays').onclick = ()=> downloadCsv('/api/admin/export/plays.csv','plays.csv');
  $('#exp-txs').onclick = ()=> downloadCsv('/api/admin/export/transactions.csv','transactions.csv');
}

// ---------- utils ----------
function escapeHtml(s){ return String(s??'').replace(/[&<>"']/g, ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch])); }
function escapeAttr(s){ return escapeHtml(s); }

// ---------- init ----------
document.addEventListener('DOMContentLoaded', ()=>{
  // APP_MODE handling: 'user' or 'admin' (default both)
  const appMode = window.APP_MODE || 'both';
  if (appMode === 'user') {
    const adminTab = document.querySelector('.tab[data-tab="admin"]');
    if (adminTab) adminTab.style.display = 'none';
    $('#form-admin-login').classList.add('hidden');
    $('#form-user-login').classList.remove('hidden');
  } else if (appMode === 'admin') {
    const userTab = document.querySelector('.tab[data-tab="user"]');
    if (userTab) userTab.style.display = 'none';
    $('#form-user-login').classList.add('hidden');
    $('#form-admin-login').classList.remove('hidden');
    $$('.tab').forEach(x=>x.classList.remove('active'));
    const adminTab = document.querySelector('.tab[data-tab="admin"]');
    if (adminTab) adminTab.classList.add('active');
  } else {
    // both mode: tab click handlers
    $$('.tab').forEach(t=> t.onclick = ()=>{
      $$('.tab').forEach(x=>x.classList.remove('active'));
      t.classList.add('active');
      const tab = t.dataset.tab;
      $('#form-user-login').classList.toggle('hidden', tab!=='user');
      $('#form-admin-login').classList.toggle('hidden', tab!=='admin');
    });
  }
  $('#form-user-login').addEventListener('submit', e=>{ e.preventDefault(); doUserLogin(); });
  $('#form-admin-login').addEventListener('submit', e=>{ e.preventDefault(); doAdminLogin(); });
  $('#logout-btn').onclick = logout;
  const topLogout = $('#top-logout-btn');
  if (topLogout) topLogout.onclick = logout;
  $('#menu-toggle').onclick = (e)=> { e.stopPropagation(); $('#sidebar').classList.toggle('open'); };
  document.addEventListener('click', (e)=>{
    const sidebar = $('#sidebar');
    const toggle = $('#menu-toggle');
    if (window.innerWidth < 768 && sidebar && sidebar.classList.contains('open') && !sidebar.contains(e.target) && e.target !== toggle) {
      sidebar.classList.remove('open');
    }
  });

  // restore session
  const tok = API.getToken();
  if (tok) {
    API.api('/api/me').then(r=>{
      if (r.user.type === 'admin') { state.role='admin'; state.admin=r.user; API.setUser(r.user); }
      else { state.role='user'; state.user=r.user; API.setUser(r.user); }
      enterApp();
    }).catch(()=>{ API.clearAuth(); });
  }
});
