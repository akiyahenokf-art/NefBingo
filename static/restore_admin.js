// Settings tab: full backup and restore (maintenance mode only)
(function () {
  const card = document.createElement('div');
  card.className = 'card';
  card.innerHTML = `<div class="card-title">Maintenance backup and restore</div>
    <div style="font-size:12px;color:#aaa;margin-bottom:8px">Turn Maintenance Mode on first. Keep the file private: it holds all player data.</div>
    <button class="success" id="fbDown">Download full backup</button>
    <div style="margin-top:12px"><input type="file" id="fbFile" accept=".gz"></div>
    <button class="danger" id="fbUp">Restore from this file</button>
    <div id="fbMsg" style="margin-top:8px;white-space:pre-line"></div>`;
  document.getElementById('settings-folder').appendChild(card);
  const $ = id => document.getElementById(id);
  const say = text => { $('fbMsg').textContent = text; };

  function send(url, extra) {
    const body = new FormData();
    body.append('password', adminPassword);
    for (const [k, v] of Object.entries(extra || {})) body.append(k, v);
    return fetch(url, { method: 'POST', body });
  }
  const list = counts => Object.entries(counts).map(([k, v]) => `${k}: ${v}`).join(', ');

  $('fbDown').onclick = async () => {
    say('Preparing backup...');
    const res = await send('/admin/api/full_backup');
    if (!res.ok) return say((await res.json().catch(() => ({}))).error || 'Backup failed');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(await res.blob());
    a.download = (res.headers.get('Content-Disposition') || '').split('filename=')[1] || 'full_backup.json.gz';
    a.click();
    URL.revokeObjectURL(a.href);
    say('Backup downloaded.');
  };

  $('fbUp').onclick = async () => {
    const file = $('fbFile').files[0];
    if (!file) return say('Choose a backup file first.');
    $('fbUp').disabled = true;
    try {
      say('Checking file...');
      const check = await (await send('/admin/api/full_restore', { file })).json();
      if (check.error) return say(check.error);
      let text = `Backup from ${new Date(check.created_at * 1000).toLocaleString()}\n${list(check.summary)}\n\nReplace the current data with this backup?`;
      const newer = Object.keys(check.newer).length;
      if (newer) text += `\n\nWARNING: these newer records will be permanently deleted: ${list(check.newer)}`;
      if (!confirm(text)) return say('Cancelled. Nothing was changed.');
      say('Restoring, do not close this page...');
      const done = await (await send('/admin/api/full_restore', { file, action: 'restore', overwrite: newer ? '1' : '0' })).json();
      say(done.error || `Restored. ${list(done.summary)}\nTurn Maintenance Mode off to continue.`);
    } catch (e) {
      say('Connection problem. Check the data before trying again.');
    } finally {
      $('fbUp').disabled = false;
    }
  };
})();
