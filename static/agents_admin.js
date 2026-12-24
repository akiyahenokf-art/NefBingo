// Agents tab of the admin panel
let agentToken = '';
async function agentApi(path, body) {
  try {
    if (!agentToken) {
      const r = await fetch('/agent/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: adminPassword }) });
      if (!r.ok) throw new Error('agent login failed (HTTP ' + r.status + ')');
      agentToken = (await r.json()).token || '';
    }
    const r = await fetch('/agent/api/' + path, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', 'X-Agent-Token': agentToken }, body: body && JSON.stringify(body) });
    const j = await r.json().catch(() => ({ error: 'Server error' }));
    if (!r.ok) throw new Error((j.error || 'Request failed') + ' (HTTP ' + r.status + ')');
    return j;
  } catch (e) {
    agentToken = '';
    A$('agMsg').textContent = e.message;
  }
}
const LOW = 100;
let ag = { data: null, q: '', filter: 'all', open: null, sheet: null, today: false };
const money = v => Number(v || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });
const mask = n => n ? AE(n.slice(0, 4)) + '******' : 'none';
const find = id => ag.data.agents.find(a => a.id === id);
const badge = a => `<span class="badge ${a.active ? '' : 'off'}">● ${a.active ? 'ACTIVE' : 'SUSPENDED'}</span>`;
async function agentOp(body) {
  A$('agMsg').textContent = '';
  if (await agentApi('admin', body)) { await loadAgents(); if (ag.sheet) openAgent(ag.sheet); }
  else await ask(A$('agMsg').textContent, '', false);
}
async function agentTopup(id) { const amount = await ask('Float amount (negative to deduct)'); if (!amount) return; const ref = await ask('Payment reference'); if (ref) agentOp({ op: 'float', id, amount, ref }); }
async function agentRate(id) { const rate = await ask('Commission %', find(id).commission_rate); if (rate) agentOp({ op: 'rate', id, rate }); }
async function agentSettle(id, due) { const ref = await ask(`Settle ${money(due)} ETB commission. It is deducted from the float. Payment reference:`); if (ref) agentOp({ op: 'settle', id, ref }); }
async function agentForm(id) {
  const a = id ? find(id) : {};
  const username = id ? a.username : await ask('New agent username'); if (!username) return;
  const password = await ask(id ? 'New password (leave empty to keep it)' : 'Password (8+ characters)'); if (password === null) return;
  const telebirr = await ask('Telebirr number', a.telebirr || ''); if (telebirr === null) return;
  const telebirr_name = telebirr ? await ask('Name on the Telebirr account', a.telebirr_name || '') : ''; if (telebirr_name === null) return;
  const mpesa = await ask('M-Pesa number', a.mpesa || ''); if (mpesa === null) return;
  const mpesa_name = mpesa ? await ask('Name on the M-Pesa account', a.mpesa_name || '') : ''; if (mpesa_name === null) return;
  const telegram_id = await ask('Telegram ID for the Staff button (optional)', a.telegram_id || ''); if (telegram_id === null) return;
  if (!id && ag.data.agents.some(x => x.username === username.toLowerCase())) return ask('That username already exists', '', false);
  agentOp({ op: 'save', username, password, telebirr, mpesa, telebirr_name, mpesa_name, telegram_id });
}
async function agentMove(kind, id) {
  const agent = await ask('Agent number: ' + ag.data.agents.filter(a => a.active).map(a => `${a.id} = ${a.username}`).join(', '));
  if (ag.data.agents.some(a => a.active && a.id == agent)) agentOp({ op: 'move', kind, id, agent });
}
async function loadAgents() {
  const d = await agentApi('data'); if (!d) return;
  ag.data = d;
  const wait = ['deposit', 'withdraw', 'inquiry'].flatMap(k => d[k].map(x => ({ ...x, kind: k })));
  setHTML(A$('agMain'), `<div class="row head"><h3>Agents (${d.agents.length})</h3><button class="b add" onclick="agentForm()">＋ Add Agent</button></div>
    <input class="search" placeholder="🔍 Search agent..." value="${AE(ag.q)}" oninput="ag.q=this.value;drawList()"><div id="agChips" class="chips"></div><div id="agList"></div>
    <div class="row head"><h3>Waiting requests <span class="pill">${wait.length}</span></h3></div>` + (wait.map(x => `<div class="tx row"><div><b>${{ deposit: 'Deposit', withdraw: 'Withdrawal', inquiry: 'Inquiry' }[x.kind]} #${x.id}${x.amount ? ' • ' + money(x.amount) + ' ETB' : ''}</b> ${x.platform ? `<span class="pill">${AE(x.platform)}</span>` : ''}<div class="who">Player: ${AE(x.full_name)} • Assigned: ${AE(find(x.agent_id)?.username || 'none')} • Waiting ${waited(x)}m</div></div><button class="b move" onclick="agentMove('${x.kind}',${x.id})">Move →</button></div>`).join('') || '<div class="tx">Nothing waiting</div>'));
  drawList();
  A$('agMinutes').value = d.minutes;
  setHTML(A$('agLog'), d.history.map(l => `<tr><td>${new Date(l.created_at).toLocaleString()}</td><td>${AE(l.action)}</td><td>${AE(l.actor)} → ${AE(l.agent_id)}</td><td>${AE(l.amount)}</td><td>${AE(l.ref)}</td></tr>`).join(''));
}
function drawList() {
  setHTML(A$('agChips'), [['all', `All (${ag.data.agents.length})`], ['active', 'Active'], ['low', 'Low Float']].map(([v, t]) => `<button class="${ag.filter === v ? 'on' : ''}" onclick="ag.filter='${v}';drawList()">${t}</button>`).join(''));
  setHTML(A$('agList'), ag.data.agents.filter(a => a.username.includes(ag.q.toLowerCase()) && (ag.filter === 'all' || (ag.filter === 'active' ? a.active : +a.float_balance < LOW))).map(a => {
    const low = +a.float_balance < LOW, open = ag.open === a.id;
    return `<div class="tx"><header onclick="ag.open=${open ? null : a.id};drawList()"><span>${a.id}. ${AE(a.username)} ${open ? badge(a) : `<i class="dot ${!a.active ? 'off' : low ? 'low' : ''}"></i>`}</span><span class="${low ? 'amber' : ''}">${money(a.float_balance)} ETB${low ? ' (Low)' : ''} ${open ? '▴' : '▾'}</span></header>${open ? `
      <div class="box"><div class="who">Commission: <b>${AE(a.commission_rate)}%</b> • Telebirr: <b>${mask(a.telebirr)}</b> • M-Pesa: <b>${mask(a.mpesa)}</b> • SMS Key: <b>${AE(a.sms_key)}</b></div>
      <a onclick="openAgent(${a.id})">View Full Details &amp; History →</a>
      <div class="three"><button class="b g" onclick="agentTopup(${a.id})">Top Up Float</button><button class="b amb" onclick="agentRate(${a.id})">Commission</button><button class="b r" onclick="agentOp({op:'toggle',id:${a.id}})">${a.active ? 'Suspend' : 'Activate'}</button></div></div>` : ''}</div>`;
  }).join('') || '<div class="tx">No agents found</div>');
}
const LABEL = { float_topup: 'Admin Float Top-Up', float_deduct: 'Admin Float Deduction', deposit_approved: 'Deposit', withdrawal_paid: 'Withdrawal', commission: 'Commission', commission_settled: 'Commission Payout', commission_set: 'Commission Rate Changed', agent_suspended: 'Agent Suspended', agent_activated: 'Agent Activated' };
async function openAgent(id) {
  const d = await agentApi('agent/' + id); if (!d) return;
  ag.sheet = id; ag.detail = d; drawSheet();
  if (!A$('agSheet').open) A$('agSheet').showModal();
}
function drawSheet() {
  const a = find(ag.sheet), d = ag.detail, s = d.speed;
  const rows = d.ledger.filter(l => !ag.today || l.today).map(l => `<div class="row led"><div><b>${LABEL[l.action] || AE(l.action)}${l.full_name ? ' • Player: ' + AE(l.full_name) : ''}</b><div class="who">${new Date(l.created_at).toLocaleString()}</div></div>${l.amount === null ? '' : `<div class="num"><b class="${+l.amount < 0 ? 'neg' : 'pos'}">${+l.amount > 0 ? '+' : ''}${money(l.amount)} ETB</b><div class="who">Bal: ${money(l.new_balance)} ETB</div></div>`}</div>`).join('');
  A$('agSheet').innerHTML = `<div class="row head"><h3>${AE(a.username)} ${badge(a)}</h3><span><button class="b add" onclick="A$('agSheet').close();agentForm(${a.id})">✎ Edit</button><button class="b x" aria-label="Close" onclick="A$('agSheet').close()">✕</button></span></div>
    <div class="three stats"><div>Current Float<b class="amber">${money(a.float_balance)} ETB</b></div><div>Today Volume<b>${money(d.volume)} ETB</b></div><div>Commission (${AE(a.commission_rate)}%) Due<b class="pos">+${money(d.due)} ETB</b></div></div>
    <div class="box who">Telebirr: <b>${AE(a.telebirr || 'none')}</b> (${AE(a.telebirr_name || 'no name')}) • M-Pesa: <b>${AE(a.mpesa || 'none')}</b> (${AE(a.mpesa_name || 'no name')}) • Avg Speed: <b>${s ? `${Math.floor(s / 60)}m ${Math.round(s % 60)}s` : 'no data'}</b></div>
    <h3>Daily Float &amp; Commission Ledger</h3><div class="chips"><button class="${ag.today ? '' : 'on'}" onclick="ag.today=false;drawSheet()">All</button><button class="${ag.today ? 'on' : ''}" onclick="ag.today=true;drawSheet()">Today</button></div>${rows || '<div class="who">No entries</div>'}
    <div class="foot"><button class="b g" onclick="A$('agSheet').close();agentTopup(${a.id})">＋ Top Up Float</button><button class="b gold" onclick="A$('agSheet').close();agentSettle(${a.id},${+d.due})">Settle Commission</button></div>`;
}
document.body.insertAdjacentHTML('beforeend', '<dialog id="agSheet"></dialog>');
