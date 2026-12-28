// Shared by the admin panel and the agent page
// Repaints only on change, so an automatic refresh does not eat taps or close open sections
function setHTML(el, html) {
  if (el._html === html && el.firstChild === el._first) return;
  el.innerHTML = html;
  el._html = html;
  el._first = el.firstChild;
}
// True while a refresh would get in the way
const busyTyping = () => document.hidden || !!document.querySelector('dialog[open]')
  || !!document.activeElement?.matches('input, textarea, select') || !!String(window.getSelection());
const AE = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt() + ';');
const A$ = i => document.getElementById(i);
function ask(title, value = '', input = true) {
  return new Promise(done => {
    const d = A$('agDlg'); A$('agQ').textContent = title; A$('agA').value = value; A$('agA').hidden = !input; d.returnValue = ''; d.showModal();
    d.onclose = () => done(d.returnValue === 'ok' ? (input ? A$('agA').value.trim() : true) : null);
  });
}
const waited = x => Math.max(0, Math.floor((Date.now() / 1000 - x.created_at) / 60));
function txCard(kind, x, extra, buttons) {
  const late = x.status === 'pending' && waited(x) >= 5;
  const title = kind === 'inquiry' ? `Inquiry #${x.id}` : `${kind === 'deposit' ? 'Deposit' : 'Withdrawal'} #${x.id} • ${Number(x.amount || x.claimed_amount || 0).toLocaleString()} ETB`;
  const ref = kind === 'deposit' ? x.tx_ref : kind === 'withdraw' ? x.account_no : x.subject;
  const state = x.status || '';
  return `<div class="tx${late ? ' late' : ''}"><header><span>${title} <span class="pill st-${AE(state)}">${AE(state.toUpperCase())}</span></span>${x.platform ? `<span class="pill">${AE(x.platform)}</span>` : ''}</header>
  <div class="who">Player: ${AE(x.full_name)}${extra} • ${state === 'pending' || state === 'open' ? `Waiting ${waited(x)}m` : new Date(x.created_at * 1000).toLocaleString()}${x.message ? '<br>' + AE(x.message) : ''}</div>
  <div class="row"><span class="ref" onclick="navigator.clipboard.writeText(this.dataset.v)" data-v="${AE(ref)}">Ref: ${AE(ref)}</span><span>${buttons}</span></div></div>`;
}
const statusPicker = (current, onchange) => `<div class="filters"><select onchange="${onchange}">${[['', 'All statuses'], ['pending', 'Pending'], ['approved', 'Approved'], ['rejected', 'Rejected']]
  .map(([v, t]) => `<option value="${v}"${v === current ? ' selected' : ''}>${t}</option>`).join('')}</select></div>`;
const DIALOG = '<dialog id="agDlg"><form method="dialog"><p id="agQ"></p><input id="agA"><button class="b g" value="ok">OK</button><button class="b" value="no">Cancel</button></form></dialog>';
document.body.insertAdjacentHTML('beforeend', DIALOG);
