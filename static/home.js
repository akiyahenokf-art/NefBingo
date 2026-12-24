// Home screen: live round card
const HOME_TEXT = {
  en: { welcome: 'Welcome', live: 'NOW PLAYING', next: 'NEXT ROUND', idle: 'NO ROUND YET', round: 'Round', prize: 'Prize', players: 'Players', prev: 'Previous balls', join: 'Join Next Round', starts: 'Starts in' },
  am: { welcome: 'እንኳን ደህና መጡ', live: 'አሁን እየተጫወተ', next: 'ቀጣይ ዙር', idle: 'ዙር አልተጀመረም', round: 'ዙር', prize: 'ሽልማት', players: 'ተጫዋቾች', prev: 'ያለፉ ኳሶች', join: 'ቀጣዩን ዙር ይቀላቀሉ', starts: 'የሚጀምረው በ' }
};
async function loadLive() {
  if (!document.getElementById('pg-home').classList.contains('active')) return;
  const d = await apiCall('/api/live');
  if (!d || d.error) return;
  const t = HOME_TEXT[state.lang === 'am' ? 'am' : 'en'];
  const set = (id, v) => { document.getElementById(id).textContent = v; };
  const name = window.Telegram?.WebApp?.initDataUnsafe?.user?.first_name;
  set('homeName', name ? `${t.welcome}, ${name}` : t.welcome);
  const g = d.round;
  set('liveStatus', '● ' + (g ? `${g.status === 'running' ? t.live : t.next} • ${t.round} #${g.id}` : t.idle));
  const balls = g ? g.balls : [];
  const last = balls[balls.length - 1];
  set('liveBall', last ? `${last[0]}-${last.slice(1)}` : '?');
  set('livePrize', `${t.prize}: ${g ? g.prize : 0} ETB`);
  set('livePlayers', `👥 ${g ? g.players : 0} ${t.players}`);
  const prev = balls.slice(-4, -1).reverse();
  document.getElementById('livePrev').innerHTML = prev.length ? `${t.prev}:<span class="hballs">${prev.map(b => `<i><u>${b[0]}</u>${Number(b.slice(1))}</i>`).join('')}</span>` : '';
  const s = d.starts_in;
  set('liveJoin', `▶ ${t.join}` + (state.allowedStakes?.[0] ? ` • ${state.allowedStakes[0]} ETB` : '') + (s ? ` (00:${String(s).padStart(2, '0')})` : ''));
}
setInterval(loadLive, 2000);
