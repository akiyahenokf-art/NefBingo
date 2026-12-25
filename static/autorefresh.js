// Fetches new data for the page on screen. The page itself is never reloaded,
// so typed text, picked cards and sounds are left alone.
(() => {
  const FAST = 1000;    // balance, live round, payment number
  const SLOW = 10000;   // leaderboard, history, announcements, referrals
  const on = id => document.getElementById(id)?.classList.contains('active');

  // Waits for one round to finish before timing the next, so requests never pile up
  async function every(ms, job) {
    for (;;) {
      await new Promise(done => setTimeout(done, ms));
      if (document.hidden || !state.user?.phone) continue;
      try { await job(); } catch (e) { console.error(e); }
    }
  }

  async function balance() {
    const d = await apiCall(`/api/player/${state.user.user_id}`);
    if (!d || d.error || !d.phone) return;
    Object.assign(state, {
      balance: d.playable_balance ?? d.balance ?? 0,
      bonusBalance: d.bonus_balance || 0,
      bonusUnlocked: d.bonus_unlocked || false,
      pendingPlayBonus: d.pending_play_bonus || 0,
      games_played: d.games_played || 0,
      wins: d.wins || 0,
      total_won: d.total_won || 0
    });
    renderUI();
  }

  // Repaints only when the on-duty agent or their details change
  async function depositAccount() {
    const a = await apiCall('/api/deposit_account');
    if (!a || a.error) return;
    const next = [a.agent_id || null, a.telebirr || '', a.mpesa || '', a.telebirr_name || '', a.mpesa_name || ''];
    const now = [depositAgentId, window.telebirrNumber, window.mpesaNumber, window.telebirrName, window.mpesaName];
    if (JSON.stringify(next) === JSON.stringify(now)) return;
    [depositAgentId, window.telebirrNumber, window.mpesaNumber, window.telebirrName, window.mpesaName] = next;
    showAgentNumbers();
    if (!depositAgentId) return;
    if (!window[selectedPlatform + 'Number']) selectedPlatform = window.telebirrNumber ? 'telebirr' : 'mpesa';
    selectPlatform(selectedPlatform);
  }

  every(FAST, async () => {
    if (on('pg-register') || on('pg-howto') || on('pg-help')) return;
    await Promise.all([balance(), on('pg-home') && loadLive(), on('pg-deposit') && depositAccount()]);
  });

  every(SLOW, async () => {
    if (!on('pg-home')) return;
    await Promise.all([loadLeaderboard(), loadRecentGames(), loadLatestNotification(), displayReferralInfo()]);
  });
})();
