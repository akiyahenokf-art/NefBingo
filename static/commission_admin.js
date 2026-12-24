// Commission tab: admin and agent commission, numbers played and winners per game
async function loadCommission() {
  const box = document.getElementById('comGames');
  const d = await adminFetch('/admin/api/commission?period=' + document.getElementById('comPeriod').value + '&game=' + encodeURIComponent(document.getElementById('comGame').value));
  if (d.error) { box.textContent = d.error; return; }
  const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  const etb = v => Number(v || 0).toLocaleString('en-US', { maximumFractionDigits: 2 }) + ' ETB';
  const t = d.totals;
  document.getElementById('comStats').innerHTML = [
    ['Admin commission', t.admin_commission], ['Agent commission', t.agent_commission],
    ['Real stakes collected', t.real_stakes], ['Paid to real winners', t.paid_real],
    ['Admin net (real money)', t.admin_net], ['Referral bonus (play only)', d.referral_bonus]
  ].map(([k, v]) => `<div style="border:1px solid rgba(255,215,0,.35);border-radius:10px;padding:10px"><div style="font-size:12px;opacity:.75">${k}</div><div style="font-size:18px;font-weight:bold;color:#FFD700">${etb(v)}</div></div>`).join('');
  document.getElementById('comNote').textContent =
    `${d.game_count} finished games${d.game_count > d.games.length ? ' (latest ' + d.games.length + ' listed, totals cover all)' : ''}. ` +
    'Commission counts only when a real player wins; admin commission = cut % of real players’ stakes. Admin net = real stakes − real winnings − agent commission.';
  const who = p => `${esc(p.name)}${p.bot ? ' <b style="color:#f87171">[BOT]</b>' : ''}${p.phone ? ' · ' + esc(p.phone) : ''}`;
  box.innerHTML = d.games.map(g => {
    const winners = g.players.filter(p => p.won);
    return `<div style="border:1px solid rgba(255,255,255,.15);border-radius:10px;padding:10px;margin-bottom:10px;font-size:13px">
      <div style="font-size:18px;font-weight:bold;color:#FFD700">Game No. ${g.id}</div>${new Date(g.finished_at * 1000).toLocaleString()}
      <div style="margin:6px 0">${winners.length ? winners.map(p => `🏆 Card <b>${p.card}</b>: ${who(p)} won <b>${etb(g.prize_each)}</b>`).join('<br>') : 'No winner'}</div>
      <div>Admin commission: <b>${etb(g.admin_commission)}</b> (${g.cut}%${g.estimated ? ', estimated at today’s rate' : ''}) · Net: <b>${etb(g.admin_net)}</b></div>
      <div>Agent commission: ${g.agents.length ? g.agents.map(a => `${esc(a.agent)} <b>${etb(a.amount)}</b>`).join(', ') : 'none'}</div>
      <details style="margin-top:6px"><summary>Numbers played (${g.players.length} cards) and balls called (${g.balls.length})</summary>
        <div style="margin:6px 0">Stake ${etb(g.stake)} · Pool ${etb(g.pool)}<br>Balls: ${g.balls.map(b => esc(b)).join(', ')}</div>
        <div class="table-responsive"><table class="data-table"><thead><tr><th>Card</th><th>Player</th><th>Result</th></tr></thead><tbody>${g.players.map(p => `<tr><td>${p.card}</td><td>${who(p)}</td><td>${p.won ? 'WON' : '—'}</td></tr>`).join('')}</tbody></table></div>
      </details></div>`;
  }).join('') || 'No finished game found.';
}
