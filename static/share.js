// "Share to Friends": choose Telegram or SMS, then pick the person in that app
const shareWords = () => state.lang === 'am'
  ? { title: 'ለጓደኛ ያጋሩ', sms: '✉️ ኤስኤምኤስ', copy: '📋 ሊንኩን ቅዳ', cancel: 'ሰርዝ', msg: 'TrustBingo ላይ ይቀላቀሉኝ!' }
  : { title: 'Share with a friend', sms: '✉️ SMS', copy: '📋 Copy link', cancel: 'Cancel', msg: 'Join me on TrustBingo!' };

async function openShareSheet() {
  if (!state.user || document.getElementById('shareSheet')) return;
  const data = await apiCall(`/api/referral_stats/${state.user.user_id}`);
  if (!data || !data.referral_code || document.getElementById('shareSheet')) return;
  const code = data.referral_code;
  const link = `https://t.me/Nefbingo_bot?start=${code}`;
  const w = shareWords();

  const sheet = document.createElement('div');
  sheet.id = 'shareSheet';
  sheet.style.cssText = 'position:fixed;inset:0;z-index:1000;background:rgba(0,0,0,.6);display:flex;align-items:flex-end';
  const panel = document.createElement('div');
  panel.style.cssText = 'width:100%;background:var(--card);border-radius:18px 18px 0 0;padding:16px 16px calc(16px + env(safe-area-inset-bottom,0px));text-align:center';
  const title = document.createElement('div');
  title.textContent = w.title;
  title.style.cssText = 'font-weight:800;color:var(--gold);margin-bottom:6px';
  panel.appendChild(title);

  const option = (label, action) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.style.cssText = 'display:block;width:100%;margin-top:10px;padding:13px;border-radius:12px;border:1px solid var(--gold);background:transparent;color:inherit;font-size:15px;font-weight:700;cursor:pointer';
    b.onclick = () => { sheet.remove(); if (action) action(); };
    panel.appendChild(b);
  };

  option('✈️ Telegram', () => {
    const url = `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(w.msg)}`;
    if (tg?.initData && tg.openTelegramLink) tg.openTelegramLink(url);
    else window.open(url, '_blank');
  });
  option(w.sms, () => {
    // Telegram blocks sms: links inside the app, so a small page in the phone's browser opens SMS
    const url = `${location.origin}/static/sms.html?code=${encodeURIComponent(code)}&lang=${state.lang}`;
    if (tg?.initData && tg.openLink) tg.openLink(url);
    else location.href = url;
  });
  option(w.copy, () => navigator.clipboard.writeText(link)
    .then(() => alert(T('copy_success')))
    .catch(() => alert(T('copy_fail'))));
  option(w.cancel);

  sheet.onclick = e => { if (e.target === sheet) sheet.remove(); };
  sheet.appendChild(panel);
  document.body.appendChild(sheet);
}
