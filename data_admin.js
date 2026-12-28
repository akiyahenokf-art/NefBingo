// Settings tab: clear a selected data set, or reset all clearable ones
(function () {
  const card = document.createElement('div');
  card.className = 'card';
  card.innerHTML = `<div class="card-title">Clear data</div>
    <select id="dsSelect"></select>
    <button class="danger" id="dsClear">Clear selected</button>
    <button class="danger" id="dsReset">Factory reset</button>
    <div id="dsConfirm" style="display:none;margin-top:10px">
      <div id="dsWarn" style="margin-bottom:6px"></div>
      <input type="password" id="dsPass" placeholder="Type the admin password" autocomplete="new-password">
      <button class="danger" id="dsYes">Confirm</button> <button id="dsNo">Cancel</button>
    </div>
    <div id="dsMsg" style="margin-top:8px"></div>
    <div id="dsKept" style="font-size:11px;color:#aaa;margin-top:8px"></div>`;
  document.getElementById('settings-folder').appendChild(card);
  const $ = id => document.getElementById(id);
  let target = null;

  async function loadSets() {
    const d = await adminFetch('/admin/api/datasets');
    if (d.error) { $('dsMsg').textContent = d.error; return; }
    $('dsSelect').replaceChildren(
      ...d.clearable.map(x => new Option(x.label, x.key)),
      ...d.protected.map(x => Object.assign(new Option(x + ' (protected)', ''), { disabled: true })));
    $('dsKept').textContent = 'Factory reset clears every unprotected data set. It keeps money records, game history, audit logs and settings.';
  }
  function close() { target = null; $('dsPass').value = ''; $('dsConfirm').style.display = 'none'; }
  function ask(key, label) {
    close(); target = key; $('dsMsg').textContent = '';
    $('dsWarn').textContent = `This permanently clears ${label}. It cannot be undone.`;
    $('dsConfirm').style.display = 'block'; $('dsPass').focus();
  }
  $('dsClear').onclick = () => { const s = $('dsSelect'); if (s.value) ask(s.value, s.selectedOptions[0].text); };
  $('dsReset').onclick = () => ask('all', 'all unprotected data');
  $('dsNo').onclick = close;
  $('dsYes').onclick = async () => {
    const d = await adminFetch('/admin/api/clear_data', 'POST', { dataset: target, confirm_password: $('dsPass').value });
    $('dsMsg').textContent = d.error || d.message;
    if (d.error) $('dsPass').value = ''; else close();
  };
  // The admin password is only known after login, so load when Settings is opened
  document.querySelector('[data-folder="settings"]').addEventListener('click', loadSets);
})();
