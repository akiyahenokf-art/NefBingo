(() => {
  const $ = s => document.querySelector(s);
  const am = () => state.lang === 'am';

  // Home: balance card under the header
  const card = document.createElement('div');
  card.className = 'wcard';
  card.append($('#pg-home .hbal'));
  const bal = card.querySelector('.hbal');
  bal.firstChild.textContent = '';
  bal.insertAdjacentHTML('afterbegin', '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M19 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0 0 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5"/><path d="M17 13h.01"/></svg>');
  card.insertAdjacentHTML('beforeend', '<button id="wDep"></button>');
  $('#pg-home .hbar').after(card);
  $('#wDep').onclick = () => goPage('pg-deposit');

  // Card selection: auto-pick, counter and range tabs
  const tools = document.createElement('div');
  tools.className = 'pk-tools';
  tools.innerHTML = '<button class="pk-auto" id="autoPick"></button>';
  tools.append($('#pg-select .pk-count'));
  $('#pg-select .pk-banner').after(tools);

  // Selects one random free card; money is taken only on confirm
  $('#autoPick').onclick = () => {
    const free = [...document.querySelectorAll('#selGrid .cgrid-btn:not(.taken):not(.mine):not(.sel)')];
    if (!free.length) return;
    const n = Number(free[Math.floor(Math.random() * free.length)].id.replace('card-btn-', ''));
    toggleCard(n);
    if (selectedCards.has(n)) document.getElementById(`card-btn-${n}`).scrollIntoView({ block: 'center', behavior: 'smooth' });
  };

  const baseBar = updateConfirmBar;
  window.updateConfirmBar = function () {
    baseBar();
    const n = selectedCards.size;
    $('#myCardCount').textContent = `${state.myCards.length + n}/4`;
    const btn = $('#confirmCardsBtn');
    if (n) btn.textContent = am() ? `✅ ${n} ካርዶች ተመርጠዋል • ${n * state.stake} ETB ይክፈሉ` : `✅ ${n} selected • Pay ${n * state.stake} ETB`;
  };

  function paint() {
    $('#wDep').textContent = am() ? '+ ማስገባት' : '+ Deposit';
    $('#autoPick').textContent = am() ? '🎲 ፈጣን ምርጫ (Auto-Pick)' : '🎲 Auto-Pick';
    $('#yourCardsLabel').textContent = am() ? 'ካርዶችዎ' : 'Your cards';
    const text = am()
      ? [['ገንዘብ ማስገባት', 'Telebirr / M-Pesa'], ['ገንዘብ ማውጣት', 'ፈጣን ክፍያ'], ['ለጓደኛ ያጋሩ', 'የግብዣ ሊንክ ቅዳ'], ['አድሚን ያግኙ', 'መልዕክት ይላኩ']]
      : [['Deposit', 'Telebirr / M-Pesa'], ['Withdraw', 'Fast payout'], ['Share to Friends', 'Copy invite link'], ['Contact Admin', 'Send a message']];
    const icons = ['💰', '💸', '🎁', '🎧'];
    document.querySelectorAll('#pg-home .htile').forEach((el, i) => {
      const id = ['depositBtnText', 'withdrawBtnText'][i];
      el.innerHTML = `<div>${icons[i]}</div><span${id ? ` id="${id}"` : ''}>${text[i][0]}</span><small>${text[i][1]}</small>`;
    });
    const step = $('#step3Text');
    step.innerHTML = step.innerHTML.replace(/1-\d+/, '1-' + (window.CARD_COUNT || 200));
    $('#pg-home .hfoot a').textContent = am() ? '📖 እንዴት ይጫወታሉ?' : '📖 How to Play';
  }
  const baseLang = updateUILanguage;
  window.updateUILanguage = function () { baseLang(); paint(); };
  paint();
})();
