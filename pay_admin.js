(function () {
  const card = document.createElement('div');
  card.className = 'card';
  card.innerHTML = `<div class="card-title">Payment options</div>
    <button id="pmLoad">Show / refresh</button><div id="pmList"></div>
    <input id="pmName" placeholder="Name (e.g. CBE Birr)">
    <input id="pmNumber" placeholder="Account number (not for Telebirr/M-Pesa)">
    <input id="pmAccount" placeholder="Account holder name">
    <input id="pmLogo" type="file" accept="image/*">
    <label><input id="pmActive" type="checkbox" checked> Show to players</label>
    <button id="pmSave">Save</button> <button id="pmNew">New</button>
    <button id="pmSender">Add SMS sender</button>`;
  document.getElementById('settings-folder').appendChild(card);
  const $ = id => document.getElementById(id);
  let key = '';

  function fill(m) {
    key = m.key || '';
    $('pmName').value = m.name || '';
    $('pmNumber').value = m.number || '';
    $('pmAccount').value = m.account || '';
    $('pmActive').checked = m.active !== false;
    $('pmLogo').value = '';
  }
  async function load() {
    const d = await adminFetch('/admin/api/pay_methods');
    if (d.error) return alert(d.error);
    $('pmList').replaceChildren(...d.methods.map(m => {
      const b = document.createElement('button');
      b.textContent = m.name + (m.active ? '' : ' (hidden)') + ' ✏️';
      if (m.logo) b.prepend(Object.assign(new Image(), { src: m.logo, height: 20 }));
      b.onclick = () => fill(m);
      return b;
    }));
  }
  async function shrink(file) {
    if (!file) return '';
    const img = await createImageBitmap(file), c = document.createElement('canvas');
    const s = Math.min(1, 128 / Math.max(img.width, img.height));
    c.width = img.width * s; c.height = img.height * s;
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/png');
  }
  $('pmLoad').onclick = load;
  $('pmNew').onclick = () => fill({});
  $('pmSave').onclick = async () => {
    const r = await adminFetch('/admin/api/pay_methods', 'POST', {
      key, name: $('pmName').value, number: $('pmNumber').value, account: $('pmAccount').value,
      active: $('pmActive').checked, logo: await shrink($('pmLogo').files[0]) });
    if (r.error) return alert(r.error);
    fill({}); load();
  };
  $('pmSender').onclick = async () => {
    const r = await adminFetch('/admin/api/sms_sender', 'POST', { sender: prompt('Sender ID (e.g. CBE)') || '' });
    alert(r.error || 'Allowed senders: ' + r.senders.join(', '));
  };
})();
