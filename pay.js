// Hide the raw invite link
document.head.insertAdjacentHTML('beforeend',
  '<style>#referralLinkDisplay,[onclick="copyReferralLink()"]{display:none!important}</style>');

let payList = [];
const baseLoad = loadDepositAgent, baseSelect = selectPlatform;
const payBtn = k => document.getElementById('platformBtn-' + k);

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
    b.querySelector('.platform-name').innerText = m.name;
    if (m.logo) {
      const img = new Image();
      img.src = m.logo;
      img.style.cssText = 'width:32px;height:32px;object-fit:contain;border-radius:6px';
      b.querySelector('.platform-icon').replaceChildren(img);
    }
  }
  const first = payList.find(m => payBtn(m.key) && payBtn(m.key).style.display !== 'none');
  if (first) selectPlatform(first.key);
};
