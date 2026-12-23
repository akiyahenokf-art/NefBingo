const hEl = id => document.getElementById(id);
function shareInvite() {
  const link = hEl('referralLinkAnchor')?.getAttribute('href');
  if (!link || link === '#') { alert('Your invite link is still loading. Try again shortly.'); return; }
  window.Telegram.WebApp.openTelegramLink('https://t.me/share/url?url=' + encodeURIComponent(link));
}
async function refreshLobby() {
  if (!hEl('pg-home').classList.contains('active')) return;
  const name = window.Telegram?.WebApp?.initDataUnsafe?.user?.first_name;
  hEl('hWelcome').textContent = 'Welcome' + (name ? ', ' + name : '');
  try {
    const g = await (await fetch('/api/lobby')).json();
    const balls = g.balls || [], running = g.status === 'running';
    hEl('hState').textContent = (running ? '● NOW PLAYING' : '● NEXT ROUND') + (g.id ? ' • Round #' + g.id : '');
    hEl('hBall').textContent = running && balls.length ? balls[balls.length - 1] : '–';
    hEl('hPrize').textContent = (g.prize_pool || 0).toLocaleString() + ' ETB';
    hEl('hPlayers').textContent = g.players || 0;
    hEl('hPrev').textContent = running && balls.length > 1 ? 'Previous balls: ' + balls.slice(-4, -1).reverse().join(', ') : '';
    hEl('playBtn').textContent = '▶ Join Next Round' + (g.starts_in ? ' (Starts in 00:' + String(g.starts_in).padStart(2, '0') + ')' : '');
  } catch (e) { console.error(e); }
}
setInterval(refreshLobby, 3000);
refreshLobby();
