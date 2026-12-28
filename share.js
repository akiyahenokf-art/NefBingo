async function openShareSheet() {
  if (!state.user) return;
  if (!tg?.shareMessage || !tg.isVersionAtLeast('8.0')) {
    alert('Please update Telegram to share. / ለማጋራት ቴሌግራምን ያዘምኑ።');
    return;
  }
  const r = await apiCall('/api/share_invite', 'POST', {});
  if (r && r.id) tg.shareMessage(r.id);
  else alert(T('networkError'));
}
