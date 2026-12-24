// Finance tab: deposit / withdrawal / archive cards
let fin = { view: 'deposit', deposit: [], withdraw: [], old: [], agents: [], agent: '', method: '', status: '' };
const agName = id => fin.agents.find(a => a.id === id)?.username || 'none';
const root = A$('deposits-folder');
const manual = root.querySelector('.card');
[...root.children].forEach(c => c.hidden = true);
root.insertAdjacentHTML('afterbegin', '<div id="fin"></div><details><summary class="b">Manual deposit (SMS not received)</summary></details>');
root.querySelector('details').append(manual); manual.hidden = false;
async function loadFinance() {
  const d = await agentApi('data'); if (!d) return;
  Object.assign(fin, { deposit: d.deposit_all, withdraw: d.withdraw_all, agents: d.agents });
  drawFinance();
}
const match = x => (!fin.agent || x.agent_id == fin.agent) && (!fin.method || x.platform === fin.method);
const overdue = () => ['deposit', 'withdraw'].flatMap(k => fin[k].filter(x => x.status === 'pending' && waited(x) >= 5).map(x => ({ ...x, kind: k })));
function drawFinance() {
  const tab = (v, t, n) => `<button class="${fin.view === v ? 'on' : ''}" onclick="fin.view='${v}';drawFinance()">${t} (${n})</button>`;
  const opts = (list, cur, all) => `<option value="">${all}</option>` + list.map(([v, t]) => `<option value="${AE(v)}"${v == cur ? ' selected' : ''}>${AE(t)}</option>`).join('');
  const methods = [...new Set([...fin.deposit, ...fin.withdraw].map(x => x.platform).filter(Boolean))].map(m => [m, m]);
  const del = (x, pending) => `<button class="b r" onclick="finDelete('${fin.view}',${x.id},${pending})">🗑 Delete</button>`;
  const cards = fin[fin.view].filter(x => match(x) && (!fin.status || x.status === fin.status)).map(x => txCard(fin.view, x, ` • Agent: ${AE(agName(x.agent_id))}`,
    x.status === 'pending'
      ? `${del(x, true)}<button class="b" onclick="finMove('${fin.view}',${x.id})">Reassign</button><button class="b g" onclick="finApprove('${fin.view}',${x.id})">Approve</button>`
      : del(x, false)));
  A$('fin').innerHTML = `<div class="seg">${tab('deposit', 'Deposits', fin.deposit.length)}${tab('withdraw', 'Withdrawals', fin.withdraw.length)}</div>
  ${statusPicker(fin.status, 'fin.status=this.value;drawFinance()')}
  <div class="filters"><select onchange="fin.agent=this.value;drawFinance()">${opts(fin.agents.map(a => [a.id, a.username]), fin.agent, 'All Agents')}</select>
  <select onchange="fin.method=this.value;drawFinance()">${opts(methods, fin.method, 'All Methods')}</select>
  <button class="b" onclick="exportTableToExcel('allDepositsList','deposits.xlsx')">Export deposits</button><button class="b" onclick="exportTableToExcel('allWithdrawalsList','withdrawals.xlsx')">Export withdrawals</button>
  <button class="b r" onclick="finOverdue()">+ Reassign Overdue (${overdue().length})</button></div>${cards.join('') || '<div class="tx">Nothing here</div>'}`;
}
async function finApprove(kind, id) {
  const x = fin[kind].find(i => i.id === id);
  const value = await ask(kind === 'deposit' ? 'Amount actually received' : 'Payout receipt number', kind === 'deposit' ? x.amount || x.claimed_amount || '' : '');
  if (value && await agentApi('act', { kind, id, verb: 'approve', value })) loadFinance();
}
async function finDelete(kind, id, pending) {
  if (!await ask(`Delete ${kind} #${id}?${pending ? ' It is rejected first, so a withdrawal is refunded.' : ''}`, '', false)) return;
  if (pending && !await agentApi('act', { kind, id, verb: 'reject' })) return;
  await adminFetch('/admin/api/delete_' + (kind === 'withdraw' ? 'withdrawal' : kind), 'POST', { id });
  loadFinance();
}
async function finMove(kind, id) {
  const agent = await ask('Agent number: ' + fin.agents.filter(a => a.active).map(a => `${a.id} = ${a.username}`).join(', '));
  if (fin.agents.some(a => a.active && a.id == agent) && await agentApi('admin', { op: 'move', kind, id, agent })) loadFinance();
}
async function finOverdue() {
  const list = overdue();
  if (!list.length || !await ask(`Move ${list.length} overdue request(s) to other agents?`, '', false)) return;
  let n = 0;
  for (const x of list) {
    const free = fin.agents.filter(a => a.active && a.id !== x.agent_id && (x.kind !== 'deposit' || +a.float_balance >= +(x.amount || x.claimed_amount || 0)));
    if (free.length) await agentApi('admin', { op: 'move', kind: x.kind, id: x.id, agent: free[n++ % free.length].id });
  }
  await ask(`Moved ${n} of ${list.length}`, '', false);
  loadFinance();
}
