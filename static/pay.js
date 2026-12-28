// Hide the raw invite link
document.head.insertAdjacentHTML('beforeend',
  '<style>#referralLinkDisplay,[onclick="copyReferralLink()"]{display:none!important}</style>');

let payList = [];
const baseLoad = loadDepositAgent, baseSelect = selectPlatform;
const payBtn = k => document.getElementById('platformBtn-' + k);

function setLogo(btn, m) {
  btn.querySelector('.platform-name').innerText = m.name;
  if (!m.logo) return;
  const img = new Image();
  img.src = m.logo;
  img.style.cssText = 'width:32px;height:32px;object-fit:contain;border-radius:6px';
  btn.querySelector('.platform-icon').replaceChildren(img);
}

selectPlatform = function (k) {
  const m = payList.find(x => x.key === k);
  if (k === 'telebirr' || k === 'mpesa') baseSelect(k);
  else if (m) {
    selectedPlatform = k;
    document.getElementById('depPlatformNum').innerText = m.number;
    showAccountName(m.account);
  }
  payList.forEach(x => { if (payBtn(x.key)) payBtn(x.key).style.borderColor = x.key === selectedPlatform ? 'var(--gold)' : ''; });
};

loadDepositAgent = async function () {
  await baseLoad();
  payList = await apiCall('/api/pay_methods') || [];
  const row = payBtn('telebirr').parentElement;
  row.style.flexWrap = 'wrap';
  row.querySelectorAll('.platform-btn').forEach(b => {
    if (!payList.some(m => 'platformBtn-' + m.key === b.id)) b.style.display = 'none';
  });
  for (const m of payList) {
    const agentType = m.key === 'telebirr' || m.key === 'mpesa';
    let b = payBtn(m.key);
    if (!b) {
      if (!m.number) continue;
      b = payBtn('telebirr').cloneNode(true);
      b.id = 'platformBtn-' + m.key;
      b.onclick = () => selectPlatform(m.key);
      b.querySelector('.platform-num').removeAttribute('id');
      row.appendChild(b);
    }
    if (!agentType) {
      b.style.display = '';
      b.querySelector('.platform-num').innerText = m.number;
      depositAgentId = depositAgentId || -1;
    }
    setLogo(b, m);
  }
  const first = payList.find(m => payBtn(m.key) && payBtn(m.key).style.display !== 'none');
  if (first) selectPlatform(first.key);
};

// Same logos on the withdrawal screen
const baseGoPage = goPage;
goPage = function (id) {
  baseGoPage(id);
  if (id !== 'pg-withdraw') return;
  apiCall('/api/pay_methods').then(list => (list || []).forEach(m => {
    const b = document.querySelector(`#pg-withdraw [onclick^="setWdPlatform('${m.key}'"]`);
    if (b) setLogo(b, m);
  }));
};
